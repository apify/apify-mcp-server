import type { ActorRun } from 'apify-client';

import log from '@apify/log';

import type { ApifyClient } from '../../apify_client.js';
import { REQUEST_ORIGIN, runWithRequestOrigin } from '../../apify_client.js';
import { originFallbackActorCache } from '../../state.js';
import { readLogTail } from '../../utils/log_tail.js';

/**
 * Python SDK 2.x and 3.x fetch their own run when the Actor initializes and validate `meta.origin` against
 * a fixed enum. A run started with an origin the Actor's SDK does not know (`MCP` before apify-shared 2.2.1,
 * `APIFY_AI` in every 2.x and 3.x) fails with a Pydantic `ValidationError`; the same Actor runs with `API`.
 * Those SDK versions get no more fixes, so the server starts such a run again with `API` and starts later
 * runs of the Actor with `API` from the beginning.
 */

/** An Actor can know `MCP` and still reject `APIFY_AI`, so a crash is remembered per origin. */
const buildCacheKey = (requestOrigin: string, actorId: string) => `${requestOrigin}:${actorId}`;

/** True when `logText` shows the Actor's SDK rejecting `requestOrigin` as the origin of its own run. */
export function isUnknownOriginCrash(logText: string, requestOrigin: string): boolean {
    // Pydantic prints the field path on one line and the rejected value on the next.
    return new RegExp(`\\bmeta\\.origin\\s*\\n[^\\n]*input_value='${requestOrigin}'`).test(logText);
}

/**
 * Starts a run with `startRun`, which sends its request through `client`. A run of an Actor remembered
 * for crashing on the client's origin is started with the `API` origin.
 */
export async function startRunWithFallbackOrigin(
    client: ApifyClient,
    actorId: string | undefined,
    startRun: () => Promise<ActorRun>,
): Promise<ActorRun> {
    const { requestOrigin } = client;
    const isRemembered =
        requestOrigin !== undefined &&
        actorId !== undefined &&
        originFallbackActorCache.get(buildCacheKey(requestOrigin, actorId)) !== null;
    return isRemembered ? runWithRequestOrigin(REQUEST_ORIGIN.API, startRun) : startRun();
}

/** True when `run` billed the user per event or per dataset item, so a second run would bill it again. */
async function hasBilledOutput(client: ApifyClient, run: ActorRun): Promise<boolean> {
    if (Object.values(run.chargedEventCounts ?? {}).some((count) => count > 0)) return true;
    if (!run.defaultDatasetId) return false;
    const { items } = await client.dataset(run.defaultDatasetId).listItems({ limit: 1 });
    return items.length > 0;
}

/**
 * True when a failed run is to be started again with the `API` origin: its log ends with the origin crash
 * and it billed nothing. An Actor that crashed is remembered either way, so its next run starts with `API`.
 * A log or dataset that cannot be read keeps the failed run.
 */
export async function shouldRestartWithApiOrigin(params: {
    client: ApifyClient;
    run: ActorRun;
    abortSignal?: AbortSignal;
    mcpSessionId?: string;
}): Promise<boolean> {
    const { client, run, abortSignal, mcpSessionId } = params;
    const requestOrigin = run.meta?.origin;
    if (!requestOrigin || requestOrigin === REQUEST_ORIGIN.API) return false;

    try {
        const logTail = await readLogTail(client, client.run(run.id).log().url, abortSignal);
        if (!logTail || !isUnknownOriginCrash(logTail.text, requestOrigin)) return false;

        originFallbackActorCache.set(buildCacheKey(requestOrigin, run.actId), true);
        if (await hasBilledOutput(client, run)) return false;
    } catch (error) {
        log.warning('Could not check a failed run for the origin crash', {
            runId: run.id,
            mcpSessionId,
            errMessage: error instanceof Error ? error.message : String(error),
        });
        return false;
    }

    log.info('Starting the run again with the API origin', {
        runId: run.id,
        actorId: run.actId,
        requestOrigin,
        mcpSessionId,
    });
    return true;
}
