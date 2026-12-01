import type { ActorRun } from 'apify-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildStatusSummaryNextStep } from '../../src/tools/actors/actor_run_response.js';
import { fetchOriginCrashSource } from '../../src/tools/actors/run_origin_crash.js';
import { type LogServer, startLogServer } from './helpers/log_server.js';

/** The log lines Apify SDK for Python 2.3.0 to 3.4.1 leaves when it rejects the origin of its own run. */
const ORIGIN_CRASH_LOG = [
    '2026-11-30T18:03:02.612Z pydantic_core._pydantic_core.ValidationError: 1 validation error for nullable[ActorRun]',
    '2026-11-30T18:03:02.612Z meta.origin',
    "2026-11-30T18:03:02.613Z   Input should be 'DEVELOPMENT', 'WEB' or 'API' [type=enum, input_value='MCP', input_type=str]",
    '',
].join('\n');

describe('fetchOriginCrashSource', () => {
    let logServer: LogServer;
    beforeAll(async () => {
        logServer = await startLogServer();
    });
    afterAll(async () => logServer.close());

    const failedRun = (id: string, overrides: { origin?: string; statusMessage?: string } = {}) =>
        ({
            id,
            status: 'FAILED',
            statusMessage: overrides.statusMessage,
            meta: { origin: overrides.origin ?? 'MCP' },
        }) as ActorRun;

    it.each([
        ['MCP', 'the Apify MCP server'],
        ['APIFY_AI', 'Apify AI'],
    ])('names where a run that crashed on the %s origin was started', async (origin, source) => {
        const run = failedRun(logServer.serveLog(ORIGIN_CRASH_LOG), { origin });

        expect(await fetchOriginCrashSource(logServer.client, run)).toBe(source);
    });

    it('is undefined for a run that failed for another reason', async () => {
        const run = failedRun(logServer.serveLog('ApifyApiError: Insufficient permissions for the dataset.\n'));

        expect(await fetchOriginCrashSource(logServer.client, run)).toBeUndefined();
    });

    it('is undefined when the log cannot be read', async () => {
        const run = failedRun(logServer.serveResponses([{ status: 500, body: 'Internal error' }]));

        expect(await fetchOriginCrashSource(logServer.client, run)).toBeUndefined();
    });

    // The SDK crashes before it sets a status message, and only on an origin this server sends.
    it.each([{ statusMessage: 'Input is not valid' }, { origin: 'WEB' }])(
        'does not read the log of a run with %o',
        async (overrides) => {
            const id = logServer.serveLog(ORIGIN_CRASH_LOG);

            expect(await fetchOriginCrashSource(logServer.client, failedRun(id, overrides))).toBeUndefined();
            expect(logServer.requestCount(id)).toBe(0);
        },
    );
});

describe('the response for a run that crashed on its origin', () => {
    it('names where the run was started and the SDK version that fixes it', () => {
        const run = { id: 'run-1', status: 'FAILED', stats: { runTimeSecs: 2.6 } } as ActorRun;

        const { summary, nextStep } = buildStatusSummaryNextStep({ run, originCrashSource: 'Apify AI' });

        expect(summary).toContain('Apify AI');
        expect(nextStep).toContain('Apify AI');
        expect(nextStep).toContain('Apify SDK for Python 4');
    });
});
