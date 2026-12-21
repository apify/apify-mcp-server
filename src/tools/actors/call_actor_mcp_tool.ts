import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { CallToolResultSchema, McpError } from '@modelcontextprotocol/sdk/types.js';
import type { Task } from 'apify-client';
import dedent from 'dedent';
import { z } from 'zod';

import { FAILURE_CATEGORY, HELPER_TOOLS, RESOURCE_ID_OR_NAME_MAX_LENGTH, TOOL_STATUS } from '../../const.js';
import { getActorMCPServerPath, getActorMCPServerURL } from '../../mcp/actors.js';
import { EXTERNAL_TOOL_CALL_TIMEOUT_MSEC } from '../../mcp/const.js';
import { withRemoteMcpClient } from '../../mcp/remote_tool_call.js';
import { maskLoggedInputs, pickLoggedValues } from '../../resources/api_resources.js';
import type {
    ActorDefinitionWithInfo,
    ActorInterfaces,
    InternalToolArgs,
    ToolDescriptionContext,
    ToolEntry,
} from '../../types.js';
import { ACTOR_TENANCY, ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import { getActorDefinitionCached } from '../../utils/actor.js';
import { fixActorNameInput } from '../../utils/actor_name_normalization.js';
import { buildZodToolInput } from '../../utils/ajv.js';
import { remoteMcpFailureDetail } from '../../utils/apify_errors.js';
import { logHttpError } from '../../utils/logging.js';
import type { ToolResponse } from '../../utils/mcp.js';
import { respondAborted, respondRaw, respondServerError, respondUserError } from '../../utils/mcp.js';
import { findServerTool, resolveActorInterfaces, resolveActorTenancy } from '../actor_tool_naming.js';
import { anyJsonObjectSchema } from '../structured_output_schemas.js';
import { getTaskByIdOrName, TASK_ID_DESCRIPTION } from '../tasks/task_helpers.js';
import { EMPTY_ACTOR_NAME_MESSAGE } from './actor_tools_factory.js';
import { buildActorNotFoundResponse } from './fetch_actor_details.js';

/** The MCP spec's upper bound for a tool name. */
export const MCP_TOOL_NAME_MAX_LENGTH = 128;

const callActorMcpToolArgs = z.object({
    actor: z
        .string()
        .min(1)
        .max(RESOURCE_ID_OR_NAME_MAX_LENGTH)
        .optional()
        .describe(
            'The MCP server Actor: its ID, or its name in the "username/name" form. Provide exactly one of actor or taskId.',
        ),
    taskId: z.string().min(1).max(RESOURCE_ID_OR_NAME_MAX_LENGTH).optional().describe(TASK_ID_DESCRIPTION),
    tool: z.string().min(1).max(MCP_TOOL_NAME_MAX_LENGTH).describe("The name of the tool on the Actor's MCP server."),
    arguments: anyJsonObjectSchema
        .optional()
        .describe("The tool's arguments, matching its input schema. Omit for a tool that takes none."),
});

function buildDescription({ hasTool }: ToolDescriptionContext): string {
    const toolList = hasTool(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST)
        ? `\n${HELPER_TOOLS.ACTOR_MCP_TOOL_LIST} lists the Actor's MCP tools and their input schemas.`
        : '';
    return dedent`
        Call one tool on an Actor's MCP server and return its result.${toolList}
        Give taskId instead of actor to connect through one of the Actor's tasks.
        If the server is configured to receive input, a new run uses the task's saved input.
        It connects with your Apify API token. Connecting can start a Server Actor run in your account, kept until its idle timeout; a multi-tenant Server Actor charges per event. What the tool itself does depends on the Actor.

        Example call: {"actor": "username/name", "tool": "search", "arguments": {"query": "apify"}}

        USAGE:
        - Use when the user asks to call a tool on an Actor's MCP server.

        USAGE EXAMPLES:
        - user_input: Use the search tool of username/name to look up apify
    `;
}

/** Rejection for an Actor that is not an MCP server, pointing at the tool that serves its interface when there is one. */
function buildNotMcpServerText(
    actorFullName: string,
    { input, server }: ActorInterfaces,
    loadedToolNames: readonly string[],
): string {
    const text = `Actor '${actorFullName}' is not an MCP server.`;
    const serverTool = server ? findServerTool(actorFullName, loadedToolNames) : undefined;
    if (serverTool) return `${text} Its HTTP API can be called with ${serverTool}.`;
    if (input && loadedToolNames.includes(HELPER_TOOLS.ACTOR_CALL)) {
        return `${text} It can be run from an input with ${HELPER_TOOLS.ACTOR_CALL}.`;
    }
    return text;
}

type ServerActorContext = Pick<InternalToolArgs, 'apifyClient' | 'loadedToolNames'>;
type ActorLookupResult = ActorDefinitionWithInfo | { error: ToolResponse };

/**
 * Both lookup paths return the Actor and its definition. The caller checks whether
 * the Actor exposes the MCP or HTTP interface required by the tool.
 */
export async function resolveActorForServerTool(
    context: ServerActorContext,
    { actor, taskId }: { actor?: string; taskId?: string },
): Promise<ActorLookupResult> {
    if (taskId !== undefined && actor === undefined) return await resolveActorFromTask(taskId, context);
    if (actor === undefined || taskId !== undefined) {
        return { error: respondUserError('Provide exactly one of actor or taskId.') };
    }

    const actorName = fixActorNameInput(actor);
    if (!actorName) return { error: respondUserError(EMPTY_ACTOR_NAME_MESSAGE) };

    const resolvedActor = await getActorDefinitionCached(actorName, context.apifyClient);
    if (resolvedActor) return resolvedActor;

    const hint = 'An Actor task is given in taskId, not in actor.';
    return { error: buildActorNotFoundResponse(actorName, context.loadedToolNames, hint) };
}

/** Returns the parent Actor with the task's Standby URL and the interface of the build the task runs. */
async function resolveActorFromTask(
    taskId: string,
    { apifyClient, loadedToolNames }: ServerActorContext,
): Promise<ActorLookupResult> {
    const task = await getTaskByIdOrName(apifyClient, taskId);
    if (!task) {
        return { error: respondUserError(`Task ${taskId} was not found. An Actor is given in actor, not in taskId.`) };
    }

    const resolvedActor = await getActorDefinitionCached(task.actId, apifyClient, task);
    if (!resolvedActor) return { error: buildActorNotFoundResponse(task.actId, loadedToolNames) };
    if (resolveActorTenancy(resolvedActor.info) === ACTOR_TENANCY.MULTI_TENANT) {
        return {
            error: respondUserError(
                `Task ${taskId} belongs to the multi-tenant Server Actor '${resolvedActor.definition.actorFullName}'. ` +
                    'The Apify platform does not serve tasks of multi-tenant Server Actors.',
                { actorId: resolvedActor.info.id },
            ),
        };
    }
    // apify-client's Task type omits standbyUrl. Copy info so cached Actors keep their own URL.
    const { standbyUrl } = task as Task & { standbyUrl?: string | null };
    if (!standbyUrl) {
        return { error: respondUserError(`Task ${taskId} has no Standby URL.`, { actorId: resolvedActor.info.id }) };
    }
    return { ...resolvedActor, info: { ...resolvedActor.info, standbyUrl } };
}

/**
 * Runs one operation on an MCP server Actor's server under the caller's token: resolves the Actor, rejects one
 * without the `mcp` interface before connecting, and turns a failed connection, an abort or a thrown error into
 * a response. `operation` completes "Failed to … on Actor 'name'". Every response after the lookup, except an
 * abort, carries the Actor ID for telemetry.
 */
export async function runOnActorMcpServer(
    toolArgs: InternalToolArgs,
    params: { actor?: string; taskId?: string; operation: string; run: (client: Client) => Promise<ToolResponse> },
): Promise<ToolResponse> {
    const { apifyToken, apifyClient, mcpSessionId, loadedToolNames, signal } = toolArgs;
    if (!apifyToken) {
        return respondUserError(
            "An Apify API token is required: the connection to the Actor's MCP server carries it.",
            {
                category: FAILURE_CATEGORY.AUTH,
            },
        );
    }
    const resolvedActor = await resolveActorForServerTool(toolArgs, params);
    if ('error' in resolvedActor) return resolvedActor.error;
    const { definition, info } = resolvedActor;
    const { actorFullName } = definition;
    const withActorId = (response: ToolResponse): ToolResponse => ({
        ...response,
        toolTelemetry: { ...response.toolTelemetry, actorId: info.id },
    });

    const webServerMcpPath = getActorMCPServerPath(definition);
    const interfaces = resolveActorInterfaces({ definition, actor: info, webServerMcpPath });
    if (!webServerMcpPath || !interfaces.mcp) {
        const text =
            params.taskId === undefined
                ? buildNotMcpServerText(actorFullName, interfaces, loadedToolNames)
                : `Task ${params.taskId} does not expose an MCP server.`;
        return withActorId(
            respondUserError(text, {
                detail: 'not an MCP server',
            }),
        );
    }
    let serverUrl: string;
    try {
        serverUrl = await getActorMCPServerURL(info, webServerMcpPath);
    } catch (error) {
        return withActorId(respondServerError((error as Error).message));
    }
    if (signal.aborted) return respondAborted();

    const outcome = await withRemoteMcpClient(
        serverUrl,
        { token: apifyToken, requestOrigin: apifyClient.requestOrigin },
        mcpSessionId,
        signal,
        params.run,
    );
    switch (outcome.outcome) {
        case 'connect-failed':
            return withActorId(respondServerError(`Failed to connect to MCP server ${serverUrl}`));
        case 'aborted':
            return respondAborted();
        case 'error':
            logHttpError(outcome.error, `Failed to ${params.operation} on Actor '${actorFullName}'`, {
                actorName: actorFullName,
            });
            return withActorId(
                respondServerError(
                    `Failed to ${params.operation} on Actor '${actorFullName}': ${remoteMcpFailureDetail(outcome.error)}`,
                    { error: outcome.error },
                ),
            );
        case 'success':
            return withActorId(outcome.value);
    }
}

/**
 * True when the remote server rejected the tool name. Servers that throw a plain error from their handler
 * answer with an internal error (-32603) rather than invalid params, so only the message tells.
 * The prefix repeats when the server throws an `McpError`, whose message already carries it.
 */
function isUnknownRemoteToolError(error: unknown, toolName: string): boolean {
    return (
        error instanceof McpError && /^(?:MCP error -?\d+: )+unknown tool: (.+)$/i.exec(error.message)?.[1] === toolName
    );
}

export async function executeCallActorMcpTool(toolArgs: InternalToolArgs): Promise<ToolResponse> {
    const parsed = callActorMcpToolArgs.parse(toolArgs.args);
    return runOnActorMcpServer(toolArgs, {
        actor: parsed.actor,
        taskId: parsed.taskId,
        operation: `call MCP tool '${parsed.tool}'`,
        run: async (client) => {
            let remoteResult: Awaited<ReturnType<Client['callTool']>>;
            try {
                remoteResult = await client.callTool(
                    { name: parsed.tool, arguments: parsed.arguments ?? {} },
                    CallToolResultSchema,
                    { timeout: EXTERNAL_TOOL_CALL_TIMEOUT_MSEC, signal: toolArgs.signal },
                );
            } catch (error) {
                if (!isUnknownRemoteToolError(error, parsed.tool)) throw error;
                // A wrong tool name is the caller's to fix, e.g. one of this server's own tool names.
                const hint = toolArgs.loadedToolNames.includes(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST)
                    ? ` ${HELPER_TOOLS.ACTOR_MCP_TOOL_LIST} lists its tools.`
                    : '';
                const target = parsed.taskId === undefined ? `Actor '${parsed.actor}'` : `Task ${parsed.taskId}`;
                return respondUserError(`${target} has no MCP tool named '${parsed.tool}'.${hint}`);
            }
            // `toolTelemetry` is this server's internal channel, so a remote result must not set it.
            const { toolTelemetry: _remoteTelemetry, ...result } = remoteResult;
            const response = respondRaw(result as CallToolResult);
            if (!result.isError) return response;
            // The remote reports no cause, so this is recorded like a proxied Actor MCP tool's error.
            return {
                ...response,
                toolTelemetry: { toolStatus: TOOL_STATUS.SOFT_FAIL, failureCategory: FAILURE_CATEGORY.INTERNAL_ERROR },
            };
        },
    });
}

const { inputSchema, ajvValidate } = buildZodToolInput(callActorMcpToolArgs);

/** Calls one tool on an MCP server Actor and passes its `CallToolResult` through. */
export const callActorMcpTool: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.ACTOR_MCP_TOOL_CALL,
    title: 'Call Actor MCP tool',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema,
    ajvValidate,
    actorInterface: 'mcp',
    // The remote tool's arguments can hold credentials, so only their key names are logged.
    redactArgs: (args: Record<string, unknown>) => ({
        ...pickLoggedValues(args, Object.keys(callActorMcpToolArgs.shape)),
        ...maskLoggedInputs(args, ['arguments']),
    }),
    annotations: {
        title: 'Call Actor MCP tool',
        readOnlyHint: false,
        // What the remote tool does is up to the Actor.
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
    },
    call: async (toolArgs: InternalToolArgs) => executeCallActorMcpTool(toolArgs),
} as const);
