import { beforeEach, describe, expect, it, vi } from 'vitest';

import { REQUEST_ORIGIN } from '../../src/apify_client.js';
import { actorExecutor } from '../../src/tools/actors/actor_executor.js';
import { callActor } from '../../src/tools/actors/call_actor.js';
import { shouldRestartWithApiOrigin } from '../../src/tools/actors/run_origin_fallback.js';
import { callActorTask } from '../../src/tools/tasks/call_actor_task.js';
import { callActorWidget } from '../../src/tools/widgets/call_actor_widget.js';
import type { HelperTool, ToolEntry } from '../../src/types.js';
import { ACTOR_TOOL_MODE, TOOL_TYPE } from '../../src/types.js';
import { getActorToolResolutionCached } from '../../src/utils/actor.js';
import { crashOn, FAKE_ACTOR_FULL_NAME, type FakeApi, withFakeApi } from './helpers/fake_api.js';
import { stubToolCallContext } from './helpers/tool_context.js';

/**
 * Every tool that starts a run starts an Actor remembered for the origin crash with the `API` origin, and
 * the tools that wait for the run start it again when it crashes. The fallback itself is covered in
 * `tools.run_origin_fallback.test.ts`; these tests only prove each tool is wired to it. The remembered
 * Actors are module state, so every test uses its own Actor ID.
 */
vi.mock('../../src/utils/actor.js', async () => ({
    ...(await vi.importActual<Record<string, unknown>>('../../src/utils/actor.js')),
    getActorToolResolutionCached: vi.fn(),
}));

vi.mock('../../src/tools/actors/actor_tools_factory.js', async () => ({
    ...(await vi.importActual<Record<string, unknown>>('../../src/tools/actors/actor_tools_factory.js')),
    getActorsAsTools: vi.fn(),
}));

const { getActorsAsTools } = await import('../../src/tools/actors/actor_tools_factory.js');

/** Makes `call-actor` and its widget variant resolve the fake API's Actor to `actorId`. */
function resolveActorTo(actorId: string): void {
    vi.mocked(getActorToolResolutionCached).mockResolvedValue({
        toolMode: ACTOR_TOOL_MODE.RUN,
        actorFullName: FAKE_ACTOR_FULL_NAME,
        interfaces: { input: true, mcp: false, server: false },
    });
    vi.mocked(getActorsAsTools).mockResolvedValue({
        tools: [
            {
                type: TOOL_TYPE.ACTOR,
                name: 'jdtpnjtp--amazon-reviews',
                actorId,
                actorFullName: FAKE_ACTOR_FULL_NAME,
                description: 'Amazon reviews',
                inputSchema: { type: 'object', properties: {}, additionalProperties: true },
                ajvValidate: () => true,
            } as unknown as ToolEntry,
        ],
        errors: [],
    });
}

/** Lets one run of the fake API's Actor crash on `MCP`, so the Actor is remembered, and forgets the start. */
async function crashOnce({ client, startOrigins }: FakeApi): Promise<void> {
    const run = await client.actor(FAKE_ACTOR_FULL_NAME).start();
    await shouldRestartWithApiOrigin({ client, run });
    startOrigins.length = 0;
}

beforeEach(() => {
    vi.mocked(getActorToolResolutionCached).mockReset();
    vi.mocked(getActorsAsTools).mockReset();
});

describe('a run that crashes on its origin is started again with the API origin', () => {
    it('by call-actor', async () => {
        resolveActorTo('actor-call-actor-crash');
        await withFakeApi({ actorId: 'actor-call-actor-crash', runFor: crashOn('MCP') }, async (api) => {
            const result = await (callActor as HelperTool).call(
                stubToolCallContext({ actor: FAKE_ACTOR_FULL_NAME, input: {}, waitSecs: 30 }, api.client),
            );

            expect(api.startOrigins).toEqual([REQUEST_ORIGIN.MCP, REQUEST_ORIGIN.API]);
            expect(result).toMatchObject({ structuredContent: { runId: 'run-2', status: 'SUCCEEDED' } });
        });
    });

    it('by a direct Actor tool', async () => {
        await withFakeApi({ actorId: 'actor-direct-crash', runFor: crashOn('MCP') }, async (api) => {
            const result = await actorExecutor.executeActorTool({
                actorFullName: FAKE_ACTOR_FULL_NAME,
                actorId: 'actor-direct-crash',
                input: { waitSecs: 30 },
                apifyClient: api.client,
                callOptions: {},
            });

            expect(api.startOrigins).toEqual([REQUEST_ORIGIN.MCP, REQUEST_ORIGIN.API]);
            expect(result).toMatchObject({ structuredContent: { runId: 'run-2', status: 'SUCCEEDED' } });
        });
    });

    it('by call-actor-task', async () => {
        await withFakeApi({ actorId: 'actor-task-crash', runFor: crashOn('MCP') }, async (api) => {
            const result = await (callActorTask as HelperTool).call(
                stubToolCallContext({ taskId: 'task-1', waitSecs: 30 }, api.client),
            );

            expect(api.startOrigins).toEqual([REQUEST_ORIGIN.MCP, REQUEST_ORIGIN.API]);
            expect(result).toMatchObject({ structuredContent: { runId: 'run-2', status: 'SUCCEEDED' } });
        });
    });
});

describe('a run of an Actor remembered for the origin crash starts with the API origin', () => {
    it('by call-actor', async () => {
        resolveActorTo('actor-call-actor-remembered');
        await withFakeApi({ actorId: 'actor-call-actor-remembered', runFor: crashOn('MCP') }, async (api) => {
            await crashOnce(api);

            await (callActor as HelperTool).call(
                stubToolCallContext({ actor: FAKE_ACTOR_FULL_NAME, input: {}, waitSecs: 0 }, api.client),
            );

            expect(api.startOrigins).toEqual([REQUEST_ORIGIN.API]);
        });
    });

    // The widget returns before the run ends, so it never sees a crash and relies on the remembered Actor.
    it('by call-actor-widget', async () => {
        resolveActorTo('actor-widget-remembered');
        await withFakeApi({ actorId: 'actor-widget-remembered', runFor: crashOn('MCP') }, async (api) => {
            await crashOnce(api);

            await (callActorWidget as HelperTool).call(
                stubToolCallContext({ actor: FAKE_ACTOR_FULL_NAME, input: {} }, api.client),
            );

            expect(api.startOrigins).toEqual([REQUEST_ORIGIN.API]);
        });
    });

    it('by a direct Actor tool', async () => {
        await withFakeApi({ actorId: 'actor-direct-remembered', runFor: crashOn('MCP') }, async (api) => {
            await crashOnce(api);

            await actorExecutor.executeActorTool({
                actorFullName: FAKE_ACTOR_FULL_NAME,
                actorId: 'actor-direct-remembered',
                input: { waitSecs: 0 },
                apifyClient: api.client,
                callOptions: {},
            });

            expect(api.startOrigins).toEqual([REQUEST_ORIGIN.API]);
        });
    });

    it('by call-actor-task', async () => {
        await withFakeApi({ actorId: 'actor-task-remembered', runFor: crashOn('MCP') }, async (api) => {
            await crashOnce(api);

            await (callActorTask as HelperTool).call(
                stubToolCallContext({ taskId: 'task-1', waitSecs: 0 }, api.client),
            );

            expect(api.startOrigins).toEqual([REQUEST_ORIGIN.API]);
        });
    });
});
