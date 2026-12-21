import type { Task } from 'apify-client';

import type { ApifyClient } from '../apify_client.js';
import { getActorMCPServerPath } from '../mcp/actors.js';
import { actorDefinitionCache } from '../state.js';
import { getActorToolModeFromInterfaces, resolveActorInterfaces } from '../tools/actor_tool_naming.js';
import { getActorDefinition } from '../tools/actors/actor_definition.js';
import type { ActorDefinitionWithInfo, ActorToolResolutionResult } from '../types.js';

/**
 * Returns the Actor and its definition. A task without a build override can reuse
 * a cached Actor. Task lookups never write to the Actor cache.
 *
 * `actorDefinitionCache` is process-wide and a hit skips the platform's access check, so only a public
 * Actor's definition goes into it. A private Actor is fetched under the caller's own token every time.
 *
 * Returns `null` if the Actor does not exist (404 / 400 from the platform).
 * Other API errors propagate to the caller.
 */
export async function getActorDefinitionCached(
    actorIdOrName: string,
    apifyClient: ApifyClient,
    task?: Pick<Task, 'actorStandby'>,
): Promise<ActorDefinitionWithInfo | null> {
    // The platform resolves `~name` to the caller's own Actor (apify-client sends `/name` as `~name`), so one
    // string names a different Actor per token and must not be a key in the process-wide cache.
    const isCallerRelativeName = /^[~/]/.test(actorIdOrName);
    const canReadCache = !isCallerRelativeName && !task?.actorStandby?.build;
    const cachedActor = canReadCache ? actorDefinitionCache.get(actorIdOrName) : undefined;
    if (cachedActor) return cachedActor;
    // Task lookups can omit the default build's input schema and README, so never cache them as Actor definitions.
    if (task) return await getActorDefinition(actorIdOrName, apifyClient, { task });

    const fetchedActor = await getActorDefinition(actorIdOrName, apifyClient);
    // Without a token, a Standby build named by an untagged build number can't be resolved (listing builds needs
    // auth), so the definition comes back with no server interface. Caching it would hide the interface from later
    // callers with a token. The definition can't tell that apart from a Standby Actor that declares no interface,
    // so neither is cached for anonymous reads; they re-fetch every time (#1642).
    const isUnresolvedAnonymousServer =
        !apifyClient.token &&
        fetchedActor?.info.actorStandby?.isEnabled === true &&
        !fetchedActor.definition.webServerMcpPath &&
        !fetchedActor.definition.hasWebServerSchema;
    if (fetchedActor?.info.isPublic && !isUnresolvedAnonymousServer && !isCallerRelativeName) {
        actorDefinitionCache.set(actorIdOrName, fetchedActor);
    }
    return fetchedActor;
}

/**
 * Resolve how `call-actor` reaches an Actor at call time, by name: its interface set and the `call-actor` route
 * derived from it. The only place outside the tool-loading factory that resolves them (`resolveActorInterfaces`), so
 * `call-actor` routing and tool loading share one interface rule.
 *
 * Returns `null` when there is no definition to classify (unknown Actor). It does not resolve the MCP server URL,
 * so a bad `webServerMcpPath` fails only the MCP call that needs it (`runOnActorMcpServer`).
 */
export async function getActorToolResolutionCached(
    actorIdOrName: string,
    apifyClient: ApifyClient,
): Promise<ActorToolResolutionResult | null> {
    const cached = await getActorDefinitionCached(actorIdOrName, apifyClient);
    if (!cached) return null;

    const interfaces = resolveActorInterfaces({
        definition: cached.definition,
        actor: cached.info,
        webServerMcpPath: getActorMCPServerPath(cached.definition),
    });
    return {
        toolMode: getActorToolModeFromInterfaces(interfaces),
        actorFullName: cached.definition.actorFullName,
        interfaces,
    };
}
