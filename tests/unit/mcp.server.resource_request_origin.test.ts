import { afterEach, describe, expect, it, vi } from 'vitest';

import { REQUEST_ORIGIN } from '../../src/apify_client.js';
import { APIFY_AI_CLIENT_NAME } from '../../src/const.js';
import type { ActorsMcpServer } from '../../src/mcp/server.js';
import type * as ApiResourcesModule from '../../src/resources/api_resources.js';
import { readApiResource } from '../../src/resources/api_resources.js';
import type { HelperTool } from '../../src/types.js';
import { getRequestHandler, makeRecorderTool, withServer, withStatelessServer } from './helpers/mcp_server.js';

// Reading an API resource would call the Apify API.
vi.mock('../../src/resources/api_resources.js', async (importOriginal) => {
    const actual = await importOriginal<typeof ApiResourcesModule>();
    return {
        ...actual,
        readApiResource: vi.fn(async () => ({ contents: [] })),
    };
});

const OTHER_CLIENT_NAME = 'claude-code';
const DATASET_ITEMS_URI = 'https://api.apify.com/v2/datasets/dataset-1/items';

async function initializeSession(server: ActorsMcpServer, clientName: string): Promise<void> {
    const clientInfo = { name: clientName, version: '1.0.0' };
    await getRequestHandler(server, 'initialize')(
        { method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo, capabilities: {} } },
        {},
    );
}

/** Calls a tool and returns the request origin of the API client that the tool receives. */
async function callTool(server: ActorsMcpServer, task?: { ttl: number }): Promise<REQUEST_ORIGIN | undefined> {
    const { tool } = makeRecorderTool('get-dataset-items', { taskSupport: 'optional' });
    const callSpy = vi.spyOn(tool as HelperTool, 'call');
    server.upsertTools([tool]);

    const response = await getRequestHandler(server, 'tools/call')(
        {
            method: 'tools/call',
            params: { name: tool.name, arguments: {}, _meta: { mcpSessionId: 'session-1' }, task },
        },
        { signal: new AbortController().signal, sendNotification: vi.fn() },
    );

    if (task) expect(response).toHaveProperty('task.taskId', expect.stringMatching(/\S/));
    // A task runs the tool after the call has returned.
    await vi.waitFor(() => expect(callSpy).toHaveBeenCalledOnce());
    return callSpy.mock.calls[0][0].apifyClient.requestOrigin;
}

/** Reads an API resource and returns the request origin of the API client that reads it. */
async function readDatasetItems(server: ActorsMcpServer): Promise<REQUEST_ORIGIN | undefined> {
    await getRequestHandler(server, 'resources/read')(
        { method: 'resources/read', params: { uri: DATASET_ITEMS_URI } },
        {},
    );

    return vi.mocked(readApiResource).mock.lastCall?.[1]?.requestOrigin;
}

// The Apify API uses the origin to attribute a request to Apify AI or to the MCP server.
describe('origin of Apify API requests', () => {
    afterEach(() => vi.clearAllMocks());

    it('is APIFY_AI when Apify AI calls a tool', async () => {
        await withServer(async (server) => {
            await initializeSession(server, APIFY_AI_CLIENT_NAME);

            const requestOrigin = await callTool(server);

            expect(requestOrigin).toBe(REQUEST_ORIGIN.APIFY_AI);
        });
    });

    it('is APIFY_AI when Apify AI calls a tool as a task', async () => {
        await withServer(async (server) => {
            await initializeSession(server, APIFY_AI_CLIENT_NAME);

            const requestOrigin = await callTool(server, { ttl: 60_000 });

            expect(requestOrigin).toBe(REQUEST_ORIGIN.APIFY_AI);
        });
    });

    it('is MCP when another client calls a tool', async () => {
        await withServer(async (server) => {
            await initializeSession(server, OTHER_CLIENT_NAME);

            const requestOrigin = await callTool(server);

            expect(requestOrigin).toBe(REQUEST_ORIGIN.MCP);
        });
    });

    it('is APIFY_AI when Apify AI reads an API resource', async () => {
        await withServer(async (server) => {
            await initializeSession(server, APIFY_AI_CLIENT_NAME);

            const requestOrigin = await readDatasetItems(server);

            expect(requestOrigin).toBe(REQUEST_ORIGIN.APIFY_AI);
        });
    });

    it('is MCP when another client reads an API resource', async () => {
        await withServer(async (server) => {
            await initializeSession(server, OTHER_CLIENT_NAME);

            const requestOrigin = await readDatasetItems(server);

            expect(requestOrigin).toBe(REQUEST_ORIGIN.MCP);
        });
    });

    // The origin of a stateless tool call is covered in mcp.stateless.tool_call.test.ts.
    it('is APIFY_AI when Apify AI reads an API resource in a stateless request', async () => {
        await withStatelessServer(async ({ call }) => {
            await call('resources/read', { uri: DATASET_ITEMS_URI }, { client: { name: APIFY_AI_CLIENT_NAME } });

            expect(vi.mocked(readApiResource).mock.lastCall?.[1]?.requestOrigin).toBe(REQUEST_ORIGIN.APIFY_AI);
        });
    });
});
