import type { ActorRun } from 'apify-client';

import log from '@apify/log';

import type { ApifyClient } from '../../apify_client.js';
import { REQUEST_ORIGIN } from '../../apify_client.js';
import { readLogTail } from '../../utils/log_tail.js';

/**
 * Apify SDK for Python 2.3.0 to 3.4.1 fetches its own run when the Actor initializes and validates
 * `meta.origin` against a fixed enum. A run this server starts carries its request origin, which those SDK
 * builds may not know (`MCP` before apify-shared 2.2.1, `APIFY_AI` in all of them), so the run fails with a
 * Pydantic `ValidationError`. Those SDK versions get no more fixes, and the run leaves no status message,
 * so the server reads the cause from the run log and reports it.
 */

/** Longest wait for the log of a failed run; the run is reported without the cause after that. */
const ORIGIN_CRASH_LOG_TIMEOUT_MILLIS = 3000;

/** How the run response names where a run with the given origin was started from. */
const ORIGIN_SOURCE_NAMES: Record<REQUEST_ORIGIN, string> = {
    [REQUEST_ORIGIN.MCP]: 'the Apify MCP server',
    [REQUEST_ORIGIN.APIFY_AI]: 'Apify AI',
};

const isServerOrigin = (origin: string | undefined): origin is REQUEST_ORIGIN =>
    origin !== undefined && Object.hasOwn(ORIGIN_SOURCE_NAMES, origin);

/** The cause and the guidance for a run that crashed on `crashOrigin`. The summary part follows the status. */
export function buildOriginCrashTexts(crashOrigin: REQUEST_ORIGIN): { summary: string; nextStep: string } {
    const source = ORIGIN_SOURCE_NAMES[crashOrigin];
    return {
        summary: ` The Actor uses an old Apify SDK for Python that fails on runs started from ${source}.`,
        nextStep:
            `This Actor cannot be run from ${source} until its developer updates it to Apify SDK for Python 4 or later. ` +
            `Another run started from ${source} fails the same way. ` +
            'The Actor still runs from Apify Console and the Apify API. ' +
            'A similar Actor from Apify Store may do the job instead.',
    };
}

/** True when `logText` shows the Actor's SDK rejecting `requestOrigin` as the origin of its own run. */
export function isUnknownOriginCrash(logText: string, requestOrigin: string): boolean {
    // Pydantic prints the field path on one line and the rejected value on the next.
    return new RegExp(`\\bmeta\\.origin\\s*\\n[^\\n]*input_value='${requestOrigin}'`).test(logText);
}

/**
 * The request origin a failed run crashed on, read from the end of its log; `undefined` for any other run.
 * The check is best-effort: a log that cannot be read, or does not arrive within `timeoutMillis`, gives
 * `undefined`.
 */
export async function fetchCrashOrigin(params: {
    client: ApifyClient;
    run: ActorRun;
    abortSignal?: AbortSignal;
    timeoutMillis?: number;
}): Promise<REQUEST_ORIGIN | undefined> {
    const { client, run, abortSignal, timeoutMillis = ORIGIN_CRASH_LOG_TIMEOUT_MILLIS } = params;
    const requestOrigin = run.meta?.origin;
    // The SDK crashes before it can set a status message, and only on an origin this server sends.
    if (run.status !== 'FAILED' || run.statusMessage || !isServerOrigin(requestOrigin)) return undefined;

    const signals = [AbortSignal.timeout(timeoutMillis), ...(abortSignal ? [abortSignal] : [])];
    try {
        const logTail = await readLogTail(client, client.run(run.id).log().url, AbortSignal.any(signals));
        if (!logTail || !isUnknownOriginCrash(logTail.text, requestOrigin)) return undefined;
    } catch (error) {
        log.debug('Could not read the log of a failed run', {
            runId: run.id,
            errMessage: error instanceof Error ? error.message : String(error),
        });
        return undefined;
    }

    log.info('Actor run crashed on its request origin', { runId: run.id, actorId: run.actId, requestOrigin });
    return requestOrigin;
}
