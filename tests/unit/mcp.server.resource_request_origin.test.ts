import { describe, expect, it, vi } from 'vitest';

import { REQUEST_ORIGIN, REQUEST_ORIGIN_HEADER } from '../../src/apify_client.js';
import { APIFY_AI_CLIENT_NAME } from '../../src/const.js';
import { withApiServer } from './helpers/api_server.js';
import { getRequestHandler, makeActorTool, withServer, withStatelessServer } from './helpers/mcp_server.js';

const OTHER_CLIENT_NAME = 'claude-code';
const DATASET_ITEMS_URI = 'https://api.apify.com/v2/datasets/dataset-1/items';

/** Sends one MCP request in a new session and returns the origin header of the API request that it causes. */
async function getOriginInSession(clientName: string, method: string, params: Record<string, unknown>) {
    return await withApiServer(async (apiRequests) =>
        withServer(async (server) => {
            const actorTool = makeActorTool({ name: 'apify--web-search' });
            server.upsertTools([{ ...actorTool, execution: { taskSupport: 'optional' } }]);
            const clientInfo = { name: clientName, version: '1.0.0' };
            await getRequestHandler(server, 'initialize')(
                { method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo, capabilities: {} } },
                {},
            );

            const response = await getRequestHandler(server, method)(
                { method, params },
                { signal: new AbortController().signal, sendNotification: vi.fn() },
            );

            if (params.task) expect(response).toHaveProperty('task.taskId', expect.stringMatching(/\S/));
            // A task calls the API after the response.
            await vi.waitFor(() => expect(apiRequests).toHaveLength(1));
            return apiRequests[0].headers[REQUEST_ORIGIN_HEADER.toLowerCase()];
        }),
    );
}

// The Apify API uses the origin to attribute a request to Apify AI or to the MCP server.
describe('origin header of Apify API requests', () => {
    const toolCall = { name: 'apify--web-search', arguments: {}, _meta: { mcpSessionId: 'session-1' } };

    it('is APIFY_AI when Apify AI calls an Actor tool', async () => {
        const origin = await getOriginInSession(APIFY_AI_CLIENT_NAME, 'tools/call', toolCall);

        expect(origin).toBe(REQUEST_ORIGIN.APIFY_AI);
    });

    it('is APIFY_AI when Apify AI calls an Actor tool as a task', async () => {
        const taskCall = { ...toolCall, task: { ttl: 60_000 } };

        const origin = await getOriginInSession(APIFY_AI_CLIENT_NAME, 'tools/call', taskCall);

        expect(origin).toBe(REQUEST_ORIGIN.APIFY_AI);
    });

    it('is MCP when another client calls an Actor tool', async () => {
        const origin = await getOriginInSession(OTHER_CLIENT_NAME, 'tools/call', toolCall);

        expect(origin).toBe(REQUEST_ORIGIN.MCP);
    });

    it('is APIFY_AI when Apify AI reads an API resource', async () => {
        const origin = await getOriginInSession(APIFY_AI_CLIENT_NAME, 'resources/read', { uri: DATASET_ITEMS_URI });

        expect(origin).toBe(REQUEST_ORIGIN.APIFY_AI);
    });

    it('is MCP when another client reads an API resource', async () => {
        const origin = await getOriginInSession(OTHER_CLIENT_NAME, 'resources/read', { uri: DATASET_ITEMS_URI });

        expect(origin).toBe(REQUEST_ORIGIN.MCP);
    });

    // The origin of a stateless tool call is covered in mcp.stateless.tool_call.test.ts.
    it('is APIFY_AI when Apify AI reads an API resource in a stateless request', async () => {
        await withApiServer(async (apiRequests) =>
            withStatelessServer(async ({ call }) => {
                await call('resources/read', { uri: DATASET_ITEMS_URI }, { client: { name: APIFY_AI_CLIENT_NAME } });

                expect(apiRequests[0].headers[REQUEST_ORIGIN_HEADER.toLowerCase()]).toBe(REQUEST_ORIGIN.APIFY_AI);
            }),
        );
    });
});
