import type { ActorRun } from 'apify-client';

import type { ApifyClient } from '../../apify_client.js';
import { REQUEST_ORIGIN } from '../../apify_client.js';
import { readLogTail } from '../../utils/log_tail.js';

const LOG_TIMEOUT_MILLIS = 3000;

/** How a run response names where a run with the given origin was started. */
const ORIGIN_SOURCE_NAMES: Record<REQUEST_ORIGIN, string> = {
    [REQUEST_ORIGIN.MCP]: 'the Apify MCP server',
    [REQUEST_ORIGIN.APIFY_AI]: 'Apify AI',
};

const isServerOrigin = (origin?: string): origin is REQUEST_ORIGIN =>
    origin !== undefined && Object.hasOwn(ORIGIN_SOURCE_NAMES, origin);

/**
 * Apify SDK for Python 2.3.0 to 3.4.1 fails at startup on a run origin it does not know and leaves only a
 * Pydantic error in the log. Returns where such a run was started; `undefined` for any other run, or when
 * the log cannot be read in time.
 */
export async function fetchOriginCrashSource(
    client: ApifyClient,
    run: ActorRun,
    abortSignal?: AbortSignal,
): Promise<string | undefined> {
    const origin = run.meta?.origin;
    if (run.status !== 'FAILED' || run.statusMessage || !isServerOrigin(origin)) return undefined;

    const signals = [AbortSignal.timeout(LOG_TIMEOUT_MILLIS), ...(abortSignal ? [abortSignal] : [])];
    try {
        const logTail = await readLogTail(client, client.run(run.id).log().url, AbortSignal.any(signals));
        // Pydantic prints the field path on one line and the rejected value on the next.
        return logTail && /\bmeta\.origin\s*\n[^\n]*type=enum/.test(logTail.text)
            ? ORIGIN_SOURCE_NAMES[origin]
            : undefined;
    } catch {
        return undefined;
    }
}
