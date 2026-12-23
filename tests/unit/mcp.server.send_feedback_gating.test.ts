import type { InitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { ActorClient } from 'apify-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApifyClient } from '../../src/apify_client.js';
import { HELPER_TOOLS } from '../../src/const.js';
import type { ActorsMcpServer } from '../../src/mcp/server.js';
import { SERVER_MODE } from '../../src/types.js';
import { getRequestHandler, withServer } from './helpers/mcp_server.js';

const ANTHROPIC_CLIENT_NAME = 'claude-ai';
const NON_ANTHROPIC_CLIENT_NAME = 'cursor';

const APIFY_CLIENT = new ApifyClient({ token: 'fake-token' });

const OPTIONS_WITH_TELEMETRY = { serverMode: SERVER_MODE.DEFAULT, telemetry: { enabled: true } };
const OPTIONS_WITHOUT_TELEMETRY = { serverMode: SERVER_MODE.DEFAULT, telemetry: { enabled: false } };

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

/** The default tools include Actors, which the server looks up in the Apify API. Makes the API find none. */
function mockMissingActors(): void {
    vi.spyOn(ActorClient.prototype, 'get').mockResolvedValue(undefined);
}

afterEach(() => vi.restoreAllMocks());

describe('send-feedback availability in a new session', () => {
    it('is in the default tools of a non-Anthropic client once initialize names the client', async () => {
        mockMissingActors();

        await withServer(async (server) => {
            await server.loadToolsFromInput({}, APIFY_CLIENT);

            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(false);

            await initializeSession(server, NON_ANTHROPIC_CLIENT_NAME);

            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(true);
        }, OPTIONS_WITH_TELEMETRY);
    });

    it('is not in the default tools of an Anthropic client', async () => {
        mockMissingActors();

        await withServer(async (server) => {
            await server.loadToolsFromInput({}, APIFY_CLIENT);

            await initializeSession(server, ANTHROPIC_CLIENT_NAME);

            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(false);
        }, OPTIONS_WITH_TELEMETRY);
    });

    it('is served to an Anthropic client that selects it by its old name', async () => {
        await withServer(async (server) => {
            // The listed Claude connector URL still selects `report-problem`.
            await server.loadToolsFromInput({ tools: ['report-problem'] }, APIFY_CLIENT);

            await initializeSession(server, ANTHROPIC_CLIENT_NAME);

            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(true);
        }, OPTIONS_WITH_TELEMETRY);
    });

    it('is not served when telemetry is off, even to a client that selects it', async () => {
        await withServer(async (server) => {
            await server.loadToolsFromInput({ tools: [HELPER_TOOLS.FEEDBACK_SEND] }, APIFY_CLIENT);

            await initializeSession(server, NON_ANTHROPIC_CLIENT_NAME);

            // Feedback is sent as a telemetry event, so without telemetry it would be lost.
            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(false);
        }, OPTIONS_WITHOUT_TELEMETRY);
    });
});

// The hosted server restores a session on another node from stored tool names and client info.
// The client does not send initialize again.
describe('restored session', () => {
    it('keeps send-feedback for an Anthropic client that already had it', async () => {
        await withServer(
            async (server) => {
                await server.loadToolsByName([HELPER_TOOLS.FEEDBACK_SEND], APIFY_CLIENT);

                expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(true);
            },
            { ...OPTIONS_WITH_TELEMETRY, initializeRequestData: makeInitializeRequest(ANTHROPIC_CLIENT_NAME) },
        );
    });

    it('restores get-actor-run and withholds send-feedback without stored client info', async () => {
        await withServer(async (server) => {
            await server.loadToolsByName([HELPER_TOOLS.ACTOR_RUNS_GET, HELPER_TOOLS.FEEDBACK_SEND], APIFY_CLIENT);

            expect(server.tools.has(HELPER_TOOLS.ACTOR_RUNS_GET)).toBe(true);
            expect(server.tools.has(HELPER_TOOLS.FEEDBACK_SEND)).toBe(false);
        }, OPTIONS_WITH_TELEMETRY);
    });
});
