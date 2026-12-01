import { describe, expect, it } from 'vitest';

import { REQUEST_ORIGIN } from '../../src/apify_client.js';
import { fetchActorRunData } from '../../src/tools/actors/actor_run_response.js';
import { fetchCrashOrigin, isUnknownOriginCrash } from '../../src/tools/actors/run_origin_crash.js';
import { FAKE_RUN_ID, type FakeFailedRun, originCrashLog, withFakeApi } from './helpers/fake_api.js';

/** The response for a failed run names the cause when the run crashed on its origin, see `run_origin_crash.ts`. */

const ACTOR_FULL_NAME = 'jdtpnjtp/amazon-reviews';
const PERMISSION_ERROR_LOG = [
    '2026-10-26T09:14:03.120Z ApifyApiError: Insufficient permissions for the dataset.',
    '2026-10-26T09:14:03.121Z   statusCode: 403',
    '',
].join('\n');
/** The words only the origin crash guidance has. */
const SDK_UPDATE = 'Apify SDK for Python 4';

/** The response of waiting for `failedRun` with a session client that sends `readerOrigin`. */
async function fetchFailedRun(failedRun: FakeFailedRun, readerOrigin: REQUEST_ORIGIN = REQUEST_ORIGIN.MCP) {
    return withFakeApi(failedRun, async ({ createClient, logRequestCount }) => {
        const fetchResult = await fetchActorRunData({
            runId: FAKE_RUN_ID,
            actorName: ACTOR_FULL_NAME,
            client: createClient(readerOrigin),
        });
        if (!('result' in fetchResult)) throw new Error('The run was not fetched');
        return { response: fetchResult.result.structuredContent, logRequestCount: logRequestCount() };
    });
}

describe('a run log that holds the SDK rejecting the run origin', () => {
    it('is an origin crash for the origin the run was started with', () => {
        expect(isUnknownOriginCrash(originCrashLog('APIFY_AI'), REQUEST_ORIGIN.APIFY_AI)).toBe(true);
    });

    it('is not an origin crash when the run failed for another reason', () => {
        expect(isUnknownOriginCrash(PERMISSION_ERROR_LOG, REQUEST_ORIGIN.MCP)).toBe(false);
    });
});

describe('the response for a run that crashed on its origin', () => {
    it('says the Actor cannot be run from the Apify MCP server', async () => {
        const { response } = await fetchFailedRun({ origin: 'MCP', log: originCrashLog('MCP') });

        expect(response.status).toBe('FAILED');
        expect(response.summary).toContain('the Apify MCP server');
        expect(response.nextStep).toContain(SDK_UPDATE);
        expect(response.nextStep).toContain('from the Apify MCP server');
    });

    it('names Apify AI when the run was started from it', async () => {
        const failedRun = { origin: 'APIFY_AI', log: originCrashLog('APIFY_AI') };
        const { response } = await fetchFailedRun(failedRun, REQUEST_ORIGIN.APIFY_AI);

        expect(response.summary).toContain('Apify AI');
        expect(response.nextStep).toContain('from Apify AI');
    });

    // An Actor can accept `MCP` and reject `APIFY_AI`, so the guidance is about where the run was started,
    // not about the client that reads it.
    it('names where the run was started when another client reads it', async () => {
        const failedRun = { origin: 'APIFY_AI', log: originCrashLog('APIFY_AI') };
        const { response } = await fetchFailedRun(failedRun, REQUEST_ORIGIN.MCP);

        expect(response.nextStep).toContain('from Apify AI');
        expect(response.nextStep).not.toContain('the Apify MCP server');
    });
});

describe('the response for a run that failed for another reason', () => {
    it('keeps the generic failure guidance', async () => {
        const { response } = await fetchFailedRun({ origin: 'MCP', log: PERMISSION_ERROR_LOG });

        expect(response.status).toBe('FAILED');
        expect(response.nextStep).not.toContain(SDK_UPDATE);
    });

    // Best-effort: a log that cannot be read leaves the failed run as it was reported before.
    it('keeps the generic failure guidance when the log cannot be read', async () => {
        const { response } = await fetchFailedRun({ origin: 'MCP', log: 'Internal error', logStatus: 500 });

        expect(response.nextStep).not.toContain(SDK_UPDATE);
    });

    // The SDK crashes before it can set a status message, so a run that has one failed in its own code.
    it('does not read the log of a run that set a status message', async () => {
        const { response, logRequestCount } = await fetchFailedRun({
            origin: 'MCP',
            log: originCrashLog('MCP'),
            statusMessage: 'Input is not valid',
        });

        expect(response.nextStep).not.toContain(SDK_UPDATE);
        expect(logRequestCount).toBe(0);
    });

    // A run started elsewhere, such as from Apify Console, did not get this server's origin.
    it('does not read the log of a run this server did not start', async () => {
        const { response, logRequestCount } = await fetchFailedRun({ origin: 'WEB', log: originCrashLog('WEB') });

        expect(response.nextStep).not.toContain(SDK_UPDATE);
        expect(logRequestCount).toBe(0);
    });
});

describe('checking a failed run for the origin crash', () => {
    // The failed run must be reported even when the log endpoint does not answer.
    it('gives up on a log that does not arrive in time', async () => {
        const failedRun = { origin: 'MCP', log: originCrashLog('MCP'), isLogHanging: true };
        await withFakeApi(failedRun, async ({ createClient }) => {
            const client = createClient(REQUEST_ORIGIN.MCP);
            const run = await client.run(FAKE_RUN_ID).get();
            if (!run) throw new Error('The run was not fetched');

            expect(await fetchCrashOrigin({ client, run, timeoutMillis: 50 })).toBeUndefined();
        });
    });
});
