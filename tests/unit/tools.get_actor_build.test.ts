import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS, MAX_INLINE_BYTES } from '../../src/const.js';
import { getActorBuild } from '../../src/tools/builds/get_actor_build.js';
import { getActorBuildToolOutputSchema } from '../../src/tools/structured_output_schemas.js';
import type { HelperTool, InternalToolArgs } from '../../src/types.js';
import { VERBATIM_LINKS_NUDGE } from '../../src/utils/console_link.js';
import { respondAborted } from '../../src/utils/mcp.js';
import {
    expectSchemaConformingStructuredContent,
    expectSoftFailInvalidInput,
    mockApifyClient,
    stubToolCallContext,
    type TextToolResult,
} from './helpers/tool_context.js';

const getMock = vi.fn();
const buildMock = vi.fn(() => ({ get: getMock }));

const stubClient = mockApifyClient({ build: buildMock });

/** A build API document with internal fields that the tool must not leak. */
function mockBuild(overrides: Record<string, unknown> = {}) {
    return {
        id: 'build-1',
        actId: 'actor-1',
        userId: 'user-secret',
        buildNumber: '0.1.12',
        status: 'SUCCEEDED',
        startedAt: new Date('2026-09-01T10:00:00.000Z'),
        finishedAt: new Date('2026-09-01T10:01:00.000Z'),
        meta: { origin: 'API' },
        options: { useCache: true },
        inspectorId: 'inspector-secret',
        ...overrides,
    };
}

const callTool = async (args: Record<string, unknown>, loadedToolNames?: readonly string[]) => {
    const context = stubToolCallContext(args, stubClient);
    if (loadedToolNames) context.loadedToolNames = loadedToolNames;
    return (await (getActorBuild as HelperTool).call(context)) as TextToolResult;
};

describe('get-actor-build', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('has the expected tool name', () => {
        expect(getActorBuild.name).toBe(HELPER_TOOLS.ACTOR_BUILD_GET);
    });

    it('returns only the allowlisted build fields', async () => {
        getMock.mockResolvedValue(mockBuild());

        const { content, structuredContent } = await callTool({ buildId: 'build-1' });

        expect(structuredContent).toEqual({
            build: {
                id: 'build-1',
                actorId: 'actor-1',
                buildNumber: '0.1.12',
                status: 'SUCCEEDED',
                startedAt: '2026-09-01T10:00:00.000Z',
                finishedAt: '2026-09-01T10:01:00.000Z',
            },
        });
        expect(buildMock).toHaveBeenCalledWith('build-1');
        // A finished build is returned from the first fetch; nothing is waited for.
        expect(getMock).toHaveBeenCalledTimes(1);
        expect(getMock).toHaveBeenCalledWith();
        expect(JSON.parse(content[0].text)).toEqual(structuredContent);
        // content: [0] data, [1] summary/nextStep; no Console link for an API token session.
        expect(content).toHaveLength(2);
        expect(content[1].text).toContain('Build 0.1.12 of Actor actor-1 is SUCCEEDED.');
    });

    // A failed account lookup also gives a personal link, so only an organization link proves the lookup.
    it('links to the build in Console for a Console session in an organization', async () => {
        getMock.mockResolvedValue(mockBuild());
        const client = mockApifyClient({
            build: buildMock,
            user: () => ({ get: async () => ({ id: 'org-1', organizationOwnerUserId: 'user-1' }) }),
        });

        const result = (await (getActorBuild as HelperTool).call({
            ...stubToolCallContext({ buildId: 'build-1' }, client),
            apifyToken: 'apify_ui_test',
        })) as TextToolResult;
        const { content, structuredContent } = result;

        const consoleUrl = 'https://console.apify.com/organization/org-1/actors/actor-1/builds/0.1.12';
        expect((structuredContent as { build: { apifyConsoleUrl?: string } }).build.apifyConsoleUrl).toBe(consoleUrl);
        expect(content).toHaveLength(3);
        expect(content[2].text).toBe(`Apify Console: ${consoleUrl}\n${VERBATIM_LINKS_NUDGE}`);
        expectSchemaConformingStructuredContent(result, getActorBuildToolOutputSchema);
    });

    it('emits structuredContent that validates against the outputSchema', async () => {
        getMock.mockResolvedValue(mockBuild());

        const result = await callTool({ buildId: 'build-1' });

        expect((getActorBuild as HelperTool).outputSchema).toBe(getActorBuildToolOutputSchema);
        expectSchemaConformingStructuredContent(result, getActorBuildToolOutputSchema);
    });

    it('emits conforming structuredContent while the build is running', async () => {
        getMock.mockResolvedValue(mockBuild({ status: 'RUNNING', finishedAt: undefined }));

        const result = await callTool({ buildId: 'build-1' });

        expect((result.structuredContent as { build: { finishedAt: unknown } }).build.finishedAt).toBeNull();
        expectSchemaConformingStructuredContent(result, getActorBuildToolOutputSchema);
    });

    it('returns a not-found error when the build does not exist', async () => {
        getMock.mockResolvedValue(undefined);

        const result = await (getActorBuild as HelperTool).call(
            stubToolCallContext({ buildId: 'missing-build' }, stubClient),
        );
        const { content, structuredContent } = result as TextToolResult & { structuredContent?: unknown };

        expectSoftFailInvalidInput(result);
        expect(buildMock).toHaveBeenCalledWith('missing-build');
        expect(content[0].text).toBe("Build with ID 'missing-build' not found.");
        expect(structuredContent).toBeUndefined();
    });

    it('rejects an empty or missing buildId via ajv validation', () => {
        const tool = getActorBuild as HelperTool;
        expect(tool.ajvValidate({ buildId: '' })).toBe(false);
        expect(tool.ajvValidate({})).toBe(false);
        expect(tool.ajvValidate({ buildId: 'build-1' })).toBe(true);
    });

    describe('waitSecs', () => {
        it('waits the default 30 seconds for an unfinished build', async () => {
            getMock
                .mockResolvedValueOnce(mockBuild({ status: 'RUNNING', finishedAt: undefined }))
                .mockResolvedValueOnce(mockBuild());

            const { structuredContent } = await callTool({ buildId: 'build-1' });

            expect(getMock).toHaveBeenCalledTimes(2);
            expect(getMock).toHaveBeenLastCalledWith({ waitForFinish: 30 });
            expect(structuredContent).toMatchObject({ build: { status: 'SUCCEEDED' } });
        });

        it('forwards an explicit waitSecs to the wait', async () => {
            getMock
                .mockResolvedValueOnce(mockBuild({ status: 'RUNNING', finishedAt: undefined }))
                .mockResolvedValueOnce(mockBuild());

            await callTool({ buildId: 'build-1', waitSecs: 45 });

            expect(getMock).toHaveBeenLastCalledWith({ waitForFinish: 45 });
        });

        it('returns the current status without waiting when waitSecs is 0', async () => {
            getMock.mockResolvedValue(mockBuild({ status: 'RUNNING', finishedAt: undefined }));

            const { structuredContent } = await callTool({ buildId: 'build-1', waitSecs: 0 });

            expect(getMock).toHaveBeenCalledTimes(1);
            expect(structuredContent).toMatchObject({ build: { status: 'RUNNING' } });
        });

        it('reports progress while waiting, like get-actor-run', async () => {
            getMock
                .mockResolvedValueOnce(mockBuild({ status: 'RUNNING', finishedAt: undefined }))
                .mockResolvedValueOnce(mockBuild());
            const progressTracker = { updateProgress: vi.fn(), startActorBuildUpdates: vi.fn(), stop: vi.fn() };

            await (getActorBuild as HelperTool).call({
                ...stubToolCallContext({ buildId: 'build-1' }, stubClient),
                progressTracker: progressTracker as unknown as InternalToolArgs['progressTracker'],
            });

            expect(progressTracker.updateProgress).toHaveBeenNthCalledWith(1, 'Build 0.1.12 of Actor actor-1: RUNNING');
            expect(progressTracker.startActorBuildUpdates).toHaveBeenCalledWith(
                'build-1',
                stubClient,
                'Build 0.1.12 of Actor actor-1',
                expect.objectContaining({ status: 'RUNNING' }),
            );
            expect(progressTracker.updateProgress).toHaveBeenLastCalledWith('Build 0.1.12 of Actor actor-1: SUCCEEDED');
            expect(progressTracker.stop).toHaveBeenCalledTimes(1);
        });

        it('rejects waitSecs above 45 via ajv validation', () => {
            const tool = getActorBuild as HelperTool;
            expect(tool.ajvValidate({ buildId: 'build-1', waitSecs: 46 })).toBe(false);
            expect(tool.ajvValidate({ buildId: 'build-1', waitSecs: 45 })).toBe(true);
        });

        it('keeps only buildId required in the input schema', () => {
            expect(getActorBuild.inputSchema.required).toEqual(['buildId']);
        });

        it('returns the empty aborted response when the request signal is already aborted', async () => {
            getMock.mockResolvedValue(mockBuild());
            const controller = new AbortController();
            controller.abort();

            const result = await (getActorBuild as HelperTool).call({
                ...stubToolCallContext({ buildId: 'build-1' }, stubClient),
                signal: controller.signal,
            });

            // Per MCP spec a cancelled request gets no response body, even though the build resolved.
            expect(result).toEqual(respondAborted());
        });

        it('returns the empty aborted response when the request is cancelled during the wait', async () => {
            const controller = new AbortController();
            getMock
                .mockResolvedValueOnce(mockBuild({ status: 'RUNNING', finishedAt: undefined }))
                .mockImplementationOnce(() => {
                    queueMicrotask(() => controller.abort()); // After the wait starts, not before it.
                    return new Promise(() => {});
                });

            const result = await (getActorBuild as HelperTool).call({
                ...stubToolCallContext({ buildId: 'build-1' }, stubClient),
                signal: controller.signal,
            });

            expect(result).toEqual(respondAborted());
        });
    });

    describe('nextStep', () => {
        it('points a SUCCEEDED build at call-actor when that tool is loaded', async () => {
            getMock.mockResolvedValue(mockBuild());

            const { content } = await callTool({ buildId: 'build-1' }, [HELPER_TOOLS.ACTOR_CALL]);

            expect(content[1].text).toBe(
                `Build 0.1.12 of Actor actor-1 is SUCCEEDED.\nRun the Actor with ${HELPER_TOOLS.ACTOR_CALL} and set callOptions.build to 0.1.12.`,
            );
        });

        it('names no tool for a SUCCEEDED build when call-actor is not loaded', async () => {
            getMock.mockResolvedValue(mockBuild());

            const { content } = await callTool({ buildId: 'build-1' }, [HELPER_TOOLS.ACTOR_BUILD_GET]);

            expect(content[1].text).toBe(
                'Build 0.1.12 of Actor actor-1 is SUCCEEDED.\nThe Actor is ready to run with build 0.1.12.',
            );
            expect(content[1].text).not.toContain(HELPER_TOOLS.ACTOR_CALL);
        });

        it.each(['FAILED', 'TIMED-OUT', 'ABORTED'])(
            'points a %s build at get-actor-build-log when that tool is loaded',
            async (status) => {
                getMock.mockResolvedValue(mockBuild({ status }));

                const { content } = await callTool({ buildId: 'build-1' }, [HELPER_TOOLS.ACTOR_BUILD_LOG]);

                expect(content[1].text).toBe(
                    `Build 0.1.12 of Actor actor-1 is ${status}.\nRead the build log with ${HELPER_TOOLS.ACTOR_BUILD_LOG} using buildId build-1; pass lines 0 for the whole log, up to its last ${MAX_INLINE_BYTES} bytes.`,
                );
            },
        );

        it.each(['FAILED', 'TIMED-OUT', 'ABORTED'])(
            'names no tool for a %s build when get-actor-build-log is not loaded',
            async (status) => {
                getMock.mockResolvedValue(mockBuild({ status }));

                const { content } = await callTool({ buildId: 'build-1' }, [HELPER_TOOLS.ACTOR_BUILD_GET]);

                expect(content[1].text).toBe(
                    `Build 0.1.12 of Actor actor-1 is ${status}.\nRead the build log for the error, fix the source, and build again.`,
                );
                expect(content[1].text).not.toContain(HELPER_TOOLS.ACTOR_BUILD_LOG);
            },
        );

        it('asks to keep waiting while the build is not terminal', async () => {
            getMock.mockResolvedValue(mockBuild({ status: 'RUNNING', finishedAt: undefined }));

            const { content } = await callTool({ buildId: 'build-1' });

            expect(content[1].text).toBe(
                'Build 0.1.12 of Actor actor-1 is RUNNING.\nCall this tool again with waitSecs 45 to keep waiting.',
            );
        });
    });
});
