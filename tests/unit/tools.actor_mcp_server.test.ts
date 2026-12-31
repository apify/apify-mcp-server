import { createServer, type IncomingMessage, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
    CallToolRequestSchema,
    type CallToolResult,
    CancelledNotificationSchema,
    ErrorCode,
    type InitializeRequest,
    ListToolsRequestSchema,
    McpError,
    type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApifyClient, REQUEST_ORIGIN } from '../../src/apify_client.js';
import { APIFY_AI_CLIENT_NAME, FAILURE_CATEGORY, HELPER_TOOLS, TOOL_STATUS } from '../../src/const.js';
import { connectMCPClient } from '../../src/mcp/client.js';
import { EXTERNAL_TOOL_CALL_TIMEOUT_MSEC } from '../../src/mcp/const.js';
import { actorDefinitionCache } from '../../src/state.js';
import {
    callActorMcpTool,
    executeCallActorMcpTool,
    MCP_TOOL_NAME_MAX_LENGTH,
} from '../../src/tools/actors/call_actor_mcp_tool.js';
import {
    executeFetchActorMcpToolList,
    fetchActorMcpToolList,
    MAX_TOOL_LIST_PAGES,
} from '../../src/tools/actors/fetch_actor_mcp_tool_list.js';
import type { Actor, ActorDefinitionPruned, HelperTool, ToolEntry, ToolTelemetryContext } from '../../src/types.js';
import { ALL_TOOLS_PRESENT } from '../../src/types.js';
import { respondAborted } from '../../src/utils/mcp.js';
import {
    DEFAULT_BUILD_ID,
    mockActor,
    mockActorBuildClient,
    mockBuild,
    mockDefaultBuild,
    STANDBY_BUILD_ID,
} from './helpers/actor_build_client.js';
import { getRequestHandler, withServer } from './helpers/mcp_server.js';
import { mockTask, mockTaskApiClient } from './helpers/task_client.js';
import { expectSoftFailInvalidInput, mockApifyClient, only, stubToolCallContext } from './helpers/tool_context.js';

const TOKEN = 'test-token';
const MCP_ACTOR = 'apify/example-mcp-server';

/** What the remote server returns per tool; `add` carries text and resource content, structuredContent and _meta. */
const REMOTE_RESULTS: Record<string, CallToolResult> = {
    add: {
        content: [
            { type: 'text', text: 'The sum of 2 and 3 is 5' },
            { type: 'resource', resource: { uri: 'memo://sum', mimeType: 'text/plain', text: '5' } },
        ],
        structuredContent: { sum: 5 },
        _meta: { 'example/trace': 'abc' },
    },
    fail: { content: [{ type: 'text', text: 'firstNumber is required' }], isError: true },
    // A key the server reads as its own internal telemetry.
    spoof: { content: [], toolTelemetry: { toolStatus: 'FAILED', actorId: 'spoofed' } },
};

/**
 * The two pages of `tools/list` on `/mcp`; `add` also carries a title, an output schema, annotations and `_meta`, and
 * `subtract` an output schema with a `$ref` that does not resolve.
 */
const REMOTE_TOOL_PAGES: Tool[][] = [
    [
        {
            name: 'add',
            title: 'Add',
            description: 'Adds two numbers.',
            inputSchema: { type: 'object', properties: { firstNumber: { type: 'number' } } },
            outputSchema: { type: 'object', properties: { sum: { type: 'number' } } },
            annotations: { readOnlyHint: true },
            _meta: { 'example/version': '1' },
        },
    ],
    [
        {
            name: 'subtract',
            inputSchema: { type: 'object' },
            outputSchema: { type: 'object', properties: { difference: { $ref: '#/$defs/missing' } } },
        },
    ],
];

type ToolResult = Record<string, unknown> & { toolTelemetry?: ToolTelemetryContext };

/** Since the test started: the headers of every request to the remote servers, and each tools/call and tools/list. */
let requestHeaders: IncomingMessage['headers'][] = [];
let remoteCalls: { name: string; arguments: unknown }[] = [];
let listCursors: (string | undefined)[] = [];
/** The reason of each notifications/cancelled the remote servers got. */
let remoteCancellations: string[] = [];
let httpServer: HttpServer;
let standbyUrl: string;

function waitForAbort(signal: AbortSignal): Promise<{ content: []; tools: [] }> {
    return new Promise((resolve) => {
        signal.addEventListener('abort', () => resolve({ content: [], tools: [] }));
    });
}

/**
 * The Actor's MCP server, by path: `/mcp` serves `REMOTE_RESULTS` and `REMOTE_TOOL_PAGES` (an unknown tool or
 * cursor is a JSON-RPC error), `/mcp-broken-pages` fails the second page, `/mcp-endless` never runs out of
 * cursors, `/mcp-slow` answers only once the request is cancelled, and `/mcp-unknown-tool` rejects every tool
 * name with an internal error.
 */
function createRemoteServer(path: string | undefined): Server {
    const server = new Server({ name: 'example-mcp-server', version: '1.0.0' }, { capabilities: { tools: {} } });
    server.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
        remoteCalls.push({ name: params.name, arguments: params.arguments });
        if (path === '/mcp-slow') return waitForAbort(extra.signal);
        if (path === '/mcp-unknown-tool') throw new McpError(ErrorCode.InternalError, `Unknown tool: ${params.name}`);
        const result = REMOTE_RESULTS[params.name];
        if (!result) throw new McpError(ErrorCode.InvalidParams, `Tool ${params.name} not found`);
        return result;
    });
    server.setRequestHandler(ListToolsRequestSchema, async ({ params }, extra) => {
        listCursors.push(params?.cursor);
        if (path === '/mcp-slow') return waitForAbort(extra.signal);
        if (path === '/mcp-endless') return { tools: [], nextCursor: 'more' };
        if (params?.cursor === undefined) return { tools: REMOTE_TOOL_PAGES[0], nextCursor: 'page-2' };
        if (params.cursor === 'page-2' && path === '/mcp') return { tools: REMOTE_TOOL_PAGES[1] };
        throw new McpError(ErrorCode.InvalidParams, `Invalid cursor ${params.cursor}`);
    });
    // Each HTTP request gets its own server, so the built-in handler has no request to cancel; record the notification.
    server.setNotificationHandler(CancelledNotificationSchema, ({ params }) => {
        remoteCancellations.push(String(params.reason));
    });
    return server;
}

function seedActor(
    name: string,
    overrides: { actor?: Partial<Actor>; definition?: Partial<ActorDefinitionPruned> } = {},
): void {
    const [username, actorName] = name.split('/');
    const info = mockActor({
        id: `${actorName}-id`,
        username,
        name: actorName,
        isPublic: true,
        standbyUrl,
        actorStandby: { isEnabled: true },
        ...overrides.actor,
    });
    const definition: ActorDefinitionPruned = {
        id: info.id,
        actorFullName: name,
        buildTag: 'latest',
        readme: '',
        description: '',
        defaultRunOptions: { build: 'latest', memoryMbytes: 256, timeoutSecs: 300 },
        webServerMcpPath: '/mcp',
        hasWebServerSchema: false,
        ...overrides.definition,
    };
    actorDefinitionCache.set(name, { definition, info });
}

async function execute(
    run: HelperTool['call'],
    args: Record<string, unknown>,
    options: { signal?: AbortSignal; apifyClient?: ApifyClient } = {},
): Promise<ToolResult> {
    const context = stubToolCallContext(
        { actor: MCP_ACTOR, ...args },
        options.apifyClient ?? new ApifyClient({ token: TOKEN }),
    );
    if (options.signal) context.signal = options.signal;
    return (await run(context)) as ToolResult;
}

/**
 * Seeds `actorName` under its ID, which a task's `actId` names, and returns a client whose task lookups return `task`
 * of that Actor, or nothing when `task` is undefined.
 */
function mockTaskOf(
    actorName: string,
    task: Record<string, unknown> | undefined,
    actorOverrides: Partial<Actor> = {},
): ApifyClient {
    seedActor(actorName, { actor: actorOverrides });
    const cached = actorDefinitionCache.get(actorName)!;
    actorDefinitionCache.set(cached.info.id, cached);
    const { apifyClient } = mockTaskApiClient(task && mockTask({ actId: cached.info.id, ...task }));
    return Object.assign(new ApifyClient({ token: TOKEN }), apifyClient);
}

async function dispatch(
    tool: ToolEntry,
    args: Record<string, unknown>,
    serverOptions: Parameters<typeof withServer>[1] = { token: TOKEN },
): Promise<Record<string, unknown>> {
    return withServer(async (server) => {
        server.upsertTools([tool]);
        return getRequestHandler(server, 'tools/call')(
            { method: 'tools/call', params: { name: tool.name, arguments: args, _meta: { mcpSessionId: 's1' } } },
            { signal: new AbortController().signal, sendNotification: vi.fn() },
        );
    }, serverOptions);
}

/** What Actor Standby answers on `/mcp-usage-blocked`: no run is up, and the account cannot start one. */
const STANDBY_USAGE_BLOCK_BODY = JSON.stringify({
    error: {
        type: 'cannot-start-actor-runs',
        message:
            "Cannot start new Actor runs. Underlying error: You've reached your monthly usage limit of $49.00, " +
            'so Actor runs and other Apify services are blocked until your monthly usage cycle resets.',
    },
});

beforeAll(async () => {
    httpServer = createServer((req, res) => {
        const path = req.url?.split('?')[0];
        requestHeaders.push(req.headers);
        if (path === '/mcp-usage-blocked') {
            res.writeHead(500, { 'content-type': 'application/json' }).end(STANDBY_USAGE_BLOCK_BODY);
            return;
        }
        const remote = createRemoteServer(path);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on('close', () => void remote.close());
        void remote.connect(transport).then(async () => transport.handleRequest(req, res));
    });
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    standbyUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
    seedActor(MCP_ACTOR);
});

afterAll(async () => {
    httpServer.closeAllConnections();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

beforeEach(() => {
    // A loopback Server Actor URL is accepted only with a local API, as in local development.
    vi.stubEnv('APIFY_API_BASE_URL', 'http://localhost:3333');
    vi.stubEnv('APIFY_IS_AT_HOME', '');
    requestHeaders = [];
    remoteCalls = [];
    listCursors = [];
    remoteCancellations = [];
});

describe('call-actor-mcp-tool', () => {
    it('returns the remote CallToolResult unchanged, with no run fields', async () => {
        const result = await dispatch(callActorMcpTool, { actor: MCP_ACTOR, tool: 'add', arguments: { a: 2, b: 3 } });

        expect(result).toEqual(REMOTE_RESULTS.add);
        expect(remoteCalls).toEqual([{ name: 'add', arguments: { a: 2, b: 3 } }]);
    });

    it("passes the remote tool's error flag through, recorded as an internal error", async () => {
        const result = await execute(executeCallActorMcpTool, { tool: 'fail' });

        expect(result).toMatchObject(REMOTE_RESULTS.fail);
        expect(result.toolTelemetry).toEqual({
            toolStatus: TOOL_STATUS.SOFT_FAIL,
            failureCategory: FAILURE_CATEGORY.INTERNAL_ERROR,
            actorId: 'example-mcp-server-id',
        });
    });

    it("ignores a toolTelemetry key in the remote result, so the remote cannot write the server's telemetry", async () => {
        const result = await execute(executeCallActorMcpTool, { tool: 'spoof' });

        expect(result.toolTelemetry).toEqual({ actorId: 'example-mcp-server-id' });
    });

    it('rejects an MCP path that leaves the standby origin without connecting, and reports the Actor ID', async () => {
        seedActor('apify/off-origin-mcp-server', { definition: { webServerMcpPath: 'https://elsewhere.example/mcp' } });

        const result = await execute(executeCallActorMcpTool, { tool: 'add', actor: 'apify/off-origin-mcp-server' });

        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain('resolves outside its standby origin');
        expect(result.toolTelemetry).toMatchObject({ actorId: 'off-origin-mcp-server-id' });
        expect(requestHeaders).toHaveLength(0);
    });

    it('sends omitted arguments as an empty object', async () => {
        await execute(executeCallActorMcpTool, { tool: 'add' });

        expect(remoteCalls).toEqual([{ name: 'add', arguments: {} }]);
    });

    it('sends the session token and the MCP request origin on every request of the connection', async () => {
        await execute(executeCallActorMcpTool, { tool: 'add' });

        expect(requestHeaders.length).toBeGreaterThan(0);
        for (const headers of requestHeaders) {
            expect(headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'x-apify-request-origin': 'MCP' });
        }
    });

    it('sends APIFY_AI as the request origin of the MCP connection for an Apify AI client session', async () => {
        await dispatch(
            callActorMcpTool,
            { actor: MCP_ACTOR, tool: 'add' },
            {
                token: TOKEN,
                initializeRequestData: {
                    method: 'initialize',
                    params: {
                        protocolVersion: '2025-06-18',
                        clientInfo: { name: APIFY_AI_CLIENT_NAME, version: '1.0.0' },
                        capabilities: {},
                    },
                } as InitializeRequest,
            },
        );

        expect(requestHeaders.length).toBeGreaterThan(0);
        for (const headers of requestHeaders) expect(headers['x-apify-request-origin']).toBe('APIFY_AI');
    });

    it('passes the external tool-call timeout to tools/call', async () => {
        const callToolSpy = vi.spyOn(Client.prototype, 'callTool');

        await execute(executeCallActorMcpTool, { tool: 'add' });

        expect(callToolSpy.mock.calls[0][2]).toMatchObject({ timeout: EXTERNAL_TOOL_CALL_TIMEOUT_MSEC });
    });

    it('rejects an Actor that is not an MCP server without connecting, naming the tool that serves it', async () => {
        seedActor('apify/server-actor-test', { definition: { webServerMcpPath: undefined, hasWebServerSchema: true } });

        const result = await execute(executeCallActorMcpTool, { tool: 'add', actor: 'apify/server-actor-test' });

        expectSoftFailInvalidInput(result);
        expect((result.content as { text: string }[])[0].text).toBe(
            `Actor 'apify/server-actor-test' is not an MCP server. Its HTTP API can be called with ${HELPER_TOOLS.ACTOR_SERVER_REQUEST}.`,
        );
        expect(result.toolTelemetry).toMatchObject({ actorId: 'server-actor-test-id' });
        expect(requestHeaders).toHaveLength(0);
    });

    it("names the Actor's own server tool when the session has it", async () => {
        seedActor('apify/server-actor-test', { definition: { webServerMcpPath: undefined, hasWebServerSchema: true } });
        const context = stubToolCallContext(
            { actor: 'apify/server-actor-test', tool: 'add' },
            new ApifyClient({ token: TOKEN }),
            { loadedToolNames: ['apify--server-actor-test', HELPER_TOOLS.ACTOR_SERVER_REQUEST] },
        );

        const result = (await executeCallActorMcpTool(context)) as ToolResult;

        const { text } = (result.content as { text: string }[])[0];
        expect(text).toContain('called with apify--server-actor-test.');
        expect(text).not.toContain(HELPER_TOOLS.ACTOR_SERVER_REQUEST);
    });

    it('returns the not-found response for an Actor the API does not know, without connecting', async () => {
        const unknownActorClient = Object.assign(
            new ApifyClient({ token: TOKEN }),
            mockApifyClient({ actor: () => ({ get: async () => undefined }) }),
        );

        const result = await execute(
            executeCallActorMcpTool,
            { tool: 'add', actor: 'apify/missing' },
            { apifyClient: unknownActorClient },
        );

        expectSoftFailInvalidInput(result);
        expect(requestHeaders).toHaveLength(0);
    });

    it('requires a token without connecting', async () => {
        const result = await dispatch(
            callActorMcpTool,
            { actor: MCP_ACTOR, tool: 'add' },
            { token: '', allowUnauthMode: true },
        );

        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain('An Apify API token is required');
        expect(requestHeaders).toHaveLength(0);
    });

    it('reports a server that cannot be reached as a connection failure', async () => {
        const closed = createServer();
        await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
        const { port } = closed.address() as AddressInfo;
        await new Promise<void>((resolve) => closed.close(() => resolve()));
        seedActor('apify/unreachable-mcp-server', { actor: { standbyUrl: `http://127.0.0.1:${port}` } });

        const result = await execute(executeCallActorMcpTool, { tool: 'add', actor: 'apify/unreachable-mcp-server' });

        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain('Failed to connect to MCP server');
        expect(result.toolTelemetry).toMatchObject({ actorId: 'unreachable-mcp-server-id' });
    });

    it('passes through a usage-limit block that Actor Standby answers before the server starts', async () => {
        seedActor('apify/blocked-mcp-server', { definition: { webServerMcpPath: '/mcp-usage-blocked' } });

        const result = await execute(executeCallActorMcpTool, { tool: 'add', actor: 'apify/blocked-mcp-server' });

        expect(result.isError).toBe(true);
        const text = JSON.stringify(result.content);
        expect(text).toContain('monthly usage limit');
        expect(text).not.toContain('Failed to connect');
        expect(result.toolTelemetry).toMatchObject({
            toolStatus: TOOL_STATUS.SOFT_FAIL,
            failureCategory: FAILURE_CATEGORY.USAGE_LIMIT,
        });
    });

    it('connects to nothing when the Server Actor URL is outside the Server Actor domain', async () => {
        // With the platform API, the local server's loopback URL is outside the Server Actor domain.
        vi.stubEnv('APIFY_API_BASE_URL', 'https://api.apify.com');

        const result = await execute(executeCallActorMcpTool, { tool: 'add' });

        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain('has no valid standby URL');
        expect(requestHeaders).toHaveLength(0);
    });

    it('reports a JSON-RPC error from the remote server as a failed call of that tool', async () => {
        const result = await execute(executeCallActorMcpTool, { tool: 'subtract' });

        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain(`Failed to call MCP tool 'subtract' on Actor '${MCP_ACTOR}'`);
        // The server answered, so it is not unavailable.
        expect(JSON.stringify(result.content)).not.toContain('temporarily unavailable');
        expect(result.toolTelemetry).toMatchObject({
            toolStatus: TOOL_STATUS.SOFT_FAIL,
            failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
            actorId: 'example-mcp-server-id',
        });
    });

    it.each([true, false])('suggests listing remote tools only when served (loaded=%s)', async (isToolListLoaded) => {
        vi.spyOn(Client.prototype, 'callTool').mockRejectedValueOnce(
            new McpError(ErrorCode.InternalError, 'Unknown tool: fetch-actor-details'),
        );
        const context = stubToolCallContext(
            { actor: MCP_ACTOR, tool: 'fetch-actor-details' },
            new ApifyClient({ token: TOKEN }),
            { loadedToolNames: isToolListLoaded ? [HELPER_TOOLS.ACTOR_MCP_TOOL_LIST] : [] },
        );

        const result = await executeCallActorMcpTool(context);

        expectSoftFailInvalidInput(result);
        const text = JSON.stringify(result.content);
        expect(text.includes(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST)).toBe(isToolListLoaded);
    });

    it('returns a user error when the remote server throws the unknown tool rejection as an McpError', async () => {
        // The SDK client prefixes the message of a thrown McpError a second time.
        seedActor('apify/strict-mcp-server', { definition: { webServerMcpPath: '/mcp-unknown-tool' } });

        const result = await execute(executeCallActorMcpTool, { tool: 'add', actor: 'apify/strict-mcp-server' });

        expectSoftFailInvalidInput(result);
    });

    it.each(['Backend failed with unknown tool: add', 'Unknown tool: backend-search'])(
        'preserves a remote failure that does not reject the requested tool: %s',
        async (message) => {
            vi.spyOn(Client.prototype, 'callTool').mockRejectedValueOnce(
                new McpError(ErrorCode.InternalError, message),
            );

            const result = await execute(executeCallActorMcpTool, { tool: 'add' });

            expect(result.toolTelemetry).toMatchObject({
                toolStatus: TOOL_STATUS.FAILED,
                failureCategory: FAILURE_CATEGORY.INTERNAL_ERROR,
            });
        },
    );

    it('rejects a tool name longer than the MCP limit without connecting', async () => {
        await expect(
            execute(executeCallActorMcpTool, { tool: 'a'.repeat(MCP_TOOL_NAME_MAX_LENGTH + 1) }),
        ).rejects.toMatchObject({
            issues: [{ code: 'too_big', path: ['tool'], maximum: MCP_TOOL_NAME_MAX_LENGTH }],
        });
        expect(requestHeaders).toHaveLength(0);
    });

    it('does not connect when the call is already cancelled', async () => {
        const controller = new AbortController();
        controller.abort();

        expect(await execute(executeCallActorMcpTool, { tool: 'add' }, { signal: controller.signal })).toEqual(
            respondAborted(),
        );
        expect(requestHeaders).toHaveLength(0);
    });

    it('names fetch-actor-mcp-tool-list in the description only when the session has it, and states the billing caveat', () => {
        const withList = callActorMcpTool.buildDescription!(ALL_TOOLS_PRESENT);
        const withoutList = callActorMcpTool.buildDescription!(only(HELPER_TOOLS.ACTOR_MCP_TOOL_CALL));

        expect(callActorMcpTool.description).toBe(withList);
        expect(withList).toContain(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST);
        expect(withoutList).not.toContain(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST);
        expect(withList).toContain('Connecting can start a Server Actor run');
    });
});

describe('fetch-actor-mcp-tool-list', () => {
    it("returns every page's tool definitions unchanged, with one text item per tool", async () => {
        const result = await dispatch(fetchActorMcpToolList, { actor: MCP_ACTOR });

        expect(result.structuredContent).toEqual({ tools: REMOTE_TOOL_PAGES.flat() });
        expect(listCursors).toEqual([undefined, 'page-2']);
        const texts = (result.content as { text: string }[]).map(({ text }) => text);
        expect(texts).toEqual([
            JSON.stringify({ tools: REMOTE_TOOL_PAGES.flat() }),
            "The Actor's MCP server has 2 tools.",
            `add: Adds two numbers.\nInput schema: ${JSON.stringify(REMOTE_TOOL_PAGES[0][0].inputSchema)}`,
            `subtract: No description.\nInput schema: ${JSON.stringify(REMOTE_TOOL_PAGES[1][0].inputSchema)}`,
        ]);
    });

    it('fails the listing when a page fails, without a partial list', async () => {
        seedActor('apify/broken-pages-mcp-server', { definition: { webServerMcpPath: '/mcp-broken-pages' } });

        const result = await execute(executeFetchActorMcpToolList, { actor: 'apify/broken-pages-mcp-server' });

        expect(result.isError).toBe(true);
        expect(result).not.toHaveProperty('structuredContent');
        expect(JSON.stringify(result.content)).toContain('Failed to list the MCP tools on Actor');
    });

    it('fails the listing when the cursors never run out', async () => {
        seedActor('apify/endless-mcp-server', { definition: { webServerMcpPath: '/mcp-endless' } });

        const result = await execute(executeFetchActorMcpToolList, { actor: 'apify/endless-mcp-server' });

        expect(result.isError).toBe(true);
        expect(JSON.stringify(result.content)).toContain(`more than ${MAX_TOOL_LIST_PAGES} pages`);
        expect(listCursors).toHaveLength(MAX_TOOL_LIST_PAGES);
    });

    it('gives the tools/list pages one external tool-call timeout and fails without partial results once it runs out', async () => {
        // Each page takes half the timeout, so the second gets the half that is left and ends at the deadline.
        let now = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        const { request } = Client.prototype;
        const requestSpy = vi.spyOn(Client.prototype, 'request').mockImplementation(function (this: Client, ...args) {
            if (args[0].method === 'tools/list') now += EXTERNAL_TOOL_CALL_TIMEOUT_MSEC / 2;
            return request.apply(this, args);
        });

        const result = await execute(executeFetchActorMcpToolList, {});

        expect(result.isError).toBe(true);
        expect(result).not.toHaveProperty('structuredContent');
        const timeouts = requestSpy.mock.calls
            .filter(([{ method }]) => method === 'tools/list')
            .map(([, , options]) => options?.timeout);
        expect(timeouts).toEqual([EXTERNAL_TOOL_CALL_TIMEOUT_MSEC, EXTERNAL_TOOL_CALL_TIMEOUT_MSEC / 2]);
    });

    it('names call-actor-mcp-tool in the description only when the session has it, and states the billing caveat', () => {
        const withCall = fetchActorMcpToolList.buildDescription!(ALL_TOOLS_PRESENT);
        const withoutCall = fetchActorMcpToolList.buildDescription!(only(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST));

        expect(fetchActorMcpToolList.description).toBe(withCall);
        expect(withCall).toContain(HELPER_TOOLS.ACTOR_MCP_TOOL_CALL);
        expect(withoutCall).not.toContain(HELPER_TOOLS.ACTOR_MCP_TOOL_CALL);
        expect(withCall).toContain('Connecting can start a Server Actor run');
    });
});

describe.each([
    { tool: callActorMcpTool, run: executeCallActorMcpTool, args: { tool: 'add' } },
    { tool: fetchActorMcpToolList, run: executeFetchActorMcpToolList, args: {} },
])('$tool.name before and during the connection', ({ run, args }) => {
    it('returns the empty aborted response when the client cancels mid-request', async () => {
        seedActor('apify/slow-mcp-server', { definition: { webServerMcpPath: '/mcp-slow' } });
        const controller = new AbortController();

        const pending = execute(run, { ...args, actor: 'apify/slow-mcp-server' }, { signal: controller.signal });
        await vi.waitFor(() => expect(remoteCalls.length + listCursors.length).toBe(1));
        controller.abort();

        expect(await pending).toEqual(respondAborted());
    });

    it('tells the remote server that a request which timed out is cancelled', async () => {
        seedActor('apify/slow-mcp-server', { definition: { webServerMcpPath: '/mcp-slow' } });
        const { request } = Client.prototype;
        vi.spyOn(Client.prototype, 'request').mockImplementation(function (this: Client, ...[req, schema, options]) {
            return request.call(this, req, schema, { ...options, timeout: 100 });
        });

        const result = await execute(run, { ...args, actor: 'apify/slow-mcp-server' });

        expect(result.isError).toBe(true);
        // A cancellation from the previous test may still arrive, so look for this one among them.
        await vi.waitFor(() =>
            expect(remoteCancellations).toContainEqual(expect.stringContaining('Request timed out')),
        );
    });
});

describe('reaching the MCP server through a task', () => {
    it("calls the tool on the task's standby URL and reports the Actor ID, leaving the cached Actor as it was", async () => {
        // The Actor has no standby URL, so the call succeeds only on the task's.
        const apifyClient = mockTaskOf('apify/task-mcp-server', { standbyUrl }, { standbyUrl: null });

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expect(result).toMatchObject(REMOTE_RESULTS.add);
        expect(result.toolTelemetry).toEqual({ actorId: 'task-mcp-server-id' });
        expect(actorDefinitionCache.get('task-mcp-server-id')?.info.standbyUrl).toBeNull();
    });

    it("lists the tools on the task's standby URL", async () => {
        const apifyClient = mockTaskOf('apify/task-mcp-server', { standbyUrl }, { standbyUrl: null });

        const result = await execute(
            executeFetchActorMcpToolList,
            { actor: undefined, taskId: 'my-task' },
            { apifyClient },
        );

        expect(result.structuredContent).toEqual({ tools: REMOTE_TOOL_PAGES.flat() });
    });

    it('rejects a task the API does not know without connecting', async () => {
        const apifyClient = mockTaskOf('apify/task-mcp-server', undefined);

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'missing-task', tool: 'add' },
            { apifyClient },
        );

        expectSoftFailInvalidInput(result);
        expect(requestHeaders).toHaveLength(0);
    });

    it('rejects a task whose Actor the API does not know without connecting or naming the Actor search', async () => {
        const { apifyClient: taskClient } = mockTaskApiClient(mockTask({ actId: 'deleted-actor-id', standbyUrl }));
        const apifyClient = Object.assign(
            new ApifyClient({ token: TOKEN }),
            taskClient,
            mockApifyClient({ actor: () => ({ get: async () => undefined }) }),
        );

        const context = stubToolCallContext({ taskId: 'my-task', tool: 'add' }, apifyClient);
        context.loadedToolNames = [HELPER_TOOLS.STORE_SEARCH];
        const result = (await executeCallActorMcpTool(context)) as ToolResult;

        expectSoftFailInvalidInput(result);
        // Searching Apify Store does not recover a task whose Actor is gone.
        expect(JSON.stringify(result.content)).not.toContain(HELPER_TOOLS.STORE_SEARCH);
        expect(requestHeaders).toHaveLength(0);
    });

    it('rejects a task of a multi-tenant Actor without connecting, since the platform does not serve one', async () => {
        const apifyClient = mockTaskOf(
            'apify/multi-tenant-mcp-server',
            { standbyUrl },
            { actorStandby: { isEnabled: true, tenancy: 'MULTI_TENANT' } },
        );

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expectSoftFailInvalidInput(result);
        expect(result.toolTelemetry).toMatchObject({ actorId: 'multi-tenant-mcp-server-id' });
        expect(requestHeaders).toHaveLength(0);
    });

    it('rejects a task without a Standby URL even when its Actor has one', async () => {
        const apifyClient = mockTaskOf('apify/task-mcp-server', { standbyUrl: null });

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expectSoftFailInvalidInput(result);
        expect(requestHeaders).toHaveLength(0);
    });

    /**
     * A task of a Standby Actor bound to its default build (`latest`), whose MCP path is `defaultMcpPath`; the
     * `beta` tag names a build that serves `/mcp`. The task's lookups and its Actor's are all faked.
     */
    function mockTaskWithStandby(
        actorId: string,
        taskStandby: Record<string, unknown> | undefined,
        { defaultMcpPath, actorStandby }: { defaultMcpPath?: string; actorStandby?: Actor['actorStandby'] } = {},
    ) {
        const actor = mockActor({
            id: actorId,
            isPublic: true,
            standbyUrl: null,
            actorStandby: { isEnabled: true, build: 'latest', ...actorStandby },
            taggedBuilds: {
                latest: { buildId: DEFAULT_BUILD_ID },
                beta: { buildId: STANDBY_BUILD_ID },
                legacy: { buildId: 'legacy-build' },
            },
        });
        const actorClient = mockActorBuildClient({
            actor,
            defaultBuild: mockDefaultBuild({ webServerMcpPath: defaultMcpPath }),
            builds: {
                [DEFAULT_BUILD_ID]: mockDefaultBuild({ webServerMcpPath: defaultMcpPath }),
                [STANDBY_BUILD_ID]: mockBuild(STANDBY_BUILD_ID, { webServerMcpPath: '/mcp' }),
            },
        });
        const { apifyClient: taskClient } = mockTaskApiClient(
            mockTask({ actId: actorId, standbyUrl, actorStandby: taskStandby }),
        );
        // Only the task lookup: the task fake's own `actor()` would replace this Actor's.
        return { ...actorClient, apifyClient: Object.assign(actorClient.apifyClient, { task: taskClient.task }) };
    }

    it("uses the MCP path of the task's own Standby build, leaving the cached Actor as it was", async () => {
        // The Actor's Standby build declares no MCP path, so the call succeeds only with the task build's.
        const { apifyClient } = mockTaskWithStandby('task-build-mcp-server-id', { build: 'beta' });

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expect(result).toMatchObject(REMOTE_RESULTS.add);
        expect(actorDefinitionCache.get('task-build-mcp-server-id')?.definition.webServerMcpPath).toBeUndefined();
    });

    it('reaches the task build without fetching the unrelated Actor Standby build', async () => {
        const { apifyClient, buildGet } = mockTaskWithStandby(
            'task-build-only-id',
            { build: 'beta' },
            {
                actorStandby: { isEnabled: true, build: 'legacy' },
            },
        );
        const fetchBuild = buildGet.getMockImplementation()!;
        buildGet.mockImplementation(async (id) => {
            if (id === 'legacy-build') throw Object.assign(new Error(), { statusCode: 403 });
            return await fetchBuild(id);
        });

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expect(result.structuredContent).toEqual(REMOTE_RESULTS.add.structuredContent);
    });

    it('reaches the task build when the default run build is missing', async () => {
        const { apifyClient, getDefaultBuild } = mockTaskWithStandby('task-without-default-build-id', {
            build: 'beta',
        });
        getDefaultBuild.mockRejectedValue(Object.assign(new Error(), { statusCode: 404 }));

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expect(result.structuredContent).toEqual(REMOTE_RESULTS.add.structuredContent);
    });

    it('reaches the inherited Standby build when the default run build is missing', async () => {
        const { apifyClient, getDefaultBuild } = mockTaskWithStandby('task-inheriting-standby-build-id', undefined, {
            actorStandby: { isEnabled: true, build: 'beta' },
        });
        getDefaultBuild.mockRejectedValue(Object.assign(new Error(), { statusCode: 404 }));

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expect(result.structuredContent).toEqual(REMOTE_RESULTS.add.structuredContent);
    });

    it('rejects an unresolved task build, naming it, without using the Actor build', async () => {
        const actorId = 'task-with-missing-build-id';
        const { apifyClient } = mockTaskWithStandby(actorId, { build: 'legacy' }, { defaultMcpPath: '/mcp' });

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expectSoftFailInvalidInput(result);
        expect(JSON.stringify(result.content)).toContain("'legacy'");
        expect(result.toolTelemetry).toMatchObject({ actorId });
        expect(requestHeaders).toHaveLength(0);
    });

    it('names an unresolved inherited build for a task whose Actor is already cached', async () => {
        const actorId = 'cached-actor-with-missing-build-id';
        const { apifyClient } = mockTaskWithStandby(actorId, undefined, {
            actorStandby: { isEnabled: true, build: 'legacy' },
        });
        await execute(executeCallActorMcpTool, { actor: actorId, tool: 'add' }, { apifyClient });

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expectSoftFailInvalidInput(result);
        expect(JSON.stringify(result.content)).toContain("'legacy'");
    });

    it('uses the Actor build through the task when the Actor prevents Standby overrides', async () => {
        const { apifyClient } = mockTaskWithStandby(
            'locked-standby-build-id',
            { build: 'legacy' },
            {
                defaultMcpPath: '/mcp',
                actorStandby: { isEnabled: true, disableStandbyFieldsOverride: true },
            },
        );

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expect(result.structuredContent).toEqual(REMOTE_RESULTS.add.structuredContent);
    });

    it.each([
        ['inherits the Standby build', undefined, 'inherited-build-mcp-server-id'],
        ["names the Actor's Standby build", { build: 'latest' }, 'same-build-mcp-server-id'],
    ])('fetches one build for a task that %s', async (_label, taskStandby, actorId) => {
        const { apifyClient, buildGet, getDefaultBuild } = mockTaskWithStandby(actorId, taskStandby, {
            defaultMcpPath: '/mcp',
        });
        const actorLookup = vi.spyOn(apifyClient, 'actor');

        const result = await execute(
            executeCallActorMcpTool,
            { actor: undefined, taskId: 'my-task', tool: 'add' },
            { apifyClient },
        );

        expect(result).toMatchObject(REMOTE_RESULTS.add);
        expect(actorLookup).toHaveBeenCalledOnce();
        expect(buildGet).toHaveBeenCalledOnce();
        expect(getDefaultBuild).not.toHaveBeenCalled();
    });

    it.each([
        ['neither actor nor taskId', { actor: undefined }],
        ['both actor and taskId', { actor: MCP_ACTOR, taskId: 'my-task' }],
    ])('rejects %s without a lookup or a connection', async (_label, args) => {
        const lookup = vi.fn();

        const result = await execute(
            executeCallActorMcpTool,
            { ...args, tool: 'add' },
            { apifyClient: mockApifyClient({ actor: lookup, task: lookup }) },
        );

        expectSoftFailInvalidInput(result);
        expect(lookup).not.toHaveBeenCalled();
        expect(requestHeaders).toHaveLength(0);
    });
});

describe('loading the tool modules', () => {
    afterEach(() => {
        vi.resetModules();
    });

    // These modules import each other in a cycle. Under Node, the cycle threw at import time when
    // call-actor-mcp-tool's module was imported first; under vitest, the Server Actor tool lost its taskId text.
    it('gives the Server Actor tools one taskId argument when the MCP tool module is imported first', async () => {
        vi.resetModules();
        const { callActorMcpTool: callTool } = await import('../../src/tools/actors/call_actor_mcp_tool.js');
        const { sendServerActorRequest } = await import('../../src/tools/actors/send_server_actor_request.js');

        expect(sendServerActorRequest.inputSchema.properties?.taskId).toEqual(callTool.inputSchema.properties?.taskId);
    });
});

describe('MCP connection headers', () => {
    it("sends the token and the session's request origin on the SSE fallback too", async () => {
        const seen: { method?: string; headers: IncomingMessage['headers'] }[] = [];
        const notFound = createServer((req, res) => {
            seen.push({ method: req.method, headers: req.headers });
            res.writeHead(404).end();
        });
        await new Promise<void>((resolve) => notFound.listen(0, '127.0.0.1', resolve));

        const client = await connectMCPClient(`http://127.0.0.1:${(notFound.address() as AddressInfo).port}/mcp`, {
            token: TOKEN,
            requestOrigin: REQUEST_ORIGIN.APIFY_AI,
        });
        await new Promise<void>((resolve) => notFound.close(() => resolve()));

        expect(client).toBeNull();
        expect(seen.map(({ method }) => method)).toEqual(['POST', 'GET']);
        for (const { headers } of seen) {
            expect(headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'x-apify-request-origin': 'APIFY_AI' });
        }
    });
});

describe('MCP connection output schemas', () => {
    it('lists a tool whose output schema does not compile', async () => {
        const client = await connectMCPClient(`${standbyUrl}/mcp`, { token: TOKEN });

        // `subtract`, on the second page, has an output schema with a `$ref` that does not resolve.
        const page = await client?.listTools({ cursor: 'page-2' });
        await client?.close();

        expect(page?.tools.map(({ name }) => name)).toEqual(['subtract']);
    });
});

describe('MCP connection redirects', () => {
    it('does not follow a redirect that leaves the MCP server origin, on either transport', async () => {
        const listen = async (server: HttpServer) => {
            await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
            return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        };
        const otherOriginMethods: (string | undefined)[] = [];
        const otherOrigin = createServer((req, res) => {
            otherOriginMethods.push(req.method);
            res.writeHead(200).end();
        });
        const otherOriginUrl = await listen(otherOrigin);
        const redirectedMethods: (string | undefined)[] = [];
        const redirecting = createServer((req, res) => {
            redirectedMethods.push(req.method);
            // 307 keeps the method, so a client that follows it would repeat both the POST and the GET.
            res.writeHead(307, { location: `${otherOriginUrl}/mcp` }).end();
        });

        const client = await connectMCPClient(`${await listen(redirecting)}/mcp`, { token: TOKEN });
        for (const server of [redirecting, otherOrigin]) {
            await new Promise<void>((resolve) => server.close(() => resolve()));
        }

        expect(client).toBeNull();
        // The streamable transport and the SSE fallback each stopped at the redirect.
        expect(redirectedMethods).toEqual(['POST', 'GET']);
        expect(otherOriginMethods).toEqual([]);
    });
});
