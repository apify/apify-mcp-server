import type { ActorRun } from 'apify-client';

import { REQUEST_ORIGIN } from '../../apify_client.js';

/** How a run response names where a run with the given origin was started. */
const RUN_ORIGIN_LABELS: Record<REQUEST_ORIGIN, string> = {
    [REQUEST_ORIGIN.MCP]: 'the Apify MCP server',
    [REQUEST_ORIGIN.APIFY_AI]: 'Apify AI',
};

const isServerOrigin = (origin?: string): origin is REQUEST_ORIGIN =>
    origin !== undefined && Object.hasOwn(RUN_ORIGIN_LABELS, origin);

/** True when `logText` holds the SDK rejecting the origin of its own run. */
function hasRunOriginValidationError(logText: string): boolean {
    // Pydantic prints the field path on one line and the rejected value on the next.
    return /\bmeta\.origin\s*\n[^\n]*type=enum/.test(logText);
}

/**
 * Apify SDK for Python 2.3.0 to 3.4.1 fails at startup on a run origin it does not know and leaves only a
 * Pydantic error in the log. Returns the label of where such a run was started, from the log of a failed run;
 * `undefined` for a run that failed for another reason.
 */
export function getRejectedRunOriginLabel(run: Pick<ActorRun, 'meta'>, logText: string): string | undefined {
    const origin = run.meta?.origin;
    return isServerOrigin(origin) && hasRunOriginValidationError(logText) ? RUN_ORIGIN_LABELS[origin] : undefined;
}
