import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { RELATED_TASK_META_KEY } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it, vi } from 'vitest';

import { emitTaskStatusNotification } from '../../src/mcp/task_execution.js';
import { getRequestHandler, getTaskStore, withServer } from './helpers/mcp_server.js';

// Helper to create a minimal TaskStore mock
function makeTaskStore(task: Record<string, unknown> | undefined) {
    return {
        getTask: vi.fn().mockResolvedValue(task),
        updateTaskStatus: vi.fn().mockResolvedValue(undefined),
    };
}

function makeServer() {
    return { notification: vi.fn().mockResolvedValue(undefined) } as unknown as Server;
}

describe('emitTaskStatusNotification', () => {
    it('sends notifications/tasks/status with full Task shape', async () => {
        const server = makeServer();
        const task = {
            taskId: 'task-1',
            status: 'working',
            createdAt: '2025-01-01T00:00:00.000Z',
            lastUpdatedAt: '2025-01-01T00:00:01.000Z',
            ttl: 3600,
            statusMessage: 'Crawling page 1',
        };
        const store = makeTaskStore(task);

        await emitTaskStatusNotification('task-1', undefined, store as never, server);

        expect(server.notification).toHaveBeenCalledOnce();
        const notification = (server.notification as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(notification.method).toBe('notifications/tasks/status');
        expect(notification.params).toMatchObject({
            taskId: 'task-1',
            status: 'working',
            createdAt: '2025-01-01T00:00:00.000Z',
            lastUpdatedAt: '2025-01-01T00:00:01.000Z',
            ttl: 3600,
            statusMessage: 'Crawling page 1',
        });
    });

    it('does NOT include _meta.related-task in notification (SHOULD NOT)', async () => {
        const server = makeServer();
        const task = {
            taskId: 'task-1',
            status: 'working',
            createdAt: '2025-01-01T00:00:00.000Z',
            lastUpdatedAt: '2025-01-01T00:00:01.000Z',
            ttl: 3600,
        };
        const store = makeTaskStore(task);

        await emitTaskStatusNotification('task-1', undefined, store as never, server);

        const notification = (server.notification as ReturnType<typeof vi.fn>).mock.calls[0][0];
        expect(notification).not.toHaveProperty('_meta');
        expect(notification.params).not.toHaveProperty('_meta');
        expect((notification.params as Record<string, unknown>)?.[RELATED_TASK_META_KEY]).toBeUndefined();
    });

    it('omits statusMessage when null', async () => {
        const server = makeServer();
        const store = makeTaskStore({
            taskId: 'task-1',
            status: 'working',
            createdAt: '2025-01-01T00:00:00.000Z',
            lastUpdatedAt: '2025-01-01T00:00:01.000Z',
            ttl: 3600,
            statusMessage: null,
        });

        await emitTaskStatusNotification('task-1', undefined, store as never, server);

        const params = (server.notification as ReturnType<typeof vi.fn>).mock.calls[0][0].params as Record<
            string,
            unknown
        >;
        expect(params).not.toHaveProperty('statusMessage');
    });

    it('is silent when task is not found', async () => {
        const server = makeServer();
        const store = makeTaskStore(undefined);

        await emitTaskStatusNotification('missing', undefined, store as never, server);

        expect(server.notification).not.toHaveBeenCalled();
    });

    it('is silent when server.notification throws', async () => {
        const server = { notification: vi.fn().mockRejectedValue(new Error('transport closed')) } as unknown as Server;
        const store = makeTaskStore({
            taskId: 'task-1',
            status: 'working',
            createdAt: '2025-01-01T00:00:00.000Z',
            lastUpdatedAt: '2025-01-01T00:00:01.000Z',
            ttl: 3600,
        });

        // Should not throw
        await expect(emitTaskStatusNotification('task-1', undefined, store as never, server)).resolves.toBeUndefined();
    });
});

it('uses the stored failure message for task status reads and notifications', async () => {
    await withServer(async (server) => {
        const store = getTaskStore(server);
        const request = { method: 'tools/call', params: { name: 'call-actor', arguments: {} } };
        const { taskId } = await store.createTask({ ttl: 60_000 }, 'request-id', request);
        const failureText = 'Actor run failed';
        await store.updateTaskStatus(taskId, 'working', 'Actor run started');
        await store.storeTaskResult(taskId, 'failed', {
            isError: true,
            content: [{ type: 'text', text: failureText }],
        });
        const status = { taskId, status: 'failed', statusMessage: failureText };
        const extra = { sendNotification: vi.fn() };
        const notificationServer = makeServer();

        const task = await getRequestHandler(server, 'tasks/get')({ method: 'tasks/get', params: { taskId } }, extra);
        const list = await getRequestHandler(server, 'tasks/list')({ method: 'tasks/list' }, extra);
        await emitTaskStatusNotification(taskId, undefined, store, notificationServer);

        expect(task).toMatchObject(status);
        expect(list.tasks).toEqual([expect.objectContaining(status)]);
        expect(notificationServer.notification).toHaveBeenCalledWith(
            expect.objectContaining({ method: 'notifications/tasks/status', params: expect.objectContaining(status) }),
        );
    });
});

describe('tasks/get', () => {
    it('returns the last status when a failed task expires during the optional result lookup', async () => {
        vi.useFakeTimers();
        try {
            await withServer(async (server) => {
                const store = getTaskStore(server);
                const request = { method: 'tools/call', params: { name: 'call-actor', arguments: {} } };
                const { taskId } = await store.createTask({ ttl: 1 }, 'request-id', request);
                await store.storeTaskResult(taskId, 'failed', { isError: true, content: [] });
                const getTask = store.getTask.bind(store);
                vi.spyOn(store, 'getTask').mockImplementationOnce(async (...args) => {
                    const snapshot = await getTask(...args);
                    await vi.advanceTimersByTimeAsync(1);
                    return snapshot;
                });

                const handler = getRequestHandler(server, 'tasks/get');
                const result = handler({ method: 'tasks/get', params: { taskId } }, { sendNotification: vi.fn() });

                await expect(result).resolves.toMatchObject({ taskId, status: 'failed' });
            });
        } finally {
            vi.useRealTimers();
        }
    });
});

describe('tasks/result _meta.related-task injection', () => {
    // Minimal fake CallToolRequest required by InMemoryTaskStore.createTask
    const fakeRequest = { method: 'tools/call', params: { name: 'test-tool', arguments: {} } };

    it('injects _meta.related-task into tasks/result response (MUST)', async () => {
        await withServer(async (server) => {
            const task = await getTaskStore(server).createTask({ ttl: 60_000 }, 'req-1', fakeRequest as never);
            await getTaskStore(server).storeTaskResult(
                task.taskId,
                'completed',
                { content: [{ type: 'text', text: 'done' }] },
                undefined,
            );

            const handler = getRequestHandler(server, 'tasks/result');
            const result = await handler(
                { method: 'tasks/result', params: { taskId: task.taskId } },
                { sendNotification: vi.fn() },
            );

            expect((result as Record<string, unknown>)._meta).toMatchObject({
                [RELATED_TASK_META_KEY]: { taskId: task.taskId },
            });
        });
    });

    it('waits for a working task before returning its failed result', async () => {
        await withServer(async (server) => {
            const store = getTaskStore(server);
            const task = await store.createTask({ ttl: 60_000, pollInterval: 5 }, 'req-3', fakeRequest as never);
            const failure = { content: [{ type: 'text', text: 'failed' }], isError: true };
            const handler = getRequestHandler(server, 'tasks/result');

            const result = handler(
                { method: 'tasks/result', params: { taskId: task.taskId } },
                { signal: new AbortController().signal, sendNotification: vi.fn() },
            );
            await store.storeTaskResult(task.taskId, 'failed', failure);

            await expect(result).resolves.toEqual({
                ...failure,
                _meta: { [RELATED_TASK_META_KEY]: { taskId: task.taskId } },
            });
        });
    });

    it('merges _meta.related-task with existing _meta keys', async () => {
        await withServer(async (server) => {
            const task = await getTaskStore(server).createTask({ ttl: 60_000 }, 'req-2', fakeRequest as never);
            const existingMeta = { 'com.apify/ActorRun': { runId: 'run-abc' } };
            await getTaskStore(server).storeTaskResult(
                task.taskId,
                'completed',
                {
                    content: [{ type: 'text', text: 'done' }],
                    _meta: existingMeta,
                },
                undefined,
            );

            const handler = getRequestHandler(server, 'tasks/result');
            const result = (await handler(
                { method: 'tasks/result', params: { taskId: task.taskId } },
                { sendNotification: vi.fn() },
            )) as Record<string, unknown>;

            const meta = result._meta as Record<string, unknown>;
            expect(meta[RELATED_TASK_META_KEY]).toEqual({ taskId: task.taskId });
            expect(meta['com.apify/ActorRun']).toEqual({ runId: 'run-abc' });
        });
    });
});
