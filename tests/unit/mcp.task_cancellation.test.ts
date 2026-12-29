import { afterEach, describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import { FAILURE_CATEGORY, TOOL_STATUS } from '../../src/const.js';
import * as telemetry from '../../src/telemetry.js';
import type { InternalToolArgs, ToolCallTelemetryProperties, ToolEntry, ToolInputSchema } from '../../src/types.js';
import { TOOL_TYPE } from '../../src/types.js';
import { compileSchema } from '../../src/utils/ajv.js';
import { respondRaw } from '../../src/utils/mcp.js';
import {
    getRequestHandler,
    getTaskStore,
    makeBlockingTool,
    makePaymentRequiredError,
    makePermissionApprovalError,
    makeRecorderTool,
    withServer,
} from './helpers/mcp_server.js';

/**
 * Pins the cancel-during-execution guard (`skipIfTaskCancelled`, `src/mcp/task_execution.ts`). The
 * MCP tasks spec requires a cancelled task to stay cancelled, so no storage path may write a result
 * once `tasks/cancel` has landed. Also covers a task that expires before its tool starts, which must
 * not run the tool.
 */

const SESSION_ID = 's1';
const TASK_TTL_MS = 60_000;

function silenceLogs(): void {
    vi.spyOn(log, 'error').mockImplementation(() => log);
    vi.spyOn(log, 'exception').mockImplementation(() => log);
    vi.spyOn(log, 'softFail').mockImplementation(() => log);
    vi.spyOn(log, 'warning').mockImplementation(() => log);
}

async function startTask(server: unknown, toolName: string): Promise<string> {
    const handler = getRequestHandler(server, 'tools/call');
    const response = (await handler(
        {
            method: 'tools/call',
            params: {
                name: toolName,
                arguments: {},
                _meta: { mcpSessionId: SESSION_ID },
                task: { ttl: TASK_TTL_MS },
            },
        },
        { signal: { aborted: false }, sendNotification: vi.fn() },
    )) as { task: { taskId: string } };
    return response.task.taskId;
}

async function cancelTask(server: unknown, taskId: string): Promise<void> {
    const handler = getRequestHandler(server, 'tasks/cancel');
    await handler(
        { method: 'tasks/cancel', params: { taskId, _meta: { mcpSessionId: SESSION_ID } } },
        { signal: { aborted: false }, sendNotification: vi.fn() },
    );
}

describe('executeToolAndUpdateTask()', () => {
    afterEach(() => vi.restoreAllMocks());

    /**
     * A guarded run settles at `trackToolCall`, since the guard returns without touching the store or
     * the task status. An unguarded one may never get there: the store rejects a write onto a
     * cancelled task, and on the error paths that rejection escapes before `finishTaskTracking` runs.
     * Hence the wait on either spy, so a missing guard fails on the store assertion instead of
     * timing out.
     */
    async function runCancelledTask(outcome?: { error: unknown }): Promise<ToolCallTelemetryProperties> {
        const trackSpy = vi.spyOn(telemetry, 'trackToolCall').mockImplementation(() => {});
        await withServer(
            async (server) => {
                silenceLogs();
                const { tool, started, release } = makeBlockingTool();
                server.upsertTools([tool]);
                const storeSpy = vi.spyOn(getTaskStore(server), 'storeTaskResult');

                const taskId = await startTask(server, tool.name);
                await started;
                await cancelTask(server, taskId);
                release(outcome);

                await vi.waitFor(() => {
                    if (trackSpy.mock.calls.length === 0 && storeSpy.mock.calls.length === 0) {
                        throw new Error('task execution did not settle');
                    }
                });

                expect(storeSpy).not.toHaveBeenCalled();
                const task = await getTaskStore(server).getTask(taskId, SESSION_ID);
                expect(task?.status).toBe('cancelled');
                // Read path too, not just the spy: the store refuses to hand out a result that was
                // never written.
                await expect(getTaskStore(server).getTaskResult(taskId, SESSION_ID)).rejects.toThrow(
                    /has no result stored/,
                );
            },
            // Telemetry on with no token, as the task-telemetry tests do.
            { token: undefined, telemetry: { enabled: true }, allowUnauthMode: true },
        );
        expect(trackSpy.mock.calls).toHaveLength(1);
        return trackSpy.mock.calls[0][2];
    }

    it('stores no result when the tool succeeds after the task was cancelled', async () => {
        const properties = await runCancelledTask();

        // Not ABORTED: this guard forwards the dispatch's own status, unlike the 402 and
        // permission-approval guards, which pass ABORTED explicitly.
        expect(properties.tool_status).toBe(TOOL_STATUS.SUCCEEDED);
    });

    it('stores no result when a 402 lands after the task was cancelled', async () => {
        const properties = await runCancelledTask({ error: makePaymentRequiredError() });

        expect(properties.tool_status).toBe(TOOL_STATUS.ABORTED);
    });

    it('stores no result when a permission-approval error lands after the task was cancelled', async () => {
        const properties = await runCancelledTask({ error: makePermissionApprovalError() });

        // Hardcoded ABORTED again: the mapper's own status for this class is SOFT_FAIL.
        expect(properties.tool_status).toBe(TOOL_STATUS.ABORTED);
    });

    it('stores no result when the tool throws after the task was cancelled', async () => {
        const properties = await runCancelledTask({ error: new Error('boom') });

        // Classified from the error alone, so it pins the execution arm whatever the race below does.
        expect(properties.failure_category).toBe(FAILURE_CATEGORY.INTERNAL_ERROR);
        // This guard forwards the classified status rather than hardcoding ABORTED, but the status
        // is abort-aware: the cancel watcher polls every 500 ms and flips it to ABORTED once it
        // ticks. Both outcomes are correct here, so pin the pair rather than one side of a race.
        expect([TOOL_STATUS.FAILED, TOOL_STATUS.ABORTED]).toContain(properties.tool_status);
    });
});

describe('a task that expires before its tool starts', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('ends as a soft failure without running the tool or storing a result', async () => {
        silenceLogs();
        // The store expires tasks with setTimeout. setImmediate stays real because it starts the execution.
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const trackSpy = vi.spyOn(telemetry, 'trackToolCall').mockImplementation(() => {});
        await withServer(
            async (server) => {
                const { tool, received } = makeRecorderTool('expired-task-tool', { taskSupport: 'optional' });
                server.upsertTools([tool]);
                const storeResultSpy = vi.spyOn(getTaskStore(server), 'storeTaskResult');

                await startTask(server, tool.name);
                vi.advanceTimersByTime(TASK_TTL_MS);
                // The task is gone from the store, so telemetry is the only sign that its execution ended.
                await vi.waitFor(() => expect(trackSpy).toHaveBeenCalledOnce());

                expect(received.called).toBe(false);
                expect(storeResultSpy).not.toHaveBeenCalled();
                expect(trackSpy.mock.calls[0][2].tool_status).toBe(TOOL_STATUS.SOFT_FAIL);
            },
            { token: undefined, telemetry: { enabled: true }, allowUnauthMode: true },
        );
    });
});

/** A task tool that, once released, reports a status message through its progress tracker. */
function makeStatusMessageTool(): {
    tool: ToolEntry;
    started: Promise<void>;
    release: () => void;
    reported: Promise<void>;
} {
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
        markStarted = resolve;
    });
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
        release = resolve;
    });
    let markReported!: () => void;
    const reported = new Promise<void>((resolve) => {
        markReported = resolve;
    });
    const tool: ToolEntry = {
        type: TOOL_TYPE.INTERNAL,
        name: 'test-status-message-tool',
        description: 'reports a status message once released',
        inputSchema: { type: 'object', properties: {} } as ToolInputSchema,
        ajvValidate: compileSchema({ type: 'object', properties: {} }),
        execution: { taskSupport: 'optional' },
        call: async ({ progressTracker }: InternalToolArgs) => {
            markStarted();
            await released;
            await progressTracker?.updateProgress('Crawling 1/10');
            markReported();
            return respondRaw({ content: [{ type: 'text', text: 'ok' }] });
        },
    };
    return { tool, started, release, reported };
}

describe('task status message updates', () => {
    afterEach(() => vi.restoreAllMocks());

    it('does not log a status message rejected after tasks/cancel as a store failure', async () => {
        await withServer(async (server) => {
            const softFailSpy = vi.spyOn(log, 'softFail').mockImplementation(() => log);
            const { tool, started, release, reported } = makeStatusMessageTool();
            server.upsertTools([tool]);

            const taskId = await startTask(server, tool.name);
            await started;
            await cancelTask(server, taskId);
            release();
            await reported;

            expect(softFailSpy).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ taskId }));
            expect((await getTaskStore(server).getTask(taskId, SESSION_ID))?.status).toBe('cancelled');
        });
    });

    it('does not log a status message rejected for an expired task as a store failure', async () => {
        await withServer(async (server) => {
            const softFailSpy = vi.spyOn(log, 'softFail').mockImplementation(() => log);
            const { tool, started, release, reported } = makeStatusMessageTool();
            server.upsertTools([tool]);

            const taskId = await startTask(server, tool.name);
            await started;
            // What the store throws once the task's TTL has elapsed.
            vi.spyOn(getTaskStore(server), 'updateTaskStatus').mockRejectedValueOnce(
                new Error(`Task with ID ${taskId} not found`),
            );
            release();
            await reported;

            expect(softFailSpy).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ taskId }));
        });
    });

    it('logs a store failure while writing a status message', async () => {
        await withServer(async (server) => {
            const softFailSpy = vi.spyOn(log, 'softFail').mockImplementation(() => log);
            const { tool, started, release, reported } = makeStatusMessageTool();
            server.upsertTools([tool]);

            const taskId = await startTask(server, tool.name);
            await started;
            vi.spyOn(getTaskStore(server), 'updateTaskStatus').mockRejectedValueOnce(new Error('redis down'));
            release();
            await reported;

            expect(softFailSpy).toHaveBeenCalledWith(
                expect.any(String),
                expect.objectContaining({ taskId, errMessage: 'redis down' }),
            );
        });
    });

    it('logs a store failure when the cancellation re-check fails too', async () => {
        await withServer(async (server) => {
            const softFailSpy = vi.spyOn(log, 'softFail').mockImplementation(() => log);
            const { tool, started, release, reported } = makeStatusMessageTool();
            server.upsertTools([tool]);

            const taskId = await startTask(server, tool.name);
            await started;
            vi.spyOn(getTaskStore(server), 'updateTaskStatus').mockRejectedValueOnce(new Error('redis down'));
            vi.spyOn(getTaskStore(server), 'getTask').mockRejectedValueOnce(new Error('redis down'));
            release();
            await reported;

            expect(softFailSpy).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ taskId }));
        });
    });
});
