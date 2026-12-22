import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS, MAX_INLINE_BYTES } from '../../src/const.js';
import { WAIT_SECS_MAX } from '../../src/tools/actors/actor_run_response.js';
import { buildActor } from '../../src/tools/builds/build_actor.js';
import { BUILD_WAIT_SECS_DEFAULT } from '../../src/tools/builds/build_helpers.js';
import { buildActorToolOutputSchema } from '../../src/tools/structured_output_schemas.js';
import type { HelperTool, InternalToolArgs } from '../../src/types.js';
import { VERBATIM_LINKS_NUDGE } from '../../src/utils/console_link.js';
import { respondAborted } from '../../src/utils/mcp.js';
import { getUserInfoCached } from '../../src/utils/userid_cache.js';
import {
    expectSchemaConformingStructuredContent,
    expectSoftFailInvalidInput,
    mockApifyClient,
    mockUserInfo,
    stubToolCallContext,
    type TextToolResult,
} from './helpers/tool_context.js';

vi.mock('../../src/utils/userid_cache.js', () => ({
    getUserInfoCached: vi.fn(),
}));

const getMock = vi.fn();
const buildMock = vi.fn();
const actorMock = vi.fn(() => ({ get: getMock, build: buildMock }));
const buildGetMock = vi.fn();
const buildAbortMock = vi.fn();
const buildClientMock = vi.fn(() => ({ get: buildGetMock, abort: buildAbortMock }));
const stubClient = mockApifyClient({ actor: actorMock, build: buildClientMock });

/** An Actor API document; `versions` carries the internal fields the tool must ignore. */
function mockActor(versionNumbers: string[] = ['0.1']) {
    return {
        id: 'actor-1',
        userId: 'user-secret',
        name: 'my-actor',
        username: 'john',
        versions: versionNumbers.map((versionNumber) => ({
            versionNumber,
            sourceType: 'SOURCE_FILES',
            buildTag: 'latest',
        })),
    };
}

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
    return (await (buildActor as HelperTool).call(context)) as TextToolResult;
};

/** Calls the tool expecting a soft-fail result and returns its first text block plus the raw result. */
const callToolExpectingUserError = async (args: Record<string, unknown>) => {
    const result = await (buildActor as HelperTool).call(stubToolCallContext(args, stubClient));
    expectSoftFailInvalidInput(result);
    const { content, structuredContent } = result as TextToolResult & { structuredContent?: unknown };
    return { text: content[0].text, structuredContent };
};

describe('build-actor', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getMock.mockResolvedValue(mockActor());
        // The start call returns the build as created; the wait call returns it finished.
        buildMock.mockResolvedValue(mockBuild({ status: 'RUNNING', finishedAt: undefined }));
        buildGetMock.mockResolvedValue(mockBuild());
        buildAbortMock.mockResolvedValue(undefined);
    });

    it('has the expected tool name', () => {
        expect(buildActor.name).toBe(HELPER_TOOLS.ACTOR_BUILD);
    });

    it('builds the only version when versionNumber is omitted and returns the allowlisted build fields', async () => {
        const { content, structuredContent } = await callTool({ actor: 'john/my-actor' });

        expect(actorMock).toHaveBeenCalledWith('john/my-actor');
        // The build call uses the resolved Actor ID, not the user-supplied selector.
        expect(actorMock).toHaveBeenCalledWith('actor-1');
        expect(buildMock).toHaveBeenCalledWith('0.1', { useCache: true });
        expect(buildClientMock).toHaveBeenCalledWith('build-1');
        expect(buildGetMock).toHaveBeenCalledWith({ waitForFinish: BUILD_WAIT_SECS_DEFAULT });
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
        expect(JSON.parse(content[0].text)).toEqual(structuredContent);
        // content: [0] data, [1] summary/nextStep; no Console link for an API token session.
        expect(content).toHaveLength(2);
        expect(content[1].text).toContain('Started build 0.1.12 of Actor actor-1 (version 0.1); status SUCCEEDED.');
    });

    it('builds the requested version when it exists', async () => {
        getMock.mockResolvedValue(mockActor(['0.1', '0.2']));

        const { content } = await callTool({ actor: 'actor-1', versionNumber: '0.2' });

        expect(buildMock).toHaveBeenCalledWith('0.2', expect.anything());
        expect(content[1].text).toContain('(version 0.2)');
    });

    it('forwards tag, useCache and waitSecs to the build call', async () => {
        await callTool({ actor: 'actor-1', tag: 'beta', useCache: false, waitSecs: 10 });

        expect(buildMock).toHaveBeenCalledWith('0.1', { tag: 'beta', useCache: false });
        expect(buildGetMock).toHaveBeenCalledWith({ waitForFinish: 10 });
    });

    it('adds the build Console link for Console UI token sessions', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());

        const result = (await (buildActor as HelperTool).call({
            ...stubToolCallContext({ actor: 'actor-1' }, stubClient),
            apifyToken: 'apify_ui_test',
        })) as TextToolResult;
        const { content, structuredContent } = result;

        const consoleUrl = 'https://console.apify.com/actors/actor-1/builds/0.1.12';
        expect((structuredContent as { build: { apifyConsoleUrl?: string } }).build.apifyConsoleUrl).toBe(consoleUrl);
        expect(content).toHaveLength(3);
        expect(content[2].text).toBe(`Apify Console: ${consoleUrl}\n${VERBATIM_LINKS_NUDGE}`);
        expectSchemaConformingStructuredContent(result, buildActorToolOutputSchema);
    });

    it('emits structuredContent that validates against the outputSchema', async () => {
        buildGetMock.mockResolvedValue(mockBuild({ status: 'RUNNING', finishedAt: undefined }));

        const result = await callTool({ actor: 'actor-1' });

        expect((buildActor as HelperTool).outputSchema).toBe(buildActorToolOutputSchema);
        expectSchemaConformingStructuredContent(result, buildActorToolOutputSchema);
    });

    describe('Actor lookup', () => {
        it('looks up a bare name once, as the name of one of your own Actors', async () => {
            await callTool({ actor: 'my-actor' });

            // The second call starts the build by the resolved Actor ID.
            expect(actorMock.mock.calls).toEqual([['~my-actor'], ['actor-1']]);
            expect(buildMock).toHaveBeenCalledWith('0.1', { useCache: true });
        });

        it('looks up a bare value shaped like an ID as a name when no Actor has that ID', async () => {
            getMock.mockResolvedValueOnce(undefined).mockResolvedValueOnce(mockActor());

            await callTool({ actor: 'myscraperversion2' });

            expect(actorMock.mock.calls).toEqual([['myscraperversion2'], ['~myscraperversion2'], ['actor-1']]);
            expect(buildMock).toHaveBeenCalledTimes(1);
        });

        it.each(['qGXMy0NAkWsIIb9LZ', 'john/my-actor', 'john~my-actor'])(
            'looks up %s once, as given',
            async (actor) => {
                await callTool({ actor });

                expect(actorMock.mock.calls).toEqual([[actor], ['actor-1']]);
            },
        );

        it.each([
            ['a bare name', 'missing', ['~missing']],
            ['a bare value shaped like an ID', 'myscraperversion2', ['myscraperversion2', '~myscraperversion2']],
            ['a full name', 'john/missing', ['john/missing']],
            ['a full name with a tilde', 'john~missing', ['john~missing']],
        ])('returns a not-found error for %s that matches no Actor', async (_, actor, lookups) => {
            getMock.mockResolvedValue(undefined);

            const { text, structuredContent } = await callToolExpectingUserError({ actor });

            expect(actorMock.mock.calls).toEqual(lookups.map((lookup) => [lookup]));
            expect(text).toBe(
                `Actor '${actor}' not found. The actor argument takes an ID, a name (resolved against your own Actors), or a full name as username/name.`,
            );
            expect(structuredContent).toBeUndefined();
            expect(buildMock).not.toHaveBeenCalled();
        });

        it.each([
            ['a run', 'john/my-actor/runs/last', { id: 'run-1', actId: 'actor-1', status: 'SUCCEEDED' }],
            // Has a name but no username.
            ['an env var', 'john/my-actor/versions/0.1/env-vars/API_KEY', { name: 'API_KEY', value: 'secret-value' }],
            // Has a username but no name, as a run's default storage does.
            ["a run's key-value store", 'john/my-actor/runs/last/key-value-store', { id: 'kvs-1', username: 'john' }],
        ])('reports %s, reached by extra path segments, as a missing Actor', async (_, actor, document) => {
            getMock.mockResolvedValue(document);

            const { text, structuredContent } = await callToolExpectingUserError({ actor });

            expect(text).toBe(
                `Actor '${actor}' not found. The actor argument takes an ID, a name (resolved against your own Actors), or a full name as username/name.`,
            );
            expect(structuredContent).toBeUndefined();
            expect(buildMock).not.toHaveBeenCalled();
        });
    });

    it('returns an error when the Actor has no versions', async () => {
        getMock.mockResolvedValue(mockActor([]));

        const { text } = await callToolExpectingUserError({ actor: 'actor-1' });

        expect(text).toBe("Actor 'actor-1' has no versions to build.");
        expect(buildMock).not.toHaveBeenCalled();
    });

    it('asks for versionNumber when the Actor has several versions', async () => {
        getMock.mockResolvedValue(mockActor(['0.1', '0.2']));

        const { text } = await callToolExpectingUserError({ actor: 'actor-1' });

        expect(text).toBe('Specify versionNumber; this Actor has versions: 0.1, 0.2.');
        expect(buildMock).not.toHaveBeenCalled();
    });

    it('lists the available versions when the requested one does not exist', async () => {
        getMock.mockResolvedValue(mockActor(['0.1', '0.2']));

        const { text } = await callToolExpectingUserError({ actor: 'actor-1', versionNumber: '1.0' });

        expect(text).toBe("Actor 'actor-1' has no version 1.0; available versions: 0.1, 0.2.");
        expect(buildMock).not.toHaveBeenCalled();
    });

    // A build number or tag is not a version; the lookup against the Actor's versions soft-fails it
    // instead of a regex, because the repo's AJV drops `pattern` (see `src/utils/ajv.ts`).
    it.each(['0.1.5', 'latest'])(
        'soft-fails versionNumber %s because it is not a MAJOR.MINOR version',
        async (versionNumber) => {
            const { text } = await callToolExpectingUserError({ actor: 'actor-1', versionNumber });

            expect(text).toBe(`Actor 'actor-1' has no version ${versionNumber}; available versions: 0.1.`);
            expect(buildMock).not.toHaveBeenCalled();
        },
    );

    it('rejects waitSecs above the cap and an empty actor via ajv validation', () => {
        const tool = buildActor as HelperTool;
        expect(tool.ajvValidate({ actor: 'actor-1', waitSecs: WAIT_SECS_MAX + 1 })).toBe(false);
        expect(tool.ajvValidate({ actor: '' })).toBe(false);
        expect(tool.ajvValidate({ actor: 'actor-1' })).toBe(true);
    });

    it('marks useCache and waitSecs optional in the input schema because they have defaults', () => {
        expect((buildActor as HelperTool).inputSchema.required).toEqual(['actor']);
    });

    it('returns the empty aborted response when the request signal is already aborted', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());
        const controller = new AbortController();
        controller.abort();

        const result = await (buildActor as HelperTool).call({
            ...stubToolCallContext({ actor: 'actor-1' }, stubClient),
            apifyToken: 'apify_ui_test',
            signal: controller.signal,
        });

        // Per MCP spec a cancelled request gets no response body, even though the build resolved.
        expect(result).toEqual(respondAborted());
        // The build was started by then, so it is aborted rather than left running for nobody.
        expect(buildClientMock).toHaveBeenCalledWith('build-1');
        expect(buildAbortMock).toHaveBeenCalledTimes(1);
        expect(buildGetMock).not.toHaveBeenCalled();
        // Nothing after the build call runs: no Console-link lookup for what would otherwise be a UI token session.
        expect(getUserInfoCached).not.toHaveBeenCalled();
    });

    it('aborts the build it started when the request is cancelled mid-wait', async () => {
        const controller = new AbortController();
        buildGetMock.mockImplementation(() => {
            controller.abort();
            return new Promise(() => {});
        });

        const result = await (buildActor as HelperTool).call({
            ...stubToolCallContext({ actor: 'actor-1' }, stubClient),
            signal: controller.signal,
        });

        expect(result).toEqual(respondAborted());
        expect(buildAbortMock).toHaveBeenCalledTimes(1);
    });

    it('keeps the cancellation result when aborting the build fails', async () => {
        const controller = new AbortController();
        controller.abort();
        buildAbortMock.mockRejectedValue(new Error('boom'));

        const result = await (buildActor as HelperTool).call({
            ...stubToolCallContext({ actor: 'actor-1' }, stubClient),
            signal: controller.signal,
        });

        expect(result).toEqual(respondAborted());
    });

    it('reports progress while waiting, like call-actor', async () => {
        const progressTracker = { updateProgress: vi.fn(), startActorBuildUpdates: vi.fn(), stop: vi.fn() };

        await (buildActor as HelperTool).call({
            ...stubToolCallContext({ actor: 'actor-1' }, stubClient),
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

    it('returns the started build without waiting when waitSecs is 0', async () => {
        const { structuredContent } = await callTool({ actor: 'actor-1', waitSecs: 0 });

        expect(buildGetMock).not.toHaveBeenCalled();
        expect(structuredContent).toMatchObject({ build: { id: 'build-1', status: 'RUNNING' } });
    });

    describe('description', () => {
        it('names get-actor-build only when that tool is in the session', () => {
            const tool = buildActor as HelperTool;
            expect(tool.description).toContain(HELPER_TOOLS.ACTOR_BUILD_GET);
            expect(tool.buildDescription?.({ hasTool: () => false })).not.toContain(HELPER_TOOLS.ACTOR_BUILD_GET);
        });
    });

    describe('nextStep', () => {
        const summary = 'Started build 0.1.12 of Actor actor-1 (version 0.1); status';

        it('points a SUCCEEDED build at call-actor with the build number when that tool is loaded', async () => {
            const { content } = await callTool({ actor: 'actor-1' }, [HELPER_TOOLS.ACTOR_CALL]);

            expect(content[1].text).toBe(
                `${summary} SUCCEEDED.\nRun the Actor with ${HELPER_TOOLS.ACTOR_CALL} and set callOptions.build to 0.1.12.`,
            );
        });

        // The shared helper names the build number, not the tag; call-actor accepts either as callOptions.build.
        it('names the build number, not the tag, for a SUCCEEDED build that was tagged', async () => {
            const { content } = await callTool({ actor: 'actor-1', tag: 'latest' }, [HELPER_TOOLS.ACTOR_CALL]);

            expect(content[1].text).toBe(
                `${summary} SUCCEEDED.\nRun the Actor with ${HELPER_TOOLS.ACTOR_CALL} and set callOptions.build to 0.1.12.`,
            );
            expect(content[1].text).not.toContain('latest');
        });

        it('names no tool for a SUCCEEDED build when call-actor is not loaded', async () => {
            const { content } = await callTool({ actor: 'actor-1' }, [HELPER_TOOLS.ACTOR_BUILD]);

            expect(content[1].text).toBe(`${summary} SUCCEEDED.\nThe Actor is ready to run with build 0.1.12.`);
            expect(content[1].text).not.toContain(HELPER_TOOLS.ACTOR_CALL);
        });

        it.each(['FAILED', 'TIMED-OUT', 'ABORTED'])(
            'points a %s build at get-actor-build-log when that tool is loaded',
            async (status) => {
                buildGetMock.mockResolvedValue(mockBuild({ status }));

                const { content } = await callTool({ actor: 'actor-1' }, [HELPER_TOOLS.ACTOR_BUILD_LOG]);

                expect(content[1].text).toBe(
                    `${summary} ${status}.\nRead the build log with ${HELPER_TOOLS.ACTOR_BUILD_LOG} using buildId build-1; pass lines 0 for the whole log, up to its last ${MAX_INLINE_BYTES} bytes.`,
                );
            },
        );

        it.each(['FAILED', 'TIMED-OUT', 'ABORTED'])(
            'names no tool for a %s build when get-actor-build-log is not loaded',
            async (status) => {
                buildGetMock.mockResolvedValue(mockBuild({ status }));

                // get-actor-build is loaded but is not the log tool; the hint must not fall back to it.
                const { content } = await callTool({ actor: 'actor-1' }, [
                    HELPER_TOOLS.ACTOR_BUILD,
                    HELPER_TOOLS.ACTOR_BUILD_GET,
                ]);

                expect(content[1].text).toBe(
                    `${summary} ${status}.\nRead the build log for the error, fix the source, and build again.`,
                );
                expect(content[1].text).not.toContain(HELPER_TOOLS.ACTOR_BUILD_LOG);
                expect(content[1].text).not.toContain(HELPER_TOOLS.ACTOR_BUILD_GET);
            },
        );

        it('points a still-running build at get-actor-build when that tool is loaded', async () => {
            buildGetMock.mockResolvedValue(mockBuild({ status: 'RUNNING', finishedAt: undefined }));

            const { content } = await callTool({ actor: 'actor-1' }, [HELPER_TOOLS.ACTOR_BUILD_GET]);

            expect(content[1].text).toBe(
                `${summary} RUNNING.\nCheck progress with ${HELPER_TOOLS.ACTOR_BUILD_GET} using buildId build-1 (it waits up to ${WAIT_SECS_MAX} seconds per call).`,
            );
        });

        it('names no tool for a still-running build when get-actor-build is not loaded', async () => {
            buildGetMock.mockResolvedValue(mockBuild({ status: 'RUNNING', finishedAt: undefined }));

            const { content } = await callTool({ actor: 'actor-1' }, [HELPER_TOOLS.ACTOR_BUILD]);

            expect(content[1].text).toBe(
                `${summary} RUNNING.\nThe build is still running; check its status again in a few seconds.`,
            );
            expect(content[1].text).not.toContain(HELPER_TOOLS.ACTOR_BUILD_GET);
        });
    });
});
