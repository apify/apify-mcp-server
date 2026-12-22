import { describe, expect, it } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { actorNameToToolName } from '../../src/tools/actor_tool_naming.js';
import { buildFetchActorDetailsResult } from '../../src/tools/actors/fetch_actor_details.js';
import type { Actor, ActorDefinitionWithServerInterface } from '../../src/types.js';
import { ACTOR_TOOL_MODE } from '../../src/types.js';
import { getActorToolResolutionCached } from '../../src/utils/actor.js';
import {
    DEFAULT_BUILD_ID,
    DEFAULT_INPUT,
    mockActor,
    mockActorBuildClient,
    mockBuild,
    mockStandbyActor,
    SEARCH_SCHEMA,
} from './helpers/actor_build_client.js';
import { stubToolCallContext, textOf } from './helpers/tool_context.js';

const ACTOR = { username: 'apify', name: 'server-actor-test' };
const OWN_TOOL = actorNameToToolName(`${ACTOR.username}/${ACTOR.name}`);
const EMPTY_INPUT = { type: 'object', properties: {} };
const NO_RUN = 'a run is not available';

/** The line that names the Actor's interfaces, or undefined when the result has none. */
async function getInterfacesLine(
    actor: Actor,
    definition: Partial<ActorDefinitionWithServerInterface>,
    {
        loadedToolNames,
        output = { inputSchema: true },
    }: { loadedToolNames?: readonly string[]; output?: Record<string, boolean> } = {},
): Promise<string | undefined> {
    const { apifyClient } = mockActorBuildClient({ actor, defaultBuild: mockBuild(DEFAULT_BUILD_ID, definition) });
    const result = await buildFetchActorDetailsResult(
        stubToolCallContext({ actor: `${actor.username}/${actor.name}`, output }, apifyClient, { loadedToolNames }),
    );
    return (result.content ?? []).map(textOf).find((text) => text.startsWith('Interfaces: '));
}

describe('naming the interfaces of an Actor and the tool for each', () => {
    it('names call-actor for an Actor with only an input', async () => {
        const line = await getInterfacesLine(mockActor(ACTOR), { input: structuredClone(DEFAULT_INPUT) });

        expect(line).toBe(`Interfaces: input (${HELPER_TOOLS.ACTOR_CALL}).`);
    });

    // Standby off: the platform runs the Actor, and call-actor accepts it, whatever its input schema.
    it('keeps the run available for an Actor without a server and with an empty input schema', async () => {
        const line = await getInterfacesLine(mockActor(ACTOR), { input: EMPTY_INPUT });

        expect(line).toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(line).not.toContain(NO_RUN);
    });

    it('names the MCP call tool and says a run is not available for an MCP server without an input', async () => {
        const line = await getInterfacesLine(mockStandbyActor(undefined, ACTOR), { webServerMcpPath: '/mcp' });

        expect(line).toContain(`MCP tools (${HELPER_TOOLS.ACTOR_MCP_TOOL_CALL})`);
        expect(line).toContain(NO_RUN);
        expect(line).not.toContain('HTTP API');
    });

    it('names the send tool and says a run is not available for a server-only Actor', async () => {
        const line = await getInterfacesLine(mockStandbyActor(undefined, ACTOR), {
            input: EMPTY_INPUT,
            webServerSchema: SEARCH_SCHEMA,
        });

        expect(line).toContain(`HTTP API (${HELPER_TOOLS.ACTOR_SERVER_REQUEST})`);
        expect(line).toContain(NO_RUN);
    });

    it('names a tool for each interface of an Actor with an input and a server', async () => {
        const line = await getInterfacesLine(mockStandbyActor(undefined, ACTOR), {
            input: structuredClone(DEFAULT_INPUT),
            webServerSchema: SEARCH_SCHEMA,
        });

        expect(line).toBe(
            `Interfaces: input (${HELPER_TOOLS.ACTOR_CALL}), HTTP API (${HELPER_TOOLS.ACTOR_SERVER_REQUEST}).`,
        );
    });

    it('says no interface is documented for a server without an input, an MCP path or an API schema', async () => {
        const line = await getInterfacesLine(mockStandbyActor(undefined, ACTOR), {});

        expect(line).toContain('none documented');
        expect(line).toContain(NO_RUN);
    });

    // The served schema leaves hidden fields out, but call-actor still runs the Actor.
    it('counts an input whose fields are all hidden', async () => {
        const line = await getInterfacesLine(mockStandbyActor(undefined, ACTOR), {
            input: {
                type: 'object',
                properties: { debug: { type: 'boolean', title: 'Debug', description: 'Debug logs', editor: 'hidden' } },
            },
            webServerSchema: SEARCH_SCHEMA,
        });

        expect(line).toContain(`input (${HELPER_TOOLS.ACTOR_CALL})`);
        expect(line).not.toContain(NO_RUN);
    });
});

describe('naming only the tools the session has', () => {
    const inputAndServer = () => ({ input: structuredClone(DEFAULT_INPUT), webServerSchema: SEARCH_SCHEMA });

    it('names the interfaces without a tool when the session has none for them', async () => {
        const line = await getInterfacesLine(
            mockStandbyActor(undefined, ACTOR),
            { ...inputAndServer(), webServerMcpPath: '/mcp' },
            { loadedToolNames: [HELPER_TOOLS.ACTOR_GET_DETAILS] },
        );

        expect(line).toBe('Interfaces: input, MCP tools, HTTP API.');
    });

    it("names the Actor's own tool for the HTTP API, not for the input it does not take", async () => {
        const line = await getInterfacesLine(mockStandbyActor(undefined, ACTOR), inputAndServer(), {
            loadedToolNames: [OWN_TOOL, HELPER_TOOLS.ACTOR_SERVER_REQUEST],
        });

        expect(line).toBe(`Interfaces: input, HTTP API (${OWN_TOOL}).`);
    });

    it("names the Actor's own tool for the input when it starts runs", async () => {
        const line = await getInterfacesLine(
            mockActor(ACTOR),
            { input: structuredClone(DEFAULT_INPUT) },
            { loadedToolNames: [OWN_TOOL, HELPER_TOOLS.ACTOR_CALL] },
        );

        expect(line).toBe(`Interfaces: input (${OWN_TOOL}).`);
    });
});

/** The route `call-actor` takes for the same Actor. */
async function getCallActorMode(actor: Actor, definition: Partial<ActorDefinitionWithServerInterface>) {
    const { apifyClient } = mockActorBuildClient({ actor, defaultBuild: mockBuild(DEFAULT_BUILD_ID, definition) });
    return (await getActorToolResolutionCached(`${actor.username}/${actor.name}`, apifyClient))?.toolMode;
}

describe('agreeing with call-actor on whether a run is available', () => {
    // The platform needs `type`; without it call-actor reads the input as missing.
    it('says a run is not available for an input schema without a type', async () => {
        const actor = mockStandbyActor(undefined, ACTOR);
        const definition = { input: { properties: DEFAULT_INPUT.properties }, webServerSchema: SEARCH_SCHEMA };

        expect(await getCallActorMode(actor, definition)).toBe(ACTOR_TOOL_MODE.SERVER_ACTOR_WITHOUT_MCP);
        const line = await getInterfacesLine(actor, definition);
        expect(line).toContain(NO_RUN);
        expect(line).not.toContain(HELPER_TOOLS.ACTOR_CALL);
    });

    // Build definitions are unvalidated: `input` can be the path of a schema file.
    it('says a run is not available for an input that is not an object', async () => {
        const actor = mockStandbyActor(undefined, ACTOR);
        const definition = {
            input: './input.json' as unknown as ActorDefinitionWithServerInterface['input'],
            webServerSchema: SEARCH_SCHEMA,
        };

        expect(await getInterfacesLine(actor, definition)).toContain(NO_RUN);
        expect(await getCallActorMode(actor, definition)).toBe(ACTOR_TOOL_MODE.SERVER_ACTOR_WITHOUT_MCP);
    });
});

describe('leaving the interfaces out', () => {
    it('is silent when the input schema is not requested', async () => {
        const line = await getInterfacesLine(
            mockActor(ACTOR),
            { input: structuredClone(DEFAULT_INPUT) },
            { output: { stats: true } },
        );

        expect(line).toBeUndefined();
    });

    // The server's interfaces are unknown then, so a list would be wrong.
    it('is silent when the Standby build cannot be resolved', async () => {
        const line = await getInterfacesLine(mockStandbyActor('deleted-tag', ACTOR), {
            input: structuredClone(DEFAULT_INPUT),
        });

        expect(line).toBeUndefined();
    });
});
