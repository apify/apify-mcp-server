import type { InitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import type { ActorsMcpServer } from '../../src/mcp/server.js';
import { fetchActorDetails } from '../../src/tools/actors/fetch_actor_details.js';
import { searchActors } from '../../src/tools/actors/search_actors.js';
import { SERVER_MODE, type ToolEntry } from '../../src/types.js';
import { withoutUseCaseField } from '../../src/utils/tools_loader.js';
import {
    getRequestHandler,
    makeActorTool,
    type StatelessResponse,
    withServer,
    withStatelessServer,
} from './helpers/mcp_server.js';
import { mockApifyClient } from './helpers/tool_context.js';

const ANTHROPIC_CLIENT_NAME = 'claude-ai';
const NON_ANTHROPIC_CLIENT_NAME = 'cursor';

const OPTIONS_WITH_TELEMETRY = { serverMode: SERVER_MODE.DEFAULT, telemetry: { enabled: true } };
const OPTIONS_WITHOUT_TELEMETRY = { serverMode: SERVER_MODE.DEFAULT, telemetry: { enabled: false } };
const APPS_OPTIONS_WITH_TELEMETRY = { serverMode: SERVER_MODE.APPS, telemetry: { enabled: true } };

function makeInitializeRequest(clientName: string): InitializeRequest {
    return {
        method: 'initialize',
        params: {
            protocolVersion: '2025-06-18',
            clientInfo: { name: clientName, version: '1.0.0' },
            capabilities: {},
        },
    };
}

async function initializeSession(server: ActorsMcpServer, clientName: string): Promise<void> {
    await getRequestHandler(server, 'initialize')(makeInitializeRequest(clientName), {});
}

/** Throws when the session does not serve the tool, so a missing tool never passes as a missing input. */
function getInputNames(server: ActorsMcpServer, toolName: string): string[] {
    return Object.keys(server.tools.get(toolName)!.inputSchema.properties!);
}

function getListedInputNames(toolsListResponse: StatelessResponse, toolName: string): string[] {
    const listedTools = toolsListResponse.result!.tools as ToolEntry[];
    return Object.keys(listedTools.find((tool) => tool.name === toolName)!.inputSchema.properties!);
}

describe('useCase input in a session', () => {
    it('is served to a non-Anthropic client by search-actors once initialize names the client', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).not.toContain('useCase');

            await initializeSession(server, NON_ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).toContain('useCase');
        }, OPTIONS_WITH_TELEMETRY);
    });

    it('is not served to an Anthropic client by search-actors', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

            await initializeSession(server, ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).not.toContain('useCase');
        }, OPTIONS_WITH_TELEMETRY);
    });

    it('is served to a non-Anthropic client by search-actors-widget', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH_WIDGET], mockApifyClient());

            await initializeSession(server, NON_ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH_WIDGET)).toContain('useCase');
        }, APPS_OPTIONS_WITH_TELEMETRY);
    });

    it('is not served to an Anthropic client by search-actors-widget', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH_WIDGET], mockApifyClient());

            await initializeSession(server, ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH_WIDGET)).not.toContain('useCase');
        }, APPS_OPTIONS_WITH_TELEMETRY);
    });

    it('is not served by search-actors when telemetry is off', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

            await initializeSession(server, NON_ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).not.toContain('useCase');
        }, OPTIONS_WITHOUT_TELEMETRY);
    });

    // The hosted server restores a session on another node from stored tool names and client info.
    // The client does not send initialize again.
    it('is served to a non-Anthropic client by search-actors in a restored session', async () => {
        await withServer(
            async (server) => {
                await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

                expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).toContain('useCase');
            },
            { ...OPTIONS_WITH_TELEMETRY, initializeRequestData: makeInitializeRequest(NON_ANTHROPIC_CLIENT_NAME) },
        );
    });
});

describe('useCase input of search-actors in stateless requests', () => {
    it('is served to a non-Anthropic client but not to an Anthropic client when both send requests at the same time', async () => {
        await withStatelessServer(async ({ server, call }) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

            const [anthropicResponse, nonAnthropicResponse] = await Promise.all([
                call('tools/list', {}, { client: { name: ANTHROPIC_CLIENT_NAME } }),
                call('tools/list', {}, { client: { name: NON_ANTHROPIC_CLIENT_NAME } }),
            ]);

            expect(getListedInputNames(anthropicResponse, HELPER_TOOLS.STORE_SEARCH)).not.toContain('useCase');
            expect(getListedInputNames(nonAnthropicResponse, HELPER_TOOLS.STORE_SEARCH)).toContain('useCase');
        }, OPTIONS_WITH_TELEMETRY);
    });

    it('is not served to a client that sends no name', async () => {
        await withStatelessServer(async ({ server, call }) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

            const response = await call('tools/list', {}, { client: null });

            expect(getListedInputNames(response, HELPER_TOOLS.STORE_SEARCH)).not.toContain('useCase');
        }, OPTIONS_WITH_TELEMETRY);
    });
});

describe('useCase argument that a client sends', () => {
    it('is kept when search-actors has the input', () => {
        const searchArguments = { keywords: 'online shops', useCase: 'compare competitor prices' };

        const isValid = searchActors.ajvValidate(searchArguments);

        expect(isValid).toBe(true);
        expect(searchArguments).toHaveProperty('useCase', 'compare competitor prices');
    });

    it('is dropped when search-actors is served without the input', () => {
        const searchArguments = { keywords: 'online shops', useCase: 'compare competitor prices' };

        const isValid = withoutUseCaseField(searchActors).ajvValidate(searchArguments);

        expect(isValid).toBe(true);
        expect(searchArguments).not.toHaveProperty('useCase');
        expect(searchArguments).toHaveProperty('keywords', 'online shops');
    });
});

describe('removal of the useCase input', () => {
    it('keeps the rest of the search-actors input schema', () => {
        const { useCase, ...otherProperties } = searchActors.inputSchema.properties!;

        const { inputSchema } = withoutUseCaseField(searchActors);

        expect(inputSchema).toEqual({ ...searchActors.inputSchema, properties: otherProperties });
    });

    // Every stateless request composes its tools again and must not compile the schema again.
    it('happens once for search-actors', () => {
        const firstTool = withoutUseCaseField(searchActors);
        const secondTool = withoutUseCaseField(searchActors);

        expect(secondTool).toBe(firstTool);
    });

    it('leaves fetch-actor-details, which has no such input, as it is', () => {
        expect(withoutUseCaseField(fetchActorDetails)).toBe(fetchActorDetails);
    });

    // The Actor defines this input, and `compileSchema` is not safe for a schema that we do not control.
    it('leaves an Actor tool with its own useCase input as it is', () => {
        const actorTool: ToolEntry = {
            ...makeActorTool(),
            inputSchema: { type: 'object', properties: { useCase: { type: 'string' } } },
        };

        expect(withoutUseCaseField(actorTool)).toBe(actorTool);
    });
});
