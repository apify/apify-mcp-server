import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

import { describe, expect, it, vi } from 'vitest';

import { type ApiFault, startApiFaultProxy } from '../../evals/agent/api_faults.js';

const USAGE_LIMIT_FAULT: ApiFault = {
    method: 'POST',
    path: '^/v2/actors/[^/]+/runs$',
    status: 403,
    body: {
        error: { type: 'platform-feature-disabled', message: "You've reached your monthly usage limit of $49.00" },
    },
};

type ReceivedRequest = { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };

/** Runs `test` against a proxy whose upstream is a local stand-in for the Apify API that records what reaches it. */
async function withProxy(
    faults: ApiFault[],
    test: (proxyUrl: string, received: ReceivedRequest[], getUnfiredFaults: () => ApiFault[]) => Promise<void>,
) {
    const received: ReceivedRequest[] = [];
    const upstream = createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => {
            body += chunk;
        });
        req.on('end', () => {
            received.push({ method: req.method, url: req.url, headers: req.headers, body });
            res.writeHead(200, { 'content-type': 'application/json' }).end('{"data":{"id":"user-1"}}');
        });
    });
    await new Promise<void>((resolve) => {
        upstream.listen(0, '127.0.0.1', resolve);
    });
    const upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
    const proxy = await startApiFaultProxy(faults, upstreamUrl);
    try {
        await test(proxy.url, received, proxy.getUnfiredFaults);
    } finally {
        await proxy.close();
        await new Promise<void>((resolve) => {
            upstream.close(() => resolve());
        });
    }
}

describe('API fault proxy', () => {
    it('answers a matching call with the fault, without reaching the API', async () => {
        await withProxy([USAGE_LIMIT_FAULT], async (proxyUrl, received, getUnfiredFaults) => {
            const response = await fetch(`${proxyUrl}/v2/actors/apify~rag-web-browser/runs?waitForFinish=30`, {
                method: 'POST',
                body: '{}',
            });

            expect(response.status).toBe(403);
            expect(await response.json()).toEqual(USAGE_LIMIT_FAULT.body);
            expect(received).toHaveLength(0);
            expect(getUnfiredFaults()).toEqual([]);
        });
    });

    it('passes a call on another path to the API as sent', async () => {
        await withProxy([USAGE_LIMIT_FAULT], async (proxyUrl, received, getUnfiredFaults) => {
            const response = await fetch(`${proxyUrl}/v2/actor-tasks/task-1/runs?build=latest`, {
                method: 'POST',
                headers: { authorization: 'Bearer apify_api_test', 'content-type': 'application/json' },
                body: '{"maxItems":1}',
            });

            expect(response.status).toBe(200);
            expect(await response.json()).toEqual({ data: { id: 'user-1' } });
            expect(received).toEqual([
                expect.objectContaining({
                    method: 'POST',
                    url: '/v2/actor-tasks/task-1/runs?build=latest',
                    headers: expect.objectContaining({ authorization: 'Bearer apify_api_test' }),
                    body: '{"maxItems":1}',
                }),
            ]);
            expect(getUnfiredFaults()).toEqual([USAGE_LIMIT_FAULT]);
        });
    });

    it('passes a call with another method on the fault path to the API', async () => {
        await withProxy([USAGE_LIMIT_FAULT], async (proxyUrl, received) => {
            const response = await fetch(`${proxyUrl}/v2/actors/apify~rag-web-browser/runs`);

            expect(response.status).toBe(200);
            expect(received).toEqual([expect.objectContaining({ method: 'GET' })]);
        });
    });

    it('closes the forwarded request when the caller gives up', async () => {
        let upstreamReached = false;
        let upstreamClosed = false;
        const upstream = createServer((req) => {
            upstreamReached = true;
            req.socket.on('close', () => {
                upstreamClosed = true;
            });
        });
        await new Promise<void>((resolve) => {
            upstream.listen(0, '127.0.0.1', resolve);
        });
        const proxy = await startApiFaultProxy([], `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);
        const controller = new AbortController();
        const call = fetch(`${proxy.url}/v2/datasets/ds-1/items`, { signal: controller.signal }).catch(() => undefined);
        await vi.waitFor(() => expect(upstreamReached).toBe(true));
        controller.abort();
        await call;

        await vi.waitFor(() => expect(upstreamClosed).toBe(true));
        await proxy.close();
        await new Promise<void>((resolve) => {
            upstream.close(() => resolve());
        });
    });
});
