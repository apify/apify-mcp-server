import { z } from 'zod';

import { HELPER_TOOLS } from '../../const.js';
import type { InternalToolArgs, ToolDescriptionContext, ToolEntry } from '../../types.js';
import { ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import { buildZodToolInput } from '../../utils/ajv.js';
import { respondOk, respondUserError } from '../../utils/mcp.js';
import { actorTaskDeleteOutputSchema } from '../structured_output_schemas.js';
import { getTaskByIdOrName } from './task_helpers.js';

const deleteActorTaskArgs = z.object({
    taskId: z
        .string()
        .min(1)
        .describe(
            'The task to delete: its ID, its name (resolved against your own tasks), or "username/task-name" for a task owned by someone else.',
        ),
});

/**
 * The schedule and run effects were probed against the API: the platform removes the task's action
 * from every schedule that runs it, and keeps a schedule left with no actions, still enabled.
 */
function buildDescription({ hasTool }: ToolDescriptionContext): string {
    return `Delete a saved Actor task permanently. Its past runs and their results are kept.
Schedules that run the task lose that action and are otherwise unchanged, even when it was their only action.
To change a task's input or run options, update the task instead${
        hasTool(HELPER_TOOLS.ACTOR_TASK_UPDATE) ? ` with ${HELPER_TOOLS.ACTOR_TASK_UPDATE}` : ''
    }.

USAGE:
- Use only when the user explicitly wants the task removed.

USAGE EXAMPLES:
- user_input: Delete my task my-example-task
- user_input: Remove task E2jjCZBezvAZnX8Rb`;
}

const { inputSchema, ajvValidate } = buildZodToolInput(deleteActorTaskArgs);

/**
 * https://docs.apify.com/api/v2/actor-task-delete
 */
export const deleteActorTask: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.ACTOR_TASK_DELETE,
    title: 'Delete Actor task',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema,
    ajvValidate,
    outputSchema: actorTaskDeleteOutputSchema,
    annotations: {
        title: 'Delete Actor task',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args, apifyClient: client } = toolArgs;
        const parsed = deleteActorTaskArgs.parse(args);
        // The client swallows a 404 on delete, so read first to report a missing task and to name
        // the one that was removed.
        const task = await getTaskByIdOrName(client, parsed.taskId);
        if (!task) {
            return respondUserError(`Task ${parsed.taskId} was not found.`);
        }
        await client.task(task.id).delete();

        const result = { taskId: task.id, name: task.name, deleted: true };
        const summary = `Deleted task "${task.name}" (ID: ${task.id}).`;
        return respondOk([JSON.stringify(result), summary], { structuredContent: result });
    },
} as const);
