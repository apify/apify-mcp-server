/**
 * SPIKE, not for merge: one adapter for both protocol eras on the v2 SDK's `Server`. It replaces
 * `legacy_server.ts` (2025-11-25, sessions and tasks) and `stateless_server.ts` (2026-07-28, one
 * server per request) so the size of a merged adapter can be measured instead of estimated.
 * `MCP_SPIKE_UNIFIED=1` makes `ActorsMcpServer` and `createStatelessServer` build this one.
 *
 * `isSession` marks every place where the two eras still differ.
 */

import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';

import type { TaskStore } from '@modelcontextprotocol/sdk/experimental/tasks/interfaces.js';
import { isTerminal } from '@modelcontextprotocol/sdk/experimental/tasks/interfaces.js';
import { InMemoryTaskStore } from '@modelcontextprotocol/sdk/experimental/tasks/stores/in-memory.js';
import type { Server as V1Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { InitializeRequest, InitializeResult, ServerNotification, Task } from '@modelcontextprotocol/sdk/types.js';
import type { CallToolResult, Notification, ServerContext, Transport } from '@modelcontextprotocol/server';
import {
    CLIENT_CAPABILITIES_META_KEY,
    CLIENT_INFO_META_KEY,
    PROTOCOL_VERSION_META_KEY,
    ProtocolError,
    ProtocolErrorCode,
    RELATED_TASK_META_KEY,
    Server,
} from '@modelcontextprotocol/server';

import log from '@apify/log';

import type { ApifyClient } from '../apify_client.js';
import { FAILURE_CATEGORY, HELPER_TOOLS, TOOL_STATUS } from '../const.js';
import type { createResourceService } from '../resources/resource_service.js';
import { getServerInfo } from '../server_card.js';
import { withSendFeedbackNudge } from '../tools/dev/send_feedback.js';
import type { ApifyRequestParams, CallDiagnostics, ToolEntry, ToolStatus } from '../types.js';
import { isMcpClientFaultMessage, sanitizeMezmoMessage } from '../utils/logging.js';
import { getServerInstructions } from '../utils/server-instructions/index.js';
import { isMcpError } from '../utils/tool_status.js';
import { buildActorFields, getToolFullName, getToolPublicFieldOnly } from '../utils/tools.js';
import { getUsageNoticeOptions } from '../utils/usage_notice.js';
import { buildMcpClientContext } from './client_context.js';
import type { McpClientContext } from './client_context.js';
import { LOG_LEVEL_MAP } from './const.js';
import { InternalError, InvalidParamsError } from './errors.js';
import type { LegacyMcpServerHost } from './legacy_server.js';
import type { StatelessMcpServerHost, StatelessRequestSnapshot } from './stateless_server.js';
import { emitTaskStatusNotification, executeToolAndUpdateTask } from './task_execution.js';
import {
    buildPreflightFailureOutcome,
    classifyToolCallError,
    executeSyncToolCall,
    PREPARATION_KIND,
    prepareToolCall,
    resolveToolEntry,
} from './tool_call_engine.js';
import { logToolCallAndTelemetry, prepareTelemetryData } from './tool_call_telemetry.js';
import { getTaskWithFailureStatusMessage, storeTaskResultOrSkipIfExpired } from './utils.js';

export type UnifiedMcpServerHost = LegacyMcpServerHost & StatelessMcpServerHost;

/** Which era this instance serves. A session instance lives as long as its transport. */
export type UnifiedMcpServerMode = { isSession: true } | { isSession: false; requestUrl?: string; requestId?: string };

/** What one request is served from: live facade state for a session, a snapshot otherwise. */
type RequestState = {
    tools: Map<string, ToolEntry>;
    clientContext: McpClientContext | undefined;
    resourceService: ReturnType<typeof createResourceService>;
    createApifyClient: (token: string | undefined) => ApifyClient | undefined;
};

type Handler = (request: any, ctx: ServerContext) => unknown;

/** Client identity from a 2026-07-28 request's validated `_meta` envelope. */
function buildClientContextFromEnvelope(envelope: Record<string, unknown> | undefined): McpClientContext | undefined {
    if (!envelope) return undefined;
    return buildMcpClientContext({
        protocolVersion: envelope[PROTOCOL_VERSION_META_KEY],
        clientInfo: envelope[CLIENT_INFO_META_KEY],
        capabilities: envelope[CLIENT_CAPABILITIES_META_KEY],
    } as Parameters<typeof buildMcpClientContext>[0]);
}

export class UnifiedMcpServer {
    public readonly server: Server;
    public readonly taskStore: TaskStore | undefined;
    private readonly host: UnifiedMcpServerHost;
    private readonly isSession: boolean;
    private readonly requestId: string | undefined;
    private snapshot: Promise<StatelessRequestSnapshot> | undefined;
    private sigintHandler: (() => Promise<void>) | undefined;
    private currentLogLevel = 'info';

    constructor(host: UnifiedMcpServerHost, mode: UnifiedMcpServerMode) {
        this.host = host;
        this.isSession = mode.isSession;
        this.requestId = mode.isSession ? undefined : mode.requestId;

        if (mode.isSession) {
            const { taskStore, transportType } = host.options;
            if (!taskStore && transportType !== 'stdio') {
                throw new Error('Task store must be provided for non-stdio transport types');
            }
            this.taskStore = taskStore ?? new InMemoryTaskStore();
        }

        this.server = new Server(getServerInfo(), {
            capabilities: {
                tools: {},
                resources: {},
                prompts: {},
                // The 2026-07-28 revision has no tasks, and SEP-2577 deprecates logging there.
                ...(mode.isSession && {
                    tasks: { list: {}, cancel: {}, requests: { tools: { call: {} } } },
                    logging: {},
                }),
            },
            instructions: mode.isSession
                ? // Placeholder until `initialize` resolves the real tool set.
                  getServerInstructions(undefined, { hasTool: (name) => name !== HELPER_TOOLS.FEEDBACK_SEND })
                : host.getStatelessServerInstructions(mode.requestUrl) || undefined,
        });

        this.on('tools/list', async (_request, ctx) => {
            const { tools } = await this.resolveState(ctx);
            const presentTools = new Set(tools.keys());
            const { clientParam } = this.host.options;
            return {
                tools: Array.from(tools.values()).map((tool) =>
                    getToolPublicFieldOnly(tool, { presentTools, clientParam }),
                ),
            };
        });
        this.on('tools/call', async (request, ctx) => await this.handleToolCall(request, ctx));
        this.setupResourceAndPromptHandlers();

        if (mode.isSession) {
            this.setupInitializeHandler();
            this.setupLogging();
            this.setupErrorHandling(host.options.setupSigintHandler ?? true);
            this.setupTaskHandlers();
            this.allowTaskResults();
        }
    }

    /** v2 types each spec method's handler from its own schema; the bodies here are era-neutral. */
    private on(method: string, handler: Handler): void {
        (this.server.setRequestHandler as (m: string, h: unknown) => void)(method, handler);
    }

    private async resolveState(ctx: ServerContext): Promise<RequestState> {
        if (this.isSession) {
            const { tools, clientContext, resourceService } = this.host;
            // Sessions take the client from the whole params object, see `readResourceClient`.
            return { tools, clientContext, resourceService, createApifyClient: () => undefined };
        }
        this.snapshot ??= this.host.createRequestSnapshot(
            buildClientContextFromEnvelope(ctx.mcpReq.envelope as Record<string, unknown> | undefined),
        );
        return await this.snapshot;
    }

    /** A 2026-07-28 request may carry a server-validated token; a session reads the facade's chain. */
    private resolveToken(ctx: ServerContext, meta?: ApifyRequestParams['_meta']): string | undefined {
        return (!this.isSession && ctx.http?.authInfo?.token) || this.host.resolveApifyToken(meta);
    }

    /**
     * The v1 SDK's `McpError` put `MCP error <code>: ` in front of its message, and 2025-11-25
     * clients receive that text today. v2's `ProtocolError` sends the message as given.
     */
    private protocolError(code: number, message: string, data?: unknown): ProtocolError {
        return new ProtocolError(code, this.isSession ? `MCP error ${code}: ${message}` : message, data);
    }

    /** Project a domain error or a v1 `McpError` (from the Actor-MCP client) onto the wire. */
    private toProtocolError(error: unknown): unknown {
        if (error instanceof InvalidParamsError) {
            return this.protocolError(ProtocolErrorCode.InvalidParams, error.message, error.data);
        }
        if (error instanceof InternalError) {
            return this.protocolError(ProtocolErrorCode.InternalError, error.message, error.data);
        }
        if (isMcpError(error)) return new ProtocolError(error.code, error.message, error.data);
        return error;
    }

    private setupResourceAndPromptHandlers(): void {
        const { promptService } = this.host;
        this.on('resources/list', async (_request, ctx) => {
            return await (await this.resolveState(ctx)).resourceService.listResources();
        });
        this.on('resources/templates/list', async (_request, ctx) => {
            return await (await this.resolveState(ctx)).resourceService.listResourceTemplates();
        });
        this.on('resources/read', async (request, ctx) => {
            const state = await this.resolveState(ctx);
            const params = request.params as ApifyRequestParams & { uri: string };
            const client = this.isSession
                ? this.host.resolveApifyClient(params)
                : state.createApifyClient(this.resolveToken(ctx, params._meta));
            try {
                return await state.resourceService.readResource(params.uri, client);
            } catch (error) {
                throw this.toProtocolError(error);
            }
        });
        this.on('prompts/list', () => promptService.listPrompts());
        this.on('prompts/get', (request) => {
            try {
                return promptService.getPrompt(request.params.name, request.params.arguments);
            } catch (error) {
                throw this.toProtocolError(error);
            }
        });
    }

    private async handleToolCall(request: any, ctx: ServerContext): Promise<unknown> {
        const params = request.params as ApifyRequestParams & {
            name: string;
            arguments?: Record<string, unknown>;
            task?: { ttl?: number };
        };
        const { name, arguments: initialArgs, _meta: meta } = params;
        let args = initialArgs;
        const progressToken = meta?.progressToken;
        // The task store keys on the session ID, and the transport layer is its only source.
        const mcpSessionId = this.isSession ? meta?.mcpSessionId : undefined;
        if (this.isSession && !mcpSessionId) {
            log.error('MCP Session ID is missing in tool call request. This should never happen.');
            throw new Error('MCP Session ID is required for tool calls');
        }
        // Tasks exist only in the 2025-11-25 era.
        const taskRequest = this.isSession ? params.task : undefined;
        const { tools, clientContext } = await this.resolveState(ctx);
        const apifyToken = this.resolveToken(ctx, meta) as string;
        const { actorStore } = this.host;
        const { allowUnauthMode } = this.host.options;
        const { signal } = ctx.mcpReq;
        const outputSchema = resolveToolEntry(name, tools)?.outputSchema;
        // Sessions return the engine's result as is; a per-request server must run the wire codec itself.
        const project = (result: Record<string, unknown>) =>
            this.isSession
                ? result
                : this.server.projectCallToolResult(
                      result as CallToolResult,
                      outputSchema as Readonly<Record<string, unknown>> | undefined,
                  );
        const emitLog = async (msg: { level: string; data?: unknown }) =>
            this.isSession
                ? await this.server.sendLoggingMessage(msg as Parameters<Server['sendLoggingMessage']>[0])
                : log.softFail('Tool call reported a failure', { level: msg.level, errMessage: String(msg.data) });
        const sendNotification = async (notification: ServerNotification) => {
            try {
                await ctx.mcpReq.notify(notification as unknown as Notification);
            } catch (error) {
                // v2 refuses a notification the request's era does not define; a session never did.
                if (this.isSession) throw error;
                log.softFail('Dropped an outbound notification the 2026-07-28 revision does not serve', {
                    method: notification.method,
                    errMessage: error instanceof Error ? error.message : String(error),
                });
            }
        };

        const startTime = Date.now();
        let toolStatus: ToolStatus = TOOL_STATUS.SUCCEEDED;
        let callDiagnostics: CallDiagnostics = {};
        let shouldTrackTelemetry = true;
        let resolvedToolName = name;
        let preflightTaskId: string | undefined;
        let toolResult: unknown = null;
        let actorName: string | undefined;
        let actorId: string | undefined;

        const { telemetryData, userId } = await prepareTelemetryData({
            toolName: name,
            mcpSessionId,
            apifyToken,
            clientContext,
            clientParam: this.host.options.clientParam,
            telemetryEnabled: this.host.telemetryEnabled,
            transportType: this.host.options.transportType,
        });

        try {
            let prepared = await prepareToolCall({
                apifyToken,
                name,
                args,
                meta,
                isTaskRequest: Boolean(taskRequest),
                mcpSessionId,
                telemetryData,
                clientContext,
                tools,
                allowUnauthMode,
                signal,
            });

            if (prepared.kind === PREPARATION_KIND.INVALID) {
                resolvedToolName = prepared.resolvedToolName ?? resolvedToolName;
                if (prepared.decodedArgs) args = prepared.decodedArgs;
                toolStatus = prepared.toolStatus;
                callDiagnostics = prepared.callDiagnostics;
                log.softFail(prepared.message, {
                    ...(mcpSessionId && { mcpSessionId }),
                    failureCategory: prepared.callDiagnostics.failure_category,
                    actorName: prepared.callDiagnostics.actor_name,
                    validationKeyword: prepared.callDiagnostics.validation_keyword,
                    validationPath: prepared.callDiagnostics.validation_path,
                    validationMissingProperty: prepared.callDiagnostics.validation_missing_property,
                    validationAdditionalProperty: prepared.callDiagnostics.validation_additional_property,
                    ...prepared.logFields,
                });
                if (!prepared.isToolExecutionError) {
                    if (this.isSession) await emitLog({ level: 'error', data: prepared.message });
                    throw this.protocolError(
                        prepared.isTaskUnsupported ? ProtocolErrorCode.MethodNotFound : ProtocolErrorCode.InvalidParams,
                        prepared.message,
                    );
                }
                prepared = {
                    kind: PREPARATION_KIND.ERROR,
                    result: withSendFeedbackNudge({
                        result: { content: [{ type: 'text' as const, text: prepared.message }], isError: true },
                        tools,
                        failingToolName: resolvedToolName,
                        failureCategory: callDiagnostics.failure_category,
                    }),
                    toolStatus,
                    callDiagnostics,
                    resolvedToolName,
                    // The two eras log different arguments when decoding never ran.
                    decodedArgs: prepared.decodedArgs ?? (this.isSession ? {} : (args as Record<string, unknown>)),
                };
            }

            if (prepared.kind === PREPARATION_KIND.PREPARED && taskRequest && prepared.standbyRejection) {
                const outcome = buildPreflightFailureOutcome(
                    prepared.standbyRejection,
                    prepared.actorName,
                    prepared.actorId,
                );
                const toolName = getToolFullName(prepared.tool);
                prepared = {
                    kind: PREPARATION_KIND.ERROR,
                    ...outcome,
                    result: withSendFeedbackNudge({
                        result: outcome.result,
                        tools,
                        failingToolName: toolName,
                        failureCategory: outcome.callDiagnostics.failure_category,
                    }),
                    resolvedToolName: toolName,
                    decodedArgs: prepared.decodedArgs,
                };
            }

            args = prepared.decodedArgs ?? args;
            if (prepared.kind === PREPARATION_KIND.ERROR) {
                resolvedToolName = prepared.resolvedToolName;
                toolStatus = prepared.toolStatus;
                callDiagnostics = prepared.callDiagnostics;
            } else if (prepared.kind === PREPARATION_KIND.PREPARED) {
                resolvedToolName = getToolFullName(prepared.tool);
                actorName = prepared.actorName;
                actorId = prepared.actorId;
            }

            if (taskRequest) {
                const taskStore = this.taskStore!;
                const task = await taskStore.createTask(
                    { ttl: taskRequest.ttl },
                    `call-tool-${name}-${randomUUID()}`,
                    request,
                    mcpSessionId,
                );
                if (prepared.kind === PREPARATION_KIND.ERROR) {
                    // The in-memory store mutates the task object when it writes the result.
                    const initialTask = { ...task };
                    preflightTaskId = task.taskId;
                    delete prepared.result.toolTelemetry;
                    try {
                        await storeTaskResultOrSkipIfExpired(
                            taskStore,
                            resolvedToolName,
                            task.taskId,
                            'failed',
                            prepared.result,
                            mcpSessionId,
                        );
                    } catch (error) {
                        toolStatus = TOOL_STATUS.FAILED;
                        callDiagnostics = {
                            failure_category: FAILURE_CATEGORY.INTERNAL_ERROR,
                            ...buildActorFields(callDiagnostics.actor_name, callDiagnostics.actor_id),
                        };
                        throw this.protocolError(
                            ProtocolErrorCode.InternalError,
                            `Failed to store the pre-flight result for task "${task.taskId}": ${
                                error instanceof Error ? error.message : String(error)
                            }`,
                        );
                    }
                    // Let the client learn the task ID before the terminal status notification.
                    setImmediate(() => {
                        void emitTaskStatusNotification(task.taskId, mcpSessionId, taskStore, this.v1Server);
                    });
                    toolResult = prepared.result;
                    return { task: initialTask };
                }
                if (prepared.kind !== PREPARATION_KIND.PREPARED) throw new Error('unreachable');

                const { tool, toolArgs, logSafeArgs, apifyClient } = prepared;
                log.debug('Created task for tool execution', {
                    taskId: task.taskId,
                    toolName: tool.name,
                    mcpSessionId,
                });
                setImmediate(() => {
                    executeToolAndUpdateTask({
                        taskId: task.taskId,
                        tool,
                        toolArgs,
                        logSafeArgs,
                        apifyClient,
                        apifyToken,
                        progressToken,
                        mcpSessionId,
                        actorName,
                        actorId,
                        taskStore,
                        server: this.v1Server,
                        tools,
                        actorStore,
                        telemetryData,
                        userId,
                        telemetryEnv: this.host.telemetryEnv,
                        usageNotice: getUsageNoticeOptions(this.host, clientContext),
                    }).catch((error) =>
                        log.error('executeToolAndUpdateTask failed unexpectedly', { taskId: task.taskId, error }),
                    );
                });
                // Execution continues asynchronously and reports its own telemetry.
                shouldTrackTelemetry = false;
                return { task };
            }

            if (prepared.kind !== PREPARATION_KIND.PREPARED) {
                toolResult = prepared.result;
                return project(prepared.result);
            }

            const outcome = await executeSyncToolCall(prepared, {
                apifyToken,
                toolName: name,
                mcpSessionId,
                requestId: this.requestId,
                progressToken,
                tools,
                actorStore,
                signal,
                sendNotification,
                emitLog,
                usageNotice: getUsageNoticeOptions(this.host, clientContext),
            });
            toolStatus = outcome.toolStatus;
            callDiagnostics = outcome.callDiagnostics;
            toolResult = outcome.result;
            return project(outcome.result);
        } catch (error) {
            // Protocol errors stay JSON-RPC errors; everything else becomes a tool result.
            if (error instanceof ProtocolError) throw error;
            if (isMcpError(error)) throw new ProtocolError(error.code, error.message, error.data);
            const outcome = classifyToolCallError(error, {
                tools,
                toolName: name,
                failingToolName: resolvedToolName,
                actorName: actorName ?? callDiagnostics.actor_name,
                actorId: actorId ?? callDiagnostics.actor_id,
                isAborted: Boolean(signal.aborted),
                mcpSessionId,
            });
            toolStatus = outcome.toolStatus;
            callDiagnostics = outcome.callDiagnostics;
            if (taskRequest) {
                throw this.protocolError(ProtocolErrorCode.InternalError, 'Failed to create a task for the tool call.');
            }
            toolResult = outcome.result;
            return project(outcome.result);
        } finally {
            if (shouldTrackTelemetry) {
                logToolCallAndTelemetry({
                    toolName: resolvedToolName,
                    mcpSessionId,
                    requestId: this.requestId,
                    toolStatus,
                    startTime,
                    telemetryData,
                    userId,
                    callDiagnostics,
                    args,
                    result: toolResult,
                    taskId: preflightTaskId,
                    telemetryEnv: this.host.telemetryEnv,
                });
            }
        }
    }

    // ---- 2025-11-25 only: handshake, logging, tasks, transport lifecycle ----

    /** `task_execution.ts` is typed against the v1 `Server`; it only calls methods v2 also has. */
    private get v1Server(): V1Server {
        return this.server as unknown as V1Server;
    }

    /** Resolve the server mode and flush pending tools before `InitializeResult` is sent. */
    private setupInitializeHandler(): void {
        // Private-field access, as in `legacy_server.ts`: the SDK offers no hook that runs before the result.
        // eslint-disable-next-line no-underscore-dangle
        const sdkInitHandler = (
            this.server as unknown as { _oninitialize(req: InitializeRequest): Promise<InitializeResult> }
        )._oninitialize.bind(this.server);
        this.on('initialize', async (request) => {
            await this.host.applyInitialize(request);
            const result = await sdkInitHandler(request);
            result.instructions = this.host.getServerInstructions() || undefined;
            return result;
        });
    }

    /**
     * v2's `Server` validates every `tools/call` result as a `CallToolResult` and refuses
     * `{ task }`. Task requests skip that check through the private handler map.
     */
    private allowTaskResults(): void {
        // eslint-disable-next-line no-underscore-dangle
        const handlers = (this.server as unknown as { _requestHandlers: Map<string, Handler> })._requestHandlers;
        const checked = handlers.get('tools/call')!;
        handlers.set('tools/call', async (request, ctx) =>
            request.params?.task ? await this.handleToolCall(request, ctx) : await checked(request, ctx),
        );
    }

    private setupLogging(): void {
        const originalSendLoggingMessage = this.server.sendLoggingMessage.bind(this.server);
        // Filter outgoing log messages below the client's requested level.
        this.server.sendLoggingMessage = async (params: { level: string; data?: unknown; [key: string]: unknown }) => {
            const messageLevelValue = LOG_LEVEL_MAP[params.level] ?? -1;
            const currentLevelValue = LOG_LEVEL_MAP[this.currentLogLevel] ?? LOG_LEVEL_MAP.info;
            if (messageLevelValue >= currentLevelValue) {
                await originalSendLoggingMessage(params as Parameters<typeof originalSendLoggingMessage>[0]);
            }
        };
        this.on('logging/setLevel', (request) => {
            const { level } = request.params;
            if (LOG_LEVEL_MAP[level] !== undefined) this.currentLogLevel = level;
            return {};
        });
    }

    private setupErrorHandling(setupSigintHandler: boolean): void {
        this.server.onerror = (error) => {
            // Known client faults are expected noise; softFail keeps them out of the error alerts.
            const message = error.message ?? '';
            if (isMcpClientFaultMessage(message)) {
                log.softFail('MCP client fault, request could not be handled', {
                    errMessage: sanitizeMezmoMessage(message),
                });
            } else {
                log.error('[MCP Error]', { error });
            }
        };
        if (!setupSigintHandler) return;
        const handler = async () => {
            await this.server.close();
            process.exit(0);
        };
        process.once('SIGINT', handler);
        this.sigintHandler = handler;
    }

    private async getTaskOrThrow(taskId: string, mcpSessionId: string | undefined, logTag: string): Promise<Task> {
        const task = await this.taskStore!.getTask(taskId, mcpSessionId);
        if (!task) {
            log.softFail(`[${logTag}] Task not found`, { taskId, mcpSessionId, statusCode: 404 });
            throw this.protocolError(ProtocolErrorCode.InvalidParams, `Task "${taskId}" not found`);
        }
        return task;
    }

    /** Each handler reads `_meta.mcpSessionId` (injected at the transport layer) to isolate sessions. */
    private setupTaskHandlers(): void {
        const taskStore = this.taskStore!;

        this.on('tasks/list', async (request) => {
            const params = (request.params || {}) as ApifyRequestParams & { cursor?: string };
            const mcpSessionId = params._meta?.mcpSessionId;
            log.debug('[ListTasksRequestSchema] Listing tasks', { mcpSessionId });
            const result = await taskStore.listTasks(params.cursor, mcpSessionId);
            const tasks = await Promise.all(
                result.tasks.map(async (task) => getTaskWithFailureStatusMessage(task, taskStore, mcpSessionId)),
            );
            return { tasks, nextCursor: result.nextCursor };
        });

        this.on('tasks/get', async (request) => {
            const { taskId, _meta } = (request.params || {}) as ApifyRequestParams & { taskId: string };
            const mcpSessionId = _meta?.mcpSessionId;
            log.debug('[GetTaskRequestSchema] Getting task status', { taskId, mcpSessionId });
            const task = await this.getTaskOrThrow(taskId, mcpSessionId, 'GetTaskRequestSchema');
            return await getTaskWithFailureStatusMessage(task, taskStore, mcpSessionId);
        });

        this.on('tasks/result', async (request, ctx) => {
            const { taskId, _meta } = (request.params || {}) as ApifyRequestParams & { taskId: string };
            const mcpSessionId = _meta?.mcpSessionId;
            log.debug('[GetTaskPayloadRequestSchema] Getting task result', { taskId, mcpSessionId });
            let task = await this.getTaskOrThrow(taskId, mcpSessionId, 'GetTaskPayloadRequestSchema');
            while (!isTerminal(task.status)) {
                await setTimeout(task.pollInterval ?? 1000, undefined, { signal: ctx.mcpReq.signal });
                task = await this.getTaskOrThrow(taskId, mcpSessionId, 'GetTaskPayloadRequestSchema');
            }
            if (task.status === 'cancelled') {
                throw this.protocolError(ProtocolErrorCode.InvalidParams, `Task "${taskId}" was cancelled`);
            }
            const result = await taskStore.getTaskResult(taskId, mcpSessionId);
            // taskId is not in the result body; `_meta.related-task` lets clients correlate them.
            return {
                ...result,
                _meta: { ...(result._meta as Record<string, unknown>), [RELATED_TASK_META_KEY]: { taskId } },
            };
        });

        this.on('tasks/cancel', async (request) => {
            const { taskId, _meta } = (request.params || {}) as ApifyRequestParams & { taskId: string };
            const mcpSessionId = _meta?.mcpSessionId;
            log.debug('[CancelTaskRequestSchema] Cancelling task', { taskId, mcpSessionId });
            const task = await this.getTaskOrThrow(taskId, mcpSessionId, 'CancelTaskRequestSchema');
            if (isTerminal(task.status)) {
                log.softFail('[CancelTaskRequestSchema] Task already in terminal state', {
                    taskId,
                    mcpSessionId,
                    status: task.status,
                    statusCode: 409,
                });
                throw this.protocolError(
                    ProtocolErrorCode.InvalidParams,
                    `Cannot cancel task "${taskId}" with status "${task.status}"`,
                );
            }
            await taskStore.updateTaskStatus(taskId, 'cancelled', 'Cancelled by client', mcpSessionId);
            const updatedTask = await taskStore.getTask(taskId, mcpSessionId);
            log.debug('[CancelTaskRequestSchema] Task cancelled successfully', { taskId, mcpSessionId });
            await emitTaskStatusNotification(taskId, mcpSessionId, taskStore, this.v1Server);
            return updatedTask!;
        });
    }

    async connect(transport: Transport): Promise<void> {
        await this.server.connect(transport);
    }

    async close(): Promise<void> {
        if (this.sigintHandler) {
            process.removeListener('SIGINT', this.sigintHandler);
            this.sigintHandler = undefined;
        }
        await this.server.close();
    }
}
