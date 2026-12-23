import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { vi } from 'vitest';

const EMPTY_LIST_BODY = { data: { total: 0, offset: 0, limit: 10, count: 0, desc: false, items: [] } };
const NOT_FOUND_BODY = { error: { type: 'record-not-found', message: 'Record was not found' } };

/**
 * Sends the Apify API requests of `run` to a local server and passes the requests received so far to `run`.
 * A GET request is answered with an empty list, any other request with the API's 404 `record-not-found`.
 */
export async function withApiServer<T>(run: (apiRequests: IncomingMessage[]) => Promise<T>): Promise<T> {
    const apiRequests: IncomingMessage[] = [];
    const server = createServer((request, response) => {
        apiRequests.push(request);
        const isGet = request.method === 'GET';
        response.writeHead(isGet ? 200 : 404, { 'content-type': 'application/json' });
        response.end(JSON.stringify(isGet ? EMPTY_LIST_BODY : NOT_FOUND_BODY));
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    vi.stubEnv('APIFY_IS_AT_HOME', '');
    vi.stubEnv('APIFY_API_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    try {
        return await run(apiRequests);
    } finally {
        vi.unstubAllEnvs();
        server.close();
        server.closeAllConnections();
    }
}
