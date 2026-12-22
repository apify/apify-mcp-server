import type { ActorRun } from 'apify-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { fetchActorRunData } from '../../src/tools/actors/actor_run_response.js';
import { getRejectedRunOriginLabel } from '../../src/tools/actors/python_sdk_run_origin_error.js';
import { type LogServer, startLogServer } from './helpers/log_server.js';

/** The log lines Apify SDK for Python 2.3.0 to 3.4.1 leaves when it rejects the origin of its own run. */
const RUN_ORIGIN_ERROR_LOG = [
    '2026-11-30T18:03:02.612Z pydantic_core._pydantic_core.ValidationError: 1 validation error for nullable[ActorRun]',
    '2026-11-30T18:03:02.612Z meta.origin',
    "2026-11-30T18:03:02.613Z   Input should be 'DEVELOPMENT', 'WEB' or 'API' [type=enum, input_value='MCP', input_type=str]",
    '',
].join('\n');

const OTHER_FAILURE_LOG = 'ApifyApiError: Insufficient permissions for the dataset.\n';

const failedRun = (id: string, overrides: { origin?: string } = {}) =>
    ({
        id,
        status: 'FAILED',
        meta: { origin: overrides.origin ?? 'MCP' },
    }) as ActorRun;

let logServer: LogServer;
beforeAll(async () => {
    logServer = await startLogServer();
});
afterAll(async () => logServer.close());

describe('getRejectedRunOriginLabel', () => {
    it.each([
        ['MCP', 'the Apify MCP server'],
        ['APIFY_AI', 'Apify AI'],
    ])('names where a run that crashed on the %s origin was started', (origin, label) => {
        expect(getRejectedRunOriginLabel(failedRun('run-1', { origin }), RUN_ORIGIN_ERROR_LOG)).toBe(label);
    });

    it('is undefined for a run that failed for another reason', () => {
        expect(getRejectedRunOriginLabel(failedRun('run-1'), OTHER_FAILURE_LOG)).toBeUndefined();
    });

    it('is undefined for an origin this server does not send', () => {
        expect(getRejectedRunOriginLabel(failedRun('run-1', { origin: 'WEB' }), RUN_ORIGIN_ERROR_LOG)).toBeUndefined();
    });
});

describe('fetchActorRunData', () => {
    it('explains a run whose SDK rejected its origin, from one read of its log', async () => {
        const run = failedRun(logServer.serveLog(RUN_ORIGIN_ERROR_LOG));
        const client = logServer.createClient({});
        const runClient = client.run(run.id);
        vi.spyOn(runClient, 'get').mockResolvedValue(run);
        vi.spyOn(client, 'run').mockReturnValue(runClient);

        const fetched = await fetchActorRunData({
            runId: run.id,
            actorName: 'jdtpnjtp/amazon-reviews',
            client,
            loadedToolNames: [],
        });

        if (!('result' in fetched)) throw new Error('The run was not fetched');
        expect(fetched.result.structuredContent.nextStep).toContain('Apify SDK for Python 4');
        expect(fetched.result.structuredContent.logTail).toContain('meta.origin');
        expect(logServer.requestCount(run.id)).toBe(1);
    });
});
