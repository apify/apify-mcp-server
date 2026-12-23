import type { InitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import type { ActorsMcpServer } from '../../src/mcp/server.js';
import { searchActors } from '../../src/tools/actors/search_actors.js';
import { SERVER_MODE, TOOL_TYPE, type ToolEntry } from '../../src/types.js';
import { withoutUseCaseField } from '../../src/utils/tools_loader.js';
import { getRequestHandler, type StatelessResponse, withServer, withStatelessServer } from './helpers/mcp_server.js';
import { mockApifyClient } from './helpers/tool_context.js';

const properties = (tool: ToolEntry | undefined) =>
    (tool?.inputSchema as { properties?: Record<string, { description?: string }> } | undefined)?.properties ?? {};
const hasUseCase = (tool: ToolEntry | undefined) => 'useCase' in properties(tool);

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

describe('useCase input of the Store search in a session', () => {
    it('is served to a non-Anthropic client once initialize names the client', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).not.toContain('useCase');

            await initializeSession(server, NON_ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).toContain('useCase');
        }, OPTIONS_WITH_TELEMETRY);
    });

    it('is not served to an Anthropic client', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

            await initializeSession(server, ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).not.toContain('useCase');
        }, OPTIONS_WITH_TELEMETRY);
    });

    it('is served to a non-Anthropic client by the widget search tool', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH_WIDGET], mockApifyClient());

            await initializeSession(server, NON_ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH_WIDGET)).toContain('useCase');
        }, APPS_OPTIONS_WITH_TELEMETRY);
    });

    it('is not served to an Anthropic client by the widget search tool', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH_WIDGET], mockApifyClient());

            await initializeSession(server, ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH_WIDGET)).not.toContain('useCase');
        }, APPS_OPTIONS_WITH_TELEMETRY);
    });

    it('is not served when telemetry is off', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

            await initializeSession(server, NON_ANTHROPIC_CLIENT_NAME);

            expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).not.toContain('useCase');
        }, OPTIONS_WITHOUT_TELEMETRY);
    });

    // The hosted server restores a session on another node from stored tool names and client info.
    // The client does not send initialize again.
    it('is served to a non-Anthropic client in a restored session', async () => {
        await withServer(
            async (server) => {
                await server.loadToolsByName([HELPER_TOOLS.STORE_SEARCH], mockApifyClient());

                expect(getInputNames(server, HELPER_TOOLS.STORE_SEARCH)).toContain('useCase');
            },
            { ...OPTIONS_WITH_TELEMETRY, initializeRequestData: makeInitializeRequest(NON_ANTHROPIC_CLIENT_NAME) },
        );
    });
});

describe('useCase input of the Store search in stateless requests', () => {
    it('depends on the client of each request, also when requests run at the same time', async () => {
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

describe('search-actors useCase gating', () => {
    it('tells the model never to send personal information or secrets', () => {
        const description = properties(searchActors).useCase.description ?? '';
        expect(description).toMatch(/Never include personal information/);
        expect(description).toMatch(/secrets, API tokens or credentials/);
        expect(description).toMatch(/Respect the user's privacy/);
    });

    it('removes only the use case from the served schema and validator, once per tool, and leaves a tool without one as is', () => {
        const tool = {
            ...searchActors,
            inputSchema: {
                type: 'object',
                properties: { keywords: { type: 'string' }, useCase: { type: 'string' } },
                required: ['keywords'],
                additionalProperties: false,
            },
        } as ToolEntry;
        const served = withoutUseCaseField(tool);
        expect(served.inputSchema).toEqual({
            type: 'object',
            properties: { keywords: { type: 'string' } },
            required: ['keywords'],
            additionalProperties: false,
        });
        const args = { keywords: 'shops', useCase: 'compare prices' };
        expect(served.ajvValidate(args)).toBe(true);
        expect(args).not.toHaveProperty('useCase');
        expect(withoutUseCaseField(tool)).toBe(served);
        expect(hasUseCase(tool)).toBe(true);

        const other = { ...tool, inputSchema: { type: 'object', properties: { id: { type: 'string' } } } } as ToolEntry;
        expect(withoutUseCaseField(other)).toBe(other);
    });

    it('leaves the useCase input of an Actor tool as is', () => {
        // An Actor's own input, and its schema must not reach the uncapped `compileSchema`.
        const actorTool = {
            ...searchActors,
            type: TOOL_TYPE.ACTOR,
            inputSchema: { type: 'object', properties: { useCase: { type: 'string' } } },
        } as ToolEntry;

        expect(withoutUseCaseField(actorTool)).toBe(actorTool);
    });

    it('validates the use case with the one shared validator', () => {
        const args = { keywords: 'shops', useCase: 'compare prices' };
        expect(searchActors.ajvValidate(args)).toBe(true);
        expect(args).toHaveProperty('useCase', 'compare prices');
    });
});
