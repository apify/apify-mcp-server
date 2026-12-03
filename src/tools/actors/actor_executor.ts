import { z } from 'zod';

import log from '@apify/log';

import { APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED, FAILURE_CATEGORY, HELPER_TOOLS } from '../../const.js';
import type { ActorExecutionParams, ActorExecutionResult, ActorExecutor } from '../../types.js';
import { isActorInputValidationError, isMemoryQuotaError } from '../../utils/apify_errors.js';
import { getConsoleLinkContext } from '../../utils/console_link.js';
import { logHttpError } from '../../utils/logging.js';
import { buildInvalidInputTexts, respondServerError, respondUserError } from '../../utils/mcp.js';
import { classifyFailureCategory } from '../../utils/tool_status.js';
import { buildGetActorRunResponse } from '../runs/get_actor_run.js';
import {
    abortRunOnSignal,
    CALL_ACTOR_WAIT_SECS_DEFAULT,
    fetchActorRunData,
    WAIT_SECS_MAX,
} from './actor_run_response.js';
import { buildDirectActorRunInput } from './actor_tool_contract.js';

// AJV coerces a numeric string on a validated schema; a schema that skips AJV gets the same here.
const waitSecsSchema = z
    .preprocess(
        (value) => (typeof value === 'string' && value.trim() !== '' ? Number(value) : value),
        z.number().int().min(0).max(WAIT_SECS_MAX),
    )
    .catch(CALL_ACTOR_WAIT_SECS_DEFAULT);

/**
 * The API sends the memory limit as a 402, which the shared handler would return as a bare payment error.
 * A direct tool has no memory argument; the hint points to call-actor only when the session has it.
 */
function respondMemoryLimitExceeded(error: Error, params: ActorExecutionParams): ActorExecutionResult {
    const { actorFullName, actorId, mcpSessionId, loadedToolNames = [] } = params;
    logHttpError(error, 'Failed to call Actor', {
        actorName: actorFullName,
        mcpSessionId,
        failureCategory: classifyFailureCategory(error),
    });
    const smallerMemory = loadedToolNames.includes(HELPER_TOOLS.ACTOR_CALL)
        ? ` ${HELPER_TOOLS.ACTOR_CALL} with a smaller callOptions.memory may fit the remaining quota.`
        : '';
    return respondServerError(
        [
            `Failed to call Actor '${actorFullName}': ${error.message}`,
            `This run would exceed the account memory limit.${smallerMemory} Memory frees up when runs and builds finish.`,
        ],
        { error, detail: APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED, actorId },
    ) as ActorExecutionResult;
}

/**
 * Direct actor tool executor. Mode-agnostic — used in both default and apps modes.
 * Returns the canonical `RunResponse` shape; dataset items are not inlined — the LLM
 * follows `nextStep` to `get-dataset-items`.
 *
 * Wait contract matches `call-actor`: default 30 s, max 45, task mode waits until terminal.
 */
export const actorExecutor: ActorExecutor = {
    async executeActorTool(params: ActorExecutionParams): Promise<ActorExecutionResult> {
        const { actorFullName, apifyClient, mcpSessionId, abortSignal, progressTracker, taskMode, canRunTipActor } =
            params;
        // Strip `waitSecs` from the Actor's input — it's an MCP-injected opt-in, not an
        // Actor field — so `actor.start()` doesn't reject or silently pass it through.
        const { waitSecs: argsWaitSecs, ...actorInput } = params.input;
        // Task mode waits until terminal; honoring waitSecs would let the task complete
        // before the Actor produced output. Mirrors executeCallActor.
        // AJV doesn't fill `default` values, and it does not validate a schema that is costly to compile,
        // so an omitted or invalid waitSecs gets the 30 s default here.
        const waitSecs = taskMode ? undefined : waitSecsSchema.parse(argsWaitSecs);

        if (abortSignal?.aborted) {
            log.info('Actor run aborted by client before start', {
                actorName: actorFullName,
                mcpSessionId,
            });
            return null;
        }

        let actorRun;
        try {
            actorRun = await apifyClient
                .actor(actorFullName)
                .start(buildDirectActorRunInput(actorFullName, actorInput));
        } catch (error) {
            if (isMemoryQuotaError(error)) return respondMemoryLimitExceeded(error, params);
            // Platform can reject input our own AJV gate passed (see isActorInputValidationError).
            if (!isActorInputValidationError(error)) throw error;
            log.softFail('Actor input failed platform validation', {
                actorName: actorFullName,
                mcpSessionId,
                failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
            });
            return respondUserError(buildInvalidInputTexts(actorFullName, error.message), {
                actorId: params.actorId,
                detail: error.message.slice(0, 200),
            }) as ActorExecutionResult;
        }

        log.debug('Started Actor run (direct actor tool)', {
            actorName: actorFullName,
            runId: actorRun.id,
            mcpSessionId,
            waitSecs,
        });

        if (abortSignal?.aborted) {
            await abortRunOnSignal(actorRun.id, apifyClient);
            log.info('Actor run aborted by client', {
                actorName: actorFullName,
                mcpSessionId,
                runId: actorRun.id,
            });
            return null;
        }

        const fetchResult = await fetchActorRunData({
            runId: actorRun.id,
            waitSecs,
            actorName: actorFullName,
            client: apifyClient,
            progressTracker,
            abortSignal,
            mcpSessionId,
            onAbort: abortRunOnSignal,
        });

        if ('aborted' in fetchResult) {
            log.info('Actor run aborted by client', {
                actorName: actorFullName,
                mcpSessionId,
                runId: actorRun.id,
            });
            return null;
        }
        if ('error' in fetchResult) return fetchResult.error as ActorExecutionResult;

        return buildGetActorRunResponse({
            ...fetchResult.result,
            linkContext: await getConsoleLinkContext(apifyClient.token, apifyClient),
            canRunTipActor,
        }) as ActorExecutionResult;
    },
};
