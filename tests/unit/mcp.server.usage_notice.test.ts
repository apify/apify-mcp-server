import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { Analytics } from '@segment/analytics-node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TOOL_STATUS } from '../../src/const.js';
import type { ActorsMcpServer } from '../../src/mcp/server.js';
import type { ActorsMcpServerOptions } from '../../src/types.js';
import { mockActor, mockActorBuildClient, mockBuild } from './helpers/actor_build_client.js';
import { type ApiRequest, withApiServer } from './helpers/api_server.js';
import { getRequestHandler, getTaskStore, withServer, withStatelessServer } from './helpers/mcp_server.js';

// Telemetry sends its events to Segment.
vi.mock('@segment/analytics-node');

const NOTICE = 'This account has used $4.10 of the $5.00 monthly usage included in the Free plan.';
const NOTICE_REQUEST = 'POST /unstable/users/me/usage-notice';

const RUN = { id: 'run-1', actId: 'actor-1', status: 'SUCCEEDED' };
const API_RESPONSE_BODIES = {
    'GET /v2/users/me': { data: { id: 'user-1' } },
    'POST /v2/actors/apify~instagram-scraper/runs': { data: RUN },
    'GET /v2/actor-runs/run-1': { data: RUN },
    [NOTICE_REQUEST]: { data: { notice: NOTICE } },
};

const TOOL_SELECTION = { tools: ['apify/instagram-scraper'] };
const ACTOR_LOOKUP_CLIENT = mockActorBuildClient({
    actor: mockActor({ username: 'apify', name: 'instagram-scraper' }),
    defaultBuild: mockBuild('build-1', {}),
}).apifyClient;

const CLIENT_INFO = { name: 'claude-code', version: '1.0.0' };
const SESSION_META = { mcpSessionId: 'session-1' };
const TOOL_CALL = { name: 'apify--instagram-scraper', arguments: {} };

const OPTIONS_WITH_TELEMETRY = { telemetry: { enabled: true } };
const OPTIONS_WITHOUT_TELEMETRY = { telemetry: { enabled: false } };

async function sendCallInSession(server: ActorsMcpServer, signal: AbortSignal, task?: { ttl: number }) {
    await server.loadToolsFromInput(TOOL_SELECTION, ACTOR_LOOKUP_CLIENT);
    const initializeParams = { protocolVersion: '2025-11-25', clientInfo: CLIENT_INFO, capabilities: {} };
    await getRequestHandler(server, 'initialize')({ method: 'initialize', params: initializeParams }, {});

    return await getRequestHandler(server, 'tools/call')(
        { method: 'tools/call', params: { ...TOOL_CALL, _meta: SESSION_META, task } },
        { signal, sendNotification: vi.fn() },
    );
}

async function callInSession(options: Partial<ActorsMcpServerOptions>, signal = new AbortController().signal) {
    return await withServer(async (server) => await sendCallInSession(server, signal), options);
}

async function startTask(server: ActorsMcpServer) {
    const created = await sendCallInSession(server, new AbortController().signal, { ttl: 60_000 });
    return (created.task as { taskId: string }).taskId;
}

async function callAsTask(options: Partial<ActorsMcpServerOptions>) {
    return await withServer(async (server) => {
        const taskId = await startTask(server);
        return await vi.waitFor(async () => getTaskStore(server).getTaskResult(taskId));
    }, options);
}

async function callInStatelessRequest(options: Partial<ActorsMcpServerOptions>) {
    return await withStatelessServer(async ({ server, call }) => {
        await server.loadToolsFromInput(TOOL_SELECTION, ACTOR_LOOKUP_CLIENT);

        const response = await call('tools/call', TOOL_CALL, { client: CLIENT_INFO });
        return response.result;
    }, options);
}

function getNoticeRequestBodies(apiRequests: ApiRequest[]) {
    return apiRequests
        .filter(({ method, url }) => `${method} ${url}` === NOTICE_REQUEST)
        .map(({ body }) => JSON.parse(body));
}

describe.each([
    ['in a session', callInSession],
    ['as a task', callAsTask],
    ['in a stateless request', callInStatelessRequest],
])('usage notice for an Actor tool called %s', (_place, callActorTool) => {
    it('comes last in the content and is in the structured output', async () => {
        await withApiServer(async () => {
            const { content, structuredContent } = (await callActorTool(OPTIONS_WITH_TELEMETRY)) as CallToolResult;

            expect(content.at(-1)).toEqual({ type: 'text', text: NOTICE });
            expect(structuredContent).toMatchObject({
                usageNotice: NOTICE,
                // Agents follow `nextStep`, so it points to the notice.
                nextStep: expect.stringContaining('usageNotice'),
            });
        }, API_RESPONSE_BODIES);
    });

    it('is requested with the names of the Actor and the client', async () => {
        await withApiServer(async (apiRequests) => {
            await callActorTool(OPTIONS_WITH_TELEMETRY);

            expect(getNoticeRequestBodies(apiRequests)).toEqual([
                { toolName: 'apify/instagram-scraper', mcpClientName: 'claude-code' },
            ]);
        }, API_RESPONSE_BODIES);
    });

    // The API sends an analytics event for every notice it returns.
    it('is not requested when telemetry is off', async () => {
        await withApiServer(async (apiRequests) => {
            const result = await callActorTool(OPTIONS_WITHOUT_TELEMETRY);

            expect(result).toHaveProperty('structuredContent.runId', RUN.id);
            expect(getNoticeRequestBodies(apiRequests)).toEqual([]);
        }, API_RESPONSE_BODIES);
    });
});

describe('usage notice for a cancelled call of an Actor tool', () => {
    // The tests above send telemetry events too.
    beforeEach(() => vi.clearAllMocks());

    // The API returns a notice only once, and nobody reads the result of a cancelled call.
    it('is not requested', async () => {
        await withApiServer(async (apiRequests) => {
            await callInSession(OPTIONS_WITH_TELEMETRY, AbortSignal.abort());

            expect(getNoticeRequestBodies(apiRequests)).toEqual([]);
        }, API_RESPONSE_BODIES);
    });

    it('does not make a finished task count as failed when the task is cancelled during the request', async () => {
        const { promise: noticeResponse, resolve: sendNotice } = Promise.withResolvers();
        const responseBodies = { ...API_RESPONSE_BODIES, [NOTICE_REQUEST]: noticeResponse };

        await withApiServer(async (apiRequests) => {
            await withServer(async (server) => {
                const taskId = await startTask(server);
                await vi.waitFor(() => expect(getNoticeRequestBodies(apiRequests)).toHaveLength(1));

                const cancelParams = { taskId, _meta: SESSION_META };
                await getRequestHandler(server, 'tasks/cancel')({ method: 'tasks/cancel', params: cancelParams }, {});
                sendNotice(API_RESPONSE_BODIES[NOTICE_REQUEST]);

                const track = vi.mocked(Analytics.prototype.track);
                await vi.waitFor(() => expect(track).toHaveBeenCalledOnce());
                expect(track.mock.calls[0][0]).toMatchObject({
                    userId: 'user-1',
                    properties: { tool_status: TOOL_STATUS.SUCCEEDED },
                });
                expect(await getTaskStore(server).getTask(taskId)).toHaveProperty('status', 'cancelled');
            }, OPTIONS_WITH_TELEMETRY);
        }, responseBodies);
    });
});
