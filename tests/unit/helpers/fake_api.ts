import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { REQUEST_ORIGIN } from '../../../src/apify_client.js';
import { ApifyClient } from '../../../src/apify_client.js';

/** The part of a run log an Actor leaves when its Python SDK rejects `origin`, as SDK 2.3.0 to 3.4.1 print it. */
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

/** The failed run the fake API holds. */
export type FakeFailedRun = {
    /** The run's `meta.origin`: the request origin it was started with. */
    origin: string;
    log: string;
    /** The status of the log endpoint's response; 200 by default. */
    logStatus?: number;
    /** True when the log endpoint never answers. */
    isLogHanging?: boolean;
    statusMessage?: string;
};

/**
 * A local stand-in for the Apify API that holds one failed run, `FAKE_RUN_ID`, as `failedRun` says.
 * `createClient` makes a real client that sends `requestOrigin`, and `logRequestCount` counts the reads of
 * the run log.
 */
export type FakeApi = {
    createClient: (requestOrigin: REQUEST_ORIGIN) => ApifyClient;
    logRequestCount: () => number;
};

export const FAKE_RUN_ID = 'run-1';

export async function withFakeApi<T>(failedRun: FakeFailedRun, run: (api: FakeApi) => Promise<T>): Promise<T> {
    let logRequests = 0;

    const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const sendJson = (status: number, body: unknown) => {
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify(body));
        };
        const route = `${req.method} ${url.pathname}`;

        if (route === `GET /v2/actor-runs/${FAKE_RUN_ID}/log`) {
            logRequests++;
            if (failedRun.isLogHanging) return undefined;
            res.writeHead(failedRun.logStatus ?? 200, { 'content-type': 'text/plain; charset=utf-8' });
            return res.end(failedRun.log);
        }
        if (route === `GET /v2/actor-runs/${FAKE_RUN_ID}`) {
            return sendJson(200, {
                data: {
                    id: FAKE_RUN_ID,
                    actId: 'actor-id-1',
                    userId: 'user-1',
                    status: 'FAILED',
                    statusMessage: failedRun.statusMessage,
                    exitCode: 1,
                    startedAt: '2026-11-30T18:02:59.850Z',
                    finishedAt: '2026-11-30T18:03:02.690Z',
                    meta: { origin: failedRun.origin, userAgent: 'ApifyClient/2.26.0' },
                    stats: { runTimeSecs: 2.64 },
                    defaultDatasetId: 'dataset-1',
                    defaultKeyValueStoreId: 'kvs-1',
                },
            });
        }
        if (route === 'GET /v2/datasets/dataset-1') {
            return sendJson(200, { data: { id: 'dataset-1', itemCount: 0, fields: [] } });
        }
        if (route === 'GET /v2/key-value-stores/kvs-1/keys') {
            return sendJson(200, { data: { items: [], count: 0, limit: 1000, isTruncated: false } });
        }
        return sendJson(404, { error: { type: 'record-not-found', message: 'Record not found' } });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
        return await run({
            createClient: (requestOrigin) =>
                new ApifyClient({ token: 'test-token', baseUrl, maxRetries: 0, requestOrigin }),
            logRequestCount: () => logRequests,
        });
    } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}
