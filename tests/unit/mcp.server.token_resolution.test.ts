import { afterEach, describe, expect, it, vi } from 'vitest';

import { readApiResource } from '../../src/resources/api_resources.js';
import type * as ApiResourcesModule from '../../src/resources/api_resources.js';
import type { HelperTool } from '../../src/types.js';
import { getRequestHandler, makeArgsRecorderTool, withServer, withStatelessServer } from './helpers/mcp_server.js';

// Reading an API resource would call the Apify API.
vi.mock('../../src/resources/api_resources.js', async (importOriginal) => {
    const actual = await importOriginal<typeof ApiResourcesModule>();
    return { ...actual, readApiResource: vi.fn(async () => ({ contents: [] })) };
});

const REQUEST_TOKEN = 'request-token';
const SERVER_TOKEN = 'server-token';
const VALIDATED_TOKEN = 'validated-token';

const DATASET_ITEMS_URI = 'https://api.apify.com/v2/datasets/dataset-1/items';

describe('request without its own Apify token', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('uses the server token when the request token is empty', async () => {
        await withServer(
            async (server) => {
                expect(server.resolveApifyToken({ apifyToken: '' })).toBe(SERVER_TOKEN);
            },
            { token: SERVER_TOKEN },
        );
    });

    it('uses the server token when the request has no _meta', async () => {
        await withServer(
            async (server) => {
                expect(server.resolveApifyToken()).toBe(SERVER_TOKEN);
            },
            { token: SERVER_TOKEN },
        );
    });

    it('does not fall back to APIFY_TOKEN from the environment', async () => {
        // On a hosted server, that token would let a request without one act on somebody else's account.
        vi.stubEnv('APIFY_TOKEN', 'environment-token');

        await withServer(
            async (server) => {
                expect(server.resolveApifyToken({})).toBeUndefined();
            },
            { token: undefined },
        );
    });
});

// A request that acts with the server token instead of its own reaches another account.
describe('request token in a stateful session', () => {
    afterEach(() => vi.clearAllMocks());

    it('is the token that a called tool and its API client receive', async () => {
        await withServer(
            async (server) => {
                const { tool } = makeArgsRecorderTool();
                const callSpy = vi.spyOn(tool as HelperTool, 'call');
                server.upsertTools([tool]);

                await getRequestHandler(server, 'tools/call')(
                    {
                        method: 'tools/call',
                        params: {
                            name: tool.name,
                            arguments: {},
                            _meta: { mcpSessionId: 'session-1', apifyToken: REQUEST_TOKEN },
                        },
                    },
                    { signal: new AbortController().signal, sendNotification: vi.fn() },
                );

                expect(callSpy).toHaveBeenCalledWith(
                    expect.objectContaining({
                        apifyToken: REQUEST_TOKEN,
                        apifyClient: expect.objectContaining({ token: REQUEST_TOKEN }),
                    }),
                );
            },
            { token: SERVER_TOKEN },
        );
    });

    it('is the token that reads an API resource', async () => {
        await withServer(
            async (server) => {
                await getRequestHandler(server, 'resources/read')(
                    {
                        method: 'resources/read',
                        params: { uri: DATASET_ITEMS_URI, _meta: { apifyToken: REQUEST_TOKEN } },
                    },
                    {},
                );

                expect(readApiResource).toHaveBeenCalledWith(
                    DATASET_ITEMS_URI,
                    expect.objectContaining({ token: REQUEST_TOKEN }),
                );
            },
            { token: SERVER_TOKEN },
        );
    });
});

// The token choice of a stateless tools/call is covered in mcp.stateless.tool_call.test.ts.
describe('API resource read in a stateless request', () => {
    afterEach(() => vi.clearAllMocks());

    it('uses the token the HTTP server validated, not the request token', async () => {
        await withStatelessServer(
            async ({ call }) => {
                await call(
                    'resources/read',
                    { uri: DATASET_ITEMS_URI },
                    {
                        authInfo: { token: VALIDATED_TOKEN, clientId: '', scopes: [] },
                        meta: { apifyToken: REQUEST_TOKEN },
                    },
                );

                expect(readApiResource).toHaveBeenCalledWith(
                    DATASET_ITEMS_URI,
                    expect.objectContaining({ token: VALIDATED_TOKEN }),
                );
            },
            { token: SERVER_TOKEN },
        );
    });

    it('uses the request token when no token was validated', async () => {
        await withStatelessServer(
            async ({ call }) => {
                await call('resources/read', { uri: DATASET_ITEMS_URI }, { meta: { apifyToken: REQUEST_TOKEN } });

                expect(readApiResource).toHaveBeenCalledWith(
                    DATASET_ITEMS_URI,
                    expect.objectContaining({ token: REQUEST_TOKEN }),
                );
            },
            { token: SERVER_TOKEN },
        );
    });
});
