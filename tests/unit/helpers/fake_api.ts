import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { ApifyClient, REQUEST_ORIGIN, REQUEST_ORIGIN_HEADER } from '../../../src/apify_client.js';

/** The end of the run log of an Actor whose Python SDK rejects `origin`, as SDK 2.3.0 to 3.4.1 print it. */
export function originCrashLog(origin: string): string {
    return [
        '2026-11-30T18:03:02.376Z [apify] INFO  Initializing Actor ({"apify_sdk_version": "3.0.3"})',
        '2026-11-30T18:03:02.612Z pydantic_core._pydantic_core.ValidationError: 1 validation error for nullable[ActorRun]',
        '2026-11-30T18:03:02.612Z meta.origin',
        `2026-11-30T18:03:02.613Z   Input should be 'DEVELOPMENT', 'WEB', 'API', 'SCHEDULER', 'TEST', 'WEBHOOK', 'ACTOR', 'STANDBY' or 'CLI' [type=enum, input_value='${origin}', input_type=str]`,
        '2026-11-30T18:03:02.613Z     For further information visit https://errors.pydantic.dev/2.13/v/enum',
        '',
    ].join('\n');
}

/** How a run the fake API starts goes. */
export type FakeRun = {
    /** The status the run ends with. */
    status: 'SUCCEEDED' | 'FAILED';
    /** True when the run is RUNNING until a request waits for it to finish. */
    isRunningAtStart?: boolean;
    log?: string;
    /** The status of the log endpoint's response; 200 by default. */
    logStatus?: number;
    chargedEventCounts?: Record<string, number>;
    datasetItemCount?: number;
};

/** An Actor that crashes on `crashOrigin` and succeeds with any other origin, writing five dataset items. */
export function crashOn(crashOrigin: string): (origin: string) => FakeRun {
    return (origin) =>
        origin === crashOrigin
            ? { status: 'FAILED', log: originCrashLog(origin) }
            : { status: 'SUCCEEDED', datasetItemCount: 5 };
}

/**
 * A local stand-in for the Apify API with one Actor (`jdtpnjtp/amazon-reviews`, ID `actorId`) and one task
 * of it (`task-1`). Every run start is answered with a run that goes as `runFor` says for the request
 * origin the start was sent with. `client` is a real session client sending `MCP`; `createClient` makes
 * one sending another origin. `startOrigins` lists the origin of each run start, `waits` the
 * `waitForFinish` of each request that waited for a run, and `logRequestCount` counts log reads.
 */
export type FakeApi = {
    client: ApifyClient;
    createClient: (requestOrigin: REQUEST_ORIGIN) => ApifyClient;
    startOrigins: string[];
    waits: number[];
    logRequestCount: () => number;
};

export const FAKE_ACTOR_FULL_NAME = 'jdtpnjtp/amazon-reviews';

type StartedRun = FakeRun & { id: string; origin: string; hasBeenWaitedFor: boolean };

export async function withFakeApi<T>(
    options: {
        actorId: string;
        runFor: (origin: string) => FakeRun;
        /** Called before a request that waits for a run is answered. */
        onWait?: () => void;
    },
    run: (api: FakeApi) => Promise<T>,
): Promise<T> {
    const { actorId, runFor, onWait } = options;
    const runs = new Map<string, StartedRun>();
    const startOrigins: string[] = [];
    const waits: number[] = [];
    let logRequests = 0;

    const toRunDocument = (started: StartedRun) => ({
        id: started.id,
        actId: actorId,
        userId: 'user-1',
        status: started.isRunningAtStart && !started.hasBeenWaitedFor ? 'RUNNING' : started.status,
        exitCode: started.status === 'FAILED' ? 1 : 0,
        startedAt: '2026-11-30T18:02:59.850Z',
        finishedAt: '2026-11-30T18:03:02.690Z',
        meta: { origin: started.origin, userAgent: 'ApifyClient/2.26.0' },
        stats: { runTimeSecs: 2.64 },
        defaultDatasetId: `dataset-${started.id}`,
        defaultKeyValueStoreId: `kvs-${started.id}`,
        chargedEventCounts: started.chargedEventCounts,
    });

    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const sendJson = (status: number, body: unknown, headers: Record<string, string> = {}) => {
            res.writeHead(status, { 'content-type': 'application/json', ...headers });
            res.end(JSON.stringify(body));
        };
        const route = `${req.method} ${url.pathname}`;

        if (/^POST \/v2\/(actors|actor-tasks)\/[^/]+\/runs$/.test(route)) {
            const origin = String(req.headers[REQUEST_ORIGIN_HEADER.toLowerCase()]);
            startOrigins.push(origin);
            const started = { ...runFor(origin), id: `run-${runs.size + 1}`, origin, hasBeenWaitedFor: false };
            runs.set(started.id, started);
            req.resume();
            return sendJson(201, { data: toRunDocument(started) });
        }

        const runMatch = /^GET \/v2\/actor-runs\/([^/]+)(\/log)?$/.exec(route);
        const started = runMatch ? runs.get(runMatch[1]) : undefined;
        if (started && runMatch?.[2]) {
            logRequests++;
            res.writeHead(started.logStatus ?? 200, { 'content-type': 'text/plain; charset=utf-8' });
            return res.end(started.log ?? '');
        }
        if (started) {
            if (url.searchParams.has('waitForFinish')) {
                waits.push(Number(url.searchParams.get('waitForFinish')));
                onWait?.();
                started.hasBeenWaitedFor = true;
            }
            return sendJson(200, { data: toRunDocument(started) });
        }

        const datasetMatch = /^GET \/v2\/datasets\/dataset-([^/]+)(\/items)?$/.exec(route);
        const itemCount = datasetMatch ? (runs.get(datasetMatch[1])?.datasetItemCount ?? 0) : 0;
        if (datasetMatch?.[2]) {
            return sendJson(200, itemCount > 0 ? [{ url: 'https://example.com' }] : [], {
                'x-apify-pagination-total': String(itemCount),
                'x-apify-pagination-offset': '0',
                'x-apify-pagination-count': String(Math.min(itemCount, 1)),
                'x-apify-pagination-limit': '1',
            });
        }
        if (datasetMatch)
            return sendJson(200, { data: { id: `dataset-${datasetMatch[1]}`, itemCount, fields: ['url'] } });

        if (/^GET \/v2\/key-value-stores\/[^/]+\/keys$/.test(route)) {
            return sendJson(200, { data: { items: [], count: 0, limit: 1000, isTruncated: false } });
        }
        if (/^GET \/v2\/actors\/[^/]+$/.test(route)) {
            return sendJson(200, { data: { id: actorId, username: 'jdtpnjtp', name: 'amazon-reviews' } });
        }
        if (/^GET \/v2\/actor-tasks\/[^/]+$/.test(route)) {
            return sendJson(200, { data: { id: 'task-1', actId: actorId, name: 'my-task' } });
        }
        return sendJson(404, { error: { type: 'record-not-found', message: 'Record not found' } });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const createClient = (requestOrigin: REQUEST_ORIGIN) =>
        new ApifyClient({ token: 'test-token', baseUrl, maxRetries: 0, requestOrigin });

    try {
        return await run({
            client: createClient(REQUEST_ORIGIN.MCP),
            createClient,
            startOrigins,
            waits,
            logRequestCount: () => logRequests,
        });
    } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}
