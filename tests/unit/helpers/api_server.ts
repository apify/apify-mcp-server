import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';

import { vi } from 'vitest';

const NOT_FOUND_BODY = { error: { type: 'record-not-found', message: 'Record was not found' } };

export type ApiRequest = IncomingMessage & { body: string };

/**
 * Sends the Apify API requests of `run` to a local server and passes the requests received so far to `run`.
 * `responseBodies` maps a method and URL, such as `GET /v2/users/me`, to a 200 response body or a promise of it. Without
 * one, a GET request is answered with `[]`, like an empty dataset, any other with the API's 404 `record-not-found`.
 */
export async function withApiServer<T>(
    run: (apiRequests: ApiRequest[]) => Promise<T>,
    responseBodies: Record<string, unknown> = {},
): Promise<T> {
    const apiRequests: ApiRequest[] = [];
    const server = createServer(async (request, response) => {
        apiRequests.push(Object.assign(request, { body: await text(request) }));
        const defaultBody = request.method === 'GET' ? [] : NOT_FOUND_BODY;
        const responseBody = (await responseBodies[`${request.method} ${request.url}`]) ?? defaultBody;
        response.writeHead(responseBody === NOT_FOUND_BODY ? 404 : 200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(responseBody));
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    vi.stubEnv('APIFY_API_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    try {
        return await run(apiRequests);
    } finally {
        vi.unstubAllEnvs();
        server.close();
        server.closeAllConnections();
    }
}
