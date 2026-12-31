import type { TaskStore } from '@modelcontextprotocol/sdk/experimental/tasks/interfaces.js';
import type { InitializeRequest, Prompt, ToolSchema } from '@modelcontextprotocol/sdk/types.js';
import type { ValidateFunction } from 'ajv';
import type {
    Actor as ActorOutdated,
    ActorDefaultRunOptions,
    ActorDefinition,
    ActorRunPricingInfo,
    ActorStandby,
    ActorStats,
    ActorStoreList as ActorStoreListOutdated,
} from 'apify-client';
import type z from 'zod';

import type { ApifyClient } from './apify_client.js';
import type { FAILURE_CATEGORY, TELEMETRY_ENV, TOOL_STATUS } from './const.js';
import type { ApiMethod } from './tools/api/apify_api_spec.js';
import type { sendFeedbackArgsSchema } from './tools/dev/send_feedback.js';
import type { CATEGORY_NAMES } from './tools/registry.js';
import type { ToolResponse } from './utils/mcp.js';
import type { PricingTier, StructuredPricingInfo } from './utils/pricing_info.js';
import type { ProgressTracker } from './utils/progress.js';

export type SchemaProperties = {
    type: string;

    title: string;
    description: string;

    enum?: string[]; // Array of string options for the enum
    enumTitles?: string[]; // Titles for the `enum` (or `enumSuggestedValues`) values, by position
    enumSuggestedValues?: string[];
    default?: unknown;
    prefill?: unknown;
    example?: unknown;

    items?: SchemaProperties;
    minItems?: number;
    editor?: string;
    examples?: unknown[];
    isSecret?: boolean;
    resourceType?: string;
    resourcePermissions?: string[];

    properties?: Record<string, SchemaProperties>;
    required?: string[];
};

export type ActorInputSchema = {
    $id?: string;
    title?: string;
    description?: string;

    type: string;

    properties: Record<string, SchemaProperties>;

    required?: string[];
    schemaVersion?: number;
};

export type ActorDefinitionWithDesc = Omit<ActorDefinition, 'input'> & {
    id: string;
    actorFullName: string;
    description: string;
    readmeSummary?: string;
    defaultRunOptions: ActorDefaultRunOptions;
    input?: ActorInputSchema;
};

/** A build's `actorDefinition` with the server-interface fields apify-client's type omits. */
export type ActorDefinitionWithServerInterface = ActorDefinition & {
    webServerMcpPath?: string;
    /** The Actor's HTTP interface in standby mode: an OpenAPI document as the publisher wrote it, unvalidated. */
    webServerSchema?: unknown;
};

/**
 * Pruned Actor definition type.
 * The `id` property is set to Actor ID.
 */
export type ActorDefinitionPruned = Pick<
    ActorDefinitionWithDesc,
    'id' | 'actorFullName' | 'buildTag' | 'readme' | 'readmeSummary' | 'input' | 'description' | 'defaultRunOptions'
> & {
    webServerMcpPath?: string; // Optional, used for Actorized MCP server tools
    /** Whether the server-interface build's `webServerSchema` declares at least one operation; the schema itself is not cached. */
    hasWebServerSchema: boolean;
    /** The schema's operations with their required inputs, e.g. `GET / (required: query)`, for request recovery text. */
    webServerOperations?: string[];
    /** Per operation (`GET /`), the query parameters a list fills comma-joined; absent when none need joining. */
    webServerCommaJoinedQueryParameters?: Record<string, string[]>;
    /** What the Actor's own tool is built from when it is served through its server interface. */
    webServerToolInfo?: ServerActorToolInfo;
    pictureUrl?: string; // Optional, URL to the Actor's icon/picture
    /**
     * Names and types of the fields the Actor declares for items of its default dataset (`reduceToFieldNamesAndTypes`),
     * e.g. `{ url: { type: 'string' } }`; absent when it declares none or they are too large. A direct Actor tool
     * advertises them in its `outputSchema`.
     */
    datasetItemProperties?: Record<string, unknown>;
};

/** JSON Schema an Actor declares for the items of its default dataset: the `fields` of its dataset schema. */
export type DatasetItemsSchema = Record<string, unknown> & { properties: Record<string, unknown> };

/** A selected Server Actor's tool, as `buildServerActorToolInfo` renders it from the API schema. */
export type ServerActorToolInfo = {
    /** The documented methods, for the tool's input schema. */
    methods: ApiMethod[];
    /** Whether an operation takes a JSON request body. */
    hasRequestBody: boolean;
    /** Every operation in full; absent when it alone exceeds the description limit. */
    fullOperations?: string;
    /** One line per operation, the first ones that can fit the description limit. */
    operationLines: string[];
    operationCount: number;
    /** How `fetch-actor-details` returns one operation in full, for a description that lists every line. */
    detailsHint: string;
    /** How `fetch-actor-details` lists every operation, for a description that cuts the lines. */
    listHint: string;
};

/**
 * Actor definition combined with full actor metadata.
 * Contains both the pruned definition (for schemas) and complete actor info.
 */
export type ActorDefinitionWithInfo = {
    definition: ActorDefinitionPruned;
    info: Actor;
};

/**
 * Session context a {@link ToolBase.buildDescription} renders against.
 */
export type ToolDescriptionContext = {
    /** Whether the named tool is served in the same tools/list as this tool. */
    hasTool: (name: string) => boolean;
    /** Raw `?client=` URL query-param value; picks wording only, never the tool set. */
    clientParam?: string;
};

/** Renders every cross-tool reference as present — for building `description` at module load. */
export const ALL_TOOLS_PRESENT: ToolDescriptionContext = { hasTool: () => true };

/**
 * Base type for all tools in the MCP server.
 * Extends the MCP SDK's Tool schema, which requires inputSchema to have type: "object".
 * Adds ajvValidate for runtime validation.
 */
export type ToolBase = z.infer<typeof ToolSchema> & {
    /** AJV validation function for the input schema */
    ajvValidate: ValidateFunction;
    /**
     * Session-exact description builder for descriptions that reference sibling tools.
     * `description` must hold the {@link ALL_TOOLS_PRESENT} render for consumers without a
     * session tool set. Resolved at the tools/list boundary in `getToolPublicFieldOnly`.
     */
    buildDescription?: (ctx: ToolDescriptionContext) => string;
};

/**
 * Type for MCP SDK's inputSchema constraint.
 * Extracted directly from the MCP SDK's ToolSchema to ensure alignment with the specification.
 * The MCP SDK requires inputSchema to have type: "object" (literal) at the top level.
 * Use this type when casting schemas that have type: string to the strict MCP format.
 */
export type ToolInputSchema = z.infer<typeof ToolSchema>['inputSchema'];

/**
 * Tool type discriminator values.
 * Use these constants instead of string literals for better type safety and maintainability.
 */
export const TOOL_TYPE = {
    INTERNAL: 'internal',
    ACTOR: 'actor',
    ACTOR_MCP: 'actor-mcp',
    ACTOR_SERVER: 'actor-server',
} as const;

/**
 * Union of all tool type discriminator values.
 */
export type TOOL_TYPE = (typeof TOOL_TYPE)[keyof typeof TOOL_TYPE];

/** How an Actor definition maps to the tool surface; `resolveActorToolMode` derives it from {@link ActorInterfaces}. */
export const ACTOR_TOOL_MODE = {
    RUN: 'RUN',
    MCP: 'MCP',
    SERVER: 'SERVER',
    SERVER_ACTOR_WITHOUT_MCP: 'SERVER_ACTOR_WITHOUT_MCP',
} as const;
export type ACTOR_TOOL_MODE = (typeof ACTOR_TOOL_MODE)[keyof typeof ACTOR_TOOL_MODE];

/** `actorStandby.tenancy` as the API returns it. */
export type ActorStandbyTenancy = 'SINGLE_TENANT' | 'MULTI_TENANT';

/** Whose run serves an Actor's server interface; `resolveActorTenancy` reads it off the Actor record. */
export const ACTOR_TENANCY = {
    SINGLE_TENANT: 'single-tenant',
    MULTI_TENANT: 'multi-tenant',
} as const;
export type ActorTenancy = (typeof ACTOR_TENANCY)[keyof typeof ACTOR_TENANCY];

/** Which interfaces an Actor has; `resolveActorInterfaces` holds the rule. */
export type ActorInterfaces = {
    /** The input schema: a run per call. */
    input: boolean;
    /** The MCP server at `webServerMcpPath`. */
    mcp: boolean;
    /** The HTTP API described by `webServerSchema`. */
    server: boolean;
};

/** One of an Actor's interfaces, e.g. the one a tool call goes through. */
export type ActorInterfaceName = keyof ActorInterfaces;

export type ActorInputRules = {
    /** Sent with the run input when the caller omits the field; the served schema shows it as the default. */
    defaults?: Readonly<Record<string, unknown>>;
    /** Left out of the served schema and refused by the call engine when sent. */
    deniedInputs?: readonly string[];
    /** Why, as served to the agent in the description and the refusal. */
    deniedInputsReason?: string;
};

/**
 * Type for Actor-based tools - tools that wrap Apify Actors.
 * Type discriminator: {@link TOOL_TYPE.ACTOR}
 */
export type ActorTool = ToolBase & {
    /** Type discriminator for actor tools */
    type: typeof TOOL_TYPE.ACTOR;
    /** Stable Apify Actor ID (e.g. "JxcaGGqy7TwBdHxMz") — does not change on rename */
    actorId: string;
    /** Full name of the Apify Actor (username/name) */
    actorFullName: string;
    /** Input rules of the direct tool, chosen when the tool was built for the session. */
    actorInputRules?: ActorInputRules;
    actorPropertyNameByServedName?: Map<string, string>;
};

/**
 * Arguments passed to internal tool calls. Protocol-neutral: plain values the tool bodies read,
 * no v1 SDK request context or facade reference.
 */
export type InternalToolArgs = {
    args: Record<string, unknown>;
    /** Abort signal for the call: the request signal for sync calls, the cancel-watcher signal for tasks. */
    signal: AbortSignal;
    /** Apify API token */
    apifyToken: string;
    apifyClient: ApifyClient;
    /** External store for Actor metadata; only set in hosted deployments. */
    actorStore?: ActorStore;
    /**
     * Gate tool references in results and recovery errors on these names. The cross-tool reference check in
     * `tools.mode_contract.test.ts` covers descriptions. Test result gates separately and keep recovery guidance.
     */
    loadedToolNames: readonly string[];
    /** IDs of Actors backing all currently loaded Actor / Actor-MCP tools. */
    loadedActorIds: ReadonlySet<string>;
    /** Optional progress tracker for long running internal tools, like call-actor */
    progressTracker?: ProgressTracker | null;
    /** MCP session ID for logging context */
    mcpSessionId?: string;
    /** True when the tool is executing as a background MCP task. */
    taskMode?: boolean;
};

/**
 * Helper tool - tools implemented directly in the MCP server.
 * Type discriminator: {@link TOOL_TYPE.INTERNAL}
 */
export type HelperTool = ToolBase & {
    /** Type discriminator for helper/internal tools */
    type: typeof TOOL_TYPE.INTERNAL;
    /**
     * Executes the tool with the given arguments
     * @param toolArgs - Arguments and server references
     * @returns Promise resolving to the tool's output
     */
    call: (toolArgs: InternalToolArgs) => Promise<ToolResponse>;
    /**
     * Returns the copy of the arguments that is logged, for a tool whose arguments carry secrets. It runs in
     * `prepareToolCallContext` (`mcp/tool_call_context.ts`), before AJV validation, so it must accept any shape and not mutate the
     * arguments; it also sees undeclared keys, so build the copy as an allowlist.
     */
    redactArgs?: (args: Record<string, unknown>) => Record<string, unknown>;
    /**
     * The interface of the Actor in `args.actor` that the tool calls through, for telemetry; `extractActorInterface`
     * reads an `actor:toolName` argument as `mcp`.
     */
    actorInterface?: ActorInterfaceName;
};

/**
 * Actor MCP tool - tools from Actorized MCP servers that this server proxies.
 * Type discriminator: {@link TOOL_TYPE.ACTOR_MCP}
 */
export type ActorMcpTool = ToolBase & {
    /** Type discriminator for actor MCP tools */
    type: typeof TOOL_TYPE.ACTOR_MCP;
    /** Origin MCP server tool name is needed for the tool call */
    originToolName: string;
    /** ID of the Actorized MCP server */
    actorId: string;
    /** Full name of the Actorized MCP server - for example, apify/example-mcp-server */
    actorFullName: string;
    /** Connection URL of the Actorized MCP server */
    serverUrl: string;
};

/**
 * A selected Server Actor's own tool: one HTTP request to the Actor's server interface, sent as
 * `send-server-actor-request` sends it, with the Actor fixed.
 * Type discriminator: {@link TOOL_TYPE.ACTOR_SERVER}
 */
export type ActorServerTool = ToolBase &
    Pick<HelperTool, 'call' | 'redactArgs'> & {
        type: typeof TOOL_TYPE.ACTOR_SERVER;
        /** Stable Apify Actor ID */
        actorId: string;
        /** Full name of the Apify Actor (username/name) */
        actorFullName: string;
    };

/**
 * Discriminated union of all tool types.
 *
 * This is a discriminated union that ensures type safety:
 * - When type is 'internal', tool is guaranteed to be HelperTool
 * - When type is 'actor', tool is guaranteed to be ActorTool
 * - When type is 'actor-mcp', tool is guaranteed to be ActorMcpTool
 * - When type is 'actor-server', tool is guaranteed to be ActorServerTool
 */
export type ToolEntry = HelperTool | ActorTool | ActorMcpTool | ActorServerTool;

export type ToolCategory = (typeof CATEGORY_NAMES)[number];
/**
 * Selector for tools input - can be a category key or a specific tool name.
 */
export type ToolSelector = ToolCategory | string;

export type Input = {
    /**
     * When `actors` is undefined, that means the default Actors should be loaded.
     * If it is as an empty string or empty array, then no Actors should be loaded.
     * Otherwise, the specified Actors should be loaded.
     */
    actors?: string[] | string;
    /**
     * Tool selectors to include (category keys or concrete tool names).
     * When `tools` is undefined that means the default tool categories should be loaded.
     * If it is an empty string or empty array then no internal tools should be loaded.
     * Otherwise the specified categories and/or concrete tool names should be loaded.
     */
    tools?: ToolSelector[] | string;
};

/**
 * Telemetry environment type.
 * Derived from TELEMETRY_ENV to ensure type safety and avoid duplication.
 */
export type TelemetryEnv = (typeof TELEMETRY_ENV)[keyof typeof TELEMETRY_ENV];

/**
 * Type representing the Actor information needed in order to turn it into an MCP server tool.
 */
export type ActorInfo = {
    /** Declared MCP endpoint; only means MCP when standby is on — see `resolveActorInterfaces`. */
    webServerMcpPath: string | null;
    definition: ActorDefinitionPruned;
    actor: Actor;
};

/**
 * How `call-actor` reaches an Actor, resolved once from its definition: the interface set
 * (`resolveActorInterfaces`) and the `call-actor` route derived from it (`getActorToolModeFromInterfaces`),
 * which never takes the server interface. The Actor's own tool is `resolveActorToolMode`'s.
 * `actorFullName` is the platform-canonical `username/name`, not whatever identifier the caller used —
 * messages built from it read the same whether the Actor was addressed by ID or by name.
 */
export type ActorToolResolutionResult = {
    actorFullName: string;
    interfaces: ActorInterfaces;
    toolMode: ACTOR_TOOL_MODE;
};

export type ActorStoreList = ActorStoreListOutdated & {
    actorReviewCount?: number;
    actorReviewRating?: number;
    badge?: string | null;
    categories?: string[];
    currentPricingInfo: ActorRunPricingInfo;
    notice?: string | null;
    userFullName?: string;
    /** Populated when the search call is made with `includeInputSchema=true`. */
    inputSchema?: ActorStoreInputSchema;
    stats: ActorStats & {
        actorReviewCount?: number;
        actorReviewRating?: number;
        publicActorRunStats30Days?: Partial<Record<string, number>> & {
            SUCCEEDED?: number;
            TOTAL?: number;
        };
    };
};

export type Actor = ActorOutdated & {
    actorPermissionLevel?: string;
    actorStandby?: ActorStandby & { tenancy?: ActorStandbyTenancy };
    hasNoDataset?: boolean;
    isCritical?: boolean;
    isGeneric?: boolean;
    isSourceCodeHidden?: boolean;
    pictureUrl?: string;
    standbyUrl?: string | null;
    stats: ActorStats & {
        publicActorRunStats30Days?: Partial<Record<string, number>> & {
            SUCCEEDED?: number;
            TOTAL?: number;
        };
        actorReviewCount?: number;
        actorReviewRating?: number;
        lastRunStartedAt?: string | Date | null;
    };
};

export type ApifyDocsSearchResult = {
    /** URL of the documentation page, may include anchor (e.g., https://docs.apify.com/actors#build-actors) */
    url: string;
    /** Piece of content that matches the search query from Algolia */
    content?: string;
};

export type PromptBase = Prompt & {
    /**
     * AJV validation function for the prompt arguments.
     */
    ajvValidate: ValidateFunction;
    /**
     * Function to render the prompt with given arguments
     */
    render: (args: Record<string, string>) => string;
};

/**
 * Apify token type.
 *
 * Can be null or undefined when the session has no token (e.g. `allowUnauthMode`).
 */
export type ApifyToken = string | null | undefined;

/**
 * Unified status type for the tool execution lifecycle.
 * Derived from TOOL_STATUS to ensure type safety and avoid duplication.
 */
export type ToolStatus = (typeof TOOL_STATUS)[keyof typeof TOOL_STATUS];
export type FailureCategory = (typeof FAILURE_CATEGORY)[keyof typeof FAILURE_CATEGORY];

/**
 * Properties for tool call telemetry events sent to Segment.
 */
export type ToolCallTelemetryProperties = {
    app: 'mcp';
    app_version: string;
    mcp_client_name: string;
    mcp_client_version: string;
    mcp_protocol_version: string;
    mcp_client_capabilities: Record<string, unknown> | null;
    /** `hashSessionId` of the MCP session ID, never the ID itself; empty without a session. */
    mcp_session_id: string;
    /** Apify AI's thread id, else the same value as `mcp_session_id`. */
    trace_id?: string;
    transport_type: string;
    /** Raw `?client=` URL query-param value, when the connecting request carried one. */
    mcp_url_client: string;
    tool_name: string;
    tool_status: ToolStatus;
    tool_exec_time_ms: number;
    /** UTF-8 bytes of tool response text content (`content[].text`). */
    tool_response_content_bytes?: number;
    /** UTF-8 bytes of JSON-stringified structured content. */
    tool_response_structured_content_bytes?: number;
    /** UTF-8 bytes of returned files/records: image/audio base64 `data` and embedded `resource` blob/text. */
    tool_response_file_bytes?: number;
    failure_category?: FailureCategory;
    failure_http_status?: number;
    failure_detail?: string;
    /** The status an Actor's server returned to `send-server-actor-request`, whatever the tool status. */
    http_status?: number;
    /** Whose standby run `send-server-actor-request` reached. */
    actor_tenancy?: ActorTenancy;
    /** The Actor interface the call went through; absent for a tool that calls no Actor. */
    actor_interface?: ActorInterfaceName;
    actor_name?: string;
    actor_id?: string;
    /** Run the call touched. `run_status` is the run's own outcome, distinct from `tool_status`. */
    run_id?: string;
    run_status?: string;
    dataset_id?: string;
    key_value_store_id?: string;
    tip_recommended_actor_id?: string;
    validation_keyword?: string;
    validation_path?: string;
    validation_missing_property?: string;
    validation_additional_property?: string;
    validation_error_count?: number;
    /** Top-level argument key names of a call that failed validation, never values: the call shape a client sends. */
    validation_arg_keys?: string;
};

/**
 * Segment 'MCP Reported Problem' event payload: the `send-feedback` submission plus the same
 * session/client context carried by {@link ToolCallTelemetryProperties}. A downstream Segment
 * destination consumes this event for Slack/GitHub fan-out.
 */
export type ReportedProblemTelemetryProperties = Pick<
    ToolCallTelemetryProperties,
    | 'app'
    | 'app_version'
    | 'mcp_client_name'
    | 'mcp_client_version'
    | 'mcp_protocol_version'
    | 'mcp_session_id'
    | 'transport_type'
    | 'mcp_url_client'
> & {
    message: string;
    source?: z.infer<typeof sendFeedbackArgsSchema>['source'];
    actor_id?: string;
    actor_run_id?: string;
    related_tools?: string[];
};

/** Properties of the `MCP Usage Limit Hit` event: the session context and the tool the usage limit blocked. */
export type UsageLimitHitTelemetryProperties = Pick<
    ToolCallTelemetryProperties,
    | 'app'
    | 'app_version'
    | 'mcp_client_name'
    | 'mcp_client_version'
    | 'mcp_protocol_version'
    | 'mcp_session_id'
    | 'transport_type'
    | 'mcp_url_client'
    | 'tool_name'
    | 'actor_name'
>;

export type AjvErrorDetails = Pick<
    ToolCallTelemetryProperties,
    | 'validation_keyword'
    | 'validation_path'
    | 'validation_missing_property'
    | 'validation_additional_property'
    | 'validation_error_count'
>;

/**
 * Telemetry reported by tool handlers on the response object.
 * The server reads `toolTelemetry` from the response, strips it, and maps it to CallDiagnostics.
 */
export type ToolTelemetryContext = {
    toolStatus?: ToolStatus;
    failureCategory?: FailureCategory;
    failureHttpStatus?: number;
    failureDetail?: string;
    httpStatus?: number;
    actorTenancy?: ActorTenancy;
    actorId?: string;
    ajvErrorDetails?: AjvErrorDetails;
};

export type CallDiagnostics = Pick<
    ToolCallTelemetryProperties,
    | 'failure_category'
    | 'failure_http_status'
    | 'failure_detail'
    | 'http_status'
    | 'actor_tenancy'
    | 'actor_name'
    | 'actor_id'
    | 'run_id'
    | 'run_status'
    | 'dataset_id'
    | 'key_value_store_id'
    | 'tip_recommended_actor_id'
    | 'validation_keyword'
    | 'validation_path'
    | 'validation_missing_property'
    | 'validation_additional_property'
    | 'validation_error_count'
    | 'validation_arg_keys'
>;

/**
 * Server mode — controls which tool variants, descriptions, and response formats are served.
 *
 * - `'default'` — standard MCP tools for generic clients (sync/async execution, text responses)
 * - `'apps'`    — MCP Apps tool variants (always-async execution, widget metadata)
 *
 * The `'apps'` name comes from the [MCP Apps specification (2026-01-26)](https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx),
 * the open standard for widget-embedded UI in MCP clients. The value was previously
 * named `'openai'` but is renamed here to reflect that the protocol is no longer
 * OpenAI-specific; `'openai'` is kept as a deprecated alias at CLI/env ingestion
 * (see {@link parseServerMode}) and is silently normalized to `'apps'`.
 */
export const SERVER_MODE = {
    DEFAULT: 'default',
    APPS: 'apps',
} as const;
export type SERVER_MODE = (typeof SERVER_MODE)[keyof typeof SERVER_MODE];

/** All valid server modes, for iteration in tests and caches. */
export const SERVER_MODES: readonly SERVER_MODE[] = Object.values(SERVER_MODE);

/**
 * Server mode option — a concrete {@link SERVER_MODE} or `'auto'` to resolve from
 * the client's `initialize` capabilities at connection time.
 */
export type ServerModeOption = SERVER_MODE | 'auto';

/**
 * Parameters for executing a direct actor tool ({@link TOOL_TYPE.ACTOR}).
 * Used by ActorExecutor implementations.
 */
export type ActorExecutionParams = {
    /** Full name of the Actor (e.g., "apify/rag-web-browser") */
    actorFullName: string;
    /** Actor's platform ID, echoed into telemetry when the platform rejects the run start. */
    actorId?: string;
    input: Record<string, unknown>;
    apifyClient: ApifyClient;
    /** Progress tracker for sending progress notifications */
    progressTracker?: ProgressTracker | null;
    /** Signal for aborting the execution */
    abortSignal?: AbortSignal;
    /** MCP session ID for logging */
    mcpSessionId?: string;
    /**
     * When true, the call is wrapped in an MCP task. The executor ignores the LLM-provided
     * `waitSecs` and waits until the run reaches a terminal status — honoring `waitSecs` in
     * task mode would let the task complete before the Actor has produced output.
     */
    taskMode?: boolean;
    /** Whether the session can run the Actor a tip recommends; when it cannot, the tip gets the callability caveat. */
    canRunTipActor?: (recommendedActorId: string) => boolean;
};

/**
 * Result from an ActorExecutor.
 * Returns `null` when the execution was aborted.
 */
export type ActorExecutionResult = {
    content: { type: 'text'; text: string }[];
    structuredContent?: Record<string, unknown>;
    _meta?: Record<string, unknown>;
} | null;

/**
 * Executor for direct actor tools ({@link TOOL_TYPE.ACTOR}).
 * Selected at server construction time based on serverMode.
 * Default mode runs synchronously; apps mode runs async with widget metadata.
 */
export type ActorExecutor = {
    executeActorTool(params: ActorExecutionParams): Promise<ActorExecutionResult>;
};

/**
 * External store for Actor metadata that can be injected by the hosting environment.
 */
export type ActorStore = {
    /** Returns the Actor picture URL via the image proxy (CORS-enabled). Without it, the Store search is used. */
    getProxiedPictureUrl?(pictureUrl: string): string;
};

/**
 * How the server is connected: 'stdio' (direct/local) or 'http' (remote HTTP streamable).
 */
export type TransportType = 'stdio' | 'http';

/**
 * Options for configuring the ActorsMcpServer instance.
 */
export type ActorsMcpServerOptions = {
    /**
     * HTTP hosts supply a store because the shared server constructs the legacy adapter even for stateless requests.
     * The legacy adapter defaults to an in-memory store for stdio.
     */
    taskStore?: TaskStore;
    /**
     * External store for Actor metadata (proxied picture URLs).
     * Only used by the streamable HTTP transport in hosted deployments.
     */
    actorStore?: ActorStore;
    setupSigintHandler?: boolean;
    /**
     * Allow unauthenticated mode - tools can be called without an Apify API token.
     * This is primarily used for making documentation tools available without authentication.
     * When enabled, Apify token validation is skipped.
     * Default: false
     */
    allowUnauthMode?: boolean;
    initializeRequestData?: InitializeRequest;
    /**
     * Telemetry configuration options.
     */
    telemetry?: {
        /**
         * Enable or disable telemetry tracking for tool calls.
         * Must be explicitly set when telemetry object is provided.
         * When a telemetry object is omitted entirely, defaults to true (via env var or default).
         */
        enabled: boolean;
        /**
         * Telemetry environment when telemetry is enabled.
         * - 'DEV': Use development Segment write key
         * - 'PROD': Use production Segment write key (default)
         */
        env?: TelemetryEnv;
    };
    /**
     * Transport type for telemetry tracking.
     * Important: this is also used for the long-running tasks logic
     *  which is different for local and remote server based on the transport type.
     * - 'stdio': Direct/local stdio connection
     * - 'http': Remote HTTP streamable connection
     */
    transportType?: TransportType;
    /** Raw `?client=` value from the connecting URL, for Segment attribution, tool wording and the input rules of direct Actor tools; independent of `clientInfo.name`, HTTP-only (undefined on stdio). */
    clientParam?: string;
    /**
     * The server's own Apify API token, used when a request carries none.
     * stdio passes `APIFY_TOKEN` or the token saved by `apify login`. The dev server passes the client's
     * token. The hosted server leaves it unset.
     */
    token?: string;
    /**
     * Server mode — controls tool variants and response formats. See {@link SERVER_MODE}.
     * Pass `'auto'` (or omit) to resolve from the client's `initialize` capabilities;
     * pass `'default'` or `'apps'` to force a specific mode and skip auto-detect.
     * Defaults to `'auto'` when unset.
     */
    serverMode?: ServerModeOption;
    /**
     * @deprecated Use `serverMode` instead.
     */
    uiMode?: string;
    /**
     * Serve the server instructions to the client. Default: true.
     * False leaves the tool descriptions as the only guidance; the evals use it to test them alone.
     */
    shouldServeInstructions?: boolean;
    /**
     * Apify API origin requests are sent to. Defaults to `APIFY_API_BASE_URL`, then production. Each of these three
     * options must be an http(s) origin with no path or trailing slash, such as `https://api.apify.com`; the constructor
     * throws otherwise.
     */
    apiBaseUrl?: string;
    /** Apify API origin shown to clients. Defaults to `APIFY_API_PUBLIC_BASE_URL`, then production. */
    apiPublicBaseUrl?: string;
    /** Apify Console origin for Console links. Defaults to `APIFY_CONSOLE_BASE_URL`, then production. */
    consoleBaseUrl?: string;
};

/** The platform origins one server uses, resolved once in the `ActorsMcpServer` constructor. */
export type PlatformUrls = {
    /** Where API requests go. */
    apiBaseUrl: string;
    /** The API origin shown to clients. */
    apiPublicBaseUrl: string;
    /** The origin of Console links. */
    consoleBaseUrl: string;
};

/** Compact schema returned by `GET /v2/store?includeInputSchema=true`; produced by apify-core `trimInputSchema`. */
export type ActorStoreInputSchema = {
    type: 'object';
    properties: Record<string, { type: string | string[] }>;
    required?: string[];
};

export type StructuredActorCard = {
    title?: string;
    url: string;
    id: string;
    fullName: string;
    pictureUrl?: string;
    developer?: {
        username: string;
        isOfficialApify: boolean;
        url: string;
    };
    description?: string;
    categories?: string[];
    pricing?: StructuredPricingInfo;
    /** Memory the platform gives a run started without one; only from fetch-actor-details, absent for input-based memory. */
    defaultMemoryMbytes?: number;
    /** Cost of starting one run at `defaultMemoryMbytes`, for the user's tier. */
    actorStartCostAtDefaultMemoryUsd?: number;
    stats?: {
        totalUsers: number;
        monthlyUsers: number;
    };
    rating?: {
        average: number;
        count: number;
    };
    modifiedAt?: string;
    isDeprecated?: boolean;
    inputFields?: ActorStoreInputSchema;
    inputFieldsTruncated?: boolean;
    inputFieldsTotalCount?: number;
};

/**
 * Context for minting Apify Console links instead of public website links.
 * Resolved from the session token by `getConsoleLinkContext` — present only for
 * Console UI token sessions (its presence is the signal to mint Console links).
 */
export type ConsoleLinkContext = {
    /** Org user id when the session is org-scoped; adds the `/organization/<orgId>` path prefix. */
    organizationId?: string;
    /** Console origin of the server's `PlatformUrls`; `getConsoleBaseUrl()` when unset. */
    consoleBaseUrl?: string;
};

/**
 * Options for controlling which sections to include in an Actor card.
 * All options default to true for backwards compatibility.
 */
export type ActorCardOptions = {
    /** Include description text only */
    includeDescription?: boolean;
    /** Include usage statistics (users, runs, success rate) */
    includeStats?: boolean;
    /** Include pricing information */
    includePricing?: boolean;
    /** Include rating */
    includeRating?: boolean;
    /** Include metadata (developer, categories, last modified date, deprecation warning) */
    includeMetadata?: boolean;
    /** User's plan tier. Defaults to FREE inside the formatters when unset. */
    userTier?: PricingTier;
    /**
     * true → filter `tieredPricing` down to the user's resolved tier (search-actors).
     * false/undefined → keep the full tiered matrix (fetch-actor-details).
     */
    simplifyPricingForUserTier?: boolean;
    /** When set, Actor links are minted as Apify Console links instead of public website links. */
    linkContext?: ConsoleLinkContext;
};

/**
 * MCP request parameters with Apify-specific extensions.
 * Extends the standard MCP params object with Apify custom fields in the _meta object.
 */
export type ApifyRequestParams = {
    /**
     * Metadata object for MCP and Apify-specific fields.
     */
    _meta?: {
        /** Session ID for tracking MCP requests across the Apify server */
        mcpSessionId?: string;
        /** Apify API token for authentication */
        apifyToken?: string;
        /** Progress token for out-of-band progress notifications (standard MCP) */
        progressToken?: string | number;
        /** Allow other metadata fields */
        [key: string]: unknown;
    };
    /** Allow any other request parameters */
    [key: string]: unknown;
};

/** Source repository descriptor, registry `server.json` shape. */
export type ServerCardRepository = {
    url: string;
    source: string;
};

/** Remote transport descriptor, registry `server.json` shape. */
export type ServerCardRemote = {
    type: string;
    url: string;
    headers?: {
        name: string;
        description?: string;
        isRequired?: boolean;
        isSecret?: boolean;
    }[];
};

/**
 * Tool summary embedded in the server card.
 *
 * Mirrors `tools/list` without `inputSchema`: the schemas dominate the payload and a card is a
 * cheap pre-connection GET. Agents that need argument shapes connect and call `tools/list`.
 */
export type ServerCardTool = {
    name: string;
    title?: string;
    description?: string;
    annotations?: ToolBase['annotations'];
};

/**
 * MCP server card, served by `apify-mcp-server-internal` at `/.well-known/mcp/server-card.json`.
 *
 * Deliberately hybrid: identity follows the MCP registry schema, the only stable dated one
 * published; the SEP-1649 fields stay for consumers reading those, except `version` and `tools`,
 * which changed meaning. The registry schema never sets `additionalProperties: false`, so both fit.
 */
export type ServerCard = {
    $schema: string;

    // Registry-shaped identity. Sourced from `server.json` so there is one place to edit.
    name: string;
    title: string;
    description: string;
    /** Server version, per registry semantics — not the card format version, which `$schema` pins. */
    version: string;
    websiteUrl: string;
    repository: ServerCardRepository;
    icons: {
        src: string;
        mimeType: string;
        sizes: string[];
    }[];
    remotes: ServerCardRemote[];
    /** Absolute MCP endpoint. Not a registry field; named by ora's server-card methodology. */
    serverUrl: string;

    // SEP-1649 compatibility.
    protocolVersion: string;
    serverInfo: {
        name: string;
        title: string;
        version: string;
    };
    iconUrl: string;
    documentationUrl: string;
    transport: {
        type: string;
        endpoint: string;
    };
    capabilities: {
        tools: Record<string, never>;
    };
    authentication: {
        required: boolean;
        schemes: string[];
    };

    /** Default-mode tools, composed the way a session composes them so the card cannot drift. */
    tools: ServerCardTool[];
};
