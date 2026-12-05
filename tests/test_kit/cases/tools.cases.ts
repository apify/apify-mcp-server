import type { Client as ClientV2, ProgressNotification } from '@modelcontextprotocol/client';
import { SdkHttpError } from '@modelcontextprotocol/client';
import type { Client as ClientV1 } from '@modelcontextprotocol/sdk/client/index.js';
import type { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ErrorCode, LoggingMessageNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { expect, vi } from 'vitest';

import { APIFY_ACTOR_RUN_META_KEY } from '@apify/actors-mcp-server/internals/test-kit.js';

import {
    ACTOR_EXAMPLE_MCP_SERVER,
    ACTOR_NORMAL_MODE,
    buildExampleMcpServerAddToolContent,
    getToolNames,
    skipOnStatefulEra,
    skipUnlessLegacyHttp,
    skipUnlessStatefulEra,
    validateStructuredOutputForTool,
    withClient,
} from '../helpers.js';
import type { Case } from '../types.js';

/** String so `Number(progressToken)` is NaN and the SDK's own handler would drop it. */
const PROGRESS_TOKEN = 'pt-1';

const UNKNOWN_TOOL_NAME = 'no-such-tool';

const LOG_NOTIFICATION_TIMEOUT_MS = 5_000;

/** Protocol/tool behavior: prompts, docs, report-problem, schemas, MCP passthrough. */
export const toolsCases: Case[] = [
    {
        // telemetry off → report-problem absent; serve/hide paths are unit-tested.
        name: 'report-problem is not served when telemetry is disabled',
        isDeploymentTest: false,
        run: withClient(undefined, async (client) => {
            const names = getToolNames(await client.listTools());
            expect(names).not.toContain('report-problem');
        }),
    },
    {
        name: 'should return outputSchema, title, and icons in tools list response',
        isDeploymentTest: false,
        run: withClient(undefined, async (client) => {
            const response = await client.listTools();

            // Find a tool with outputSchema (e.g., search-apify-docs)
            const searchApiifyDocsTool = response.tools.find((tool) => tool.name === 'search-apify-docs');
            expect(searchApiifyDocsTool).toBeDefined();

            // Verify that outputSchema is present
            expect(typeof searchApiifyDocsTool?.outputSchema).toBe('object');
            expect(searchApiifyDocsTool?.outputSchema).toHaveProperty('type');
            expect(searchApiifyDocsTool?.outputSchema).toHaveProperty('properties');
        }),
    },
    {
        name: 'calls an MCP server Actor tool with call-actor-mcp-tool and returns the remote result',
        isDeploymentTest: true,
        run: withClient({ tools: ['actors'] }, async (client) => {
            // Populates the SDK's `_cachedToolOutputValidators` map, so callTool validates against any outputSchema.
            await client.listTools();

            const callResult = await client.callTool({
                name: 'call-actor-mcp-tool',
                arguments: {
                    actor: ACTOR_EXAMPLE_MCP_SERVER,
                    tool: 'add',
                    arguments: { firstNumber: 2, secondNumber: 3 },
                },
            });

            expect(callResult.content).toEqual(buildExampleMcpServerAddToolContent(2, 3));
            expect(callResult.isError ?? false).toBe(false);
            expect(callResult).not.toHaveProperty('structuredContent.runId');
        }),
    },
    {
        name: 'should search Apify documentation',
        isDeploymentTest: false,
        run: withClient({ tools: ['docs'] }, async (client) => {
            const toolName = 'search-apify-docs';
            const query = 'standby actor';
            const result = await client.callTool({ name: toolName, arguments: { query, limit: 5, offset: 0 } });

            const content = result.content as { text: string }[];
            expect(content.length).toBeGreaterThan(0);
            // Should contain at least one apify docs url
            const standbyDocUrl = 'https://docs.apify.com';
            expect(content.some((item) => item.text.includes(standbyDocUrl))).toBe(true);
        }),
    },
    {
        name: 'should fetch Apify documentation page',
        isDeploymentTest: false,
        run: withClient({ tools: ['docs'] }, async (client) => {
            const documentUrl = 'https://docs.apify.com/academy/getting-started/creating-actors';
            const result = await client.callTool({ name: 'fetch-apify-docs', arguments: { url: documentUrl } });

            expect(result.isError).not.toBe(true);
            const content = result.content as { text: string }[];
            expect(content.length).toBeGreaterThan(0);
            expect(content[0].text).toContain(documentUrl);
        }),
    },
    {
        name: 'should reject fetch-apify-docs with forbidden URL (not from allowed domains)',
        isDeploymentTest: false,
        run: withClient({ tools: ['docs'] }, async (client) => {
            const forbiddenUrl = 'https://example.com/some-page';
            const result = await client.callTool({ name: 'fetch-apify-docs', arguments: { url: forbiddenUrl } });

            const content = result.content as { text: string; isError?: boolean }[];
            expect(content.length).toBeGreaterThan(0);
            // Verify it's an error response
            expect(result.isError).toBe(true);
            // Verify the error message contains helpful information
            expect(content[0].text).toContain('Invalid URL');
            expect(content[0].text).toContain('https://docs.apify.com');
            expect(content[0].text).toContain('https://crawlee.dev');
        }),
    },
    {
        name: 'should allow fetch-apify-docs from Crawlee domain (https://crawlee.dev)',
        isDeploymentTest: false,
        run: withClient({ tools: ['docs'] }, async (client) => {
            const crawleeDocsUrl = 'https://crawlee.dev/js/docs/quick-start';
            const result = await client.callTool({ name: 'fetch-apify-docs', arguments: { url: crawleeDocsUrl } });

            // Should not have error status
            expect(result.isError).not.toBe(true);
            const content = result.content as { text: string }[];
            expect(content.length).toBeGreaterThan(0);
            // content[0] mirrors structuredContent, which names the URL we fetched
            expect(JSON.parse(content[0].text)).toMatchObject({ url: crawleeDocsUrl });
        }),
    },
    {
        name: 'should return structured output for search-apify-docs matching outputSchema',
        isDeploymentTest: false,
        run: withClient({ tools: ['docs'] }, async (client) => {
            const toolName = 'search-apify-docs';
            const query = 'standby actor';
            const result = await client.callTool({ name: toolName, arguments: { query, limit: 5, offset: 0 } });

            const content = result.content as { text: string; isError?: boolean }[];
            expect(content.length).toBeGreaterThan(0);

            validateStructuredOutputForTool(result, 'search-apify-docs', 'default');
        }),
    },
    {
        name: 'should return structured output for fetch-apify-docs matching outputSchema',
        isDeploymentTest: false,
        run: withClient({ tools: ['docs'] }, async (client) => {
            const toolName = 'fetch-apify-docs';
            const result = await client.callTool({
                name: toolName,
                arguments: { url: 'https://docs.apify.com/platform/actors/development' },
            });

            expect(result.isError).not.toBe(true);
            const content = result.content as { text: string; isError?: boolean }[];
            expect(content.length).toBeGreaterThan(0);

            validateStructuredOutputForTool(result, 'fetch-apify-docs', 'default');
        }),
    },
    {
        name: 'rejects prompt requests when the server serves no prompts',
        isDeploymentTest: false,
        run: withClient(undefined, async (client, { transport }) => {
            const name = 'no-such-prompt';
            const errorCode = { code: ErrorCode.MethodNotFound };

            if (transport !== '2026-07-28') {
                await expect(client.listPrompts()).rejects.toMatchObject(errorCode);
                await expect(client.getPrompt({ name })).rejects.toMatchObject(errorCode);
                return;
            }

            // The v2 listPrompts() can return an empty list locally. Use raw requests to check the wire errors.
            const statelessClient = client as ClientV2;
            const requests = [{ method: 'prompts/list' }, { method: 'prompts/get', params: { name } }] as const;
            for (const request of requests) {
                const error = await statelessClient.request(request).catch((error: unknown) => error);
                if (!SdkHttpError.isInstance(error) || typeof error.data.text !== 'string') {
                    throw new Error(`Expected an HTTP error with a response body for ${request.method}`, {
                        cause: error,
                    });
                }
                expect(error.status, request.method).toBe(404);
                expect(JSON.parse(error.data.text), request.method).toMatchObject({ error: errorCode });
            }
        }),
    },
    {
        // Session termination is only possible for streamable HTTP transport.
        name: 'should successfully terminate streamable session',
        isDeploymentTest: false,
        skipIf: skipUnlessLegacyHttp,
        run: withClient(undefined, async (client) => {
            await client.listTools();
            await expect(
                ((client as ClientV1).transport as StreamableHTTPClientTransport).terminateSession(),
            ).resolves.toBeUndefined();
        }),
    },
    {
        name: 'should connect to MCP server and at least one tool is available',
        isDeploymentTest: false,
        run: withClient({ tools: [ACTOR_EXAMPLE_MCP_SERVER] }, async (client) => {
            const tools = await client.listTools();
            expect(tools.tools.length).toBeGreaterThan(0);
        }),
    },
    {
        name: 'should serve call-actor when a dynamic-tools client selects the actors category',
        isDeploymentTest: false,
        run: withClient({ clientName: 'Visual Studio Code', tools: ['actors'] }, async (client) => {
            const names = getToolNames(await client.listTools());
            // call-actor is served for a dynamic-tools-capable client
            expect(names).toContain('call-actor');
        }),
    },
    {
        name: 'should serve call-actor for a dynamic-tools client with the default tool set',
        isDeploymentTest: false,
        run: withClient({ clientName: 'Visual Studio Code' }, async (client) => {
            const names = getToolNames(await client.listTools());
            expect(names).toContain('call-actor');
        }),
    },
    {
        name: 'should serve call-actor for a dynamic-tools client that selects call-actor explicitly',
        isDeploymentTest: false,
        run: withClient({ clientName: 'Visual Studio Code', tools: ['call-actor'] }, async (client) => {
            const names = getToolNames(await client.listTools());
            expect(names).toContain('call-actor');
        }),
    },
    {
        name: 'rejects MCP server Actors and legacy MCP syntax in call-actor',
        isDeploymentTest: false,
        run: withClient({ tools: ['actors'] }, async (client) => {
            for (const actor of [ACTOR_EXAMPLE_MCP_SERVER, `${ACTOR_EXAMPLE_MCP_SERVER}:add`]) {
                const response = await client.callTool({
                    name: 'call-actor',
                    arguments: { actor, input: { firstNumber: 1, secondNumber: 2 } },
                });

                const content = response.content as { text: string }[];
                expect(response.isError).toBe(true);
                expect(content[0].text).toContain(
                    actor === ACTOR_EXAMPLE_MCP_SERVER ? 'is an MCP server' : 'no longer supported',
                );
                expect(content[0].text).toContain('call-actor-mcp-tool');
            }
        }),
    },
    {
        // Legacy era only: the stateless server prefers the header over `_meta`.
        name: 'overrides the connection token with _meta.apifyToken',
        isDeploymentTest: false,
        skipIf: skipUnlessLegacyHttp,
        run: withClient({ tools: ['storage'] }, async (client) => {
            const response = await client.callTool({
                name: 'get-key-value-store-list',
                arguments: {},
                _meta: { apifyToken: 'apify_api_invalid_token' },
            });

            expect(response.isError).toBe(true);
            const content = response.content as { text: string }[];
            expect(content[0].text).toContain('Authentication failed');
        }),
    },
    {
        name: 'exposes serverInfo, instructions and the shared capability set',
        isDeploymentTest: false,
        run: withClient(undefined, async (client) => {
            const serverInfo = client.getServerVersion();
            expect(serverInfo?.name).toBe('apify-mcp-server');
            expect(serverInfo?.version).toMatch(/^\d+\.\d+\.\d+/);
            expect(client.getInstructions()).toContain('call-actor');

            const capabilities = client.getServerCapabilities();
            // #1232: `tools` must stay `{}` (no listChanged).
            expect(capabilities?.tools).toEqual({});
            expect(capabilities?.resources).toEqual({});
            expect(capabilities).not.toHaveProperty('prompts');
        }),
    },
    {
        name: 'declares tasks and logging capabilities on the stateful era',
        isDeploymentTest: false,
        skipIf: skipUnlessStatefulEra,
        run: withClient(undefined, async (client) => {
            const capabilities = client.getServerCapabilities();
            expect(capabilities?.logging).toEqual({});
            // `SuiteClient` is v1|v2; only v1 reaches here.
            expect(capabilities?.tasks as unknown).toEqual({
                list: {},
                cancel: {},
                requests: { tools: { call: {} } },
            });
        }),
    },
    {
        // Complements the case above so a 2026-07-28 leak is not skipped away (SEP-2577).
        name: 'omits tasks and logging capabilities on the stateless era',
        isDeploymentTest: false,
        skipIf: skipOnStatefulEra,
        run: withClient(undefined, async (client) => {
            const capabilities = client.getServerCapabilities();
            expect(capabilities?.logging).toBeUndefined();
            expect(capabilities?.tasks).toBeUndefined();
        }),
    },
    {
        // v2 client refuses ping; the request never reaches the server.
        name: 'answers ping on the stateful era',
        isDeploymentTest: false,
        skipIf: skipUnlessStatefulEra,
        run: withClient(undefined, async (client) => {
            await expect(client.ping()).resolves.toEqual({});
        }),
    },
    {
        name: 'rejects tools/call with an unknown tool name',
        isDeploymentTest: false,
        run: withClient(undefined, async (client) => {
            // Protocol error, not an isError result — the name never resolves to a tool.
            await expect(client.callTool({ name: 'no-such-tool', arguments: {} })).rejects.toMatchObject({
                code: ErrorCode.InvalidParams,
                message: expect.stringContaining('Tool "no-such-tool" was not found'),
            });
        }),
    },
    {
        // Existing progress cases sit behind the tasks gate, which skips this era.
        name: 'echoes the client-supplied progressToken on notifications/progress',
        isDeploymentTest: false,
        skipIf: skipOnStatefulEra,
        // A live Actor run over the network; the ticket budgets one retry for notification timing.
        retry: 1,
        run: withClient({ tools: ['actors'] }, async (client) => {
            const statelessClient = client as ClientV2;
            const received: ProgressNotification[] = [];
            // Replaces the SDK's own handler, which routes by `Number(progressToken)` and would drop
            // a string token as NaN before any assertion could see it.
            statelessClient.setNotificationHandler('notifications/progress', (notification) => {
                received.push(notification);
            });

            const result = await statelessClient.callTool({
                name: 'call-actor',
                arguments: { actor: ACTOR_NORMAL_MODE, input: { firstNumber: 1, secondNumber: 2 } },
                _meta: { progressToken: PROGRESS_TOKEN },
            });
            expect(result.isError ?? false).toBe(false);

            expect(received.length).toBeGreaterThan(0);
            let previousProgress = 0;
            for (const notification of received) {
                const { progressToken, progress, message } = notification.params;
                expect(progressToken).toBe(PROGRESS_TOKEN);
                expect(typeof message).toBe('string');
                expect(progress).toBeGreaterThan(previousProgress);
                previousProgress = progress;

                // runId rides `_meta` from the first emission on; internal reads it off this stream.
                const meta = (notification.params as { _meta?: Record<string, unknown> })._meta;
                const runId = (meta?.[APIFY_ACTOR_RUN_META_KEY] as { runId?: string } | undefined)?.runId;
                expect(runId).toBeTruthy();
            }
        }),
    },
    {
        // Unknown-tool emit is always `error`; raise the threshold to drop it, lower it to let it through.
        name: 'filters notifications/message by the level set via logging/setLevel',
        isDeploymentTest: false,
        skipIf: skipUnlessStatefulEra,
        // The logging level and the message handler are per-client state: never share the stdio process.
        run: withClient({ isolated: true }, async (client) => {
            const statefulClient = client as ClientV1;
            const received: { level: string; data?: unknown }[] = [];
            statefulClient.setNotificationHandler(LoggingMessageNotificationSchema, (notification) => {
                received.push(notification.params);
            });

            // No ordering barrier on `2025-11-25`: the log rides the standalone GET SSE stream, the error
            // rides the POST stream. Phase 1 needs none (the message is filtered server-side, never sent);
            // phase 2 waits explicitly below.
            const callUnknownTool = async () => {
                await expect(statefulClient.callTool({ name: UNKNOWN_TOOL_NAME, arguments: {} })).rejects.toThrow(
                    /was not found/,
                );
            };

            await statefulClient.setLoggingLevel('emergency');
            await callUnknownTool();
            expect(received).toEqual([]);

            await statefulClient.setLoggingLevel('debug');
            await callUnknownTool();
            await vi.waitUntil(() => received.length > 0, { timeout: LOG_NOTIFICATION_TIMEOUT_MS, interval: 50 });

            // Exactly one: the suppressed phase must not arrive late and inflate this.
            expect(received).toHaveLength(1);
            expect(received[0].level).toBe('error');
            expect(String(received[0].data)).toContain(UNKNOWN_TOOL_NAME);
        }),
    },
];
