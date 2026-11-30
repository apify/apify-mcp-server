import { afterEach, describe, expect, it, vi } from 'vitest';

import { REQUEST_ORIGIN } from '../../src/apify_client.js';
import { fetchActorRunData } from '../../src/tools/actors/actor_run_response.js';
import {
    isUnknownOriginCrash,
    shouldRestartWithApiOrigin,
    startRunWithFallbackOrigin,
} from '../../src/tools/actors/run_origin_fallback.js';
import { crashOn, FAKE_ACTOR_FULL_NAME, originCrashLog, withFakeApi } from './helpers/fake_api.js';

/**
 * Python SDK 2.x and 3.x validate `meta.origin` of their own run against a fixed enum when the Actor
 * initializes, so a run started with an origin they do not know fails. The server starts such a run again
 * with the `API` origin and remembers the Actor. The remembered Actors are module state, so every test uses
 * its own Actor ID.
 */

const PERMISSION_ERROR_LOG = [
    '2026-10-26T09:14:03.120Z ApifyApiError: Insufficient permissions for the dataset.',
    '2026-10-26T09:14:03.121Z   statusCode: 403',
    '',
].join('\n');

describe('a run log that ends with the SDK rejecting the run origin', () => {
    it('is an origin crash for the origin the run was started with', () => {
        expect(isUnknownOriginCrash(originCrashLog('APIFY_AI'), REQUEST_ORIGIN.APIFY_AI)).toBe(true);
    });

    it('is not an origin crash when the run failed for another reason', () => {
        expect(isUnknownOriginCrash(PERMISSION_ERROR_LOG, REQUEST_ORIGIN.MCP)).toBe(false);
    });
});

describe('a failed run is started again with the API origin', () => {
    it('when its log shows the origin crash', async () => {
        await withFakeApi({ actorId: 'actor-crashed', runFor: crashOn('MCP') }, async ({ client }) => {
            const run = await client.actor(FAKE_ACTOR_FULL_NAME).start();

            expect(await shouldRestartWithApiOrigin({ client, run })).toBe(true);
        });
    });

    it('not when it failed for another reason', async () => {
        const runFor = () => ({ status: 'FAILED', log: PERMISSION_ERROR_LOG }) as const;
        await withFakeApi({ actorId: 'actor-no-permission', runFor }, async ({ client }) => {
            const run = await client.actor(FAKE_ACTOR_FULL_NAME).start();

            expect(await shouldRestartWithApiOrigin({ client, run })).toBe(false);
        });
    });

    it('not when it was started with the API origin, and its log is not read', async () => {
        const runFor = () => ({ status: 'FAILED', log: originCrashLog('API') }) as const;
        await withFakeApi({ actorId: 'actor-api-origin', runFor }, async ({ createClient, logRequestCount }) => {
            const client = createClient(REQUEST_ORIGIN.API);
            const run = await client.actor(FAKE_ACTOR_FULL_NAME).start();

            expect(await shouldRestartWithApiOrigin({ client, run })).toBe(false);
            expect(logRequestCount()).toBe(0);
        });
    });

    // A second run would charge the user twice for what the first one already billed.
    it('not when it charged an event', async () => {
        const runFor = () =>
            ({ status: 'FAILED', log: originCrashLog('MCP'), chargedEventCounts: { review: 3 } }) as const;
        await withFakeApi({ actorId: 'actor-charged', runFor }, async ({ client }) => {
            const run = await client.actor(FAKE_ACTOR_FULL_NAME).start();

            expect(await shouldRestartWithApiOrigin({ client, run })).toBe(false);
        });
    });

    it('not when it wrote dataset items', async () => {
        const runFor = () => ({ status: 'FAILED', log: originCrashLog('MCP'), datasetItemCount: 12 }) as const;
        await withFakeApi({ actorId: 'actor-wrote-items', runFor }, async ({ client }) => {
            const run = await client.actor(FAKE_ACTOR_FULL_NAME).start();

            expect(await shouldRestartWithApiOrigin({ client, run })).toBe(false);
        });
    });

    // Best-effort: a log that cannot be read leaves the failed run as the result.
    it('not when its log cannot be read', async () => {
        const runFor = () => ({ status: 'FAILED', log: 'Internal error', logStatus: 500 }) as const;
        await withFakeApi({ actorId: 'actor-log-error', runFor }, async ({ client }) => {
            const run = await client.actor(FAKE_ACTOR_FULL_NAME).start();

            expect(await shouldRestartWithApiOrigin({ client, run })).toBe(false);
        });
    });
});

describe('later runs of an Actor that crashed on its origin', () => {
    it('start with the API origin', async () => {
        await withFakeApi({ actorId: 'actor-remembered', runFor: crashOn('MCP') }, async ({ client, startOrigins }) => {
            const startRun = async () => client.actor(FAKE_ACTOR_FULL_NAME).start();
            await shouldRestartWithApiOrigin({ client, run: await startRun() });

            await startRunWithFallbackOrigin(client, 'actor-remembered', startRun);

            expect(startOrigins).toEqual([REQUEST_ORIGIN.MCP, REQUEST_ORIGIN.API]);
        });
    });

    // The next call must not repeat the crash, even though this run was not started again.
    it('start with the API origin when the crashed run had charged an event', async () => {
        const runFor = () =>
            ({ status: 'FAILED', log: originCrashLog('MCP'), chargedEventCounts: { review: 3 } }) as const;
        await withFakeApi({ actorId: 'actor-charged-remembered', runFor }, async ({ client, startOrigins }) => {
            const startRun = async () => client.actor(FAKE_ACTOR_FULL_NAME).start();
            await shouldRestartWithApiOrigin({ client, run: await startRun() });

            await startRunWithFallbackOrigin(client, 'actor-charged-remembered', startRun);

            expect(startOrigins).toEqual([REQUEST_ORIGIN.MCP, REQUEST_ORIGIN.API]);
        });
    });

    // An Actor can know `MCP` and still reject `APIFY_AI`, so a crash is remembered per origin.
    it('keep the origin of a session whose origin the Actor did not crash on', async () => {
        await withFakeApi({ actorId: 'actor-per-origin', runFor: crashOn('APIFY_AI') }, async (api) => {
            const apifyAiClient = api.createClient(REQUEST_ORIGIN.APIFY_AI);
            const crashedRun = await apifyAiClient.actor(FAKE_ACTOR_FULL_NAME).start();
            await shouldRestartWithApiOrigin({ client: apifyAiClient, run: crashedRun });

            await startRunWithFallbackOrigin(api.client, 'actor-per-origin', async () =>
                api.client.actor(FAKE_ACTOR_FULL_NAME).start(),
            );

            expect(api.startOrigins).toEqual([REQUEST_ORIGIN.APIFY_AI, REQUEST_ORIGIN.MCP]);
        });
    });
});

describe('waiting for a run that crashes on its origin', () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it('returns the run that was started again', async () => {
        await withFakeApi({ actorId: 'actor-waited', runFor: crashOn('MCP') }, async ({ client, startOrigins }) => {
            const startRun = async () => client.actor(FAKE_ACTOR_FULL_NAME).start();
            const crashedRun = await startRun();

            const fetchResult = await fetchActorRunData({
                runId: crashedRun.id,
                waitSecs: 30,
                actorName: FAKE_ACTOR_FULL_NAME,
                client,
                restartRun: startRun,
            });

            expect(startOrigins).toEqual([REQUEST_ORIGIN.MCP, REQUEST_ORIGIN.API]);
            expect(fetchResult).toMatchObject({
                result: { structuredContent: { runId: 'run-2', status: 'SUCCEEDED' } },
            });
        });
    });

    it('returns the failed run when it failed for another reason', async () => {
        const runFor = () => ({ status: 'FAILED', log: PERMISSION_ERROR_LOG }) as const;
        await withFakeApi({ actorId: 'actor-waited-no-permission', runFor }, async ({ client, startOrigins }) => {
            const startRun = async () => client.actor(FAKE_ACTOR_FULL_NAME).start();
            const failedRun = await startRun();

            const fetchResult = await fetchActorRunData({
                runId: failedRun.id,
                waitSecs: 30,
                actorName: FAKE_ACTOR_FULL_NAME,
                client,
                restartRun: startRun,
            });

            expect(startOrigins).toEqual([REQUEST_ORIGIN.MCP]);
            expect(fetchResult).toMatchObject({ result: { structuredContent: { runId: 'run-1', status: 'FAILED' } } });
        });
    });

    // The two waits together must fit the wait the caller asked for, or the tool call outlasts its timeout.
    it('waits for the second run only for what is left of waitSecs', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-11-30T18:03:00.000Z'));
        const runFor = (origin: string) => ({ ...crashOn('MCP')(origin), isRunningAtStart: true });
        // Each wait takes 4 seconds: the first run crashes 4 seconds in.
        const onWait = () => vi.setSystemTime(Date.now() + 4000);
        await withFakeApi({ actorId: 'actor-waited-budget', runFor, onWait }, async ({ client, waits }) => {
            const startRun = async () => client.actor(FAKE_ACTOR_FULL_NAME).start();
            const crashedRun = await startRun();

            await fetchActorRunData({
                runId: crashedRun.id,
                waitSecs: 30,
                actorName: FAKE_ACTOR_FULL_NAME,
                client,
                restartRun: startRun,
            });

            expect(waits).toEqual([30, 26]);
        });
    });
});
