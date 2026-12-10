import dedent from 'dedent';
import { z } from 'zod';

import { APIFY_RUN_ID_LENGTH, HELPER_TOOLS } from '../../const.js';
import { buildActorRunWidgetMeta } from '../../resources/widgets.js';
import type { ConsoleLinkContext, HelperTool, InternalToolArgs, ToolEntry, ToolInputSchema } from '../../types.js';
import { TOOL_TYPE } from '../../types.js';
import { compileSchema, fixZodSchemaRequired } from '../../utils/ajv.js';
import { getConsoleLinkContext } from '../../utils/console_link.js';
import { logHttpError } from '../../utils/logging.js';
import { buildUsageMeta, respondAborted, respondOk, respondUserError, type ToolResponse } from '../../utils/mcp.js';
import { ACTOR_TIP_CAVEAT, canRunActor } from '../actor_tool_naming.js';
import {
    applyConsoleLinks,
    type FetchActorRunResult,
    fetchActorRunData,
    WAIT_SECS_MAX,
    WIDGET_NO_POLL_NEXT_STEP,
} from '../actors/actor_run_response.js';
import { actorRunOutputSchema } from '../structured_output_schemas.js';

/** Default `waitSecs` for `get-actor-run`. Intentionally non-zero so polling callers wait briefly by default. */
export const WAIT_SECS_DEFAULT = 30;

/**
 * Zod schema for `get-actor-run` arguments — shared between default and widget variants.
 */
export const getActorRunArgs = z.object({
    runId: z.string().min(1).max(APIFY_RUN_ID_LENGTH).describe('The ID of the Actor run.'),
    waitSecs: z.number().int().min(0).max(WAIT_SECS_MAX).optional().default(WAIT_SECS_DEFAULT).describe(dedent`
            Maximum seconds to wait for the run to reach a terminal state (SUCCEEDED, FAILED, ABORTED, TIMED-OUT).
            0 returns immediately with the current status. Cap: ${WAIT_SECS_MAX}. Default: ${WAIT_SECS_DEFAULT}.
        `),
});

const GET_ACTOR_RUN_DESCRIPTION = `Get detailed information about a specific Actor run.

Returns run result: status, storages (datasets/keyValueStores alias map), output (links to results, when the Actor defines outputs), stats, summary, nextStep.
- summary describes the past (e.g. "SUCCEEDED in 22s. 47 items; 3 fields available.").
- nextStep prescribes one primary follow-up action with identifiers interpolated (e.g. "Use get-dataset-items with datasetId=...").
- waitSecs (0–${WAIT_SECS_MAX}, default ${WAIT_SECS_DEFAULT}) waits up to that many seconds for terminal status before returning.

USAGE:
- Use to check the status of a run started by any Actor-running tool.
- Pass waitSecs > 0 to block until terminal (or until the cap elapses).

USAGE EXAMPLES:
- user_input: Show details of run y2h7sK3Wc
- user_input: Wait for run y2h7sK3Wc to finish`;

// -----------------------------------------------------------------------------
// Response builders
// -----------------------------------------------------------------------------

export function buildGetActorRunError(runId: string, error: unknown): ToolResponse {
    const errMsg = error instanceof Error ? error.message : String(error);
    return respondUserError(dedent`
        Failed to get Actor run '${runId}': ${errMsg}.
        Please verify the run ID and ensure that the run exists.
    `);
}

/**
 * Build the success response. `content[0]` is the JSON-stringified `structuredContent`
 * mirror (per MCP spec); `content[1]` carries an LLM-readable narrative of `summary` + `nextStep`.
 * When `canRunTipActor` returns false for the tip's recommended Actor, `tip.caveat` says the session cannot run it; it is also printed after the tip.
 */
export function buildGetActorRunResponse(
    params: FetchActorRunResult & {
        linkContext?: ConsoleLinkContext;
        canRunTipActor?: (recommendedActorId: string) => boolean;
    },
): ToolResponse {
    const { run, structuredContent, linkContext, canRunTipActor = () => true } = params;
    if (structuredContent.tip && !canRunTipActor(structuredContent.tip.recommendedActorId ?? '')) {
        structuredContent.tip = { ...structuredContent.tip, caveat: ACTOR_TIP_CAVEAT };
    }
    const { tip } = structuredContent;

    // Mints the `apifyConsoleUrl` fields onto structuredContent and returns the narrative suffix in one pass.
    const consoleLinks = applyConsoleLinks(structuredContent, linkContext);
    const tipCaveat = tip?.caveat ? `\n${tip.caveat}` : '';
    const tipText = tip ? `\nTip from Actor:\n\`\`\`\n${tip.message}\n\`\`\`${tipCaveat}` : '';
    return respondOk(
        [
            JSON.stringify(structuredContent),
            `${structuredContent.summary}\n${structuredContent.nextStep}${consoleLinks}${tipText}`,
        ],
        { structuredContent, meta: buildUsageMeta(run) },
    );
}

/**
 * Build the widget success response. `content[1]` carries a short pointer instead of the
 * summary/nextStep narrative. Used only by `*-widget` tools; does not apply console links.
 */
export function buildGetActorRunWidgetResponse(params: FetchActorRunResult): ToolResponse {
    const { run, structuredContent } = params;

    // Override nextStep so the model reading structuredContent (content[0]) also sees no-poll guidance.
    const widgetContent = { ...structuredContent, nextStep: WIDGET_NO_POLL_NEXT_STEP };
    return respondOk(
        [
            JSON.stringify(widgetContent),
            `Actor run ${structuredContent.runId} status: ${structuredContent.status}. A run widget has been rendered.`,
        ],
        {
            structuredContent: widgetContent,
            meta: {
                ...buildActorRunWidgetMeta(structuredContent.actorName ?? structuredContent.runId),
                'openai/toolInvocation/invoking': 'Checking Actor run...',
                'openai/toolInvocation/invoked': 'Actor run status loaded',
                ...(buildUsageMeta(run) ?? {}),
            },
        },
    );
}

/**
 * Default mode `get-actor-run` — returns without any widget metadata.
 */
export const getActorRun: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.ACTOR_RUNS_GET,
    title: 'Get Actor run',
    description: GET_ACTOR_RUN_DESCRIPTION,
    // `fixZodSchemaRequired` strips fields with a real `default` from `required` so MCP clients
    // that read `tools/list` see `waitSecs` as optional (matching its runtime behavior).
    inputSchema: fixZodSchemaRequired(z.toJSONSchema(getActorRunArgs)) as ToolInputSchema,
    outputSchema: actorRunOutputSchema,
    ajvValidate: compileSchema(z.toJSONSchema(getActorRunArgs)),
    annotations: {
        title: 'Get Actor run',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const {
            args,
            apifyClient: client,
            apifyToken,
            progressTracker,
            mcpSessionId,
            signal,
            loadedToolNames,
            loadedActorIds,
        } = toolArgs;
        const parsed = getActorRunArgs.parse(args);

        try {
            const fetchResult = await fetchActorRunData({
                runId: parsed.runId,
                waitSecs: parsed.waitSecs,
                client,
                progressTracker,
                abortSignal: signal,
                mcpSessionId,
            });

            // Per MCP spec, receivers SHOULD NOT send a response for a cancelled request:
            // https://modelcontextprotocol.io/specification/2025-06-18/basic/utilities/cancellation
            if ('aborted' in fetchResult) return respondAborted();
            if ('error' in fetchResult) return fetchResult.error;

            return buildGetActorRunResponse({
                ...fetchResult.result,
                linkContext: await getConsoleLinkContext(apifyToken, client),
                canRunTipActor: (recommendedActorId) =>
                    canRunActor(recommendedActorId, loadedToolNames, loadedActorIds),
            });
        } catch (error) {
            logHttpError(error, 'Failed to get Actor run', { runId: parsed.runId });
            return buildGetActorRunError(parsed.runId, error);
        }
    },
} as const satisfies HelperTool);
