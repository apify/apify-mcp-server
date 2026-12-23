import type { InitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import type { ActorsMcpServer } from '../../src/mcp/server.js';
import { SERVER_MODE } from '../../src/types.js';
import type * as ToolsLoaderModule from '../../src/utils/tools_loader.js';
import { getRequestHandler, withServer } from './helpers/mcp_server.js';
import { mockApifyClient } from './helpers/tool_context.js';

// Loading the default tools also fetches the default Actors from the Apify API.
vi.mock('../../src/utils/tools_loader.js', async (importOriginal) => {
    const actual = await importOriginal<typeof ToolsLoaderModule>();
    return { ...actual, getActors: async () => [] };
});

const ANTHROPIC_CLIENT = 'claude-ai';
const OTHER_CLIENT = 'cursor';

const TELEMETRY_ON = { serverMode: SERVER_MODE.DEFAULT, telemetry: { enabled: true } };
const TELEMETRY_OFF = { serverMode: SERVER_MODE.DEFAULT, telemetry: { enabled: false } };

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

async function initialize(server: ActorsMcpServer, clientName: string): Promise<void> {
    await getRequestHandler(server, 'initialize')(makeInitializeRequest(clientName), {});
}

describe('send-feedback availability in a new session', () => {
    it('is in the default tools of a non-Anthropic client once initialize names the client', async () => {
        await withServer(async (server) => {
            await server.loadToolsFromInput({}, mockApifyClient());
            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(false);

            await initialize(server, OTHER_CLIENT);

            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(true);
        }, TELEMETRY_ON);
    });

    it('is not in the default tools of an Anthropic client', async () => {
        await withServer(async (server) => {
            await server.loadToolsFromInput({}, mockApifyClient());

            await initialize(server, ANTHROPIC_CLIENT);

            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(false);
        }, TELEMETRY_ON);
    });

    it('is served to an Anthropic client that selects it by its old name', async () => {
        await withServer(async (server) => {
            // The listed Claude connector URL still selects `report-problem`.
            await server.loadToolsFromInput({ tools: ['report-problem'] }, mockApifyClient());

            await initialize(server, ANTHROPIC_CLIENT);

            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(true);
        }, TELEMETRY_ON);
    });

    it('is not served when telemetry is off, even to a client that selects it', async () => {
        await withServer(async (server) => {
            await server.loadToolsFromInput({ tools: [HELPER_TOOLS.FEEDBACK_SEND] }, mockApifyClient());

            await initialize(server, OTHER_CLIENT);

            // Feedback is sent as a telemetry event, so without telemetry it would be lost.
            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(false);
        }, TELEMETRY_OFF);
    });
});

// The hosted server restores a session on another node from stored tool names and client info.
// The client does not send initialize again.
describe('restored session', () => {
    it('keeps send-feedback for an Anthropic client that already had it', async () => {
        await withServer(
            async (server) => {
                await server.loadToolsByName([HELPER_TOOLS.FEEDBACK_SEND], mockApifyClient());

                expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(true);
            },
            { ...TELEMETRY_ON, initializeRequestData: makeInitializeRequest(ANTHROPIC_CLIENT) },
        );
    });

    it('keeps tools that every client is served when no client info was stored', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.ACTOR_RUNS_GET], mockApifyClient());

            expect(server.tools.has(HELPER_TOOLS.ACTOR_RUNS_GET)).toBe(true);
        }, TELEMETRY_ON);
    });
});
