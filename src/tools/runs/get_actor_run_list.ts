import type { RunCollectionListOptions } from 'apify-client';
import { z } from 'zod';

import type { ApifyClient } from '../../apify_client.js';
import { HELPER_TOOLS } from '../../const.js';
import type { InternalToolArgs, ToolEntry } from '../../types.js';
import { TOOL_TYPE } from '../../types.js';
import { buildZodToolInput } from '../../utils/ajv.js';
import { getResourceByIdOrName } from '../../utils/apify_resource_id.js';
import { respondRaw, respondUserError } from '../../utils/mcp.js';
import { catchNotFound } from '../storage/storage_helpers.js';
import { actorRunListOutputSchema } from '../structured_output_schemas.js';

const getUserRunsListArgs = z.object({
    actorId: z
        .string()
        .min(1)
        .optional()
        .describe(
            'Only list runs of this Actor: its ID, its name (resolved against your own Actors), or its full name as username/name or username~name.',
        ),
    taskId: z
        .string()
        .min(1)
        .optional()
        .describe(
            'Only list runs started from this saved Actor task: its ID, its name (resolved against your own tasks), or "username/task-name". Give either actorId or taskId, not both.',
        ),
    offset: z
        .number()
        .describe('Number of array elements that should be skipped at the start. The default value is 0.')
        .default(0),
    // min(1): the API reads limit=0 as "no limit" and returns up to 1,000 items.
    limit: z
        .number()
        .int()
        .min(1)
        .max(10)
        .describe('Maximum number of array elements to return. The default value (as well as the maximum) is 10.')
        .default(10),
    desc: z
        .boolean()
        .describe(
            'If true or 1 then the runs are sorted by the startedAt field in descending order. Default: sorted in ascending order.',
        )
        .default(false),
    status: z
        .enum(['READY', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMING-OUT', 'TIMED-OUT', 'ABORTING', 'ABORTED'])
        .optional()
        .describe('Return only runs with the provided status.'),
});

const { inputSchema, ajvValidate } = buildZodToolInput(getUserRunsListArgs);

/**
 * Lists the runs of the task or the Actor given by ID or name, or else all runs of the user; undefined when
 * no task or Actor matches. The run list endpoints take a task or an Actor as `~name` too, so a name is
 * resolved without a separate read.
 */
async function fetchRunList(
    client: ApifyClient,
    { actorId, taskId }: { actorId?: string; taskId?: string },
    listOptions: RunCollectionListOptions,
) {
    if (taskId) {
        return getResourceByIdOrName(
            taskId,
            async (safeId) => (await catchNotFound(client.task(safeId).runs().list(listOptions))) ?? undefined,
        );
    }
    if (actorId) {
        return getResourceByIdOrName(
            actorId,
            async (safeId) => (await catchNotFound(client.actor(safeId).runs().list(listOptions))) ?? undefined,
        );
    }
    return client.runs().list(listOptions);
}

/**
 * https://docs.apify.com/api/v2/actor-runs-get (all runs of the user)
 * https://docs.apify.com/api/v2/act-runs-get (runs of one Actor, when `actorId` is given)
 * https://docs.apify.com/api/v2/actor-task-runs-get (runs of one task, when `taskId` is given)
 */
export const getActorRunList: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.ACTOR_RUN_LIST_GET,
    title: 'Get user runs list',
    description: `List Actor runs for the authenticated user with optional filtering and sorting.
The results will include run details (including defaultDatasetId and defaultKeyValueStoreId) and can be filtered by Actor and by status.
Pass actorId to list only the runs of one Actor, for example to find its latest run.
Pass taskId instead to list only the runs started from one saved Actor task.
Valid statuses: READY (not allocated), RUNNING (executing), SUCCEEDED (finished), FAILED (failed), TIMING-OUT, TIMED-OUT, ABORTING, ABORTED.

USAGE:
- Use when you need to browse or filter recent Actor runs.

USAGE EXAMPLES:
- user_input: List my last 10 runs (newest first)
- user_input: Show only SUCCEEDED runs
- user_input: Show the latest run of apify/web-scraper
- user_input: Did my task my-example-task succeed last time?`,
    inputSchema,
    ajvValidate,
    outputSchema: actorRunListOutputSchema,
    annotations: {
        title: 'Get user runs list',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args, apifyClient } = toolArgs;
        const parsed = getUserRunsListArgs.parse(args);
        if (parsed.actorId && parsed.taskId) {
            return respondUserError('Give either actorId or taskId, not both.');
        }
        const runs = await fetchRunList(apifyClient, parsed, {
            limit: parsed.limit,
            offset: parsed.offset,
            desc: parsed.desc,
            status: parsed.status,
        });
        if (!runs && parsed.taskId) {
            return respondUserError(
                `Task '${parsed.taskId}' not found. The taskId argument takes an ID, a name (resolved against your own tasks), or a full name as username/name.`,
            );
        }
        if (!runs) {
            return respondUserError(
                `Actor '${parsed.actorId}' not found. The actorId argument takes an ID, a name (resolved against your own Actors), or a full name as username/name.`,
            );
        }
        return respondRaw({
            content: [{ type: 'text', text: JSON.stringify(runs) }],
            structuredContent: runs as unknown as Record<string, unknown>,
        });
    },
} as const);
