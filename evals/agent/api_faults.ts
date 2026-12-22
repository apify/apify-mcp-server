/**
 * A local stand-in for the Apify API that answers chosen calls with a fixed response and passes every other request
 * on to the real API. An eval case uses it to put the MCP server in a state the live API can't produce on demand,
 * such as an account blocked by its monthly usage limit, while the server's own code still handles the answer.
 */

import { createServer, request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AddressInfo } from 'node:net';

import { z } from 'zod';

function isRegExp(pattern: string): boolean {
    try {
        new RegExp(pattern);
        return true;
    } catch {
        return false;
    }
}

/** One API call the proxy answers itself: `method` and a regular expression on the path, without the query. */
export const ApiFaultValidator = z.strictObject({
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    path: z.string().min(1).refine(isRegExp, 'path must be a regular expression'),
    status: z.number().int().min(100).max(599),
    /** Sent as JSON. */
    body: z.unknown(),
});

export type ApiFault = z.infer<typeof ApiFaultValidator>;

export type ApiFaultProxy = {
    /** Base URL to point the MCP server's `APIFY_API_BASE_URL` at. */
    url: string;
    /** The faults that answered no request. */
    getUnfiredFaults: () => ApiFault[];
    close: () => Promise<void>;
};

/** Starts the proxy on a free loopback port. Requests that match no fault go to `upstreamBaseUrl` unchanged. */
export async function startApiFaultProxy(faults: ApiFault[], upstreamBaseUrl: string): Promise<ApiFaultProxy> {
    const matchers = faults.map((fault) => ({ fault, path: new RegExp(fault.path) }));
    const firedFaults = new Set<ApiFault>();
    const upstream = new URL(upstreamBaseUrl);
    const sendUpstream = upstream.protocol === 'https:' ? httpsRequest : httpRequest;

    function forward(req: IncomingMessage, res: ServerResponse): void {
        const upstreamReq = sendUpstream(
            {
                protocol: upstream.protocol,
                hostname: upstream.hostname,
                port: upstream.port || undefined,
                method: req.method,
                path: req.url,
                headers: { ...req.headers, host: upstream.host },
            },
            (upstreamRes) => {
                res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
                upstreamRes.pipe(res);
            },
        );
        upstreamReq.on('error', () => {
            if (!res.headersSent) res.writeHead(502);
            res.end();
        });
        // A caller that gives up must not leave the forwarded request open.
        res.on('close', () => upstreamReq.destroy());
        req.pipe(upstreamReq);
    }

    const server = createServer((req, res) => {
        const { pathname } = new URL(req.url ?? '/', 'http://localhost');
        const match = matchers.find(({ fault, path }) => fault.method === req.method && path.test(pathname));
        if (!match) {
            forward(req, res);
            return;
        }
        firedFaults.add(match.fault);
        req.resume();
        res.writeHead(match.fault.status, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(match.fault.body ?? {}));
    });

    await new Promise<void>((resolve) => {
        server.listen(0, '127.0.0.1', resolve);
    });
    const { port } = server.address() as AddressInfo;

    return {
        url: `http://127.0.0.1:${port}`,
        getUnfiredFaults: () => faults.filter((fault) => !firedFaults.has(fault)),
        close: async () =>
            new Promise<void>((resolve) => {
                // The MCP server's HTTP client keeps connections open; without this, close waits for them.
                server.closeAllConnections();
                server.close(() => resolve());
            }),
    };
}
