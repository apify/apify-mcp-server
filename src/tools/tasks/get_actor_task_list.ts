import type { TaskList } from 'apify-client';
import dedent from 'dedent';
import { z } from 'zod';

import { HELPER_TOOLS } from '../../const.js';
import type { InternalToolArgs, ToolDescriptionContext, ToolEntry } from '../../types.js';
import { ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import { buildZodToolInput } from '../../utils/ajv.js';
import { respondOk } from '../../utils/mcp.js';
import { toIsoString } from '../actors/actor_run_response.js';
import { actorTaskListOutputSchema } from '../structured_output_schemas.js';

const getActorTaskListArgs = z.object({
    offset: z
        .number()
        .int()
        .min(0)
        .describe('Number of tasks to skip at the start of the list. Default is 0.')
        .default(0),
    // min(1): the API reads limit=0 as "no limit" and returns up to 1,000 tasks.
    limit: z
        .number()
        .int()
        .min(1)
        .max(20)
        .describe('Maximum number of tasks to return. Default is 10. Maximum is 20.')
        .default(10),
    desc: z
        .boolean()
        .describe('If true, the tasks are sorted by createdAt, newest first. Default is false (oldest first).')
        .default(false),
});

/**
 * An item of `GET /v2/actor-tasks`. The API returns the name and owner of the task's Actor, which
 * apify-client's `TaskList` does not declare. Its `isPublic` is derived from the publication state.
 */
type TaskListApiItem = TaskList & {
    actName?: string | null;
    actUsername?: string | null;
};

function buildDescription({ hasTool }: ToolDescriptionContext): string {
    return dedent`
        List the saved Actor tasks of the authenticated account.
        Returns summaries only (taskId, name, title, the Actor it runs, dates, and whether the task is published), never the stored input${hasTool(HELPER_TOOLS.ACTOR_TASK_GET) ? ` — use ${HELPER_TOOLS.ACTOR_TASK_GET} with a task's name for its input and run options` : ''}.
        Sorted by createdAt (oldest first by default); use limit (max 20), offset, and desc to paginate and sort.

        USAGE:
        - Use when you need to know which tasks the account has, for example to find a task the user describes but does not name.

        USAGE EXAMPLES:
        - user_input: Which tasks do I have?
        - user_input: Which of my tasks are published?
        - user_input: Show my newest tasks`;
}

const { inputSchema, ajvValidate } = buildZodToolInput(getActorTaskListArgs);

/**
 * https://docs.apify.com/api/v2/actor-tasks-get
 */
export const getActorTaskList: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.ACTOR_TASK_LIST_GET,
    title: 'Get Actor task list',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema,
    ajvValidate,
    outputSchema: actorTaskListOutputSchema,
    annotations: {
        title: 'Get Actor task list',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args, apifyClient: client } = toolArgs;
        const parsed = getActorTaskListArgs.parse(args);
        const list = await client.tasks().list({
            offset: parsed.offset,
            limit: parsed.limit,
            desc: parsed.desc,
        });
        const items = (list.items as TaskListApiItem[]).map((task) => ({
            taskId: task.id,
            name: task.name,
            title: task.title ?? null,
            actorId: task.actId,
            actorName: task.actUsername && task.actName ? `${task.actUsername}/${task.actName}` : null,
            createdAt: toIsoString(task.createdAt) ?? null,
            modifiedAt: toIsoString(task.modifiedAt) ?? null,
            isPublished: task.isPublic === true,
        }));
        const noun = list.total === 1 ? 'task' : 'tasks';
        const summary = `Your account has ${list.total} ${noun}; showing ${items.length} from offset ${list.offset}.`;
        // Names no tool: the task tools' result text never does (see `task tool summaries` in the unit tests).
        const nextStep =
            list.offset + items.length < list.total
                ? `Call this tool again with offset=${list.offset + items.length} to fetch the next page.`
                : 'No more pages.';
        const structuredContent = {
            total: list.total,
            count: items.length,
            offset: list.offset,
            limit: list.limit,
            desc: list.desc,
            items,
            summary,
            nextStep,
        };
        return respondOk([JSON.stringify(structuredContent), `${summary}\n${nextStep}`], { structuredContent });
    },
} as const);
