import { Client, type ClientOptions } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import log from '@apify/log';

import { REQUEST_ORIGIN, REQUEST_ORIGIN_HEADER } from '../apify_client.js';
import { McpResponseTooLargeError, TimeoutError } from '../errors.js';
import { isUsageLimitError } from '../utils/apify_errors.js';
import { getHttpStatusCode, sanitizeMezmoMessage } from '../utils/logging.js';
import { ACTORIZED_MCP_CONNECTION_TIMEOUT_MSEC, MAX_ACTOR_MCP_RESPONSE_BYTES } from './const.js';
import { getMCPServerID } from './proxy.js';

export type McpConnectionOptions = { token: string; requestOrigin?: REQUEST_ORIGIN };

/**
 * A streamable HTTP timeout gives no reason to switch transports.
 */
export async function connectMCPClient(
    url: string,
    options: McpConnectionOptions,
    mcpSessionId?: string,
): Promise<Client | null> {
    try {
        return await createMCPStreamableClient(url, options);
    } catch (error) {
        if (error instanceof TimeoutError) {
            log.warning('Connection to MCP server using streamable HTTP transport timed out', { url, mcpSessionId });
            return null;
        }
        // Standby blocks SSE too, and only this error carries the API's message.
        if (isUsageLimitError(error)) throw error;
        log.debug('Streamable HTTP transport failed, falling back to SSE transport', {
            url,
            mcpSessionId,
            statusCode: getHttpStatusCode(error),
            errMessage: error instanceof Error ? error.message : String(error),
        });
    }

    try {
        return await createMCPSSEClient(url, options);
    } catch (error) {
        if (error instanceof TimeoutError) {
            log.warning('Connection to MCP server using SSE transport timed out', { url, mcpSessionId });
            return null;
        }
        // External MCP server unavailability is operational, not a bug.
        // Mezmo (logDNA) promotes log entries to errors when the message contains "error"
        // Sanitize the error message to preserve the soft-fail log level.
        const errMessage = sanitizeMezmoMessage(error instanceof Error ? error.message : String(error));
        log.softFail('MCP server unreachable', {
            url,
            mcpSessionId,
            statusCode: getHttpStatusCode(error),
            errMessage,
        });
        return null;
    }
}

async function withTimeout<T>(millis: number, promise: Promise<T>): Promise<T> {
    let timeoutPid: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
        timeoutPid = setTimeout(() => reject(new TimeoutError(`Timed out after ${millis} ms.`)), millis);
    });

    return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutPid));
}

/**
 * A connection to an Actor's MCP server either lists its tools or calls one, never both.
 * The SDK's `listTools()` compiles every listed tool's output schema, so that a later `callTool()` on the same
 * client can check the result. We never make that call, so the compile is wasted, and it is unbounded
 * synchronous work on a schema the Actor's author wrote. This validator compiles nothing.
 */
const ACCEPT_ANY_RESULT: NonNullable<ClientOptions['jsonSchemaValidator']> = {
    getValidator: () => (input) => ({ valid: true, data: input as never, errorMessage: undefined }),
};

/**
 * `limitedFetch` fails a response body, and stops reading it, once it passes `MAX_ACTOR_MCP_RESPONSE_BYTES` after
 * decompression. `tooLargeSignal` is then aborted.
 */
function createLimitedFetch(): { limitedFetch: typeof fetch; tooLargeSignal: AbortSignal } {
    const controller = new AbortController();
    const limitedFetch: typeof fetch = async (input, init) => {
        const response = await fetch(input, init);
        if (!response.body) return response;
        let bytesRead = 0;
        const limiter = new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, streamController) {
                bytesRead += chunk.byteLength;
                if (bytesRead > MAX_ACTOR_MCP_RESPONSE_BYTES) {
                    const error = new McpResponseTooLargeError();
                    controller.abort(error);
                    throw error;
                }
                streamController.enqueue(chunk);
            },
        });
        return new Response(response.body.pipeThrough(limiter), response);
    };
    return { limitedFetch, tooLargeSignal: controller.signal };
}

async function connectWithTransport(
    url: string,
    transport: SSEClientTransport | StreamableHTTPClientTransport,
    tooLargeSignal: AbortSignal,
): Promise<Client> {
    const client = new Client(
        { name: getMCPServerID(url), version: '1.0.0' },
        { jsonSchemaValidator: ACCEPT_ANY_RESULT },
    );
    // The SDK does not tell a request that the event stream carrying its response failed, so without the signal the
    // request would wait for its timeout.
    const request = client.request.bind(client);
    client.request = async (req, resultSchema, options) => {
        const signal = options?.signal ? AbortSignal.any([options.signal, tooLargeSignal]) : tooLargeSignal;
        return await request(req, resultSchema, { ...options, signal });
    };
    await withTimeout(ACTORIZED_MCP_CONNECTION_TIMEOUT_MSEC, client.connect(transport));
    return client;
}

/**
 * The URL is checked against the Actor's standby origin before connecting, so a redirect that leaves that origin is
 * not followed: it would send requests to a host nobody checked. This is the SDK default, set here so that an SDK
 * change cannot drop it.
 */
const REDIRECT_POLICY = 'same-origin';

/**
 * Headers on every request to an Actor's MCP server; the request origin is the one the session's API calls carry.
 *
 * The token does not reach the Actor. The Apify platform serves the Actor's standby host: it authenticates the
 * caller with the `authorization` header and removes the header before it passes the request to the Actor's
 * container. Without the token the platform answers 401. This holds only on a standby host, so the URL must come
 * from `getActorMCPServerURL`.
 */
function buildMCPRequestHeaders({ token, requestOrigin }: McpConnectionOptions): Record<string, string> {
    return { authorization: `Bearer ${token}`, [REQUEST_ORIGIN_HEADER]: requestOrigin ?? REQUEST_ORIGIN.MCP };
}

async function createMCPSSEClient(url: string, options: McpConnectionOptions): Promise<Client> {
    const { limitedFetch, tooLargeSignal } = createLimitedFetch();
    const transport = new SSEClientTransport(new URL(url), {
        fetch: limitedFetch,
        redirectPolicy: REDIRECT_POLICY,
        requestInit: {
            headers: buildMCPRequestHeaders(options),
        },
        eventSourceInit: {
            // The EventSource package augments EventSourceInit with a "fetch" parameter.
            // You can use this to set additional headers on the outgoing request.
            // Based on this example: https://github.com/modelcontextprotocol/typescript-sdk/issues/118
            async fetch(input: Request | URL | string, init?: RequestInit) {
                const headers = new Headers(init?.headers || {});
                for (const [name, value] of Object.entries(buildMCPRequestHeaders(options))) {
                    headers.set(name, value);
                }
                return limitedFetch(input, { ...init, headers });
            },
            // We have to cast to "any" to use it, since it's non-standard
        } as any, // eslint-disable-line @typescript-eslint/no-explicit-any
    });

    return await connectWithTransport(url, transport, tooLargeSignal);
}

async function createMCPStreamableClient(url: string, options: McpConnectionOptions): Promise<Client> {
    const { limitedFetch, tooLargeSignal } = createLimitedFetch();
    const transport = new StreamableHTTPClientTransport(new URL(url), {
        fetch: limitedFetch,
        redirectPolicy: REDIRECT_POLICY,
        requestInit: {
            headers: buildMCPRequestHeaders(options),
        },
    });

    return await connectWithTransport(url, transport, tooLargeSignal);
}
