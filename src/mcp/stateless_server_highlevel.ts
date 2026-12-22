/**
 * SPIKE, not for merge: the 2026-07-28 adapter rebuilt on the v2 SDK's high-level `McpServer`
 * (`registerTool` / `registerResource` / `registerPrompt`) instead of `Server.setRequestHandler`.
 * Sibling of `stateless_server.ts`; `createStatelessServer` returns this one when
 * `MCP_SPIKE_HIGH_LEVEL=1`, so the existing unit suite measures the behavior difference.
 *
 * Each `SPIKE:` comment marks a place where `McpServer` forced a decision the low-level adapter
 * does not have to make.
 */

import type { ServerNotification } from '@modelcontextprotocol/sdk/types.js';
import type {
    CallToolResult,
    jsonSchemaValidator,
    JsonSchemaType,
    JsonSchemaValidator,
    Notification,
    ReadResourceResult,
    ServerContext,
} from '@modelcontextprotocol/server';
import {
    CLIENT_CAPABILITIES_META_KEY,
    CLIENT_INFO_META_KEY,
    fromJsonSchema,
    McpServer,
    PROTOCOL_VERSION_META_KEY,
    ProtocolError,
    ProtocolErrorCode,
    ResourceTemplate,
} from '@modelcontextprotocol/server';

import log from '@apify/log';

import { TOOL_STATUS } from '../const.js';
import { getServerInfo } from '../server_card.js';
import { withSendFeedbackNudge } from '../tools/dev/send_feedback.js';
import type { ApifyRequestParams, CallDiagnostics, ToolStatus } from '../types.js';
import { isMcpError } from '../utils/tool_status.js';
import { getToolFullName, getToolPublicFieldOnly } from '../utils/tools.js';
import { getUsageNoticeOptions } from '../utils/usage_notice.js';
import { buildMcpClientContext } from './client_context.js';
import type { McpClientContext } from './client_context.js';
import { InternalError, InvalidParamsError } from './errors.js';
import type { StatelessMcpServerHost, StatelessRequestSnapshot } from './stateless_server.js';
import {
    classifyToolCallError,
    executeSyncToolCall,
    PREPARATION_KIND,
    prepareToolCall,
    resolveToolEntry,
} from './tool_call_engine.js';
import { logToolCallAndTelemetry, prepareTelemetryData } from './tool_call_telemetry.js';

/**
 * SPIKE: `McpServer` validates `arguments` against `inputSchema` before the callback runs and
 * answers a failure itself. Our engine owns validation (AJV with coercion, renamed-property
 * decoding, run-input rewrite, diagnostics, telemetry, send-feedback nudge), so every schema is
 * registered with a validator that accepts anything. `McpServer`'s validation is therefore unused.
 */
const ACCEPT_ANYTHING: jsonSchemaValidator = {
    getValidator<T>(): JsonSchemaValidator<T> {
        return (input) => ({ valid: true, data: input as T, errorMessage: undefined });
    },
};

function toStatelessProtocolError(error: unknown): unknown {
    if (error instanceof InvalidParamsError) {
        return new ProtocolError(ProtocolErrorCode.InvalidParams, error.message, error.data);
    }
    if (error instanceof InternalError) {
        return new ProtocolError(ProtocolErrorCode.InternalError, error.message, error.data);
    }
    if (isMcpError(error)) {
        return new ProtocolError(error.code, error.message, error.data);
    }
    return error;
}

/**
 * SPIKE: tools must be registered before the SDK dispatches the request, but the tool set depends
 * on the client identity (`'auto'` mode, send-feedback blocklist, `useCase` field), which the
 * 2026-07-28 revision carries in the request body. The low-level adapter reads the SDK-validated
 * `ctx.mcpReq.envelope` inside the handler. A factory cannot: the SDK entry has consumed the body
 * of the `requestInfo` it hands over (`requestInfo.clone()` throws), so the caller must parse the
 * body itself and pass `params._meta` in, before the SDK has validated it.
 */
function readClientContext(rawMeta: unknown): McpClientContext | undefined {
    if (!rawMeta || typeof rawMeta !== 'object') return undefined;
    const meta = rawMeta as Record<string, unknown>;
    return buildMcpClientContext({
        protocolVersion: meta[PROTOCOL_VERSION_META_KEY],
        clientInfo: meta[CLIENT_INFO_META_KEY],
        capabilities: meta[CLIENT_CAPABILITIES_META_KEY],
    } as Parameters<typeof buildMcpClientContext>[0]);
}

async function emitLogServerSide(msg: { level: string; data?: unknown }): Promise<void> {
    log.softFail('Tool call reported a failure', { level: msg.level, errMessage: String(msg.data) });
}

type ToolCallDeps = {
    host: StatelessMcpServerHost;
    snapshot: StatelessRequestSnapshot;
    requestId: string | undefined;
};

/**
 * The same call shell as `stateless_server.ts`'s `tools/call` handler, reached once per registered
 * tool. Returns the engine's result; `McpServer` projects it.
 */
async function callTool(
    deps: ToolCallDeps,
    name: string,
    initialArgs: Record<string, unknown> | undefined,
    ctx: ServerContext,
): Promise<CallToolResult> {
    const { host, snapshot, requestId } = deps;
    const meta = ctx.mcpReq._meta as ApifyRequestParams['_meta'];
    let args = initialArgs;
    const progressToken = meta?.progressToken;
    const apifyToken = (ctx.http?.authInfo?.token || host.resolveApifyToken(meta)) as string;
    const mcpSessionId = undefined;
    const startTime = Date.now();
    let toolStatus: ToolStatus = TOOL_STATUS.SUCCEEDED;
    let callDiagnostics: CallDiagnostics = {};
    let resolvedToolName = name;
    let toolResult: unknown = null;
    let actorName: string | undefined;
    let actorId: string | undefined;
    const { clientContext } = snapshot;
    const { allowUnauthMode } = host.options;
    const { signal } = ctx.mcpReq;

    const { telemetryData, userId } = await prepareTelemetryData({
        toolName: name,
        mcpSessionId,
        apifyToken,
        clientContext,
        clientParam: host.options.clientParam,
        telemetryEnabled: host.telemetryEnabled,
        transportType: host.options.transportType,
    });

    try {
        const prepared = await prepareToolCall({
            apifyToken,
            name,
            args,
            meta,
            isTaskRequest: false,
            mcpSessionId,
            telemetryData,
            clientContext,
            tools: snapshot.tools,
            allowUnauthMode,
            signal,
        });

        args = prepared.decodedArgs ?? args;
        switch (prepared.kind) {
            case PREPARATION_KIND.ERROR:
                resolvedToolName = prepared.resolvedToolName;
                toolStatus = prepared.toolStatus;
                callDiagnostics = prepared.callDiagnostics;
                toolResult = prepared.result;
                return prepared.result as CallToolResult;
            case PREPARATION_KIND.INVALID: {
                resolvedToolName = prepared.resolvedToolName ?? resolvedToolName;
                toolStatus = prepared.toolStatus;
                callDiagnostics = prepared.callDiagnostics;
                log.softFail(prepared.message, {
                    failureCategory: prepared.callDiagnostics.failure_category,
                    actorName: prepared.callDiagnostics.actor_name,
                    validationKeyword: prepared.callDiagnostics.validation_keyword,
                    validationPath: prepared.callDiagnostics.validation_path,
                    validationMissingProperty: prepared.callDiagnostics.validation_missing_property,
                    validationAdditionalProperty: prepared.callDiagnostics.validation_additional_property,
                    ...prepared.logFields,
                });
                if (!prepared.isToolExecutionError) {
                    // SPIKE: `McpServer` catches this and answers an `isError` tool result instead
                    // of the JSON-RPC InvalidParams error the low-level adapter sends.
                    throw new ProtocolError(ProtocolErrorCode.InvalidParams, prepared.message);
                }
                const result = withSendFeedbackNudge({
                    result: { content: [{ type: 'text', text: prepared.message }], isError: true },
                    tools: snapshot.tools,
                    failingToolName: resolvedToolName,
                    failureCategory: callDiagnostics.failure_category,
                });
                toolResult = result;
                return result as CallToolResult;
            }
            case PREPARATION_KIND.PREPARED:
                actorName = prepared.actorName;
                actorId = prepared.actorId;
                resolvedToolName = getToolFullName(prepared.tool);
                break;
        }

        const outcome = await executeSyncToolCall(prepared, {
            apifyToken,
            toolName: name,
            mcpSessionId,
            requestId,
            progressToken,
            tools: snapshot.tools,
            actorStore: host.actorStore,
            signal,
            sendNotification: async (notification: ServerNotification) => {
                try {
                    await ctx.mcpReq.notify(notification as unknown as Notification);
                } catch (error) {
                    log.softFail('Dropped an outbound notification the 2026-07-28 revision does not serve', {
                        method: notification.method,
                        errMessage: error instanceof Error ? error.message : String(error),
                    });
                }
            },
            emitLog: emitLogServerSide,
            usageNotice: getUsageNoticeOptions(host, clientContext),
        });
        toolStatus = outcome.toolStatus;
        callDiagnostics = outcome.callDiagnostics;
        toolResult = outcome.result;
        return outcome.result as CallToolResult;
    } catch (error) {
        // SPIKE: rethrown protocol errors do not survive either; see above.
        if (error instanceof ProtocolError || isMcpError(error)) throw toStatelessProtocolError(error);
        const outcome = classifyToolCallError(error, {
            tools: snapshot.tools,
            toolName: name,
            failingToolName: resolvedToolName,
            actorName,
            actorId,
            isAborted: Boolean(signal.aborted),
            mcpSessionId,
        });
        toolStatus = outcome.toolStatus;
        callDiagnostics = outcome.callDiagnostics;
        toolResult = outcome.result;
        return outcome.result as CallToolResult;
    } finally {
        logToolCallAndTelemetry({
            toolName: resolvedToolName,
            mcpSessionId,
            requestId,
            toolStatus,
            startTime,
            telemetryData,
            userId,
            callDiagnostics,
            args,
            result: toolResult,
            telemetryEnv: host.telemetryEnv,
        });
    }
}

function registerTools(server: McpServer, deps: ToolCallDeps): void {
    const { host, snapshot } = deps;
    const presentTools = new Set(snapshot.tools.keys());
    const { clientParam } = host.options;
    for (const tool of snapshot.tools.values()) {
        const listed = getToolPublicFieldOnly(tool, { presentTools, clientParam });
        // SPIKE: `registerTool` has no `execution` field (the v2 SDK has no task runtime), and
        // tools are found by exact name only: a legacy alias or an Actor full name never reaches
        // this callback, and neither does a call to a tool that is not registered.
        server.registerTool(
            listed.name,
            {
                title: listed.title,
                description: listed.description,
                inputSchema: fromJsonSchema(listed.inputSchema as JsonSchemaType, ACCEPT_ANYTHING),
                ...(listed.outputSchema && {
                    outputSchema: fromJsonSchema(listed.outputSchema as JsonSchemaType, ACCEPT_ANYTHING),
                }),
                annotations: listed.annotations,
                icons: listed.icons,
                _meta: listed._meta,
            },
            async (args, ctx) => await callTool(deps, tool.name, args as Record<string, unknown>, ctx),
        );
    }
}

async function registerResources(server: McpServer, deps: ToolCallDeps): Promise<void> {
    const { host, snapshot } = deps;
    const read = async (uri: string, ctx: ServerContext): Promise<ReadResourceResult> => {
        const token =
            ctx.http?.authInfo?.token || host.resolveApifyToken(ctx.mcpReq._meta as ApifyRequestParams['_meta']);
        try {
            return (await snapshot.resourceService.readResource(
                uri,
                snapshot.createApifyClient(token),
            )) as ReadResourceResult;
        } catch (error) {
            throw toStatelessProtocolError(error);
        }
    };

    const { resources } = await snapshot.resourceService.listResources();
    for (const { uri, name, ...metadata } of resources) {
        server.registerResource(name, uri, metadata, async (url, ctx) => await read(uri ?? url.href, ctx));
    }

    // SPIKE: `McpServer` treats templates as the route table for `resources/read`. Ours are an
    // advertisement only: any Apify API GET URL is readable. Registering the advertised templates
    // makes exactly those shapes readable and everything else a "resource not found".
    const { resourceTemplates } = await snapshot.resourceService.listResourceTemplates();
    for (const { name, uriTemplate, ...metadata } of resourceTemplates) {
        server.registerResource(
            name,
            new ResourceTemplate(uriTemplate, { list: undefined }),
            metadata,
            async (url, _variables, ctx) => await read(url.href, ctx),
        );
    }
}

function registerPrompts(server: McpServer, deps: ToolCallDeps): void {
    const { promptService } = deps.host;
    for (const prompt of promptService.listPrompts().prompts) {
        // SPIKE: `registerPrompt` derives `arguments` from a Standard Schema; ours are a plain
        // `arguments` list plus an AJV validator, so each prompt would need a second schema.
        server.registerPrompt(prompt.name, { title: prompt.title, description: prompt.description }, () => {
            try {
                return promptService.getPrompt(prompt.name, undefined);
            } catch (error) {
                throw toStatelessProtocolError(error);
            }
        });
    }
}

/**
 * SPIKE (full compatibility): the three requests where `McpServer`'s own routing differs from the
 * low-level adapter are taken back with `server.server.setRequestHandler`, the low-level API.
 * After this the callbacks passed to `registerTool` / `registerResource` / `registerPrompt` never
 * run: `McpServer` only renders the three list responses from the registrations.
 */
function overrideRoutedRequests(server: McpServer, deps: ToolCallDeps): void {
    const { host, snapshot } = deps;
    const lowLevel = server.server;

    // Aliases, legacy names, Actor full names and the unknown-tool answer need a handler that sees
    // every name; JSON-RPC protocol errors need one whose throws `McpServer` does not catch.
    lowLevel.setRequestHandler('tools/call', async (request, ctx) => {
        const { name, arguments: args } = request.params as { name: string; arguments?: Record<string, unknown> };
        const outputSchema = resolveToolEntry(name, snapshot.tools)?.outputSchema;
        return lowLevel.projectCallToolResult(
            await callTool(deps, name, args, ctx),
            outputSchema as Readonly<Record<string, unknown>> | undefined,
        );
    });

    // Any Apify API GET URL is readable, not only the advertised template shapes.
    lowLevel.setRequestHandler('resources/read', async (request, ctx) => {
        const params = request.params as ApifyRequestParams & { uri: string };
        const token = ctx.http?.authInfo?.token || host.resolveApifyToken(params._meta);
        try {
            return (await snapshot.resourceService.readResource(
                params.uri,
                snapshot.createApifyClient(token),
            )) as ReadResourceResult;
        } catch (error) {
            throw toStatelessProtocolError(error);
        }
    });

    // Prompt arguments are a plain list validated by the prompt service, not a Standard Schema.
    lowLevel.setRequestHandler('prompts/get', (request) => {
        const params = request.params as { name: string; arguments?: Record<string, string> };
        try {
            return host.promptService.getPrompt(params.name, params.arguments);
        } catch (error) {
            throw toStatelessProtocolError(error);
        }
    });
}

/** Build the `McpServer` that serves one 2026-07-28 request. Async: the snapshot must exist before registration. */
export async function createStatelessServerHighLevel(
    host: StatelessMcpServerHost,
    rawRequestMeta: unknown,
    requestUrl?: string,
    requestId?: string,
): Promise<McpServer> {
    const snapshot = await host.createRequestSnapshot(readClientContext(rawRequestMeta));
    const deps: ToolCallDeps = { host, snapshot, requestId };
    const server = new McpServer(getServerInfo(), {
        capabilities: {
            // SPIKE: `McpServer` declares `listChanged: true` unless told otherwise.
            tools: { listChanged: false },
            resources: { listChanged: false },
            prompts: { listChanged: false },
        },
        instructions: host.getStatelessServerInstructions(requestUrl) || undefined,
    });
    registerTools(server, deps);
    await registerResources(server, deps);
    registerPrompts(server, deps);
    // SPIKE: MCP_SPIKE_HIGH_LEVEL=pure keeps `McpServer`'s own routing, to measure what it changes.
    if (process.env.MCP_SPIKE_HIGH_LEVEL !== 'pure') overrideRoutedRequests(server, deps);
    return server;
}
