import type { ActorRun } from 'apify-client';

import log from '@apify/log';

import type { ApifyClient } from '../../apify_client.js';
import { REQUEST_ORIGIN } from '../../apify_client.js';
import { readLogTail } from '../../utils/log_tail.js';

/**
 * Apify SDK for Python 2.3.0 to 3.4.1 fetches its own run when the Actor initializes and validates
 * `meta.origin` against a fixed enum. A run this server starts carries its request origin, which those SDK
 * builds may not know (`MCP` before apify-shared 2.2.1, `APIFY_AI` in all of them), so the run fails with a
 * Pydantic `ValidationError` before the Actor's own code runs. Those SDK versions get no more fixes, and the
 * run leaves no status message, so the server reads the cause from the run log and reports it.
 */

/** Longest wait for the log of a failed run; the run is reported without the cause after that. */
const ORIGIN_CRASH_LOG_TIMEOUT_MILLIS = 3000;

/** How the run response names where a run with the given origin was started from. */
const ORIGIN_SOURCE_NAMES: Record<string, string> = {
    [REQUEST_ORIGIN.MCP]: 'the Apify MCP server',
    [REQUEST_ORIGIN.APIFY_AI]: 'Apify AI',
};

export const ORIGIN_CRASH_NEXT_STEP =
    'This Actor cannot be run here until its developer updates it to Apify SDK for Python 4 or later. ' +
    'Another run started here fails the same way. The Actor still runs from Apify Console and the Apify API. ' +
    'A similar Actor from Apify Store may do the job here instead.';

/** The sentence of the run summary that gives the cause of an origin crash. */
export function buildOriginCrashSummary(run: ActorRun): string {
    return ` The Actor uses an old Apify SDK for Python that fails on runs started from ${ORIGIN_SOURCE_NAMES[run.meta.origin]}.`;
}

/** True when `logText` shows the Actor's SDK rejecting `requestOrigin` as the origin of its own run. */
export function isUnknownOriginCrash(logText: string, requestOrigin: string): boolean {
    // Pydantic prints the field path on one line and the rejected value on the next.
    return new RegExp(`\\bmeta\\.origin\\s*\\n[^\\n]*input_value='${requestOrigin}'`).test(logText);
}

/**
 * True when a failed run this server started crashed on its request origin, read from the end of its log.
 * The check is best-effort: a log that cannot be read, or does not arrive within `timeoutMillis`, gives false.
 */
export async function runCrashedOnOrigin(params: {
    client: ApifyClient;
    run: ActorRun;
    abortSignal?: AbortSignal;
    timeoutMillis?: number;
}): Promise<boolean> {
    const { client, run, abortSignal, timeoutMillis = ORIGIN_CRASH_LOG_TIMEOUT_MILLIS } = params;
    const requestOrigin = run.meta?.origin;
    // The SDK crashes before it can set a status message, and only on an origin this server sends.
    const isServerOrigin = requestOrigin !== undefined && Object.hasOwn(ORIGIN_SOURCE_NAMES, requestOrigin);
    if (run.status !== 'FAILED' || run.statusMessage || !isServerOrigin) return false;

    const signals = [AbortSignal.timeout(timeoutMillis), ...(abortSignal ? [abortSignal] : [])];
    try {
        const logTail = await readLogTail(client, client.run(run.id).log().url, AbortSignal.any(signals));
        if (!logTail || !isUnknownOriginCrash(logTail.text, requestOrigin)) return false;
    } catch (error) {
        log.debug('Could not read the log of a failed run', {
            runId: run.id,
            errMessage: error instanceof Error ? error.message : String(error),
        });
        return false;
    }

    log.info('Actor run crashed on its request origin', { runId: run.id, actorId: run.actId, requestOrigin });
    return true;
}
