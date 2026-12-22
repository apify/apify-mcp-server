import type { ActorDefinitionWithInfo, InternalToolArgs } from '../../types.js';
import { getActorDefinitionCached } from '../../utils/actor.js';
import { fixActorNameInput } from '../../utils/actor_name_normalization.js';
import type { ToolResponse } from '../../utils/mcp.js';
import { respondUserError } from '../../utils/mcp.js';
import { EMPTY_ACTOR_NAME_MESSAGE } from './actor_tools_factory.js';
import { buildActorNotFoundResponse } from './fetch_actor_details.js';

type ServerActorContext = Pick<InternalToolArgs, 'apifyClient' | 'loadedToolNames'>;
type ActorLookupResult = ActorDefinitionWithInfo | { error: ToolResponse };

/** The caller checks whether the Actor exposes the MCP or HTTP interface required by the tool. */
export async function resolveActorForServerTool(
    context: ServerActorContext,
    { actor }: { actor: string },
): Promise<ActorLookupResult> {
    const actorName = fixActorNameInput(actor);
    if (!actorName) return { error: respondUserError(EMPTY_ACTOR_NAME_MESSAGE) };

    const resolvedActor = await getActorDefinitionCached(actorName, context.apifyClient);
    if (resolvedActor) return resolvedActor;

    return { error: buildActorNotFoundResponse(actorName, context.loadedToolNames) };
}
