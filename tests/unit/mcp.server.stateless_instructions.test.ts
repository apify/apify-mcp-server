import { describe, expect, it } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import type { ActorsMcpServerOptions } from '../../src/types.js';
import { SERVER_MODE } from '../../src/types.js';
import { getRequestHandler, withServer, withStatelessServer } from './helpers/mcp_server.js';

/** Returns the instructions that a client gets from `server/discover`, before it lists or calls any tool. */
async function discoverInstructions(requestUrl: string, options?: Partial<ActorsMcpServerOptions>): Promise<unknown> {
    return await withStatelessServer(
        async ({ call }) => {
            const response = await call('server/discover');

            expect(response.result).toBeDefined();
            return response.result?.instructions;
        },
        options,
        requestUrl,
    );
}

// The instructions for a request without a URL are covered in mcp.stateless.request_context.test.ts.
describe('instructions for a stateless request', () => {
    it('mention the default tools when the URL selects none', async () => {
        const instructions = await discoverInstructions('https://mcp.apify.com/');

        expect(instructions).toContain(HELPER_TOOLS.ACTOR_CALL);
    });

    it('mention only the tools that the URL selects', async () => {
        const instructions = await discoverInstructions('https://mcp.apify.com/?tools=search-actors,apify/web-fetch');

        expect(instructions).toContain(HELPER_TOOLS.STORE_SEARCH);
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_CALL);
    });

    // The URL alone is not enough to serve send-feedback: each request also checks that telemetry is on.
    it('do not mention send-feedback although the URL selects it', async () => {
        const instructions = await discoverInstructions('https://mcp.apify.com/?tools=send-feedback');

        expect(instructions).not.toContain(HELPER_TOOLS.FEEDBACK_SEND);
    });

    it('mention a selected widget when the server runs in apps mode', async () => {
        const instructions = await discoverInstructions('https://mcp.apify.com/?tools=get-actor-run-widget', {
            serverMode: SERVER_MODE.APPS,
        });

        expect(instructions).toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
    });

    it('do not mention the widget of get-actor-run when an Actor adds only get-actor-run', async () => {
        const instructions = await discoverInstructions('https://mcp.apify.com/?tools=apify/web-fetch', {
            serverMode: SERVER_MODE.APPS,
        });

        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
    });
});

describe('instructions switched off', () => {
    it('are missing from the initialize result', async () => {
        await withServer(
            async (server) => {
                const clientInfo = { name: 'claude-code', version: '1.0.0' };
                const initializeResult = await getRequestHandler(server, 'initialize')(
                    { method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo, capabilities: {} } },
                    {},
                );

                expect(initializeResult.instructions).toBeUndefined();
            },
            { shouldServeInstructions: false },
        );
    });

    it('are missing from the server/discover result', async () => {
        const instructions = await discoverInstructions('https://mcp.apify.com/', { shouldServeInstructions: false });

        expect(instructions).toBeUndefined();
    });
});
