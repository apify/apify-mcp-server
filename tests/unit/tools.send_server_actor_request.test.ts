import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { gzipSync } from 'node:zlib';

import Ajv from 'ajv';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApifyClient } from '../../src/apify_client.js';
import {
    defaults,
    FAILURE_CATEGORY,
    HELPER_TOOLS,
    MAX_INLINE_BYTES,
    RAG_WEB_BROWSER,
    TOOL_STATUS,
    WEB_SEARCH,
} from '../../src/const.js';
import { actorDefinitionCache } from '../../src/state.js';
import { actorNameToToolName } from '../../src/tools/actor_tool_naming.js';
import { getServerActorsAsTools } from '../../src/tools/actors/actor_tools_factory.js';
import {
    executeSendServerActorRequest,
    RECOVERY_MAX_OPERATIONS,
    sendServerActorRequest,
} from '../../src/tools/actors/send_server_actor_request.js';
import { serverActorRequestOutputSchema } from '../../src/tools/structured_output_schemas.js';
import type {
    Actor,
    ActorDefinitionPruned,
    HelperTool,
    ServerActorToolInfo,
    ToolTelemetryContext,
} from '../../src/types.js';
import { ACTOR_TENANCY } from '../../src/types.js';
import { respondAborted } from '../../src/utils/mcp.js';
import { mockActor } from './helpers/actor_build_client.js';
import { getRequestHandler, withServer } from './helpers/mcp_server.js';
import { mockTask, mockTaskApiClient } from './helpers/task_client.js';
import {
    expectSchemaConformingStructuredContent,
    expectSoftFailInvalidInput,
    mockApifyClient,
    only,
    stubToolCallContext,
    type TextToolResult,
} from './helpers/tool_context.js';

const TOKEN = 'test-token';
const SERVER_ACTOR = 'apify/server-actor-test';

type ReceivedRequest = { method: string; url: string; headers: IncomingMessage['headers']; body: string };
type ToolResult = TextToolResult & { toolTelemetry?: ToolTelemetryContext };

/** Where the local Actor server records requests; `recordRequests` gives each test its own list. */
let recording: ReceivedRequest[] = [];
let server: Server;
let standbyUrl: string;

/**
 * The fixture endpoints the tool is specified against (DEVELOPMENT.md), served locally. `/status/{code}` echoes
 * the Authorization header, which the real router strips, so the error-body masking can be checked here.
 */
async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString('utf8');
    recording.push({ method: req.method!, url: req.url!, headers: req.headers, body });
    const url = new URL(req.url!, standbyUrl);
    const n = Number(url.searchParams.get('n'));
    switch (url.pathname) {
        case '/echo':
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
                JSON.stringify({ query: Object.fromEntries(url.searchParams), body: body ? JSON.parse(body) : null }),
            );
            return;
        case '/fetch':
            res.writeHead(404, { 'content-type': 'application/json' });
            res.end(
                JSON.stringify({
                    code: 'NOT_FOUND',
                    error: 'There is nothing at route GET /fetch. A "url" query parameter is required.',
                }),
            );
            return;
        case '/escaped-error-token':
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: TOKEN }).replace('test-token', '\\u0074est-token'));
            return;
        case '/escaped-token-number':
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end('{"n": 12345678901234567890, "error": "\\u0074est-token"}');
            return;
        case '/escaped-token-cut':
            // An escaped token before a string the limit cuts: the body no longer parses whole.
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(`{"error":"\\u0074est-token","pad":"${'a'.repeat(MAX_INLINE_BYTES)}"}`);
            return;
        case '/escaped-token-cut-inside': {
            // The limit cuts inside the string that carries the escaped token, after it: the last literal is unterminated.
            const pad = 'a'.repeat(MAX_INLINE_BYTES / 2);
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(`{"pad":"${pad}","error":"\\u0074est-token${'b'.repeat(MAX_INLINE_BYTES)}\\u0074est-token"}`);
            return;
        }
        case '/backslash-run-cut':
            // The limit cuts the string after a long run of escaped backslashes.
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(`{"pad":"${'\\\\'.repeat(50_000)}${'a'.repeat(MAX_INLINE_BYTES)}"}`);
            return;
        case '/escaped-quote-run-cut':
            // A run of escaped quotes, then a backslash before a line break, which ends no string literal, then an
            // escaped token in a later literal.
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
                `{"pad":"${'\\"'.repeat(50_000)}\\\n, "error":"\\u0074est-token","p":"${'a'.repeat(MAX_INLINE_BYTES)}"}`,
            );
            return;
        case '/big-error':
            res.writeHead(400, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: 'e'.repeat(200_000) }));
            return;
        case '/raw-500':
            res.writeHead(500);
            res.end('Internal error');
            return;
        case '/text-error':
            res.writeHead(400, { 'content-type': 'text/plain' });
            res.end('The "url" query parameter is required.');
            return;
        case '/bytes':
            res.writeHead(200, { 'content-type': 'text/plain' });
            res.end(Buffer.alloc(n, 'a'));
            return;
        case '/gzip':
            res.writeHead(200, { 'content-type': 'text/plain', 'content-encoding': 'gzip' });
            res.end(gzipSync(Buffer.alloc(n, 'a')));
            return;
        case '/empty':
            res.writeHead(204);
            res.end();
            return;
        case '/latin1':
            res.writeHead(200, { 'content-type': 'text/plain; note=example; CHARSET="ISO-8859-1"' });
            res.end(Buffer.from('café', 'latin1'));
            return;
        case '/utf16-token':
            res.writeHead(200, { 'content-type': 'text/plain; charset=utf-16le' });
            res.end(Buffer.from(TOKEN, 'utf16le'));
            return;
        case '/unsupported-charset':
            res.writeHead(200, { 'content-type': 'text/plain; charset=unsupported-encoding' });
            res.end('café');
            return;
        case '/binary':
            res.writeHead(200, { 'content-type': 'application/octet-stream' });
            res.end(Buffer.from([0, 1, 2]));
            return;
        case '/redirect':
            res.writeHead(302, { location: '/echo' });
            res.end();
            return;
        case '/reflect-token': {
            const token = req.headers.authorization!.slice('Bearer '.length);
            res.writeHead(302, { location: `/login?token=${token}`, 'content-type': `text/plain; note=${token}` });
            res.end();
            return;
        }
        case '/drop-before-status':
            req.socket.destroy();
            return;
        case '/truncate':
            res.writeHead(200, { 'content-type': 'text/plain', 'content-length': '10' });
            // Closed once the start of the body is on the wire, so the client has the status.
            res.write('abc', () => res.destroy());
            return;
        case '/drip':
            res.writeHead(200, { 'content-type': 'text/plain' });
            res.write('a');
            await sleep(Number(url.searchParams.get('ms')));
            res.end('b');
            return;
        default: {
            const status = Number(url.pathname.slice('/status/'.length));
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ code: status, authorization: req.headers.authorization }));
        }
    }
}

/** Puts a public Actor with Actor Standby on and an API schema into the definition cache, so no API read is needed. */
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
        actorStandby: { isEnabled: true, tenancy: 'SINGLE_TENANT' },
        ...overrides.actor,
    });
    const definition: ActorDefinitionPruned = {
        id: info.id,
        actorFullName: name,
        buildTag: 'latest',
        readme: '',
        description: '',
        defaultRunOptions: { build: 'latest', memoryMbytes: 256, timeoutSecs: 300 },
        input: {
            type: 'object',
            properties: { firstNumber: { type: 'integer', title: 'First number', description: '' } },
        },
        hasWebServerSchema: true,
        ...overrides.definition,
    };
    actorDefinitionCache.set(name, { definition, info });
}

/** Seeds `actorName` under its ID, which a task's `actId` names, and returns a client whose task lookups return its task. */
function mockTaskOf(actorName: string, overrides: Parameters<typeof seedActor>[1] = {}): ApifyClient {
    seedActor(actorName, overrides);
    const cached = actorDefinitionCache.get(actorName)!;
    actorDefinitionCache.set(cached.info.id, cached);
    const { apifyClient } = mockTaskApiClient(mockTask({ actId: cached.info.id, standbyUrl }));
    return Object.assign(new ApifyClient({ token: TOKEN }), apifyClient);
}

/** Starts a fresh list of the requests the local Actor server gets, for the calling test. */
function recordRequests(): ReceivedRequest[] {
    recording = [];
    return recording;
}

// The real client: the request goes through apify-client's axios instance, as in production.
const client = new ApifyClient({ token: TOKEN });

async function callTool(
    args: Record<string, unknown>,
    options: {
        loadedToolNames?: string[];
        timeoutMillis?: number;
        signal?: AbortSignal;
        apifyClient?: ApifyClient;
    } = {},
): Promise<ToolResult> {
    const context = stubToolCallContext(
        { actor: SERVER_ACTOR, method: 'GET', ...args },
        options.apifyClient ?? client,
        {
            loadedToolNames: options.loadedToolNames,
        },
    );
    if (options.signal) context.signal = options.signal;
    return (await executeSendServerActorRequest(context, { timeoutMillis: options.timeoutMillis })) as ToolResult;
}

async function dispatchTool(
    args: Record<string, unknown>,
    options: Parameters<typeof withServer>[1] = {},
): Promise<Record<string, unknown>> {
    return withServer(
        async (mcpServer) => {
            mcpServer.upsertTools([sendServerActorRequest]);
            return getRequestHandler(mcpServer, 'tools/call')(
                {
                    method: 'tools/call',
                    params: {
                        name: HELPER_TOOLS.ACTOR_SERVER_REQUEST,
                        arguments: { actor: SERVER_ACTOR, method: 'POST', path: '/echo', ...args },
                        _meta: { mcpSessionId: 's1' },
                    },
                },
                { signal: new AbortController().signal, sendNotification: vi.fn() },
            );
        },
        { token: TOKEN, ...options },
    );
}

beforeAll(async () => {
    server = createServer((req, res) => void serve(req, res));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    standbyUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    seedActor(SERVER_ACTOR);
});

// A loopback Server Actor URL is accepted only with a local API, as in local development.
beforeEach(() => {
    vi.stubEnv('APIFY_API_BASE_URL', 'http://localhost:3333');
    vi.stubEnv('APIFY_IS_AT_HOME', '');
});

afterEach(() => vi.unstubAllEnvs());

afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('body input schema', () => {
    // VS Code Copilot rejects the whole tool list when any array schema lacks `items`.
    it('gives every array an items schema', () => {
        const arraysWithoutItems: unknown[] = [];
        const visit = (node: unknown) => {
            if (!node || typeof node !== 'object') return;
            if ((node as { type?: unknown }).type === 'array' && !('items' in node)) arraysWithoutItems.push(node);
            Object.values(node).forEach(visit);
        };
        visit(sendServerActorRequest.inputSchema);
        expect(arraysWithoutItems).toEqual([]);
    });
});

describe('sending the request', () => {
    it('sends the token, the request origin and the JSON body as is, once', async () => {
        const received = recordRequests();
        // Over 1 KiB: apify-client compresses a string body this large, which the Actor server would then get.
        const body = { pad: 'x'.repeat(2000) };

        await callTool({ method: 'POST', path: '/echo', body });

        expect(received).toHaveLength(1);
        expect(received[0]).toMatchObject({ method: 'POST', url: '/echo', body: JSON.stringify(body) });
        expect(received[0].headers).toMatchObject({
            authorization: `Bearer ${TOKEN}`,
            'x-apify-request-origin': 'MCP',
            'content-type': 'application/json',
        });
        expect(received[0].headers['content-encoding']).toBeUndefined();
    });

    it('preserves scalar queries and JSON bodies through dispatch while stripping unknown keys', async () => {
        const received = recordRequests();
        const args = {
            path: '/echo?from=a%20path',
            query: { n: 1, asText: true, flag: false, label: 'apify' },
            body: { values: [null, 2, true, 'apify'] },
            extra: 'client metadata',
        };

        const result = await dispatchTool(args);

        expect(result.isError).toBe(false);
        expect(received).toHaveLength(1);
        expect(received[0]).toMatchObject({
            method: 'POST',
            url: '/echo?from=a%20path&n=1&asText=true&flag=false&label=apify',
            body: JSON.stringify(args.body),
        });
    });

    it('sends an array query value as a repeated parameter, and an empty array as nothing', async () => {
        const received = recordRequests();

        const result = await dispatchTool({
            path: '/echo',
            query: { formats: ['markdown', 'links'], n: [1], none: [] },
        });

        expect(result.isError).toBe(false);
        expect(received[0].url).toBe('/echo?formats=markdown&formats=links&n=1');
    });

    it('joins an array with commas for a parameter the operation documents explode: false, by the path as written', async () => {
        const received = recordRequests();
        seedActor('apify/comma-actor', {
            definition: { webServerCommaJoinedQueryParameters: { 'GET /echo': ['formats'] } },
        });

        await callTool({ actor: 'apify/comma-actor', path: '/echo', query: { formats: ['a', 'b'], n: [1, 2] } });
        await callTool({ actor: 'apify/comma-actor', path: '/echo?x=1', query: { formats: ['a', 'b'] } });
        await callTool({ actor: 'apify/comma-actor', method: 'POST', path: '/echo', query: { formats: ['a', 'b'] } });

        expect(received.map((request) => request.url)).toEqual([
            '/echo?formats=a%2Cb&n=1&n=2',
            '/echo?x=1&formats=a%2Cb',
            '/echo?formats=a&formats=b',
        ]);
    });

    it.each([
        ['null', null],
        ['an object', { a: 1 }],
        ['an array with an object', [{ a: 1 }]],
    ])('rejects %s as a query value through dispatch before sending a POST', async (_label, value) => {
        const received = recordRequests();
        const result = await dispatchTool({ query: { deleteAll: value } });

        expect(received).toHaveLength(0);
        expect(result.isError).toBe(true);
    });

    it('keeps a string body as a string', () => {
        const args = { actor: 'apify/web-fetch', method: 'POST', path: '/', body: 'text' };
        expect(sendServerActorRequest.ajvValidate(args)).toBe(true);
        expect(args.body).toBe('text');
    });

    it("sends to the task's standby URL when given a task, and names the task's Actor", async () => {
        const received = recordRequests();
        // The Actor has no standby URL, so the request is sent only to the task's.
        const apifyClient = mockTaskOf('apify/task-server-actor', { actor: { standbyUrl: null } });

        const result = await callTool({ actor: undefined, taskId: 'my-task', path: '/echo' }, { apifyClient });

        expect(received).toHaveLength(1);
        expect(result.structuredContent).toMatchObject({ actorId: 'task-server-actor-id', status: 200 });
    });

    it('sends to an Actor with both an API schema and an MCP path, even one that would not resolve', async () => {
        const received = recordRequests();
        // An MCP path off the standby origin fails only an MCP call; the HTTP interface does not depend on it.
        seedActor('apify/server-and-mcp', { definition: { webServerMcpPath: 'https://other.example/mcp' } });

        const result = await callTool({ actor: 'apify/server-and-mcp', path: '/echo' });

        expect(result.isError).toBe(false);
        expect(received).toHaveLength(1);
    });
});

describe('returning the response', () => {
    it('returns the body as text with the status, size and tenancy, and reports them in telemetry', async () => {
        const result = await callTool({ method: 'POST', path: '/echo', body: { firstNumber: 2 } });

        expectSchemaConformingStructuredContent(result, serverActorRequestOutputSchema);
        const body = JSON.stringify({ query: {}, body: { firstNumber: 2 } });
        expect(result.structuredContent).toEqual({
            actorId: 'server-actor-test-id',
            actorName: SERVER_ACTOR,
            interface: 'server',
            tenancy: ACTOR_TENANCY.SINGLE_TENANT,
            method: 'POST',
            path: '/echo',
            status: 200,
            contentType: 'application/json',
            body,
            bytes: Buffer.byteLength(body),
            summary: expect.stringContaining('returned HTTP 200'),
        });
        const { summary } = result.structuredContent as Record<string, unknown>;
        expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
        expect(result.content[1].text).toBe(summary);
        expect(result.toolTelemetry).toEqual({
            actorId: 'server-actor-test-id',
            actorTenancy: ACTOR_TENANCY.SINGLE_TENANT,
            httpStatus: 200,
        });
    });

    it('reports a multi-tenant Actor Server in the response and telemetry', async () => {
        seedActor('apify/multi-tenant-server', {
            actor: { actorStandby: { isEnabled: true, tenancy: 'MULTI_TENANT' } },
        });

        const result = await callTool({ actor: 'apify/multi-tenant-server', path: '/echo' });

        expect(result.structuredContent).toMatchObject({ tenancy: ACTOR_TENANCY.MULTI_TENANT });
        expect(result.toolTelemetry).toMatchObject({ actorTenancy: ACTOR_TENANCY.MULTI_TENANT });
    });

    it('succeeds with an empty body for a 204 without a Content-Type', async () => {
        const result = await callTool({ path: '/empty' });

        expect(result.isError).toBe(false);
        expect(result.structuredContent).toMatchObject({ status: 204, body: '', bytes: 0 });
        expect((result.structuredContent as { contentType?: string }).contentType).toBeUndefined();
    });

    it('returns a redirect with its status and location without following it', async () => {
        const received = recordRequests();
        const result = await callTool({ path: '/redirect' });

        expect(result.isError).toBe(false);
        expect(result.structuredContent).toMatchObject({ status: 302, location: '/echo', body: '', bytes: 0 });
        expect(received.map((request) => request.url)).toEqual(['/redirect']);
    });

    it('masks the session token in the path, the content type and the location, but sends it as is', async () => {
        const received = recordRequests();
        const result = await callTool({ path: '/reflect-token', query: { token: TOKEN } });

        expect(received[0].url).toBe(`/reflect-token?token=${TOKEN}`);
        expect(result.structuredContent).toMatchObject({
            path: '/reflect-token?token=[REDACTED]',
            contentType: 'text/plain; note=[REDACTED]',
            location: '/login?token=[REDACTED]',
        });
        expect(JSON.stringify(result)).not.toContain(TOKEN);
    });

    it('decodes the declared charset and counts bytes before text conversion', async () => {
        const result = await callTool({ path: '/latin1' });

        expect(result.isError).toBe(false);
        expect(result.structuredContent).toMatchObject({ status: 200, body: 'café', bytes: 4 });
    });

    it('masks the session token after decoding a non-UTF-8 body', async () => {
        const result = await callTool({ path: '/utf16-token' });

        expect(result.isError).toBe(false);
        expect(result.structuredContent).toMatchObject({ body: '[REDACTED]', bytes: 20 });
        expect(JSON.stringify(result)).not.toContain(TOKEN);
    });

    it('rejects an unsupported charset with the status and Actor telemetry after sending', async () => {
        const received = recordRequests();
        const result = await callTool({ path: '/unsupported-charset' });

        expectSoftFailInvalidInput(result);
        expect(result.content[0].text).toContain('unsupported-encoding');
        expect(result.content[0].text).toContain('The request itself was sent.');
        expect(result.structuredContent).toMatchObject({
            status: 200,
            bodyOmitted: true,
            reason: expect.stringContaining('charset'),
            bytes: Buffer.byteLength('café'),
        });
        expect(result.structuredContent).not.toHaveProperty('body');
        expect(result.toolTelemetry).toMatchObject({
            httpStatus: 200,
            failureHttpStatus: 200,
            actorId: 'server-actor-test-id',
            actorTenancy: ACTOR_TENANCY.SINGLE_TENANT,
        });
        expect(received).toHaveLength(1);
    });

    it('rejects a binary body by its content type and keeps the status', async () => {
        const result = await callTool({ path: '/binary', query: { token: TOKEN } });

        expectSoftFailInvalidInput(result);
        expect(result.content[0].text).toContain('application/octet-stream');
        expect(result.structuredContent).toMatchObject({
            actorId: 'server-actor-test-id',
            actorName: SERVER_ACTOR,
            interface: 'server',
            tenancy: ACTOR_TENANCY.SINGLE_TENANT,
            method: 'GET',
            path: '/binary?token=[REDACTED]',
            status: 200,
            contentType: 'application/octet-stream',
            bodyOmitted: true,
            reason: expect.stringContaining('application/octet-stream'),
            bytes: 3,
            summary: expect.stringContaining('The request itself was sent.'),
        });
        expect(result.structuredContent).not.toHaveProperty('body');
        const validate = new Ajv({ strict: false }).compile(serverActorRequestOutputSchema);
        expect(validate(result.structuredContent), JSON.stringify(validate.errors)).toBe(true);
        expect(result.content[0].text).toBe(JSON.stringify(result.structuredContent));
        expect(JSON.stringify(result)).not.toContain(TOKEN);
        expect(result.toolTelemetry).toMatchObject({ httpStatus: 200, failureHttpStatus: 200 });
    });

    it.each(['/bytes', '/gzip'])(
        'returns a %s body of exactly the response limit whole, counted after decompression',
        async (path) => {
            const result = await callTool({ path: `${path}?n=${MAX_INLINE_BYTES}` });

            expect(result.isError).toBe(false);
            expect(result.structuredContent).toMatchObject({ bytes: MAX_INLINE_BYTES });
            expect(result.structuredContent).not.toHaveProperty('bodyTruncated');
            expect(result.structuredContent).not.toHaveProperty('nextStep');
        },
    );

    // The caller has paid for the response and has no storage to read the rest from, so the start is returned.
    it.each(['/bytes', '/gzip'])(
        'returns the start of a %s body over the response limit, marked as truncated, with the limit as the hint',
        async (path) => {
            const result = await callTool({ path: `${path}?n=${MAX_INLINE_BYTES + 1}` });

            expect(result.isError).toBe(false);
            expectSchemaConformingStructuredContent(result, serverActorRequestOutputSchema);
            const { body, bytes, nextStep } = result.structuredContent as {
                body: string;
                bytes: number;
                nextStep: string;
            };
            expect(result.structuredContent).toMatchObject({ status: 200, bodyTruncated: true });
            expect(bytes).toBeGreaterThan(0);
            expect(bytes).toBeLessThanOrEqual(MAX_INLINE_BYTES);
            expect(body).toBe('a'.repeat(bytes));
            expect(nextStep).toContain(String(MAX_INLINE_BYTES));
            expect(result.content.at(-1)?.text).toBe(nextStep);
            expect(result.toolTelemetry).toMatchObject({
                httpStatus: 200,
                actorTenancy: ACTOR_TENANCY.SINGLE_TENANT,
            });
        },
    );
});

describe('returning an Actor Server error', () => {
    it('passes an Actor error body through as an error, with the session token masked', async () => {
        const result = await callTool({ path: '/status/404' });

        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({
            status: 404,
            body: '{"code":404,"authorization":"Bearer [REDACTED]"}',
        });
        expect(JSON.stringify(result)).not.toContain(TOKEN);
        expect(result.toolTelemetry).toMatchObject({
            toolStatus: TOOL_STATUS.SOFT_FAIL,
            failureHttpStatus: 404,
            httpStatus: 404,
        });
    });

    it('mirrors structuredContent first and returns error guidance separately', async () => {
        const received = recordRequests();
        const result = await callTool({ path: '/fetch' });
        const message = 'There is nothing at route GET /fetch. A "url" query parameter is required.';

        expect(result.structuredContent).toMatchObject({
            status: 404,
            body: JSON.stringify({ code: 'NOT_FOUND', error: message }),
            errorMessage: message,
            summary: expect.stringContaining('returned HTTP 404'),
        });
        const { summary, errorMessage, nextStep } = result.structuredContent as Record<string, unknown>;
        expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
        expect(result.content.slice(1).map(({ text }) => text)).toEqual([
            summary,
            `Actor Server error: ${errorMessage}`,
            nextStep,
        ]);
        expect(received).toHaveLength(1);
    });

    it('masks a token that JSON escapes hide, in the body and the error message', async () => {
        const result = await callTool({ path: '/escaped-error-token' });
        const { body } = result.structuredContent as { body: string };

        expect(JSON.parse(body)).toEqual({ error: '[REDACTED]' });
        expect(result.structuredContent).toMatchObject({ errorMessage: '[REDACTED]' });
        expect(JSON.stringify(result)).not.toContain(TOKEN);
    });

    it('returns a long Actor error once in the text and caps the extracted message', async () => {
        const result = await callTool({ path: '/big-error' });
        const { errorMessage } = result.structuredContent as { errorMessage: string };

        expect(errorMessage.length).toBeLessThan(2_000);
        // The text holds the body once, inside the structuredContent JSON; the message copies are capped.
        expect(JSON.stringify(result.content).length).toBeLessThan(210_000);
    });

    it('masks a token that JSON escapes hide before the limit cuts the body', async () => {
        const result = await callTool({ path: '/escaped-token-cut' });
        const { body } = result.structuredContent as { body: string };

        expect(result.structuredContent).toMatchObject({ bodyTruncated: true });
        expect(body.startsWith('{"error":"[REDACTED]"')).toBe(true);
        expect(JSON.stringify(result)).not.toContain(TOKEN);
    });

    it('masks a token that JSON escapes hide in the string the limit cuts', async () => {
        const result = await callTool({ path: '/escaped-token-cut-inside' });
        const { body } = result.structuredContent as { body: string };

        expect(result.structuredContent).toMatchObject({ bodyTruncated: true });
        expect(body).toContain('"error":"[REDACTED]b');
        expect(JSON.stringify(result)).not.toContain(TOKEN);
    });

    // Linear time takes a few milliseconds here; the bound only catches time that grows faster than the length.
    it('checks a cut string with a 100,000-character backslash run within a second', async () => {
        const startedAt = performance.now();
        const result = await callTool({ path: '/backslash-run-cut' });

        expect(performance.now() - startedAt).toBeLessThan(1000);
        expect(result.structuredContent).toMatchObject({ bodyTruncated: true });
    });

    // Linear time takes a few milliseconds here; the bound only catches time that grows faster than the length.
    it('checks a cut body with a 100,000-character run of escaped quotes within a second', async () => {
        const startedAt = performance.now();
        const result = await callTool({ path: '/escaped-quote-run-cut' });

        expect(performance.now() - startedAt).toBeLessThan(1000);
        expect(result.structuredContent).toMatchObject({ bodyTruncated: true });
    });

    it('masks a token that JSON escapes hide in a cut body with escaped quotes and line breaks', async () => {
        const result = await callTool({ path: '/escaped-quote-run-cut' });
        const { body } = result.structuredContent as { body: string };

        expect(result.structuredContent).toMatchObject({ bodyTruncated: true });
        expect(body).toContain('"error":"[REDACTED]"');
        expect(JSON.stringify(result)).not.toContain(TOKEN);
    });

    it('keeps numbers as sent when it masks a token that JSON escapes hide', async () => {
        const result = await callTool({ path: '/escaped-token-number' });
        const { body } = result.structuredContent as { body: string };

        expect(body).toBe('{"n": 12345678901234567890, "error": "[REDACTED]"}');
    });

    it('returns a non-JSON error body only once, as the body', async () => {
        const result = await callTool({ path: '/text-error' });
        const message = 'The "url" query parameter is required.';

        expect(result.structuredContent).toMatchObject({ body: message });
        expect(result.structuredContent).not.toHaveProperty('errorMessage');
        expect(
            result.content
                .slice(1)
                .map(({ text }) => text)
                .join('\n'),
        ).not.toContain(message);
    });

    it('marks a 401 from the Actor server as an authentication failure', async () => {
        const result = await callTool({ path: '/status/401' });

        expect(result.toolTelemetry).toMatchObject({ failureCategory: FAILURE_CATEGORY.AUTH, httpStatus: 401 });
        expect(result.content.map(({ text }) => text).join('\n')).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });

    it.each([true, false])(
        'points a 404 at the operation list, or at the README without fetch-actor-details: %s',
        async (hasDetails) => {
            const received = recordRequests();
            const result = await callTool(
                { path: '/status/404' },
                { loadedToolNames: hasDetails ? [HELPER_TOOLS.ACTOR_GET_DETAILS] : [] },
            );
            const text = result.content.map((block) => block.text).join('\n');

            expect(received).toHaveLength(1);
            expect(result.isError).toBe(true);
            expect(result.content.at(-1)?.text).toBe((result.structuredContent as { nextStep: string }).nextStep);
            if (hasDetails) {
                expect(text).toContain(JSON.stringify({ actor: SERVER_ACTOR, output: { serverInterface: true } }));
            } else {
                expect(text).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
                expect(text).toContain('README');
            }
        },
    );

    it('lists the documented operations on a rejected request, so the agent can retry without a lookup', async () => {
        const webSearch = 'apify/web-search';
        seedActor(webSearch, {
            definition: { webServerOperations: ['GET / (required: query)', 'POST / (required: request body)'] },
        });

        const result = await callTool({ actor: webSearch, path: '/status/404' });

        expect(result.structuredContent).toMatchObject({
            nextStep: expect.stringContaining(
                'Documented operations: GET / (required: query), POST / (required: request body).',
            ),
        });
    });

    it("lists the documented operations on a request rejected through a task, without naming the Actor's details call", async () => {
        // fetch-actor-details reads the Actor's own Standby build, which a task can replace.
        const apifyClient = mockTaskOf('apify/task-web-search', {
            definition: { webServerOperations: ['GET / (required: query)'] },
        });

        const result = await callTool(
            { actor: undefined, taskId: 'my-task', path: '/status/404' },
            { apifyClient, loadedToolNames: [HELPER_TOOLS.ACTOR_GET_DETAILS] },
        );
        const { nextStep } = result.structuredContent as { nextStep: string };

        expect(nextStep).toContain('GET / (required: query)');
        expect(nextStep).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });

    it('gives a request rejected through a task the error hint that opens the next step for an Actor', async () => {
        const apifyClient = mockTaskOf('apify/task-error-hint');

        const throughActor = await callTool({ path: '/fetch' });
        const throughTask = await callTool({ actor: undefined, taskId: 'my-task', path: '/fetch' }, { apifyClient });
        const { nextStep: actorNextStep } = throughActor.structuredContent as { nextStep: string };
        const { nextStep: taskNextStep } = throughTask.structuredContent as { nextStep?: string };

        // The task has no documented operations here, so its next step is the hint alone.
        expect(taskNextStep).toBeDefined();
        expect(actorNextStep.startsWith(taskNextStep!)).toBe(true);
    });

    it('lists at most the operation limit and counts the rest', async () => {
        const manyOperations = 'acme/many-operations';
        const operations = Array.from({ length: RECOVERY_MAX_OPERATIONS + 3 }, (_, i) => `GET /op${i}`);
        seedActor(manyOperations, { definition: { webServerOperations: operations } });

        const result = await callTool({ actor: manyOperations, path: '/status/404' });
        const { nextStep } = result.structuredContent as { nextStep: string };

        expect(nextStep).toContain(`GET /op${RECOVERY_MAX_OPERATIONS - 1}, and 3 more.`);
        expect(nextStep).not.toContain(`GET /op${RECOVERY_MAX_OPERATIONS},`);
    });

    it('names the Actor Server error before the README only when the body carries one', async () => {
        const withError = await callTool({ path: '/fetch' });
        const withoutError = await callTool({ path: '/status/404' });

        expect(withError.structuredContent).toMatchObject({
            nextStep: expect.stringMatching(/^The Actor Server error may name/),
        });
        expect(withoutError.structuredContent).toMatchObject({
            nextStep: expect.not.stringContaining('Actor Server error'),
        });
    });

    it.each([
        [429, 'The Actor Server rate limit was reached.'],
        [503, 'The Actor Server is temporarily unavailable.'],
    ])('sends one request on a %i and names the cause', async (status, hint) => {
        const received = recordRequests();
        const result = await callTool({ path: `/status/${status}` });

        expect(received).toHaveLength(1);
        expect(result.isError).toBe(true);
        expect(result.content.at(-1)?.text).toBe(hint);
    });

    it('reports a 5xx whose body is not returned as a failure', async () => {
        const result = await callTool({ path: '/raw-500' });

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('The body is not returned');
        expect(result.toolTelemetry).toMatchObject({
            toolStatus: TOOL_STATUS.FAILED,
            failureCategory: FAILURE_CATEGORY.INTERNAL_ERROR,
            failureHttpStatus: 500,
            httpStatus: 500,
        });
    });

    it('reports a 5xx from the Actor Server as a failure that keeps the status and the body', async () => {
        const result = await callTool({ path: '/status/500' });

        expect(result.isError).toBe(true);
        expect(result.structuredContent).toMatchObject({ status: 500 });
        expect(result.toolTelemetry).toMatchObject({
            toolStatus: TOOL_STATUS.FAILED,
            failureCategory: FAILURE_CATEGORY.INTERNAL_ERROR,
            failureHttpStatus: 500,
            httpStatus: 500,
        });
    });
});

describe('rejecting a call before sending', () => {
    it('requires a token through dispatch without sending', async () => {
        const received = recordRequests();
        const result = await dispatchTool({}, { token: '', allowUnauthMode: true });

        expect(result.isError).toBe(true);
        expect((result.content as { text: string }[])[0].text).toContain('An Apify API token is required');
        expect(received).toHaveLength(0);
    });

    it.each(['//other.example/echo', '//user:pw@{host}/echo', '//[bad/echo'])(
        'does not send to %s, which leaves the standby origin, carries credentials, or does not parse',
        async (template) => {
            const received = recordRequests();
            const result = await callTool({ path: template.replace('{host}', new URL(standbyUrl).host) });

            expectSoftFailInvalidInput(result);
            expect(result.content[0].text).toContain('must be a valid path on the Actor Server');
            expect(received).toHaveLength(0);
        },
    );

    it.each([`echo?token=${TOKEN}`, `//${TOKEN}@other.example/echo`])(
        'masks the session token when rejecting path %s without sending',
        async (path) => {
            const received = recordRequests();
            const result = await callTool({ path });

            expectSoftFailInvalidInput(result);
            expect(JSON.stringify(result)).not.toContain(TOKEN);
            expect(received).toHaveLength(0);
        },
    );

    it('rejects a body on GET without sending', async () => {
        const received = recordRequests();
        const result = await callTool({ path: '/echo', body: { a: 1 } });

        expectSoftFailInvalidInput(result);
        expect(received).toHaveLength(0);
    });

    // The request is sent only after the Actor lookup, so no lookup means nothing was sent.
    it('rejects a whitespace-only actor before the Actor lookup', async () => {
        const lookup = vi.fn();

        const result = await callTool(
            { actor: '   ', path: '/echo' },
            { apifyClient: mockApifyClient({ actor: lookup }) },
        );

        expectSoftFailInvalidInput(result);
        expect(result.content[0].text).toContain('"actor" must not be empty');
        expect(lookup).not.toHaveBeenCalled();
    });

    it('returns the not-found response for an Actor the API does not know', async () => {
        const unknownActorClient = Object.assign(
            new ApifyClient({ token: TOKEN }),
            mockApifyClient({ actor: () => ({ get: async () => undefined }) }),
        );

        const result = await callTool({ actor: 'apify/missing', path: '/echo' }, { apifyClient: unknownActorClient });

        expectSoftFailInvalidInput(result);
        expect(result.content[0].text).toContain("Actor information for 'apify/missing' was not found.");
    });

    it("rejects a task whose build has no API schema without sending or naming the Actor's other tools", async () => {
        const received = recordRequests();
        const apifyClient = mockTaskOf('apify/task-mcp-only', {
            definition: { hasWebServerSchema: false, webServerMcpPath: '/mcp' },
        });

        const result = await callTool(
            { actor: undefined, taskId: 'my-task', path: '/echo' },
            { apifyClient, loadedToolNames: [HELPER_TOOLS.ACTOR_MCP_TOOL_CALL] },
        );

        expectSoftFailInvalidInput(result);
        expect(result.content[0].text).not.toContain(HELPER_TOOLS.ACTOR_MCP_TOOL_CALL);
        expect(received).toHaveLength(0);
    });

    it('rejects an Actor with Actor Standby off, naming call-actor only when the session has it', async () => {
        const received = recordRequests();
        seedActor('apify/server-off', { actor: { actorStandby: { isEnabled: false } } });

        const withCallActor = await callTool({ actor: 'apify/server-off', path: '/echo' });
        const withoutCallActor = await callTool(
            { actor: 'apify/server-off', path: '/echo' },
            { loadedToolNames: [HELPER_TOOLS.ACTOR_SERVER_REQUEST] },
        );

        expectSoftFailInvalidInput(withCallActor);
        expect(withCallActor.content[0].text).toContain(`It can be run from an input with ${HELPER_TOOLS.ACTOR_CALL}.`);
        expect(withoutCallActor.content[0].text).not.toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(withCallActor.toolTelemetry?.actorTenancy).toBeUndefined();
        expect(received).toHaveLength(0);
    });

    it('rejects an MCP-server Actor without an API schema, naming call-actor-mcp-tool only when the session has it', async () => {
        const received = recordRequests();
        seedActor('apify/mcp-only', { definition: { webServerMcpPath: '/mcp', hasWebServerSchema: false } });

        const withMcpTool = await callTool({ actor: 'apify/mcp-only', path: '/echo' });
        const withoutMcpTool = await callTool(
            { actor: 'apify/mcp-only', path: '/echo' },
            { loadedToolNames: [HELPER_TOOLS.ACTOR_SERVER_REQUEST, HELPER_TOOLS.ACTOR_CALL] },
        );

        expectSoftFailInvalidInput(withMcpTool);
        expect(withMcpTool.content[0].text).toContain(
            `Its MCP tools can be called with ${HELPER_TOOLS.ACTOR_MCP_TOOL_CALL}.`,
        );
        expect(withoutMcpTool.content[0].text).not.toContain(HELPER_TOOLS.ACTOR_MCP_TOOL_CALL);
        expect(received).toHaveLength(0);
    });

    it('reports a missing standby URL as a configuration failure without sending', async () => {
        const received = recordRequests();
        seedActor('apify/no-standby-url', { actor: { standbyUrl: null } });

        const result = await callTool({ actor: 'apify/no-standby-url', path: '/echo' });

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('has no valid Actor Server URL');
        expect(result.toolTelemetry).toMatchObject({ toolStatus: TOOL_STATUS.FAILED });
        expect(received).toHaveLength(0);
    });

    it('sends nothing to a Server Actor URL outside the Server Actor domain', async () => {
        const received = recordRequests();
        // With the platform API, the local server's loopback URL is outside the Server Actor domain.
        vi.stubEnv('APIFY_API_BASE_URL', 'https://api.apify.com');

        const result = await callTool({ path: '/echo' });

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain(`Actor '${SERVER_ACTOR}'`);
        expect(result.content[0].text).toContain('has no valid Actor Server URL');
        expect(received).toHaveLength(0);
    });
});

describe('reporting an incomplete response', () => {
    it('reports a connection dropped before any status as possibly processed', async () => {
        const received = recordRequests();
        const result = await callTool({ method: 'POST', path: '/drop-before-status', body: { a: 1 } });

        expect(received).toHaveLength(1);
        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('got no complete response');
        expect(result.content[0].text).toContain('may still have processed the request');
        expect(result.toolTelemetry).toMatchObject({ actorTenancy: ACTOR_TENANCY.SINGLE_TENANT });
    });

    it('reports a timeout as a failure that does not claim the request was undone', async () => {
        const result = await callTool({ path: '/drip?ms=2000' }, { timeoutMillis: 100 });

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('within 0.1 seconds');
        expect(result.content[0].text).toContain('may still have processed the request');
        // /drip sends its 200 before the body stalls, so the status that arrived is kept.
        expect(result.toolTelemetry).toMatchObject({
            toolStatus: TOOL_STATUS.FAILED,
            actorTenancy: ACTOR_TENANCY.SINGLE_TENANT,
            httpStatus: 200,
        });
    });

    it('reports a body cut off after the status as a failure that keeps the status', async () => {
        const result = await callTool({ path: '/truncate' });

        expect(result.isError).toBe(true);
        expect(result.content[0].text).toContain('got HTTP 200 but not the whole body');
        expect(result.content[0].text).not.toContain('abc');
        expect(result.toolTelemetry).toMatchObject({ toolStatus: TOOL_STATUS.FAILED, httpStatus: 200 });
    });

    it('returns the empty aborted response when the client cancels mid-request', async () => {
        const received = recordRequests();
        const controller = new AbortController();
        const pending = callTool({ path: '/drip?ms=2000' }, { signal: controller.signal });
        await vi.waitFor(() => expect(received).toHaveLength(1));
        controller.abort();

        await expect(pending).resolves.toEqual(respondAborted());
    });
});

describe('describing the tool', () => {
    it('names fetch-actor-details in the description only when the session has it', () => {
        expect(sendServerActorRequest.description).toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        expect(sendServerActorRequest.buildDescription!(only())).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });

    it('does not give a default Actor as its example, since that Actor has its own tool in the default session', () => {
        // The own tool says to use it instead of this one for that Actor; an example naming it would contradict that.
        const defaultSession = only(HELPER_TOOLS.ACTOR_GET_DETAILS, ...defaults.actors.map(actorNameToToolName));
        const description = sendServerActorRequest.buildDescription!(defaultSession);

        for (const actor of defaults.actors) expect(description).not.toContain(actor);
    });

    it("switches the example off apify/rag-web-browser when the session has that Actor's own tool", () => {
        const description = sendServerActorRequest.buildDescription!(only(actorNameToToolName(RAG_WEB_BROWSER)));

        expect(description).not.toContain(RAG_WEB_BROWSER);
        expect(description).toContain(`"actor": "${WEB_SEARCH}"`);
    });

    it("gives a placeholder example when the session has both web Actors' own tools", () => {
        const description = sendServerActorRequest.buildDescription!(
            only(actorNameToToolName(RAG_WEB_BROWSER), actorNameToToolName(WEB_SEARCH)),
        );

        expect(description).not.toContain(RAG_WEB_BROWSER);
        expect(description).not.toContain(WEB_SEARCH);
        expect(description).toContain('"actor": "username/name"');
    });
});

describe("a selected Server Actor's own tool", () => {
    /** Calls the own tool of SERVER_ACTOR, which documents only POST /echo, through dispatch. */
    async function callOwnTool(args: Record<string, unknown>, options: Parameters<typeof withServer>[1] = {}) {
        const cached = actorDefinitionCache.get(SERVER_ACTOR)!;
        const webServerToolInfo: ServerActorToolInfo = {
            methods: ['POST'],
            hasRequestBody: true,
            operationLines: [],
            operationCount: 1,
            detailsHint: '',
            listHint: '',
        };
        const [tool] = getServerActorsAsTools([
            { definition: { ...cached.definition, webServerToolInfo }, actor: cached.info, webServerMcpPath: null },
        ]);
        return withServer(
            async (mcpServer) => {
                mcpServer.upsertTools([tool]);
                return getRequestHandler(mcpServer, 'tools/call')(
                    {
                        method: 'tools/call',
                        params: { name: tool.name, arguments: args, _meta: { mcpSessionId: 's1' } },
                    },
                    { signal: new AbortController().signal, sendNotification: vi.fn() },
                );
            },
            { token: TOKEN, ...options },
        );
    }

    it('sends the request to its Actor through the same execution, filling a single method', async () => {
        const received = recordRequests();

        const result = await callOwnTool({ path: '/echo', body: { a: 1 } });

        expect(received).toMatchObject([{ method: 'POST', url: '/echo', body: '{"a":1}' }]);
        expect(result.structuredContent).toMatchObject({ actorName: SERVER_ACTOR, interface: 'server', status: 200 });
    });

    it('ignores an actor argument and sends to its own Actor', async () => {
        const received = recordRequests();

        const result = await callOwnTool({ actor: 'apify/web-fetch', path: '/echo', body: { a: 1 } });

        expect(received).toHaveLength(1);
        expect(result.structuredContent).toMatchObject({ actorName: SERVER_ACTOR });
    });
});

describe('logging the call', () => {
    it('logs the body and every query value as redacted, and keeps the Actor name and query names', () => {
        const { redactArgs } = sendServerActorRequest as HelperTool;
        const args = {
            actor: SERVER_ACTOR,
            method: 'POST',
            path: '/echo',
            query: { apiKey: 'secret', limit: 5 },
            body: { value: 'secret' },
        };

        expect(JSON.stringify(redactArgs?.(args))).not.toContain('secret');
        expect(redactArgs?.(args)).toMatchObject({
            actor: SERVER_ACTOR,
            method: 'POST',
            path: '/echo',
            query: { apiKey: '[REDACTED]', limit: '[REDACTED]' },
        });
    });
});
