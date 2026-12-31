import type { ActorRun } from 'apify-client';
import { z } from 'zod';

import log from '@apify/log';

import { FAILURE_CATEGORY, HELPER_TOOLS } from '../../const.js';
import type { InternalToolArgs, ToolDescriptionContext, ToolEntry } from '../../types.js';
import { ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import { buildZodToolInput } from '../../utils/ajv.js';
import { isBuildNotFoundError, isMemoryQuotaError } from '../../utils/apify_errors.js';
import { getConsoleLinkContext } from '../../utils/console_link.js';
import { respondAborted, respondUserError } from '../../utils/mcp.js';
import { abortRunOnSignal, buildStartRunResponse, fetchActorRunData } from '../actors/actor_run_response.js';
import {
    buildCallActorErrorResponse,
    callActorArgs,
    callOptionsSchema,
    redactCallActorArgs,
} from '../actors/call_actor.js';
import { buildGetActorRunResponse } from '../runs/get_actor_run.js';
import { actorCallOutputSchema, anyJsonObjectSchema } from '../structured_output_schemas.js';
import { getTaskByIdOrName } from './task_helpers.js';

const callActorTaskArgs = z.object({
    taskId: z
        .string()
        .min(1)
        .describe(
            'The task to run: its ID, its name (resolved against your own tasks), or "username/task-name" for a task owned by someone else.',
        ),
    input: anyJsonObjectSchema
        .optional()
        .describe(
            "Input fields to override for this run. Only the fields given are replaced; the rest keep the task's saved values. Omit to run with the saved input.",
        ),
    waitSecs: callActorArgs.shape.waitSecs,
    callOptions: callOptionsSchema
        .optional()
        .describe(
            "Optional run config overriding the task's saved run options: memory (MB), timeout (s), build, maxItems (pay-per-result cap), maxTotalChargeUsd (pay-per-event cap).",
        ),
});

function buildDescription({ hasTool }: ToolDescriptionContext): string {
    return `Run an Actor with the preset input and run options of a saved Actor task.
Fields given in \`input\` or \`callOptions\` override only those fields for this run; the task itself is not changed.
Waits up to waitSecs (default 30s) for completion; returns run status, storage IDs and any output links, never the output rows.
${hasTool(HELPER_TOOLS.DATASET_GET_ITEMS) ? `Use ${HELPER_TOOLS.DATASET_GET_ITEMS} with the datasetId to fetch results.\n` : ''}
USAGE:
- Use when the user wants to run a saved task.
- Use \`waitSecs: 0\` to start the run and return immediately for long-running tasks.

USAGE EXAMPLES:
- user_input: Run my task my-example-task
- user_input: Run task E2jjCZBezvAZnX8Rb with maxResults set to 10`;
}

const { inputSchema, ajvValidate } = buildZodToolInput(callActorTaskArgs);

/**
 * https://docs.apify.com/api/v2/actor-task-runs-post
 */
export const callActorTask: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.ACTOR_TASK_CALL,
    title: 'Call Actor task',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema,
    ajvValidate,
    outputSchema: actorCallOutputSchema,
    redactArgs: (args: Record<string, unknown>) => redactCallActorArgs(args, Object.keys(callActorTaskArgs.shape)),
    annotations: {
        title: 'Call Actor task',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
    },
    execution: {
        taskSupport: 'optional',
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args, apifyClient: client, signal: abortSignal } = toolArgs;
        const parsed = callActorTaskArgs.parse(args);
        // Task mode waits until terminal, as in call-actor.
        const waitSecs = toolArgs.taskMode ? undefined : parsed.waitSecs;

        const task = await getTaskByIdOrName(client, parsed.taskId);
        if (!task) {
            return respondUserError(`Task ${parsed.taskId} was not found.`);
        }

        if (abortSignal?.aborted) return respondAborted();

        let actorRun: ActorRun;
        try {
            actorRun = await client.task(task.id).start(parsed.input, parsed.callOptions);
        } catch (error) {
            // The API rejects a missing build tag/number with HTTP 403, which the shared handler
            // would turn into a private-resource/token-access hint and classify as AUTH.
            if (isBuildNotFoundError(error)) {
                const hint = parsed.callOptions?.build
                    ? "Check `callOptions.build`, or omit it to use the task's configured build."
                    : "The task's saved build setting may reference a build tag or number that does not exist.";
                return respondUserError(`Failed to start Actor task '${parsed.taskId}': ${error.message}\n${hint}`, {
                    category: FAILURE_CATEGORY.INVALID_INPUT,
                    httpStatus: error.statusCode,
                    detail: error.message,
                    actorId: task.actId,
                });
            }
            // The memory limit comes back as a 402, which the shared handler reads as a payment error
            // and drops call-actor's callOptions.memory hint. Other start errors read fine there.
            if (!isMemoryQuotaError(error)) throw error;
            return buildCallActorErrorResponse({
                actorName: task.actId,
                error,
                actorId: task.actId,
                mcpSessionId: toolArgs.mcpSessionId,
                loadedToolNames: toolArgs.loadedToolNames,
            });
        }
        log.debug('Started Actor task run', {
            taskId: task.id,
            runId: actorRun.id,
            mcpSessionId: toolArgs.mcpSessionId,
            waitSecs,
        });

        // Abort can arrive while start() was in flight — abort the newly created run.
        if (abortSignal?.aborted) {
            await abortRunOnSignal(actorRun.id, client);
            return respondAborted();
        }

        const linkContext = await getConsoleLinkContext(toolArgs.apifyToken, client);

        // The task carries only the Actor ID; the wait path below looks up the Actor's full name.
        if (waitSecs === 0) {
            const response = buildStartRunResponse({ actorName: task.actId, actorRun, linkContext });
            return { ...response, toolTelemetry: { actorId: task.actId } };
        }

        const fetchResult = await fetchActorRunData({
            runId: actorRun.id,
            waitSecs,
            client,
            progressTracker: toolArgs.progressTracker,
            abortSignal,
            mcpSessionId: toolArgs.mcpSessionId,
            onAbort: abortRunOnSignal,
        });

        if ('aborted' in fetchResult) return respondAborted();
        if ('error' in fetchResult) return fetchResult.error;

        return {
            ...buildGetActorRunResponse({ ...fetchResult.result, linkContext }),
            toolTelemetry: { actorId: task.actId },
        };
    },
} as const);
