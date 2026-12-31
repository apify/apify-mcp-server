import { createHash } from 'node:crypto';

import log from '@apify/log';

import { APIFY_MCP_URL, HELPER_TOOLS } from '../const.js';
import { MAX_TOOL_NAME_LENGTH, TOOL_NAME_HASH_LENGTH } from '../mcp/const.js';
import type {
    Actor,
    ActorDefinitionPruned,
    ActorInfo,
    ActorInterfaces,
    ActorTenancy,
    ToolDescriptionContext,
} from '../types.js';
import { ACTOR_TENANCY, ACTOR_TOOL_MODE } from '../types.js';

/**
 * The single rule for which interfaces an Actor has. Two routes are derived from it: the Actor's own tool
 * (`resolveActorToolMode`, read by tool loading) and `call-actor` (`getActorToolModeFromInterfaces`, read through
 * `getActorToolResolutionCached`). The three interfaces are independent of each other. The own tool takes the server
 * interface first, then the MCP server, then the input interface; `call-actor` takes the input interface first, then
 * the MCP server, and never the server interface, so it still starts runs of such an Actor.
 *
 * | server | MCP path | input schema | HTTP schema | `input` | `mcp` | `server` | own tool                   | `call-actor`               |
 * |--------|----------|--------------|-------------|---------|-------|----------|----------------------------|----------------------------|
 * | off    | any      | any          | any         | true    | false | false    | `RUN`                      | `RUN`                      |
 * | on     | present  | non-empty    | yes         | true    | true  | true     | `SERVER`                   | `RUN`                      |
 * | on     | present  | non-empty    | no          | true    | true  | false    | `MCP`                      | `RUN`                      |
 * | on     | present  | empty        | yes         | false   | true  | true     | `SERVER`                   | `MCP`                      |
 * | on     | present  | empty        | no          | false   | true  | false    | `MCP`                      | `MCP`                      |
 * | on     | absent   | non-empty    | yes         | true    | false | true     | `SERVER`                   | `RUN`                      |
 * | on     | absent   | non-empty    | no          | true    | false | false    | `RUN`                      | `RUN`                      |
 * | on     | absent   | empty        | yes         | false   | false | true     | `SERVER`                   | `SERVER_ACTOR_WITHOUT_MCP` |
 * | on     | absent   | empty        | no          | false   | false | false    | `SERVER_ACTOR_WITHOUT_MCP` | `SERVER_ACTOR_WITHOUT_MCP` |
 *
 * "server" is the Actor's `actorStandby.isEnabled` (the API field is named standby). "MCP path" is
 * `webServerMcpPath`. "HTTP schema" is `definition.hasWebServerSchema`.
 * The input schema counts as empty when the definition has no `input`, `input.properties` is missing,
 * or `input.properties` has zero keys. Nothing else counts — a non-empty `required` with no properties
 * still reads as empty.
 */
export function resolveActorInterfaces({
    actor,
    definition,
    webServerMcpPath,
}: {
    actor: Pick<Actor, 'actorStandby'>;
    definition: Pick<ActorDefinitionPruned, 'input' | 'hasWebServerSchema'>;
    webServerMcpPath: string | null;
}): ActorInterfaces {
    if (actor.actorStandby?.isEnabled !== true) return { input: true, mcp: false, server: false };

    const hasInputProperties = Object.keys(definition.input?.properties ?? {}).length > 0;
    return { input: hasInputProperties, mcp: Boolean(webServerMcpPath), server: definition.hasWebServerSchema };
}

/** The `mcp` column of the table on {@link resolveActorInterfaces}, for callers without a pruned definition. */
export function hasMcpInterface(
    actor: Pick<Actor, 'actorStandby'>,
    webServerMcpPath: string | null | undefined,
): boolean {
    return actor.actorStandby?.isEnabled === true && Boolean(webServerMcpPath);
}

/** The own-tool column of the table on {@link resolveActorInterfaces}. */
export function resolveActorToolMode(actorInfo: ActorInfo): ACTOR_TOOL_MODE {
    const { server, mcp, input } = resolveActorInterfaces(actorInfo);
    if (server) return ACTOR_TOOL_MODE.SERVER;
    if (mcp) return ACTOR_TOOL_MODE.MCP;
    if (input) return ACTOR_TOOL_MODE.RUN;
    return ACTOR_TOOL_MODE.SERVER_ACTOR_WITHOUT_MCP;
}

/** The `call-actor` column of the table on {@link resolveActorInterfaces}: a run, else MCP tools, else none. */
export function getActorToolModeFromInterfaces({
    input,
    mcp,
}: ActorInterfaces): Exclude<ACTOR_TOOL_MODE, typeof ACTOR_TOOL_MODE.SERVER> {
    if (input) return ACTOR_TOOL_MODE.RUN;
    if (mcp) return ACTOR_TOOL_MODE.MCP;
    return ACTOR_TOOL_MODE.SERVER_ACTOR_WITHOUT_MCP;
}

/**
 * The tool a session calls a Server Actor's HTTP API with: the Actor's own tool when loaded (its description says to
 * prefer it), else `send-server-actor-request` when loaded, else none.
 */
export function findServerTool(actorFullName: string, loadedToolNames: readonly string[]): string | undefined {
    const ownTool = actorNameToToolName(actorFullName);
    if (loadedToolNames.includes(ownTool)) return ownTool;
    if (loadedToolNames.includes(HELPER_TOOLS.ACTOR_SERVER_REQUEST)) return HELPER_TOOLS.ACTOR_SERVER_REQUEST;
    return undefined;
}

/** Multi-tenant when the Actor's standby configuration says so; single-tenant otherwise, the platform default. */
export function resolveActorTenancy(actor: Pick<Actor, 'actorStandby'>): ActorTenancy {
    return actor.actorStandby?.tenancy === 'MULTI_TENANT' ? ACTOR_TENANCY.MULTI_TENANT : ACTOR_TENANCY.SINGLE_TENANT;
}

/** Splits an Actor full name; a missing slash yields a null username. */
export function parseActorFullName(actorFullName: string): { escapedUsername: string | null; actorName: string } {
    const slashIndex = actorFullName.indexOf('/');
    if (slashIndex === -1) {
        log.warning(`Actor name "${actorFullName}" does not contain a slash — expected format "username/actor-name"`);
        return { escapedUsername: null, actorName: actorFullName };
    }

    return {
        escapedUsername: actorFullName.slice(0, slashIndex).replace(/\./g, '-dot-'),
        actorName: actorFullName.slice(slashIndex + 1),
    };
}

/** The hash of `hashSource` keeps two names apart that are cut or escaped alike. */
export function buildCappedName(name: string, hashSource: string): string {
    const hash = createHash('sha256').update(hashSource).digest('hex').slice(0, TOOL_NAME_HASH_LENGTH);
    return `${name.slice(0, MAX_TOOL_NAME_LENGTH - TOOL_NAME_HASH_LENGTH - 1)}-${hash}`;
}

export function actorNameToToolName(actorFullName: string): string {
    const normalizedActorFullName = actorFullName.replace(/^([^~]+)~/, '$1/');
    const { escapedUsername, actorName } = parseActorFullName(normalizedActorFullName);
    const fullName = escapedUsername === null ? actorName : `${escapedUsername}--${actorName}`;
    return fullName.length <= MAX_TOOL_NAME_LENGTH ? fullName : buildCappedName(fullName, normalizedActorFullName);
}

/**
 * Converts a legacy tool name (apify-slash-rag-web-browser) to the current format (apify--rag-web-browser).
 * Returns null if the name doesn't match the legacy pattern.
 */
export function legacyToolNameToNew(name: string): string | null {
    if (!name.includes('-slash-')) return null;
    return name.replace('-slash-', '--');
}

export function getToolSchemaID(actorName: string): string {
    return `https://apify.com/mcp/${actorNameToToolName(actorName)}/schema.json`;
}

/**
 * `?client=claude` is the Claude connector URL.
 * Matches any tag containing `claude` (e.g. `apify-web-hero-claude`), except `claude-code`, which has no connector.
 */
export function isClaudeClient(clientParam?: string): boolean {
    return !!clientParam?.includes('claude') && !clientParam.includes('claude-code');
}

/** The ChatGPT listing uses `openai` in its existing URL. */
export function isChatGptClient(clientParam?: string): boolean {
    return clientParam === 'openai' || clientParam === 'chatgpt';
}

/** How to get an Actor this session cannot run. Tool results use the neutral wording; descriptions and instructions see `clientParam`. */
export function getOwnServerRemedy(clientParam?: string): string {
    let target = 'your agent';
    if (isClaudeClient(clientParam)) target = 'Claude as a custom connector';
    if (isChatGptClient(clientParam)) target = 'ChatGPT as a custom MCP server';
    return `create your own Apify MCP server configuration at ${APIFY_MCP_URL} and add it to ${target}.`;
}

/** In the `search-actors` description when the session has no run path, and under search results when the session cannot run some of the Actors listed. */
export function getActorCallabilityCaveat(clientParam?: string): string {
    return `This session can run only Actors already exposed as dedicated tools. Other Actors found
here are informational and cannot be run in this configuration. To use one, ${getOwnServerRemedy(clientParam)}`;
}

/** Whether the session holds a tool that can run an arbitrary Actor. */
export function canRunAnyActor(hasTool: ToolDescriptionContext['hasTool']): boolean {
    return (
        hasTool(HELPER_TOOLS.ACTOR_CALL) || hasTool(HELPER_TOOLS.ACTOR_CALL_WIDGET) || hasTool(HELPER_TOOLS.API_WRITE)
    );
}

/** After an Actor's tip when the session cannot run the Actor the tip recommends. */
export const ACTOR_TIP_CAVEAT = `This session cannot run the Actor this tip recommends. To use it, ${getOwnServerRemedy()}`;

/** Whether this session can run this Actor (a tool that runs any Actor, or the Actor's own tool, loaded); soft check for a guidance hint, not a hard gate. */
export function canRunActor(
    actorId: string,
    loadedToolNames: readonly string[],
    loadedActorIds: ReadonlySet<string>,
): boolean {
    return canRunAnyActor((name) => loadedToolNames.includes(name)) || loadedActorIds.has(actorId);
}
