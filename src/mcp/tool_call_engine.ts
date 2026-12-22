/**
 * Both adapters use this engine. Keep adapter imports and protocol-specific request and error
 * types at the boundaries so the adapters can serve their revisions independently.
 */

import type { ServerNotification } from '@modelcontextprotocol/sdk/types.js';
import type { ErrorObject } from 'ajv';
import dedent from 'dedent';

import log from '@apify/log';

import type { ApifyClient } from '../apify_client.js';
import {
    ALLOWED_TASK_TOOL_EXECUTION_MODES,
    FAILURE_CATEGORY,
    HELPER_TOOLS,
    RAG_WEB_BROWSER,
    RENAMED_TOOL_NAMES,
    TOOL_STATUS,
    WEB_FETCH,
    WEB_SEARCH,
} from '../const.js';
import { decodePropertyNames } from '../tools/actor_input_schema.js';
import { actorNameToToolName, legacyToolNameToNew } from '../tools/actor_tool_naming.js';
import {
    buildDeniedInputsNote,
    getActorToolPolicy,
    getDeniedDirectActorInputs,
    getDirectActorPolicy,
} from '../tools/actors/actor_tool_contract.js';
import { buildLegacyMcpSyntaxRejection } from '../tools/actors/call_actor.js';
import { withSendFeedbackNudge } from '../tools/dev/send_feedback.js';
import type {
    ActorStore,
    CallDiagnostics,
    PlatformUrls,
    ToolCallTelemetryProperties,
    ToolEntry,
    ToolStatus,
    ToolTelemetryContext,
} from '../types.js';
import { TOOL_TYPE } from '../types.js';
import { formatCoercedFields, getJsonTypeName, snapshotInput } from '../utils/ajv.js';
import { logHttpError, sanitizeMezmoValue } from '../utils/logging.js';
import { respondOk } from '../utils/mcp.js';
import { getRequestOriginForClient, resolveStoreSearchTracking } from '../utils/mcp_clients.js';
import { createProgressTracker } from '../utils/progress.js';
import { extractAjvErrorDetails, isMcpError } from '../utils/tool_status.js';
import {
    buildActorFields,
    extractActorId,
    extractActorInterface,
    extractActorName,
    getToolFullName,
} from '../utils/tools.js';
import { appendUsageNotice, prepareUsageCheck, type UsageNoticeOptions } from '../utils/usage_notice.js';
import type { McpClientContext } from './client_context.js';
import { addCompatibilityNote, loadReplacedDefaultTool, rewriteRunInputAsServerRequest } from './run_input_rewrite.js';
import { prepareToolCallContext } from './tool_call_context.js';
import { buildToolCallErrorResult, TOOL_CALL_ERROR_KIND } from './tool_call_error_mapper.js';
import type { ToolCallErrorResult } from './tool_call_error_mapper.js';
import { dispatchToolCall } from './tool_dispatch.js';

/** INTERNAL tools that wait synchronously and emit progress meanwhile: call-actor's and call-actor-task's start and wait, get-actor-run, get-actor-build and build-actor with waitSecs > 0. */
const PROGRESS_TRACKER_INTERNAL_TOOLS = new Set<string>([
    HELPER_TOOLS.ACTOR_CALL,
    HELPER_TOOLS.ACTOR_TASK_CALL,
    HELPER_TOOLS.ACTOR_RUNS_GET,
    HELPER_TOOLS.ACTOR_BUILD_GET,
    HELPER_TOOLS.ACTOR_BUILD,
]);

/**
 * How many errors a validation failure text lists. A union can fail with an error per branch; these are enough to
 * fix the call.
 */
const MAX_LISTED_ERRORS = 20;
/**
 * Where a longer validation failure text, which is also logged, is cut. Each listed error can repeat a long
 * allowed-values list or name from the schema.
 */
const MAX_FAILURE_TEXT_LENGTH = 10_000;
/**
 * How long an enum error's list of allowed values may be. A longer list shows its first values and how many more, so
 * the parameter description after it still fits in the failure text.
 */
const MAX_ALLOWED_VALUES_LENGTH = 5_000;

/** A JSON pointer segment with its `~1` and `~0` escapes decoded, in that order. */
function decodeJsonPointerSegment(segment: string): string {
    return segment.replaceAll('~1', '/').replaceAll('~0', '~');
}

/** The value at JSON pointer `path`: `undefined` when it does not exist. */
function resolveJsonPointer(root: unknown, path: string): unknown {
    const segments = path.split('/').slice(1).map(decodeJsonPointerSegment);
    return segments.reduce<unknown>((node, segment) => {
        if (typeof node !== 'object' || node === null) return undefined;
        return (node as Record<string, unknown>)[segment];
    }, root);
}

/**
 * `Parameter <prefix>: <description>` for the longest prefix of the JSON pointer `path` whose subschema has a
 * description, found in one walk down the path. Dictionary values may have no description; their parent explains
 * the accepted shape. `undefined` when no prefix below the root has a description.
 */
function buildParameterDescription(inputSchema: unknown, path: string): string | undefined {
    const segments = path.split('/');
    let node = inputSchema;
    let described: { depth: number; description: string } | undefined;
    for (let depth = 1; depth < segments.length && typeof node === 'object' && node !== null; depth++) {
        const { properties, items } = node as { properties?: Record<string, unknown>; items?: unknown };
        node = properties?.[decodeJsonPointerSegment(segments[depth])] ?? items;
        const { description } = (node ?? {}) as { description?: unknown };
        if (typeof description === 'string') described = { depth, description };
    }
    return described && `Parameter ${segments.slice(0, described.depth + 1).join('/')}: ${described.description}`;
}

/**
 * The allowed values as a JSON list of at most `MAX_ALLOWED_VALUES_LENGTH` characters, then how many more. The first
 * value is always listed, even when it alone is longer: `[] and 1 more` would say nothing.
 */
function formatAllowedValues(values: unknown[]): string {
    const listed: string[] = [];
    // The opening `[`; each value adds itself and the `,` or `]` after it.
    let length = 1;
    for (const value of values) {
        const json = JSON.stringify(value);
        length += json.length + 1;
        if (listed.length > 0 && length > MAX_ALLOWED_VALUES_LENGTH) break;
        listed.push(json);
    }
    const rest = values.length - listed.length;
    return `[${listed.join(',')}]${rest > 0 ? ` and ${rest} more` : ''}`;
}

/**
 * The validation failure text: up to `MAX_LISTED_ERRORS` errors, each with the type received for a type error or the
 * allowed values for an enum error, then the description of each listed error's parameter, so the caller learns what
 * the parameter takes without another lookup. Cut at `MAX_FAILURE_TEXT_LENGTH`.
 */
function buildAjvFailureText(errors: ErrorObject[], args: unknown, inputSchema: unknown): string {
    const parameterPaths = new Set<string>();
    const failures = errors.slice(0, MAX_LISTED_ERRORS).map((error) => {
        const { missingProperty } = error.params as { missingProperty?: string };
        parameterPaths.add(missingProperty ? `${error.instancePath}/${missingProperty}` : error.instancePath);
        const received =
            error.keyword === 'type' ? `, got ${getJsonTypeName(resolveJsonPointer(args, error.instancePath))}` : '';
        const allowedValues = error.keyword === 'enum' ? `: ${formatAllowedValues(error.params.allowedValues)}` : '';
        return `${error.instancePath || 'root'}: ${error.message || 'validation error'}${received}${allowedValues}`;
    });
    if (errors.length > MAX_LISTED_ERRORS) failures.push(`and ${errors.length - MAX_LISTED_ERRORS} more`);
    const descriptions = new Set<string>();
    for (const path of parameterPaths) {
        const description = buildParameterDescription(inputSchema, path);
        if (description) descriptions.add(description);
    }
    const text = [`Validation errors: ${failures.join('; ')}.`, ...descriptions].join('\n');
    if (text.length <= MAX_FAILURE_TEXT_LENGTH) return text;
    let cut = text.slice(0, MAX_FAILURE_TEXT_LENGTH);
    if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
    return `${cut}…`;
}

/** The default tools that replaced the default `apify--rag-web-browser` in 0.21.0, with what each does. */
const RAG_WEB_BROWSER_REPLACEMENTS = [
    [actorNameToToolName(WEB_SEARCH), 'searches the web'],
    [actorNameToToolName(WEB_FETCH), 'reads a page by URL'],
] as const;

/**
 * For a call to the removed `apify--rag-web-browser` from a client with an old tool list, the served tools that
 * replaced it; empty when the session serves neither, since served text names no absent tool.
 */
function buildReplacedToolText(name: string, tools: Map<string, ToolEntry>): string {
    if ((legacyToolNameToNew(name) ?? name) !== actorNameToToolName(RAG_WEB_BROWSER)) return '';
    const replacements = RAG_WEB_BROWSER_REPLACEMENTS.filter(([toolName]) => tools.has(toolName));
    if (!replacements.length) return '';
    return `\nTool "${name}" was replaced: ${replacements.map(([toolName, use]) => `${toolName} ${use}`).join(' and ')}.`;
}

export const PREPARATION_KIND = {
    PREPARED: 'PREPARED',
    INVALID: 'INVALID',
    ERROR: 'ERROR',
} as const;

/**
 * A pre-dispatch failure. With `isToolExecutionError` the shell answers `message` as an `isError` tool result (in a
 * failed task for a task call); otherwise as a MethodNotFound (`isTaskUnsupported`) or InvalidParams protocol error.
 */
export type InvalidToolCall = {
    kind: typeof PREPARATION_KIND.INVALID;
    message: string;
    /**
     * Both served MCP revisions classify input-validation errors as tool execution errors (SEP-1303).
     */
    isToolExecutionError?: boolean;
    isTaskUnsupported?: boolean;
    toolStatus: ToolStatus;
    callDiagnostics: CallDiagnostics;
    logFields?: Record<string, unknown>;
    // Set after resolution so the shell preserves v1 telemetry on validation failures.
    resolvedToolName?: string;
    // Set after decoding so the shell preserves v1's decoded-argument telemetry.
    decodedArgs?: Record<string, unknown>;
};

/** Successful preparation output for the task and synchronous paths. */
export type PreparedCall = {
    kind: typeof PREPARATION_KIND.PREPARED;
    tool: ToolEntry;
    toolArgs: Record<string, unknown>;
    logSafeArgs: unknown;
    apifyClient: ApifyClient;
    actorName: string | undefined;
    actorId: string | undefined;
    standbyRejection: Record<string, unknown> | null;
    // The shell uses this decoded copy for telemetry.
    decodedArgs: Record<string, unknown>;
    /** Set when a pre-0.21 tool name or run input was accepted; added to the tool result. */
    compatibilityNote?: string;
};

/** Result of the synchronous dispatch tail, including the exact wire payload. */
export type ToolCallOutcome = {
    result: Record<string, unknown>;
    toolStatus: ToolStatus;
    callDiagnostics: CallDiagnostics;
};

/** Classified non-protocol failure after resolution, retaining v1 actor telemetry context. */
export type PreparedCallError = ToolCallOutcome & {
    kind: typeof PREPARATION_KIND.ERROR;
    resolvedToolName: string;
    decodedArgs: Record<string, unknown>;
};

/**
 * Builds the pre-flight result. The rejection skipped dispatch, which strips `toolTelemetry` from a tool response,
 * so it is stripped here and its failure detail recorded.
 */
export function buildPreflightFailureOutcome(
    standbyRejection: Record<string, unknown>,
    actorName: string | undefined,
    actorId: string | undefined,
): {
    toolStatus: ToolStatus;
    callDiagnostics: CallDiagnostics;
    result: Record<string, unknown>;
} {
    const { toolTelemetry, ...rejection } = standbyRejection as { toolTelemetry?: ToolTelemetryContext };
    return {
        toolStatus: TOOL_STATUS.SOFT_FAIL,
        callDiagnostics: {
            failure_category: FAILURE_CATEGORY.INVALID_INPUT,
            ...(toolTelemetry?.failureDetail && { failure_detail: toolTelemetry.failureDetail }),
            ...buildActorFields(actorName, actorId),
        },
        result: rejection,
    };
}

/**
 * The tool a `tools/call` names, accepting a legacy alias or an Actor's full name. The single
 * resolution rule: a shell that needs the tool before {@link prepareToolCall} returns (e.g. for its
 * `outputSchema`) must resolve it the same way, or the two can disagree about which tool was called.
 */
export function resolveToolEntry(name: string, tools: Map<string, ToolEntry>): ToolEntry | undefined {
    const newName = RENAMED_TOOL_NAMES.get(name) ?? legacyToolNameToNew(name) ?? name;
    return Array.from(tools.values()).find((tool) => tool.name === newName || getToolFullName(tool) === newName);
}

/** Prepares a call; protocol errors are left to the shell. */
export async function prepareToolCall(params: {
    apifyToken: string;
    name: string;
    args: Record<string, unknown> | undefined;
    meta: Record<string, unknown> | undefined;
    isTaskRequest: boolean;
    mcpSessionId: string | undefined;
    telemetryData: ToolCallTelemetryProperties | null;
    clientContext: McpClientContext | undefined;
    tools: Map<string, ToolEntry>;
    allowUnauthMode?: boolean;
    /** The server's resolved origins, for every Apify client the call builds. */
    platformUrls?: PlatformUrls;
    // Used to preserve abort status for a post-resolution classified failure.
    signal?: AbortSignal;
}): Promise<PreparedCall | InvalidToolCall | PreparedCallError> {
    const {
        platformUrls,
        apifyToken,
        name,
        meta,
        isTaskRequest,
        telemetryData,
        clientContext,
        tools,
        allowUnauthMode,
    } = params;
    const args = params.args ?? {};
    const requestOrigin = getRequestOriginForClient(clientContext);
    const storeSearchTracking = telemetryData
        ? resolveStoreSearchTracking(requestOrigin, meta, params.mcpSessionId)
        : undefined;
    if (telemetryData && storeSearchTracking?.traceId) {
        telemetryData.trace_id = storeSearchTracking.traceId;
    }

    if (!apifyToken && !allowUnauthMode) {
        return {
            kind: PREPARATION_KIND.INVALID,
            message: dedent`
                Apify API token is required but was not provided.
                Please set the APIFY_TOKEN environment variable or pass it as a parameter in the request header as Authorization Bearer <token>.
                Create an Apify API token at https://console.apify.com/settings/integrations (it is shown only once).
            `,
            toolStatus: TOOL_STATUS.SOFT_FAIL,
            callDiagnostics: { failure_category: FAILURE_CATEGORY.AUTH },
        };
    }

    let toolEntry = resolveToolEntry(name, tools);
    const replacedToolText = toolEntry ? '' : buildReplacedToolText(name, tools);
    try {
        toolEntry ??= await loadReplacedDefaultTool({
            name,
            tools,
            apifyToken,
            requestOrigin,
            platformUrls,
            mcpSessionId: params.mcpSessionId,
        });
    } catch (error) {
        const outcome = classifyToolCallError(error, {
            tools,
            toolName: name,
            failingToolName: name,
            actorName: undefined,
            actorId: undefined,
            isAborted: Boolean(params.signal?.aborted),
            mcpSessionId: params.mcpSessionId,
        });
        return { kind: PREPARATION_KIND.ERROR, ...outcome, resolvedToolName: name, decodedArgs: args };
    }

    if (!toolEntry) {
        const availableTools = Array.from(tools.keys());
        return {
            kind: PREPARATION_KIND.INVALID,
            message:
                dedent`
                Tool "${name}" was not found.
                Available tools: ${availableTools.length > 0 ? availableTools.join(', ') : 'none'}.
                Please verify the tool name is correct. You can list all available tools using the tools/list request.
            ` + replacedToolText,
            toolStatus: TOOL_STATUS.SOFT_FAIL,
            callDiagnostics: { failure_category: FAILURE_CATEGORY.INVALID_INPUT },
        };
    }

    const tool = toolEntry;
    const resolvedToolName = getToolFullName(tool);
    if (telemetryData) {
        telemetryData.tool_name = resolvedToolName;
        const actorInterface = extractActorInterface(tool, args);
        if (actorInterface) telemetryData.actor_interface = actorInterface;
    }

    const actorName = extractActorName(tool, args);
    const actorId = extractActorId(tool);
    // A direct Actor tool validates and logs renamed field names as served; `decodedArgs` and the run take the
    // Actor's own.
    const actorPropertyNameByServedName =
        tool.type === TOOL_TYPE.ACTOR ? tool.actorPropertyNameByServedName : undefined;
    const decodedArgs = actorPropertyNameByServedName ? decodePropertyNames(args, actorPropertyNameByServedName) : args;
    // Actor details describe the Actor's own schema; restricted and renamed direct tools publish theirs in tools/list.
    const schemaHint =
        tool.type === TOOL_TYPE.ACTOR &&
        !getDirectActorPolicy(tool.actorFullName) &&
        !actorPropertyNameByServedName &&
        tools.has(HELPER_TOOLS.ACTOR_GET_DETAILS)
            ? `using ${HELPER_TOOLS.ACTOR_GET_DETAILS} tool`
            : 'in tools/list';

    // v1 captured actor context before these operations; retain it when classifying their failures.
    try {
        // Unsupported tools cannot create a task to store a validation failure.
        const taskSupport = tool.execution?.taskSupport as (typeof ALLOWED_TASK_TOOL_EXECUTION_MODES)[number];
        if (isTaskRequest && !ALLOWED_TASK_TOOL_EXECUTION_MODES.includes(taskSupport)) {
            return {
                kind: PREPARATION_KIND.INVALID,
                message: dedent`
                    Tool "${tool.name}" does not support long running task calls.
                    Please remove the "task" parameter from the tool call request or use a different tool that supports long running tasks.
                `,
                isTaskUnsupported: true,
                toolStatus: TOOL_STATUS.SOFT_FAIL,
                callDiagnostics: {
                    failure_category: FAILURE_CATEGORY.INVALID_INPUT,
                    ...buildActorFields(actorName, actorId),
                },
                resolvedToolName,
                decodedArgs,
            };
        }

        let {
            toolArgs,
            toolArgsRedacted: logSafeArgs,
            apifyClient,
        } = prepareToolCallContext({
            tool,
            args,
            apifyToken,
            requestOrigin,
            platformUrls,
        });
        apifyClient.storeSearchTracking = storeSearchTracking;
        // Only ever logged, and a tool input can hold any text.
        logSafeArgs = sanitizeMezmoValue(logSafeArgs);

        log.debug('Validate arguments for tool', {
            toolName: tool.name,
            mcpSessionId: params.mcpSessionId,
            input: logSafeArgs,
        });
        const deniedInputs =
            tool.type === TOOL_TYPE.ACTOR ? getDeniedDirectActorInputs(tool.actorFullName, toolArgs) : [];
        if (tool.type === TOOL_TYPE.ACTOR && deniedInputs.length) {
            return {
                kind: PREPARATION_KIND.INVALID,
                message: `Invalid arguments for tool "${tool.name}": ${buildDeniedInputsNote(tool.actorFullName, deniedInputs)}`,
                isToolExecutionError: true,
                toolStatus: TOOL_STATUS.SOFT_FAIL,
                callDiagnostics: {
                    failure_category: FAILURE_CATEGORY.INVALID_INPUT,
                    ...buildActorFields(actorName, actorId),
                },
                resolvedToolName,
                decodedArgs,
            };
        }
        // Key names only, never values: they show which call shape a rejected client sends.
        const argKeys = Object.keys(decodedArgs).slice(0, 20).join(',').slice(0, 200);
        const runInputRewrite = rewriteRunInputAsServerRequest({
            tool,
            args: toolArgs,
            argKeys,
            mcpSessionId: params.mcpSessionId,
        });
        if (runInputRewrite) toolArgs = runInputRewrite.args;
        const compatibilityNote = [replacedToolText.trim(), runInputRewrite?.note].filter(Boolean).join('\n');
        // `waitSecs` never reaches the platform, so its coercion is not counted.
        const { waitSecs: _waitSecs, ...actorInput } = toolArgs;
        const actorInputSnapshot = tool.type === TOOL_TYPE.ACTOR ? snapshotInput(actorInput) : undefined;
        if (!tool.ajvValidate(toolArgs)) {
            const errors = tool.ajvValidate.errors || [];
            const exampleCall =
                tool.type === TOOL_TYPE.ACTOR_SERVER
                    ? getActorToolPolicy(tool.actorFullName)?.serverTool?.exampleCall
                    : undefined;
            const ajvErrorDetails = extractAjvErrorDetails(errors);
            return {
                kind: PREPARATION_KIND.INVALID,
                message: [
                    `Invalid arguments for tool "${tool.name}".`,
                    buildAjvFailureText(errors, toolArgs, tool.inputSchema),
                    // Only an Actor tool's schema is worth a pointer: it is the Actor's input schema. Another
                    // tool's schema is already in the client's tools/list.
                    ...(tool.type === TOOL_TYPE.ACTOR
                        ? [
                              `Please check the tool's input schema ${schemaHint} and ensure all required parameters are provided with correct types and values.`,
                          ]
                        : []),
                    ...(replacedToolText ? [replacedToolText.trim()] : []),
                    ...(runInputRewrite ? [runInputRewrite.note] : exampleCall ? [`Example call: ${exampleCall}`] : []),
                ].join('\n'),
                isToolExecutionError: true,
                toolStatus: TOOL_STATUS.SOFT_FAIL,
                callDiagnostics: {
                    failure_category: FAILURE_CATEGORY.INVALID_INPUT,
                    ...ajvErrorDetails,
                    validation_arg_keys: argKeys,
                    ...buildActorFields(actorName, actorId),
                },
                resolvedToolName,
                decodedArgs,
                logFields: { argKeys },
            };
        }
        const coercedFields = formatCoercedFields(actorInputSnapshot, toolArgs);
        if (coercedFields) {
            log.info('Actor input coerced by validation', {
                actorName,
                coercedFields,
                mcpSessionId: params.mcpSessionId,
            });
        }
        if (actorPropertyNameByServedName) toolArgs = decodePropertyNames(toolArgs, actorPropertyNameByServedName);

        const standbyRejection = buildLegacyMcpSyntaxRejection(tool.name, toolArgs.actor, Array.from(tools.keys()));

        return {
            kind: PREPARATION_KIND.PREPARED,
            tool,
            toolArgs,
            logSafeArgs,
            apifyClient,
            actorName,
            actorId,
            standbyRejection,
            decodedArgs,
            compatibilityNote: compatibilityNote || undefined,
        };
    } catch (error) {
        // Keep protocol errors as JSON-RPC errors; classify other failures with actor context.
        if (isMcpError(error)) throw error;
        const outcome = classifyToolCallError(error, {
            tools,
            toolName: name,
            failingToolName: resolvedToolName,
            actorName,
            actorId,
            isAborted: Boolean(params.signal?.aborted),
            mcpSessionId: params.mcpSessionId,
        });
        return { kind: PREPARATION_KIND.ERROR, ...outcome, resolvedToolName, decodedArgs };
    }
}

/** Runs pre-flight handling and dispatch, returning the exact wire payload. */
export async function executeSyncToolCall(
    prepared: PreparedCall,
    params: {
        apifyToken: string;
        toolName: string;
        mcpSessionId: string | undefined;
        /** The host's ID for the request, for the "Calling …" log line. */
        requestId?: string;
        progressToken: string | number | undefined;
        tools: Map<string, ToolEntry>;
        actorStore?: ActorStore;
        signal: AbortSignal;
        sendNotification: (notification: ServerNotification) => Promise<void>;
        emitLog: (msg: { level: string; data?: unknown }) => Promise<void>;
        usageNotice?: UsageNoticeOptions;
    },
): Promise<ToolCallOutcome> {
    const {
        apifyToken,
        toolName,
        mcpSessionId,
        requestId,
        progressToken,
        tools,
        actorStore,
        signal,
        sendNotification,
        emitLog,
        usageNotice,
    } = params;
    const { tool, toolArgs, logSafeArgs, apifyClient, actorName, actorId, standbyRejection } = prepared;
    const resolvedToolName = getToolFullName(tool);

    const nudge = (result: unknown, callDiagnostics: CallDiagnostics): Record<string, unknown> =>
        withSendFeedbackNudge({
            result,
            tools,
            failingToolName: resolvedToolName,
            failureCategory: callDiagnostics.failure_category,
            failureHttpStatus: callDiagnostics.failure_http_status,
        }) as Record<string, unknown>;

    if (standbyRejection) {
        const outcome = buildPreflightFailureOutcome(standbyRejection, actorName, actorId);
        return {
            result: nudge(outcome.result, outcome.callDiagnostics),
            toolStatus: outcome.toolStatus,
            callDiagnostics: outcome.callDiagnostics,
        };
    }

    // Progress tracker: opt in for the INTERNAL tools that emit during a sync wait, and
    // unconditionally for ACTOR tools. ACTOR_MCP forwards notifications directly, not via a tracker.
    const progressTrackerOptIn =
        tool.type === TOOL_TYPE.ACTOR ||
        (tool.type === TOOL_TYPE.INTERNAL && PROGRESS_TRACKER_INTERNAL_TOOLS.has(tool.name));
    const progressTracker = progressTrackerOptIn ? createProgressTracker(progressToken, sendNotification) : null;
    const usageCheck = prepareUsageCheck({ options: usageNotice, tool, apifyToken, apifyClient, signal });

    try {
        const dispatchResult = await dispatchToolCall({
            tool,
            toolArgs,
            logSafeArgs,
            apifyToken,
            apifyClient,
            mcpSessionId,
            progressTracker,
            actorMcpNotifications:
                progressToken !== undefined && progressToken !== null ? { progressToken, sendNotification } : undefined,
            signal,
            emitLog,
            actorStore,
            tools,
            actorName,
            actorId,
            taskMode: false,
            logContext: { fields: { requestId } },
        });
        const result = nudge(
            addCompatibilityNote(dispatchResult.result, prepared.compatibilityNote),
            dispatchResult.callDiagnostics,
        );
        return {
            result: await appendUsageNotice(result, usageCheck),
            toolStatus: dispatchResult.toolStatus,
            callDiagnostics: dispatchResult.callDiagnostics,
        };
    } catch (error) {
        // Protocol errors stay JSON-RPC errors; a 402-coded McpError must not become a payment result.
        if (isMcpError(error)) throw error;
        return classifyToolCallError(error, {
            tools,
            toolName,
            failingToolName: resolvedToolName,
            actorName,
            actorId,
            isAborted: Boolean(signal.aborted),
            mcpSessionId,
        });
    }
}

/** Maps non-protocol errors to v1 tool results, including diagnostics and send-feedback nudges. */
export function classifyToolCallError(
    error: unknown,
    params: {
        tools: Map<string, ToolEntry>;
        toolName: string;
        failingToolName: string;
        actorName: string | undefined;
        actorId: string | undefined;
        isAborted: boolean;
        mcpSessionId: string | undefined;
    },
): ToolCallOutcome {
    const { tools, toolName, failingToolName, actorName, actorId, isAborted, mcpSessionId } = params;

    const nudge = (result: unknown, callDiagnostics: CallDiagnostics): Record<string, unknown> =>
        withSendFeedbackNudge({
            result,
            tools,
            failingToolName,
            failureCategory: callDiagnostics.failure_category,
            failureHttpStatus: callDiagnostics.failure_http_status,
        }) as Record<string, unknown>;

    const errorResult = buildToolCallErrorResult(error, { toolName, actorName, actorId, isAborted });
    const { toolStatus } = errorResult;

    switch (errorResult.kind) {
        case TOOL_CALL_ERROR_KIND.PAYMENT: {
            const { callDiagnostics } = errorResult;
            return { result: nudge(errorResult.response, callDiagnostics), toolStatus, callDiagnostics };
        }
        case TOOL_CALL_ERROR_KIND.APPROVAL: {
            const { callDiagnostics } = errorResult;
            logHttpError(error, 'Permission approval required while calling tool', { toolName, mcpSessionId });
            return { result: nudge(errorResult.response, callDiagnostics), toolStatus, callDiagnostics };
        }
        case TOOL_CALL_ERROR_KIND.EXECUTION: {
            const callDiagnostics: CallDiagnostics = {
                ...buildActorFields(actorName, actorId),
                ...errorResult.callDiagnostics,
            };

            logHttpError(error, 'Error occurred while calling tool', {
                toolName,
                toolStatus,
                mcpSessionId,
                failureCategory: callDiagnostics.failure_category,
                failureHttpStatus: callDiagnostics.failure_http_status,
                actorName: callDiagnostics.actor_name,
                validationKeyword: callDiagnostics.validation_keyword,
                validationPath: callDiagnostics.validation_path,
                validationMissingProperty: callDiagnostics.validation_missing_property,
                validationAdditionalProperty: callDiagnostics.validation_additional_property,
            });
            return {
                result: nudge(
                    { ...respondOk(errorResult.userText), isError: true, toolTelemetry: { toolStatus } },
                    callDiagnostics,
                ),
                toolStatus,
                callDiagnostics,
            };
        }
        default:
            throw new Error(
                `Unknown tool-call error kind "${(errorResult satisfies never as ToolCallErrorResult).kind}"`,
            );
    }
}
