import { z } from 'zod';

import { HELPER_TOOLS } from '../../const.js';
import type { InternalToolArgs, ToolEntry, ToolInputSchema } from '../../types.js';
import { TOOL_TYPE } from '../../types.js';
import { compileSchema } from '../../utils/ajv.js';
import { respondOk, respondUserError } from '../../utils/mcp.js';
import { TERMINAL_RUN_STATUSES } from '../../utils/progress.js';
import {
    buildStats,
    buildStatusSummaryNextStep,
    getRunOutput,
    type RunResponse,
    summarizeRunOutput,
    toIsoString,
} from '../actors/actor_run_response.js';
import { actorRunOutputSchema } from '../structured_output_schemas.js';

const abortRunArgs = z.object({
    runId: z.string().min(1).describe('The ID of the Actor run to abort.'),
    gracefully: z
        .boolean()
        .optional()
        .describe('If true, the Actor run will abort gracefully with a 30-second timeout.'),
});

/**
 * https://docs.apify.com/api/v2/actor-run-abort-post
 */
export const abortActorRun: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.ACTOR_RUNS_ABORT,
    title: 'Abort Actor run',
    description: `Abort an Actor run that is currently starting or running.
For runs with status SUCCEEDED, FAILED, ABORTING, ABORTED, or TIMED-OUT, this call has no effect.
The results will include the updated run details after the abort request.

USAGE:
- Use when you need to stop a run that is taking too long or misconfigured.

USAGE EXAMPLES:
- user_input: Abort run y2h7sK3Wc
- user_input: Gracefully abort run y2h7sK3Wc`,
    inputSchema: z.toJSONSchema(abortRunArgs) as ToolInputSchema,
    outputSchema: actorRunOutputSchema,
    ajvValidate: compileSchema(z.toJSONSchema(abortRunArgs)),
    annotations: {
        title: 'Abort Actor run',
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args, apifyClient: client } = toolArgs;
        const parsed = abortRunArgs.parse(args);
        // An abort returns a finished run unchanged, so an already-ABORTED run would read as a fresh abort;
        // see apify/apify-mcp-server#1560.
        const runBeforeAbort = await client.run(parsed.runId).get();
        if (!runBeforeAbort) {
            return respondUserError(`Run with ID '${parsed.runId}' not found.`);
        }
        const isFinished = TERMINAL_RUN_STATUSES.has(runBeforeAbort.status);
        const run = isFinished
            ? runBeforeAbort
            : await client.run(parsed.runId).abort({ gracefully: parsed.gracefully });

        const dataset = run.defaultDatasetId ? { id: run.defaultDatasetId } : undefined;
        const keyValueStore = run.defaultKeyValueStoreId ? { id: run.defaultKeyValueStoreId } : undefined;
        const { summary: statusSummary, nextStep } = buildStatusSummaryNextStep({
            run,
            dataset,
            keyValueStore,
            datasetMetadataFetched: false,
        });
        // The abort endpoint's response has no `output`. The API builds it on every run read from the
        // build's output schema and the run's storages, which an abort does not change, so the run read
        // before the abort carries the same object.
        const output = getRunOutput(runBeforeAbort);
        const runSummary = `${statusSummary}${summarizeRunOutput(output)}`;
        const summary = isFinished ? `Nothing was aborted: the run had already finished. ${runSummary}` : runSummary;

        const structuredContent: RunResponse = {
            runId: run.id,
            actorId: run.actId,
            status: run.status,
            statusMessage: run.statusMessage ?? undefined,
            startedAt: toIsoString(run.startedAt),
            finishedAt: toIsoString(run.finishedAt),
            stats: buildStats(run),
            storages: {
                ...(dataset && { datasets: { default: dataset } }),
                ...(keyValueStore && { keyValueStores: { default: keyValueStore } }),
            },
            ...(output && { output }),
            summary,
            nextStep,
        };

        return respondOk([JSON.stringify(structuredContent), `${summary}\n${nextStep}`], { structuredContent });
    },
} as const);
