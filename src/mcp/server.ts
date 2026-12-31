/**
 * Model Context Protocol (MCP) server for Apify Actors
 */

import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { InitializeRequest } from '@modelcontextprotocol/sdk/types.js';

import log from '@apify/log';
import { parseBooleanOrNull } from '@apify/utilities';

import { ApifyClient } from '../apify_client.js';
import { DEFAULT_TELEMETRY_ENABLED, DEFAULT_TELEMETRY_ENV, HELPER_TOOLS } from '../const.js';
import { prompts } from '../prompts/index.js';
import { createPromptService } from '../prompts/prompt_service.js';
import { createResourceService } from '../resources/resource_service.js';
import type { AvailableWidget } from '../resources/widgets.js';
import { resolveAvailableWidgets } from '../resources/widgets.js';
import { getTelemetryEnv } from '../telemetry.js';
import type {
    ActorsMcpServerOptions,
    ActorStore,
    ApifyRequestParams,
    Input,
    ServerModeOption,
    TelemetryEnv,
    ToolEntry,
} from '../types.js';
import { SERVER_MODE, TOOL_TYPE } from '../types.js';
import {
    getRequestOriginForClient,
    isSendFeedbackBlockedForClient,
    isStoreUseCaseServable,
} from '../utils/mcp_clients.js';
import { getServerInstructions } from '../utils/server-instructions/index.js';
import { parseServerMode, resolveServerMode } from '../utils/server_mode.js';
import {
    getActors,
    getToolsForServerMode,
    isSendFeedbackExplicitlySelected,
    resolveToolNamesFromInput,
    toolNamesToInput,
    withoutUseCaseField,
} from '../utils/tools_loader.js';
import { buildMcpClientContext, isUiSupportedByClient } from './client_context.js';
import type { McpClientContext } from './client_context.js';
import { LegacyMcpServer } from './legacy_server.js';
import type { LegacyMcpServerHost } from './legacy_server.js';
import type { StatelessMcpServerHost, StatelessRequestSnapshot } from './stateless_server.js';
import { parseInputParamsFromUrl } from './utils.js';

/** An actor-tool fetch retained with the exact input it was fetched for, so it can be re-composed. */
type ToolSource = { input: Input; actorTools: ToolEntry[] };

/**
 * Stores `tool` under its name and returns true. Returns false when another Actor already has that name:
 * replacing its tool would send the client's next call to the wrong Actor.
 */
function upsertTool(toolsByName: Map<string, ToolEntry>, tool: ToolEntry): boolean {
    const existingTool = toolsByName.get(tool.name);
    if (existingTool && 'actorId' in existingTool && 'actorId' in tool && existingTool.actorId !== tool.actorId) {
        log.warning('Skipping tool because another Actor already uses this tool name', {
            toolName: tool.name,
            actorFullName: tool.actorFullName,
            loadedActorFullName: existingTool.actorFullName,
        });
        return false;
    }

    toolsByName.set(tool.name, tool);
    return true;
}

/**
 * Stable identity of a fetch input, so reloading the same input replaces its retained source rather
 * than adding another (see {@link ActorsMcpServer.toolSources}). Keys are sorted because callers
 * need not agree on property order. The array replacer filters keys at every depth — safe only
 * while `Input` stays flat; a nested object's keys would be silently dropped and inputs collide.
 */
function toolSourceKey(input: Input): string {
    return JSON.stringify(input, Object.keys(input).sort());
}

/**
 * The resolved mode plus client identity a composition or gating decision is made against.
 * Passed as a parameter so a caller can compose against a per-request view without mutating
 * the shared facade.
 */
type ServingContext = {
    readonly serverMode: SERVER_MODE;
    readonly clientContext: McpClientContext | undefined;
};

/**
 * Read the widget registry from disk. Mode-agnostic, so a successful read is resolved once and
 * shared (see {@link ActorsMcpServer.resolveWidgetsForMode}). Rejects on a failed scan so the
 * caller can tell that apart from a successful empty registry.
 */
async function resolveServableWidgets(): Promise<Map<string, AvailableWidget>> {
    const resolved = await resolveAvailableWidgets(dirname(fileURLToPath(import.meta.url)));

    const readyWidgets: string[] = [];
    const missingWidgets: string[] = [];

    for (const [uri, widget] of resolved.entries()) {
        if (widget.exists) {
            readyWidgets.push(widget.name);
        } else {
            missingWidgets.push(widget.name);
            log.softFail(`Widget file not found: ${widget.jsPath} (widget: ${uri})`);
        }
    }

    if (readyWidgets.length > 0) {
        log.debug('Ready widgets', { widgets: readyWidgets });
    }

    if (missingWidgets.length > 0) {
        log.softFail('Some widgets are not ready', {
            widgets: missingWidgets,
            note: 'These widgets will not be available. Ensure web/dist files are built and included in deployment.',
        });
    }

    return resolved;
}

/**
 * The shared-Apify-behavior facade: owns the tool registry + loaders, server-mode resolution,
 * telemetry config, widgets, prompt/resource services, and token/client resolution. Constructs
 * exactly one {@link LegacyMcpServer} (2025-era adapter) and delegates all v1 protocol work to it.
 * Implements {@link StatelessMcpServerHost} for the 2026-07-28 adapter too, but does not construct
 * it — `createStatelessServer` builds one per request from a snapshot this facade hands out.
 */
export class ActorsMcpServer implements LegacyMcpServerHost, StatelessMcpServerHost {
    /**
     * The resolved tool map the instance's own (stateful) connection serves, composed from
     * `toolSources` once the handshake makes mode and client known. A stateless request never
     * reads it — its snapshot re-composes from the sources ({@link createRequestSnapshot}).
     */
    public readonly tools: Map<string, ToolEntry>;
    public readonly options: ActorsMcpServerOptions;
    public readonly actorStore?: ActorStore;
    private _clientContext: McpClientContext | undefined;
    /**
     * Resolved server mode. Preliminary value at construction (`'auto'` → `DEFAULT`).
     * Finalized inside the `initialize` request handler (see {@link applyInitialize}) once the
     * client's capabilities are known. Effectively set-once per connection.
     */
    private _serverMode: SERVER_MODE;
    /**
     * Raw option captured from `options.serverMode` (or the legacy `uiMode`). Re-resolved
     * inside the initialize handler when set to `'auto'`; explicit `'default'`/`'apps'`
     * values bypass auto-detect.
     */
    private readonly serverModeOption: ServerModeOption;
    /** True once the server mode is final (at construction, or after initialize resolves `'auto'`).
     *  Composition waits for it — composing earlier in `'auto'` mode would produce the wrong tool
     *  variants. Distinct from {@link clientKnown}, which only withholds client-gated tools. */
    private serverModeResolved: boolean;
    /**
     * Tool sources queued until composition is possible (`'auto'` mode before initialize),
     * re-composed by the initialize flush once mode and client are known. Each entry keeps the
     * exact actor-tool slice fetched for its input, so the flush composes it against its own list.
     * Keyed like {@link toolSources}: a stateless-only facade never drains this queue, so a reload
     * replaces its entry instead of appending, keeping the queue bounded by distinct inputs.
     */
    private readonly pendingToolsUntilClientKnown = new Map<string, ToolSource>();
    /**
     * The unresolved inputs `tools` is composed from — not a second tool registry. Retained (never
     * drained) so a stateless request, whose identity arrives per request, can compose its own
     * resolved set from the same inputs without touching `tools`. Keyed by input because nothing
     * drains it: a reload replaces its entry instead of appending, bounding the map by distinct
     * inputs instead of growing per reload for the facade's lifetime.
     */
    private readonly toolSources = new Map<string, ToolSource>();

    // Telemetry configuration (resolved from options and env vars, see setupTelemetry)
    public readonly telemetryEnabled: boolean;
    public readonly telemetryEnv: TelemetryEnv;

    // Neutral prompt/resource services; the legacy adapter wires SDK handlers to these.
    public readonly promptService: ReturnType<typeof createPromptService>;
    public readonly resourceService: ReturnType<typeof createResourceService>;

    // List of widgets that are ready to be served
    private availableWidgets: Map<string, AvailableWidget> = new Map();

    /**
     * In-flight or successfully settled widget resolution, memoized so the disk scan runs once. A
     * failed attempt is dropped rather than kept (see {@link resolveWidgetsForMode}).
     */
    private widgetsResolution: Promise<Map<string, AvailableWidget>> | undefined;

    /** Set in the initialize handler once client capabilities are known. */
    public clientSupportsUi = false;

    // The v1 SDK adapter. Package-private: constructed here and never exposed on the public surface.
    private readonly legacyServer: LegacyMcpServer;

    public get clientContext(): McpClientContext | undefined {
        return this._clientContext;
    }

    public get serverMode(): SERVER_MODE {
        return this._serverMode;
    }

    /** The instance's own view: what a stateful connection composes and gates against. */
    private get servingContext(): ServingContext {
        return { serverMode: this._serverMode, clientContext: this._clientContext };
    }

    constructor(options: ActorsMcpServerOptions = {}) {
        this.options = options;
        this._clientContext = buildMcpClientContext(options.initializeRequestData?.params);
        this.actorStore = options.actorStore;
        // Constructor is an ingestion boundary for programmatic callers. Normalize via
        // parseServerMode so that runtime-invalid values ('openai' alias, stray strings)
        // and the legacy `uiMode` field name are accepted gracefully during the transition
        // to the canonical `serverMode` API. Remove the `uiMode` fallback once internal
        // consumers have migrated (see apify-mcp-server-internal#454).
        const legacyUiMode = (options as { uiMode?: string }).uiMode;
        const rawServerMode = options.serverMode as string | undefined;
        this.serverModeOption =
            rawServerMode !== undefined ? parseServerMode(rawServerMode) : parseServerMode(legacyUiMode);
        // Preliminary resolution — re-resolved inside the initialize handler once
        // client capabilities are known (only for 'auto').
        this._serverMode = resolveServerMode(this.serverModeOption, false);
        this.serverModeResolved = this.serverModeOption !== 'auto';

        const { telemetryEnabled, telemetryEnv } = this.setupTelemetry();
        this.telemetryEnabled = telemetryEnabled;
        this.telemetryEnv = telemetryEnv;
        this.tools = new Map();

        this.promptService = createPromptService(prompts);
        this.resourceService = createResourceService({
            getMode: () => this.serverMode,
            getAvailableWidgets: () => this.availableWidgets,
        });

        this.legacyServer = new LegacyMcpServer(this);
    }

    /**
     * Telemetry configuration with precedence: explicit options > env vars > defaults
     */
    private setupTelemetry(): { telemetryEnabled: boolean; telemetryEnv: TelemetryEnv } {
        let telemetryEnabled: boolean;
        const explicitEnabled = parseBooleanOrNull(this.options.telemetry?.enabled);
        if (explicitEnabled !== null) {
            telemetryEnabled = explicitEnabled;
        } else {
            const envEnabled = parseBooleanOrNull(process.env.TELEMETRY_ENABLED);
            telemetryEnabled = envEnabled ?? DEFAULT_TELEMETRY_ENABLED;
        }

        // Configure telemetryEnv: explicit option > env var > default ('PROD')
        let telemetryEnv: TelemetryEnv = DEFAULT_TELEMETRY_ENV;
        if (telemetryEnabled) {
            telemetryEnv = getTelemetryEnv(this.options.telemetry?.env ?? process.env.TELEMETRY_ENV);
        }

        return { telemetryEnabled, telemetryEnv };
    }

    /**
     * The shared initialize steps the legacy adapter delegates to before returning
     * `InitializeResult`: refresh client context, capture the raw request for session recovery,
     * resolve `'auto'` mode against client capabilities, flush pending tool sources, resolve
     * widgets. Ordering is load-bearing: mode before compose, compose before instructions, so tool
     * presence reflects the final composed set.
     */
    public async applyInitialize(request: InitializeRequest): Promise<void> {
        this._clientContext = buildMcpClientContext(request.params);
        this.options.initializeRequestData = request;
        this.clientSupportsUi = isUiSupportedByClient(this.clientContext);

        if (this.serverModeOption === 'auto') {
            const resolved = resolveServerMode('auto', this.clientSupportsUi);
            if (resolved !== this._serverMode) {
                this._serverMode = resolved;
            }
            this.serverModeResolved = true;
        }

        log.debug('Resolved server mode for client capabilities', {
            serverMode: this.serverMode,
            serverModeOption: this.serverModeOption,
            clientSupportsUi: this.clientSupportsUi,
            capabilities: request?.params?.capabilities,
        });

        this.composePendingToolsForClient();

        await this.resolveInstanceWidgets();
    }

    /**
     * Server instructions for the current connection: mode plus the session's real tool set.
     * Read by the legacy adapter after `applyInitialize`, when the tool set is final.
     */
    public getServerInstructions(): string {
        if (this.options.shouldServeInstructions === false) return '';
        return getServerInstructions(this.serverMode, {
            hasTool: (name) => this.tools.has(name),
            clientParam: this.options.clientParam,
        });
    }

    /**
     * Instructions for a stateless serving unit, answered from `server/discover` before any request is
     * seen — configuration-level only, reading `serverModeOption` (never `_serverMode`, so a legacy
     * `initialize` can't leak its mode into stateless requests).
     *
     * `requestUrl`, when given, resolves cross-tool mentions from `?tools=`/`?actors=` with no fetch;
     * omit it for the same "everything but send-feedback" fallback. `send-feedback` is always
     * excluded here even when explicitly selected — telemetry state (the other bypass guard) isn't
     * known yet at `server/discover` time, only at request time.
     */
    public getStatelessServerInstructions(requestUrl?: string): string {
        if (this.options.shouldServeInstructions === false) return '';
        const mode = resolveServerMode(this.serverModeOption, false);
        const notSendFeedback = (name: string) => name !== HELPER_TOOLS.FEEDBACK_SEND;
        if (requestUrl === undefined) {
            return getServerInstructions(mode, { hasTool: notSendFeedback });
        }
        const toolNames = resolveToolNamesFromInput(parseInputParamsFromUrl(requestUrl), mode);
        return getServerInstructions(mode, {
            hasTool: (name) => notSendFeedback(name) && toolNames.has(name),
            clientParam: this.options.clientParam,
        });
    }

    /**
     * Build the read-only view one stateless (2026-07-28) request is served from: mode and tool set
     * resolved against *that request's* declared identity, and a resource service bound to both.
     * Nothing request-specific is written back to the facade, so concurrent requests with different
     * identities cannot contaminate each other.
     */
    public async createRequestSnapshot(clientContext: McpClientContext | undefined): Promise<StatelessRequestSnapshot> {
        // From the configured option, not `_serverMode` — same reason as
        // {@link getStatelessServerInstructions}.
        const serverMode = resolveServerMode(this.serverModeOption, isUiSupportedByClient(clientContext));
        const view: ServingContext = { serverMode, clientContext };

        // Re-compose from the retained sources, not the live `tools` map (composed for the
        // instance's own view). Directly upserted tools are deliberately left out — carrying them
        // over would re-add tools this view's gating just withheld.
        const tools = new Map<string, ToolEntry>();
        for (const source of this.toolSources.values()) {
            for (const tool of this.composeToolsForClient(source, view)) {
                tools.set(tool.name, tool);
            }
        }

        const availableWidgets = await this.resolveWidgetsForMode(serverMode);
        return {
            serverMode,
            clientContext,
            tools,
            resourceService: createResourceService({
                getMode: () => serverMode,
                getAvailableWidgets: () => availableWidgets,
            }),
            createApifyClient: (token) => this.createApifyClient(token, clientContext),
        };
    }

    /** True once the connecting client is known (set in the initialize handler, or hydrated by a
     *  recovery path). Only client-gated tools wait for this so the per-client blocklist can be
     *  applied; client-agnostic tools compose regardless. */
    private get clientKnown(): boolean {
        return this.clientContext != null;
    }

    /**
     * One source's tool list for `view`: the mode's tools, minus send-feedback and the search tools'
     * `useCase` input where `view`'s client is not served them. Load paths and the initialize flush
     * pass {@link servingContext}; {@link createRequestSnapshot} passes a per-request view. An explicit
     * send-feedback opt-in in `source.input` applies to every request reusing the source.
     */
    private composeToolsForClient(source: ToolSource, view: ServingContext): ToolEntry[] {
        const tools = getToolsForServerMode(source.input, source.actorTools, view.serverMode);
        const served = this.isSendFeedbackServable(view, source.input)
            ? tools
            : tools.filter((tool) => tool.name !== HELPER_TOOLS.FEEDBACK_SEND);
        if (this.telemetryEnabled && isStoreUseCaseServable(view.clientContext)) return served;
        return served.map(withoutUseCaseField);
    }

    /**
     * Whether send-feedback may be served against `view`. Never without telemetry (submissions
     * would vanish into the void) and never before a client context exists — on a stateful
     * connection the initialize flush re-adds it once the handshake supplies one.
     *
     * Explicit selection ({@link isSendFeedbackExplicitlySelected}) bypasses the blocklist only.
     *
     * The stateless envelope requires protocol and capability metadata but not `clientInfo`. A
     * request declaring no client name matches no blocked substring and is served the tool by
     * policy.
     */
    private isSendFeedbackServable(view: ServingContext, input: Input): boolean {
        if (!this.telemetryEnabled || view.clientContext == null) return false;
        return isSendFeedbackExplicitlySelected(input) || !isSendFeedbackBlockedForClient(view.clientContext);
    }

    private composePendingToolsForClient(): void {
        if (this.pendingToolsUntilClientKnown.size === 0) return;

        const tools = [...this.pendingToolsUntilClientKnown.values()].flatMap((source) =>
            this.composeToolsForClient(source, this.servingContext),
        );

        this.pendingToolsUntilClientKnown.clear();

        // Load paths already upserted the client-agnostic tools pre-init; re-upserting is
        // idempotent, and this pass adds the client-gated tools (e.g. send-feedback) now that the
        // client is known.
        if (tools.length > 0) this.upsertTools(tools);
    }

    /**
     * Returns an array of tool names.
     */
    public listToolNames(): string[] {
        return Array.from(this.tools.keys());
    }

    /**
     * Returns the list of all internal tool names (e.g., 'call-actor', 'search-actors').
     */
    private listInternalToolNames(): string[] {
        return Array.from(this.tools.values())
            .filter((tool) => tool.type === TOOL_TYPE.INTERNAL)
            .map((tool) => tool.name);
    }

    /**
     * Returns the currently loaded Actor tool full names (e.g., 'apify/rag-web-browser').
     */
    public listActorToolNames(): string[] {
        return Array.from(this.tools.values())
            .filter((tool) => tool.type === TOOL_TYPE.ACTOR || tool.type === TOOL_TYPE.ACTOR_SERVER)
            .map((tool) => tool.actorFullName);
    }

    /**
     * Returns the unique Actor IDs registered as MCP servers.
     */
    private listActorMcpServerToolIds(): string[] {
        const ids = Array.from(this.tools.values())
            .filter((tool: ToolEntry) => tool.type === TOOL_TYPE.ACTOR_MCP)
            .map((tool) => tool.actorId);
        return Array.from(new Set(ids));
    }

    /**
     * Returns the combined internal tool names, Actor full names, and Actor-MCP server Actor IDs
     * currently loaded.
     */
    public listAllToolNames(): string[] {
        return [...this.listInternalToolNames(), ...this.listActorToolNames(), ...this.listActorMcpServerToolIds()];
    }

    /**
     * Buffer-or-compose gate shared by the actor-tools loaders. Mode not resolved yet: queue the
     * source for the initialize flush, upserting the mode-agnostic actor tools immediately. Mode
     * resolved: compose and upsert now; if the client is still unknown, also queue the source so
     * the flush adds the client-gated tools.
     */
    private registerFetchedActorTools(input: Input, actorTools: ToolEntry[]): void {
        const key = toolSourceKey(input);
        const source: ToolSource = { input, actorTools: this.keepFirstActorPerToolName(key, actorTools) };
        this.toolSources.set(key, source);
        if (!this.serverModeResolved) {
            this.pendingToolsUntilClientKnown.set(key, source);
            if (source.actorTools.length > 0) this.upsertTools(source.actorTools);
            return;
        }
        const tools = this.composeToolsForClient(source, this.servingContext);
        if (tools.length > 0) this.upsertTools(tools);
        if (!this.clientKnown) this.pendingToolsUntilClientKnown.set(key, source);
    }

    /**
     * The tools to retain for the source `sourceKey`: `fetchedTools` without those whose name another Actor
     * already has. Decided at load time, because a snapshot reads the sources in map order, and a source
     * reloaded after a failed fetch keeps its early place in the map.
     */
    private keepFirstActorPerToolName(sourceKey: string, fetchedTools: ToolEntry[]): ToolEntry[] {
        const retainedToolsByName = new Map<string, ToolEntry>();
        for (const source of this.toolSources.values()) {
            for (const tool of source.actorTools) retainedToolsByName.set(tool.name, tool);
        }

        const previousTools = this.toolSources.get(sourceKey)?.actorTools ?? [];
        const keptTools: ToolEntry[] = [];
        for (const fetchedTool of fetchedTools) {
            if (upsertTool(retainedToolsByName, fetchedTool)) {
                keptTools.push(fetchedTool);
                continue;
            }
            // The new source replaces the previous one, so carry over the tool that already has this name.
            const previousTool = previousTools.find((tool) => tool.name === fetchedTool.name);
            if (previousTool) keptTools.push(previousTool);
        }
        return keptTools;
    }

    /**
     * Loads missing toolNames from a provided list of tool names.
     * Skips toolNames that are already loaded and loads only the missing ones.
     */
    public async loadToolsByName(toolNames: string[], apifyClient: ApifyClient) {
        const loadedTools = new Set(this.listAllToolNames());
        const missingToolNames = toolNames.filter((toolName) => !loadedTools.has(toolName));
        if (missingToolNames.length === 0) return;

        const restoreInput = toolNamesToInput(missingToolNames);
        const actorTools = await getActors(restoreInput, apifyClient, this.options.clientParam);

        this.registerFetchedActorTools(restoreInput, actorTools);
    }

    /** Load tools from URL params. Used by SSE and HTTP entry points. */
    public async loadToolsFromUrl(url: string, apifyClient: ApifyClient) {
        const input = parseInputParamsFromUrl(url);
        const actorTools = await getActors(input, apifyClient, this.options.clientParam);

        log.debug('Loading tools from query parameters');
        this.registerFetchedActorTools(input, actorTools);
    }

    /**
     * Two-phase: getActors (async, client-agnostic fetch) then the buffer-or-compose gate.
     * Don't move the getActors await into the initialize handler — clients time out waiting for
     * InitializeResult; the queue buffers already-fetched data, not network work. See #721.
     */
    public async loadToolsFromInput(input: Input, apifyClient: ApifyClient): Promise<void> {
        const actorTools = await getActors(input, apifyClient, this.options.clientParam);
        this.registerFetchedActorTools(input, actorTools);
    }

    /**
     * Upsert new tools. Writes the shared tool map directly, bypassing the retained load sources,
     * so a tool added only this way reaches no stateless snapshot. Load through `loadToolsFrom*` /
     * `loadToolsByName` instead to serve a tool on both protocol eras.
     */
    public upsertTools(tools: ToolEntry[]) {
        // Client gating happens earlier, in composeToolsForClient. Do not filter here: this is a
        // low-level commit point reached before the client is known too.
        for (const tool of tools) {
            upsertTool(this.tools, tool);
        }
        return tools;
    }

    /**
     * Token sources in order: `_meta.apifyToken` (from the client, or set by the hosted server on stateful
     * requests that need a token), then the server's own `options.token`. `APIFY_TOKEN` is not a source: only
     * `stdio.ts` reads it, and passes it as `options.token`. Reading it here would let an HTTP request without
     * a token act on that account.
     */
    public resolveApifyToken(meta?: ApifyRequestParams['_meta']): string | undefined {
        return meta?.apifyToken || this.options.token;
    }

    /**
     * API resource reads need a token and carry the session's request-origin tag. The resource service
     * can render widgets without an API client.
     */
    public resolveApifyClient(params: ApifyRequestParams): ApifyClient | undefined {
        return this.createApifyClient(this.resolveApifyToken(params._meta), this.clientContext);
    }

    /** The one place a request-scoped Apify client is constructed, on either protocol era. */
    private createApifyClient(
        token: string | undefined,
        clientContext: McpClientContext | undefined,
    ): ApifyClient | undefined {
        return token ? new ApifyClient({ token, requestOrigin: getRequestOriginForClient(clientContext) }) : undefined;
    }

    /**
     * Widgets servable in `mode`: none outside apps mode, otherwise the disk registry. A successful
     * scan is memoized per facade (a widget file appearing later is not picked up); a failed one is
     * dropped so the next caller retries. Touches no per-connection state, so a per-request caller
     * cannot disturb a concurrent one.
     */
    private async resolveWidgetsForMode(mode: SERVER_MODE): Promise<Map<string, AvailableWidget>> {
        if (mode !== SERVER_MODE.APPS) {
            return new Map();
        }

        // Catch on the shared attempt, not per awaiter: N callers awaiting one rejected scan would
        // otherwise report one root cause N times. Dropping the memo lets the next caller re-run it.
        const resolution = (this.widgetsResolution ??= resolveServableWidgets().catch((error: unknown) => {
            this.widgetsResolution = undefined;
            const errorMessage = error instanceof Error ? error.message : String(error);
            log.softFail(`Failed to resolve widgets: ${errorMessage}`);
            // Continue without widgets
            return new Map<string, AvailableWidget>();
        }));
        return await resolution;
    }

    /**
     * Resolve the instance's own widget map for this connection's mode. The only writer of that
     * field — per-request callers take the map `resolveWidgetsForMode` returns instead.
     */
    private async resolveInstanceWidgets(): Promise<void> {
        this.availableWidgets = await this.resolveWidgetsForMode(this.serverMode);
    }

    async connect(transport: Transport): Promise<void> {
        await this.resolveInstanceWidgets();
        await this.legacyServer.connect(transport);
    }

    async close(): Promise<void> {
        // Transport/server down first, then everything this facade retains: the composed map plus
        // both source maps, each holding every fetched `ToolEntry` with its compiled AJV validator.
        // Close is the release point — a long-lived host churning sessions must not accumulate them
        // — so a stateless snapshot taken after close composes no tools.
        await this.legacyServer.close();
        this.tools.clear();
        this.toolSources.clear();
        this.pendingToolsUntilClientKnown.clear();
    }
}
