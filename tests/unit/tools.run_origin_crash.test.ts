import { describe, expect, it } from 'vitest';

import type { ApifyClient } from '../../src/apify_client.js';
import { REQUEST_ORIGIN } from '../../src/apify_client.js';
import { fetchActorRunData } from '../../src/tools/actors/actor_run_response.js';
import {
    isUnknownOriginCrash,
    ORIGIN_CRASH_NEXT_STEP,
    runCrashedOnOrigin,
} from '../../src/tools/actors/run_origin_crash.js';
import { FAKE_ACTOR_FULL_NAME, type FakeFailedRun, originCrashLog, withFakeApi } from './helpers/fake_api.js';

/**
 * Python SDK 2.3.0 to 3.4.1 validate `meta.origin` of their own run against a fixed enum when the Actor
 * initializes, so a run this server starts fails on an SDK build that does not know the server's request
 * origin. The run response then says that the Actor cannot be run through this server.
 */

const PERMISSION_ERROR_LOG = [
    '2026-10-26T09:14:03.120Z ApifyApiError: Insufficient permissions for the dataset.',
    '2026-10-26T09:14:03.121Z   statusCode: 403',
    '',
].join('\n');

/** Starts a run that fails as `failedRun` says and returns the response of waiting for it. */
async function fetchFailedRun(failedRun: FakeFailedRun, requestOrigin: REQUEST_ORIGIN = REQUEST_ORIGIN.MCP) {
    return withFakeApi(failedRun, async ({ createClient, logRequestCount }) => {
        const client = createClient(requestOrigin);
        const run = await client.actor(FAKE_ACTOR_FULL_NAME).start();
        const fetchResult = await fetchActorRunData({ runId: run.id, actorName: FAKE_ACTOR_FULL_NAME, client });
        if (!('result' in fetchResult)) throw new Error('The run was not fetched');
        return { response: fetchResult.result.structuredContent, logRequestCount: logRequestCount() };
    });
}

describe('a run log that ends with the SDK rejecting the run origin', () => {
    it('is an origin crash for the origin the run was started with', () => {
        expect(isUnknownOriginCrash(originCrashLog('APIFY_AI'), REQUEST_ORIGIN.APIFY_AI)).toBe(true);
    });

    it('is not an origin crash when the run failed for another reason', () => {
        expect(isUnknownOriginCrash(PERMISSION_ERROR_LOG, REQUEST_ORIGIN.MCP)).toBe(false);
    });
});

describe('the response for a run that crashed on its origin', () => {
    it('says the Actor cannot be run through this server', async () => {
        const { response } = await fetchFailedRun({ log: originCrashLog('MCP') });

        expect(response.status).toBe('FAILED');
        expect(response.nextStep).toBe(ORIGIN_CRASH_NEXT_STEP);
    });

    it('names Apify AI when the run was started from it', async () => {
        const { response } = await fetchFailedRun({ log: originCrashLog('APIFY_AI') }, REQUEST_ORIGIN.APIFY_AI);

        expect(response.summary).toContain('Apify AI');
        expect(response.nextStep).toBe(ORIGIN_CRASH_NEXT_STEP);
    });
});

describe('the response for a run that failed for another reason', () => {
    it('keeps the generic failure guidance', async () => {
        const { response } = await fetchFailedRun({ log: PERMISSION_ERROR_LOG });

        expect(response.status).toBe('FAILED');
        expect(response.nextStep).not.toBe(ORIGIN_CRASH_NEXT_STEP);
    });

    // Best-effort: a log that cannot be read leaves the failed run as it was reported before.
    it('keeps the generic failure guidance when the log cannot be read', async () => {
        const { response } = await fetchFailedRun({ log: 'Internal error', logStatus: 500 });

        expect(response.nextStep).not.toBe(ORIGIN_CRASH_NEXT_STEP);
    });

    // The SDK crashes before it can set a status message, so a run that has one failed in its own code.
    it('does not read the log of a run that set a status message', async () => {
        const { response, logRequestCount } = await fetchFailedRun({
            log: originCrashLog('MCP'),
            statusMessage: 'Input is not valid',
        });

        expect(response.nextStep).not.toBe(ORIGIN_CRASH_NEXT_STEP);
        expect(logRequestCount).toBe(0);
    });
});

describe('checking a failed run for the origin crash', () => {
    const startFailedRun = async (client: ApifyClient) => client.actor(FAKE_ACTOR_FULL_NAME).start();

    // A run that was started elsewhere, such as from Apify Console, did not get this server's origin.
    it('does not read the log of a run this server did not start', async () => {
        await withFakeApi({ log: originCrashLog('WEB') }, async ({ createClient, logRequestCount }) => {
            // The fake API records the origin header as the run's origin.
            const client = createClient('WEB' as REQUEST_ORIGIN);
            const run = await startFailedRun(client);

            expect(await runCrashedOnOrigin({ client, run })).toBe(false);
            expect(logRequestCount()).toBe(0);
        });
    });

    // The failed run must be reported even when the log endpoint does not answer.
    it('gives up on a log that does not arrive in time', async () => {
        await withFakeApi({ log: originCrashLog('MCP'), isLogHanging: true }, async ({ createClient }) => {
            const client = createClient(REQUEST_ORIGIN.MCP);
            const run = await startFailedRun(client);

            expect(await runCrashedOnOrigin({ client, run, timeoutMillis: 50 })).toBe(false);
        });
    });
});
