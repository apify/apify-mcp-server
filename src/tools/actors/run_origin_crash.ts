import type { ActorRun } from 'apify-client';

import log from '@apify/log';

import { type ApifyClient, REQUEST_ORIGIN } from '../../apify_client.js';
import { readLogTail } from '../../utils/log_tail.js';

const LOG_TIMEOUT_MILLIS = 3000;

/** How a run response names where a run with the given origin was started. */
const ORIGIN_SOURCE_NAMES: Record<REQUEST_ORIGIN, string> = {
    [REQUEST_ORIGIN.MCP]: 'the Apify MCP server',
    [REQUEST_ORIGIN.APIFY_AI]: 'Apify AI',
};

const isServerOrigin = (origin?: string): origin is REQUEST_ORIGIN =>
    origin !== undefined && Object.hasOwn(ORIGIN_SOURCE_NAMES, origin);

/** True when `logText` holds the SDK rejecting the origin of its own run. */
export function isOriginCrashLog(logText: string): boolean {
    // Pydantic prints the field path on one line and the rejected value on the next.
    return /\bmeta\.origin\s*\n[^\n]*type=enum/.test(logText);
}

/**
 * Apify SDK for Python 2.3.0 to 3.4.1 fails at startup on a run origin it does not know and leaves only a
 * Pydantic error in the log. Returns where such a run was started; `undefined` for any other run, or when
 * the log cannot be read within `timeoutMillis`.
 */
export async function fetchOriginCrashSource(params: {
    client: ApifyClient;
    run: ActorRun;
    abortSignal?: AbortSignal;
    timeoutMillis?: number;
}): Promise<string | undefined> {
    const { client, run, abortSignal, timeoutMillis = LOG_TIMEOUT_MILLIS } = params;
    const origin = run.meta?.origin;
    if (run.status !== 'FAILED' || run.statusMessage || !isServerOrigin(origin)) return undefined;

    const signals = [AbortSignal.timeout(timeoutMillis), ...(abortSignal ? [abortSignal] : [])];
    try {
        const logTail = await readLogTail(client, client.run(run.id).log().url, AbortSignal.any(signals));
        return logTail && isOriginCrashLog(logTail.text) ? ORIGIN_SOURCE_NAMES[origin] : undefined;
    } catch (error) {
        log.debug('Could not read the log of a failed run', {
            runId: run.id,
            errMessage: error instanceof Error ? error.message : String(error),
        });
        return undefined;
    }
}
