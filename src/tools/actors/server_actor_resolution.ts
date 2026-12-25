import type { Task } from 'apify-client';

import type { ActorDefinitionWithInfo, InternalToolArgs } from '../../types.js';
import { ACTOR_TENANCY } from '../../types.js';
import { getActorDefinitionCached } from '../../utils/actor.js';
import { fixActorNameInput } from '../../utils/actor_name_normalization.js';
import type { ToolResponse } from '../../utils/mcp.js';
import { respondUserError } from '../../utils/mcp.js';
import { resolveActorTenancy } from '../actor_tool_naming.js';
import { getTaskByIdOrName } from '../tasks/task_helpers.js';
import { EMPTY_ACTOR_NAME_MESSAGE } from './actor_tools_factory.js';
import { buildActorNotFoundResponse } from './fetch_actor_details.js';

type ServerActorContext = Pick<InternalToolArgs, 'apifyClient' | 'loadedToolNames'>;
type ActorLookupResult = ActorDefinitionWithInfo | { error: ToolResponse };

/** The caller checks whether the Actor exposes the MCP or HTTP interface required by the tool. */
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
async function resolveActorFromTask(taskId: string, { apifyClient }: ServerActorContext): Promise<ActorLookupResult> {
    const task = await getTaskByIdOrName(apifyClient, taskId);
    if (!task) {
        return { error: respondUserError(`Task ${taskId} was not found. An Actor is given in actor, not in taskId.`) };
    }

    const resolvedActor = await getActorDefinitionCached(task.actId, apifyClient, task);
    if (!resolvedActor) return { error: respondUserError(`The Actor of task ${taskId} was not found.`) };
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
    if (resolvedActor.unresolvedStandbyBuild) {
        return {
            error: respondUserError(
                `Task ${taskId} runs Standby build '${resolvedActor.unresolvedStandbyBuild}', ` +
                    `which Actor '${resolvedActor.definition.actorFullName}' does not have.`,
                { actorId: resolvedActor.info.id, detail: 'unresolved Standby build' },
            ),
        };
    }
    return { ...resolvedActor, info: { ...resolvedActor.info, standbyUrl } };
}
