import type { ActorRun } from 'apify-client';
import { ApifyApiError } from 'apify-client';
import type { AxiosResponse } from 'axios';
import { describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import {
    APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED,
    FAILURE_CATEGORY,
    HELPER_TOOLS,
    TOOL_STATUS,
} from '../../src/const.js';
import { ACTOR_TIP_CAVEAT } from '../../src/tools/actor_tool_naming.js';
import { actorExecutor } from '../../src/tools/actors/actor_executor.js';
import type { RunResponse } from '../../src/tools/actors/actor_run_response.js';
import { CALL_ACTOR_WAIT_SECS_DEFAULT, WAIT_SECS_MAX } from '../../src/tools/actors/actor_run_response.js';
import { buildEnrichedDirectActorOutputSchema } from '../../src/tools/structured_output_schemas.js';
import type { ActorExecutionParams } from '../../src/types.js';
import { buildMemoryLimitText } from '../../src/utils/apify_errors.js';
import { expectSchemaConformingStructuredContent, mockApifyClient, textOf } from './helpers/tool_context.js';

/**
 * The executor's three migration-specific responsibilities:
 *  - strip MCP-only `waitSecs` from the input before `actor.start()` (Actor must not see it);
 *  - forward `waitSecs` to `fetchActorRunData` when the LLM opts in;
 *  - default `waitSecs` to 30 when the LLM omits it (same contract as `call-actor`).
 *
 * The downstream `fetchActorRunData` layer is covered exhaustively in
 * `tools.get_actor_run.response.test.ts`; here we only assert what the executor itself does.
 */

const ACTOR_FULL_NAME = 'apify/test-actor';

type Spies = {
    startInput?: unknown;
    startOptions?: unknown;
    waitForFinishOpts?: unknown;
};

function mockRunningRun(): ActorRun {
    return {
        id: 'run-1',
        actId: 'actor-id-1',
        status: 'RUNNING',
        startedAt: new Date('2026-05-01T10:00:00.000Z'),
        defaultDatasetId: 'dataset-xyz',
        defaultKeyValueStoreId: 'kv-xyz',
    } as unknown as ActorRun;
}

function mockSucceededRun(): ActorRun {
    return {
        id: 'run-1',
        actId: 'actor-id-1',
        status: 'SUCCEEDED',
        startedAt: new Date('2026-05-01T10:00:00.000Z'),
        finishedAt: new Date('2026-05-01T10:00:22.000Z'),
        defaultDatasetId: 'dataset-xyz',
        defaultKeyValueStoreId: 'kv-xyz',
        stats: { runTimeSecs: 22 },
    } as unknown as ActorRun;
}

/**
 * The initial `run.get()` returns a non-terminal run so `fetchActorRunData` exercises the
 * `waitForFinish` path (otherwise it short-circuits and we can't observe the forwarded
 * `waitSecs`). After `waitForFinish` is called the stub flips state to SUCCEEDED so the
 * follow-up `run.get()` re-fetch inside `waitForRunWithProgress` lands on the terminal run.
 * `dataset.itemCount > 0` keeps the SUCCEEDED lag-probe from firing.
 */
function buildStub(): { client: ActorExecutionParams['apifyClient']; spies: Spies } {
    const spies: Spies = {};
    const startedRun = mockRunningRun();
    const finishedRun = mockSucceededRun();
    let currentRun: ActorRun = startedRun;
    const client = mockApifyClient({
        actor: (_id: string) => ({
            start: async (input: unknown, options?: unknown) => {
                spies.startInput = input;
                spies.startOptions = options;
                return startedRun;
            },
            get: async () => ({ id: 'actor-id-1', username: 'apify', name: 'test-actor' }),
        }),
        run: (_id: string) => ({
            get: async () => currentRun,
            waitForFinish: async (opts: unknown) => {
                spies.waitForFinishOpts = opts;
                currentRun = finishedRun;
                return finishedRun;
            },
            abort: async () => undefined,
        }),
        dataset: (_id: string) => ({
            get: async () => ({
                id: 'dataset-xyz',
                itemCount: 5,
                fields: ['url'],
            }),
            listItems: async () => ({ items: [], total: 5 }),
        }),
        keyValueStore: (_id: string) => ({
            listKeys: async () => ({ items: [], count: 0, isTruncated: false }),
        }),
    });
    return { client, spies };
}

function buildParams(
    input: Record<string, unknown>,
    overrides: Partial<ActorExecutionParams> = {},
): { params: ActorExecutionParams; spies: Spies } {
    const { client, spies } = buildStub();
    return {
        spies,
        params: {
            actorFullName: ACTOR_FULL_NAME,
            input,
            apifyClient: client,
            mcpSessionId: 'test-session',
            ...overrides,
        },
    };
}

describe('actorExecutor', () => {
    describe('waitSecs handling', () => {
        it('strips waitSecs from the input passed to actor.start()', async () => {
            const { params, spies } = buildParams({ query: 'foo', waitSecs: 5 });

            await actorExecutor.executeActorTool(params);

            expect(spies.startInput).toEqual({ query: 'foo' });
            expect((spies.startInput as Record<string, unknown>)?.waitSecs).toBeUndefined();
        });

        it('forwards waitSecs to waitForFinish when the LLM opts in', async () => {
            const { params, spies } = buildParams({ query: 'foo', waitSecs: 5 });

            await actorExecutor.executeActorTool(params);

            expect(spies.waitForFinishOpts).toEqual({ waitSecs: 5 });
        });

        it('defaults waitSecs to 30 when the LLM omits it', async () => {
            const { params, spies } = buildParams({ query: 'foo' });

            await actorExecutor.executeActorTool(params);

            expect(spies.waitForFinishOpts).toEqual({ waitSecs: 30 });
            expect(spies.startInput).toEqual({ query: 'foo' });
        });

        // A schema that is costly to compile skips AJV, so the executor is the only check of waitSecs.
        it.each([WAIT_SECS_MAX + 1, -5, 1.5, 'soon', '', null])(
            'falls back to the default wait when waitSecs is %j',
            async (waitSecs) => {
                const { params, spies } = buildParams({ query: 'foo', waitSecs });

                await actorExecutor.executeActorTool(params);

                expect(spies.waitForFinishOpts).toEqual({ waitSecs: CALL_ACTOR_WAIT_SECS_DEFAULT });
            },
        );

        it('reads a numeric string waitSecs as a number, as AJV does on a validated schema', async () => {
            const { params, spies } = buildParams({ query: 'foo', waitSecs: '10' });

            await actorExecutor.executeActorTool(params);

            expect(spies.waitForFinishOpts).toEqual({ waitSecs: 10 });
        });

        it('ignores waitSecs in task mode and waits until terminal', async () => {
            const { params, spies } = buildParams({ query: 'foo', waitSecs: 5 }, { taskMode: true });

            await actorExecutor.executeActorTool(params);

            expect(spies.waitForFinishOpts).toEqual({ waitSecs: undefined });
            expect(spies.startInput).toEqual({ query: 'foo' });
        });
    });

    describe('direct Actor defaults', () => {
        it.each([
            [{}, true],
            [{ respectRobotsTxtFile: false }, false],
            [{ respectRobotsTxtFile: true }, true],
        ])('prepares WCC input %j with robots.txt %s', async (input, expected) => {
            const { params, spies } = buildParams(
                { url: 'https://example.com', ...input },
                { actorFullName: 'apify/website-content-crawler' },
            );
            await actorExecutor.executeActorTool(params);
            expect(spies.startInput).toEqual({ url: 'https://example.com', respectRobotsTxtFile: expected });
        });

        it('starts the run without run options, so the platform picks the memory', async () => {
            const { params, spies } = buildParams({ query: 'foo' });
            await actorExecutor.executeActorTool(params);
            expect(spies.startOptions).toBeUndefined();
        });
    });

    describe('platform input-validation error', () => {
        function invalidInputError(message: string): ApifyApiError {
            return new ApifyApiError(
                { data: { error: { type: 'invalid-input', message } }, status: 400 } as AxiosResponse,
                1,
            );
        }

        it('returns the platform message instead of throwing, on a confirmed invalid-input error (no schema — already in tools/list)', async () => {
            const { params } = buildParams({ query: 'foo' }, { actorId: 'actor-1' });
            params.apifyClient = mockApifyClient({
                ...params.apifyClient,
                actor: () => ({
                    start: vi.fn().mockRejectedValue(invalidInputError('query: must be a non-empty string')),
                }),
            });

            const result = await actorExecutor.executeActorTool(params);

            const text = (result?.content ?? []).map(textOf).join('\n');
            expect(text).toContain('query: must be a non-empty string');
            expect(text).toContain('Please ensure the input is correct');
            expect(text).not.toContain('Input schema');
        });

        it('rethrows any other actor.start() error unchanged', async () => {
            const { params } = buildParams({ query: 'foo' });
            params.apifyClient = mockApifyClient({
                ...params.apifyClient,
                actor: () => ({ start: vi.fn().mockRejectedValue(new Error('socket hang up')) }),
            });

            await expect(actorExecutor.executeActorTool(params)).rejects.toThrow('socket hang up');
        });
    });

    describe('a run that would go over the account memory limit', () => {
        it('returns the memory-limit text and telemetry instead of the bare 402', async () => {
            const platformMessage = 'By launching this job you will exceed the memory limit of 8192MB';
            const error = new ApifyApiError(
                {
                    data: { error: { type: APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED, message: platformMessage } },
                    status: 402,
                } as AxiosResponse,
                1,
            );
            const { params } = buildParams({ query: 'foo' }, { actorId: 'actor-1' });
            params.apifyClient = mockApifyClient({
                ...params.apifyClient,
                actor: () => ({ start: vi.fn().mockRejectedValue(error) }),
            });

            const result = await actorExecutor.executeActorTool(params);

            const text = (result?.content ?? []).map(textOf).join('\n');
            expect(text).toContain(platformMessage);
            expect(text).toContain(buildMemoryLimitText());
            // call-actor skips the direct tool's input safeguards, so the text does not point there.
            expect(text).not.toContain(HELPER_TOOLS.ACTOR_CALL);
            expect(result).toMatchObject({
                isError: true,
                toolTelemetry: {
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                    failureHttpStatus: 402,
                    failureDetail: APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED,
                    actorId: 'actor-1',
                },
            });
        });
    });

    describe('success path', () => {
        it('returns the canonical RunResponse shape (no inline items, dataset id under storages)', async () => {
            const { params } = buildParams({ query: 'foo' });

            const result = await actorExecutor.executeActorTool(params);

            const { structuredContent } = result as { structuredContent?: Record<string, unknown> };
            expect(structuredContent).toBeDefined();
            expect(structuredContent?.runId).toBe('run-1');
            expect(structuredContent?.status).toBe('SUCCEEDED');
            expect(structuredContent?.summary).toBeDefined();
            expect(structuredContent?.nextStep).toBeDefined();
            const storages = structuredContent?.storages as { datasets?: { default?: { id?: string } } } | undefined;
            expect(storages?.datasets?.default?.id).toBe('dataset-xyz');
            // No legacy fields from the pre-migration shape.
            expect((structuredContent as Record<string, unknown>).items).toBeUndefined();
            expect((structuredContent as Record<string, unknown>).datasetId).toBeUndefined();
            expect((structuredContent as Record<string, unknown>).instructions).toBeUndefined();
        });
    });

    describe('a tool that advertises the dataset fields its Actor declares', () => {
        // `type` is declared as a number: an `itemsSchema` copy in the result would carry `type: 'object'` and fail.
        it('returns a result without itemsSchema that fits the advertised output schema', async () => {
            const outputSchema = buildEnrichedDirectActorOutputSchema({ type: { type: 'number' } });
            const { params } = buildParams({ query: 'foo' });

            const result = await actorExecutor.executeActorTool(params);

            expectSchemaConformingStructuredContent(result, outputSchema);
            const { structuredContent } = result as unknown as { structuredContent: RunResponse };
            expect(structuredContent.storages.datasets?.default).not.toHaveProperty('itemsSchema');
        });
    });

    describe('tip caveat', () => {
        it('adds the caveat when canRunTipActor rejects the recommended Actor', async () => {
            const { params } = buildParams(
                { query: 'foo' },
                { actorFullName: 'apify/rag-web-browser', canRunTipActor: () => false },
            );
            params.apifyClient = mockApifyClient({
                ...params.apifyClient,
                keyValueStore: () => ({
                    listKeys: async () => ({ items: [{ key: 'TIP' }], count: 1, isTruncated: false }),
                    getRecord: async () => ({
                        key: 'TIP',
                        value: { message: 'Use a different Actor.', recommendedActorId: 'a6Sqhlnt4touIHTub' },
                    }),
                }),
            });

            const result = await actorExecutor.executeActorTool(params);

            const { structuredContent } = result as { structuredContent?: RunResponse };
            expect(structuredContent?.tip?.caveat).toBe(ACTOR_TIP_CAVEAT);
        });
    });

    describe('aborts', () => {
        it('returns null and skips actor.start() when the signal is already aborted', async () => {
            const controller = new AbortController();
            controller.abort();
            const { params, spies } = buildParams({ query: 'foo' }, { abortSignal: controller.signal });

            const result = await actorExecutor.executeActorTool(params);

            expect(result).toBeNull();
            expect(spies.startInput).toBeUndefined();
        });

        // Each moment reaches a different abort log in the executor.
        it.each<[string, (abort: () => void) => Record<string, unknown>]>([
            ['before the run starts', (abort) => (abort(), {})],
            [
                'while the run starts',
                (abort) => ({
                    actor: () => ({
                        start: async () => {
                            abort();
                            return mockRunningRun();
                        },
                    }),
                }),
            ],
            [
                'while waiting for the run',
                (abort) => ({
                    run: () => ({
                        get: async () => mockRunningRun(),
                        waitForFinish: async () => {
                            abort();
                            return mockSucceededRun();
                        },
                        abort: async () => undefined,
                    }),
                }),
            ],
        ])('keeps the Actor input out of the abort log when aborted %s', async (_, buildClientOverrides) => {
            const infoSpy = vi.spyOn(log, 'info').mockImplementation(() => undefined);
            const controller = new AbortController();
            const { params } = buildParams({ password: 'synthetic-secret-4f2a' }, { abortSignal: controller.signal });
            params.apifyClient = mockApifyClient({
                ...params.apifyClient,
                ...buildClientOverrides(() => controller.abort()),
            });

            const result = await actorExecutor.executeActorTool(params);
            const loggedCalls = JSON.stringify(infoSpy.mock.calls);
            infoSpy.mockRestore();

            expect(result).toBeNull();
            expect(loggedCalls).not.toBe('[]');
            expect(loggedCalls).not.toContain('synthetic-secret-4f2a');
        });
    });
});
