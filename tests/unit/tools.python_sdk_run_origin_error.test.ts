import type { ActorRun } from 'apify-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { buildStatusSummaryNextStep, fetchActorRunData } from '../../src/tools/actors/actor_run_response.js';
import {
    fetchRejectedRunOriginLabel,
    hasRunOriginValidationError,
} from '../../src/tools/actors/python_sdk_run_origin_error.js';
import { type LogServer, startLogServer } from './helpers/log_server.js';

/** The log lines Apify SDK for Python 2.3.0 to 3.4.1 leaves when it rejects the origin of its own run. */
const RUN_ORIGIN_ERROR_LOG = [
    '2026-11-30T18:03:02.612Z pydantic_core._pydantic_core.ValidationError: 1 validation error for nullable[ActorRun]',
    '2026-11-30T18:03:02.612Z meta.origin',
    "2026-11-30T18:03:02.613Z   Input should be 'DEVELOPMENT', 'WEB' or 'API' [type=enum, input_value='MCP', input_type=str]",
    '',
].join('\n');

const OTHER_FAILURE_LOG = 'ApifyApiError: Insufficient permissions for the dataset.\n';

const failedRun = (id: string, overrides: { status?: string; origin?: string; statusMessage?: string } = {}) =>
    ({
        id,
        status: overrides.status ?? 'FAILED',
        statusMessage: overrides.statusMessage,
        meta: { origin: overrides.origin ?? 'MCP' },
    }) as ActorRun;

let logServer: LogServer;
beforeAll(async () => {
    logServer = await startLogServer();
});
afterAll(async () => logServer.close());

describe('hasRunOriginValidationError', () => {
    it('is true for a log that holds the SDK rejecting the run origin', () => {
        expect(hasRunOriginValidationError(RUN_ORIGIN_ERROR_LOG)).toBe(true);
    });

    it('is false for the log of another failure', () => {
        expect(hasRunOriginValidationError(OTHER_FAILURE_LOG)).toBe(false);
    });
});

describe('fetchRejectedRunOriginLabel', () => {
    const fetchLabel = async (run: ActorRun) => fetchRejectedRunOriginLabel({ client: logServer.client, run });

    it.each([
        ['MCP', 'the Apify MCP server'],
        ['APIFY_AI', 'Apify AI'],
    ])('names where a run that crashed on the %s origin was started', async (origin, label) => {
        const run = failedRun(logServer.serveLog(RUN_ORIGIN_ERROR_LOG), { origin });

        expect(await fetchLabel(run)).toBe(label);
    });

    it('is undefined for a run that failed for another reason', async () => {
        const run = failedRun(logServer.serveLog(OTHER_FAILURE_LOG));

        expect(await fetchLabel(run)).toBeUndefined();
    });

    it('is undefined when the log cannot be read', async () => {
        const run = failedRun(logServer.serveResponses([{ status: 500, body: 'Internal error' }]));

        expect(await fetchLabel(run)).toBeUndefined();
    });

    it('gives up on a log that does not arrive in time', async () => {
        const run = failedRun(logServer.serveResponses([{ isHanging: true }]));

        expect(await fetchRejectedRunOriginLabel({ client: logServer.client, run, timeoutMillis: 50 })).toBeUndefined();
    });

    // Only a failed run is checked; the SDK crashes before it sets a status message, and only on an origin
    // this server sends.
    it.each([{ status: 'RUNNING' }, { statusMessage: 'Input is not valid' }, { origin: 'WEB' }])(
        'does not read the log of a run with %o',
        async (overrides) => {
            const id = logServer.serveLog(RUN_ORIGIN_ERROR_LOG);

            expect(await fetchLabel(failedRun(id, overrides))).toBeUndefined();
            expect(logServer.requestCount(id)).toBe(0);
        },
    );
});

describe('the response for a run that crashed on its origin', () => {
    it('names where the run was started and the SDK version that fixes it', () => {
        const run = { id: 'run-1', status: 'FAILED', stats: { runTimeSecs: 2.6 } } as ActorRun;

        const { summary, nextStep } = buildStatusSummaryNextStep({ run, rejectedRunOriginLabel: 'Apify AI' });

        expect(summary).toContain('Apify AI');
        expect(nextStep).toContain('Apify AI');
        expect(nextStep).toContain('Apify SDK for Python 4');
    });

    it('reaches the response of a waited run', async () => {
        const run = failedRun(logServer.serveLog(RUN_ORIGIN_ERROR_LOG));
        const client = logServer.createClient({});
        const runClient = client.run(run.id);
        vi.spyOn(runClient, 'get').mockResolvedValue(run);
        vi.spyOn(client, 'run').mockReturnValue(runClient);

        const fetched = await fetchActorRunData({ runId: run.id, actorName: 'jdtpnjtp/amazon-reviews', client });

        if (!('result' in fetched)) throw new Error('The run was not fetched');
        expect(fetched.result.structuredContent.nextStep).toContain('Apify SDK for Python 4');
    });
});
