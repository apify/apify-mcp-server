import { afterEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import type { ActorsMcpServer } from '../../src/mcp/server.js';
import { getDatasetItems } from '../../src/tools/storage/get_dataset_items.js';
import { withApiServer } from './helpers/api_server.js';
import {
    getRequestHandler,
    makeActorTool,
    makeArgsRecorderTool,
    withServer,
    withStatelessServer,
} from './helpers/mcp_server.js';

const REQUEST_TOKEN = 'request-token';
const SERVER_TOKEN = 'server-token';
const VALIDATED_TOKEN = 'validated-token';

const OPTIONS_WITH_TOKEN = { token: SERVER_TOKEN };
const OPTIONS_WITHOUT_TOKEN = { token: undefined };

const DATASET_ITEMS_URI = 'https://api.apify.com/v2/datasets/dataset-1/items';

async function callToolWithRequestToken(server: ActorsMcpServer, params: Record<string, unknown>) {
    const _meta = { mcpSessionId: 'session-1', apifyToken: REQUEST_TOKEN };
    return await getRequestHandler(server, 'tools/call')(
        { method: 'tools/call', params: { arguments: {}, ...params, _meta } },
        { signal: new AbortController().signal, sendNotification: vi.fn() },
    );
}

describe('request without its own Apify token', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('uses the server token when the request has no _meta', async () => {
        await withServer(async (server) => {
            expect(server.resolveApifyToken()).toBe(SERVER_TOKEN);
        }, OPTIONS_WITH_TOKEN);
    });

    it('uses the server token when the request token is empty', async () => {
        await withServer(async (server) => {
            expect(server.resolveApifyToken({ apifyToken: '' })).toBe(SERVER_TOKEN);
        }, OPTIONS_WITH_TOKEN);
    });

    it('does not fall back to APIFY_TOKEN from the environment', async () => {
        // Only stdio.ts reads APIFY_TOKEN, and passes it as the server token. If the server read it too,
        // an HTTP request without a token would act on that account.
        vi.stubEnv('APIFY_TOKEN', 'environment-token');

        await withServer(async (server) => {
            expect(server.resolveApifyToken({})).toBeUndefined();
        }, OPTIONS_WITHOUT_TOKEN);
    });
});

// If the server has its own token too, a request that uses it by mistake reaches another account.
describe('request with its own Apify token in a stateful session', () => {
    // Some tools, such as call-actor-mcp-tool, connect with this token instead of the API client.
    it('passes its token to the tool that it calls', async () => {
        await withServer(async (server) => {
            const { tool, received } = makeArgsRecorderTool();
            server.upsertTools([tool]);

            await callToolWithRequestToken(server, { name: tool.name });

            expect(received.apifyToken).toBe(REQUEST_TOKEN);
        }, OPTIONS_WITH_TOKEN);
    });

    it('passes its token to the tool that it calls as a task', async () => {
        await withServer(async (server) => {
            const { tool, received } = makeArgsRecorderTool();
            server.upsertTools([{ ...tool, execution: { taskSupport: 'optional' } }]);

            await callToolWithRequestToken(server, { name: tool.name, task: { ttl: 60_000 } });

            // A task calls the tool after the response.
            await vi.waitFor(() => expect(received.apifyToken).toBe(REQUEST_TOKEN));
        }, OPTIONS_WITH_TOKEN);
    });

    it('sends its token to the Apify API when it calls get-dataset-items', async () => {
        await withApiServer(async (apiRequests) =>
            withServer(async (server) => {
                server.upsertTools([getDatasetItems]);

                const response = await callToolWithRequestToken(server, {
                    name: HELPER_TOOLS.DATASET_GET_ITEMS,
                    arguments: { datasetId: 'dataset-1' },
                });

                expect(response.isError).not.toBe(true);
                expect(apiRequests[0].headers.authorization).toBe(`Bearer ${REQUEST_TOKEN}`);
            }, OPTIONS_WITH_TOKEN),
        );
    });

    it('sends its token to the Apify API when it calls an Actor tool as a task', async () => {
        await withApiServer(async (apiRequests) =>
            withServer(async (server) => {
                const actorTool = makeActorTool({ name: 'apify--web-search' });
                server.upsertTools([{ ...actorTool, execution: { taskSupport: 'optional' } }]);

                await callToolWithRequestToken(server, { name: actorTool.name, task: { ttl: 60_000 } });

                // A task calls the API after the response.
                await vi.waitFor(() => expect(apiRequests).toHaveLength(1));
                expect(apiRequests[0].headers.authorization).toBe(`Bearer ${REQUEST_TOKEN}`);
            }, OPTIONS_WITH_TOKEN),
        );
    });

    it('sends its token to the Apify API when it reads an API resource', async () => {
        await withApiServer(async (apiRequests) =>
            withServer(async (server) => {
                const params = { uri: DATASET_ITEMS_URI, _meta: { apifyToken: REQUEST_TOKEN } };

                await getRequestHandler(server, 'resources/read')({ method: 'resources/read', params }, {});

                expect(apiRequests[0].headers.authorization).toBe(`Bearer ${REQUEST_TOKEN}`);
            }, OPTIONS_WITH_TOKEN),
        );
    });
});

// The token choice of a stateless tool call is covered in mcp.stateless.tool_call.test.ts.
describe('stateless read of an API resource', () => {
    it('sends the request token to the Apify API when the HTTP server validated none', async () => {
        await withApiServer(async (apiRequests) =>
            withStatelessServer(async ({ call }) => {
                await call('resources/read', { uri: DATASET_ITEMS_URI }, { meta: { apifyToken: REQUEST_TOKEN } });

                expect(apiRequests[0].headers.authorization).toBe(`Bearer ${REQUEST_TOKEN}`);
            }, OPTIONS_WITH_TOKEN),
        );
    });

    it('sends the token that the HTTP server validated instead of the request token', async () => {
        await withApiServer(async (apiRequests) =>
            withStatelessServer(async ({ call }) => {
                const authInfo = { token: VALIDATED_TOKEN, clientId: '', scopes: [] };
                const meta = { apifyToken: REQUEST_TOKEN };

                await call('resources/read', { uri: DATASET_ITEMS_URI }, { authInfo, meta });

                expect(apiRequests[0].headers.authorization).toBe(`Bearer ${VALIDATED_TOKEN}`);
            }, OPTIONS_WITH_TOKEN),
        );
    });
});
