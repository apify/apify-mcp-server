import { once } from 'node:events';
import type { IncomingMessage } from 'node:http';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ApifyClient, REQUEST_ORIGIN, REQUEST_ORIGIN_HEADER } from '../../src/apify_client.js';
import { APIFY_ERROR_TYPE_CANNOT_START_ACTOR_RUNS } from '../../src/const.js';
import { actorDefinitionCache } from '../../src/state.js';
import { getActorsAsTools, getMCPServersAsTools } from '../../src/tools/actors/actor_tools_factory.js';
import type { ActorDefinitionPruned, ActorInfo } from '../../src/types.js';
import { mockActor } from './helpers/actor_build_client.js';

const APIFY_CLIENT = { token: 'test-token' };

const MCP_PATH = '/mcp';
// A server with no tools does not know `tools/list`, so the request to list them fails.
const MCP_PATH_WITHOUT_TOOLS = '/mcp-without-tools';
const MCP_PATH_UNAVAILABLE = '/mcp-unavailable';
// Unlike any other failed connection, this one throws an error.
const MCP_PATH_OVER_USAGE_LIMIT = '/mcp-over-usage-limit';

/** Runs `run` with a local server in place of the Actors' MCP servers, and passes it the requests received so far. */
async function withMcpServer(run: (standbyUrl: string, mcpRequests: IncomingMessage[]) => Promise<void>) {
    const mcpRequests: IncomingMessage[] = [];
    const httpServer = createServer(async (request, response) => {
        mcpRequests.push(request);
        if (request.url === MCP_PATH_UNAVAILABLE) {
            response.writeHead(503).end();
            return;
        }
        if (request.url === MCP_PATH_OVER_USAGE_LIMIT) {
            const message = "You've reached your monthly usage limit.";
            const error = { type: APIFY_ERROR_TYPE_CANNOT_START_ACTOR_RUNS, message };
            response.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error }));
            return;
        }
        const mcpServer = new McpServer({ name: 'local-mcp-server', version: '1.0.0' });
        if (request.url === MCP_PATH) mcpServer.registerTool('search', {}, async () => ({ content: [] }));
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        await mcpServer.connect(transport);
        await transport.handleRequest(request, response);
    });
    await once(httpServer.listen(0, '127.0.0.1'), 'listening');
    const standbyUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
    // A local MCP server is accepted only together with a local API.
    vi.stubEnv('APIFY_API_BASE_URL', standbyUrl);
    try {
        await run(standbyUrl, mcpRequests);
    } finally {
        vi.unstubAllEnvs();
        httpServer.close();
        httpServer.closeAllConnections();
    }
}

function makeActorInfo(actorName: string, standbyUrl: string, webServerMcpPath = MCP_PATH): ActorInfo {
    const actor = mockActor({ id: `${actorName}-id`, standbyUrl, actorStandby: { isEnabled: true } });
    const definition: ActorDefinitionPruned = {
        id: actor.id,
        actorFullName: `apify/${actorName}`,
        buildTag: 'latest',
        readme: '',
        description: '',
        defaultRunOptions: actor.defaultRunOptions,
        webServerMcpPath,
        hasWebServerSchema: false,
    };
    return { webServerMcpPath, definition, actor };
}

describe('tools of Actors that are MCP servers', () => {
    it('keep the Actor and the URL of its MCP server for later calls', async () => {
        await withMcpServer(async (standbyUrl) => {
            const [tool] = await getMCPServersAsTools([makeActorInfo('github-mcp', standbyUrl)], APIFY_CLIENT);

            expect(tool).toMatchObject({
                actorId: 'github-mcp-id',
                actorFullName: 'apify/github-mcp',
                serverUrl: `${standbyUrl}${MCP_PATH}`,
            });
        });
    });

    it('are loaded for every Actor', async () => {
        await withMcpServer(async (standbyUrl) => {
            const actors = [makeActorInfo('github-mcp', standbyUrl), makeActorInfo('notion-mcp', standbyUrl)];

            const tools = await getMCPServersAsTools(actors, APIFY_CLIENT);

            expect(tools.map(({ name }) => name)).toEqual(['apify--github-mcp--search', 'apify--notion-mcp--search']);
        });
    });

    it.each([
        ['has no tools', MCP_PATH_WITHOUT_TOOLS],
        ['is unavailable', MCP_PATH_UNAVAILABLE],
        ['cannot start because the account is over its usage limit', MCP_PATH_OVER_USAGE_LIMIT],
    ])('are loaded for the other Actors when one MCP server %s', async (_reason, mcpPath) => {
        await withMcpServer(async (standbyUrl) => {
            const actors = [makeActorInfo('failing-mcp', standbyUrl, mcpPath), makeActorInfo('github-mcp', standbyUrl)];

            const tools = await getMCPServersAsTools(actors, APIFY_CLIENT);

            expect(tools.map(({ name }) => name)).toEqual(['apify--github-mcp--search']);
        });
    });

    it('are loaded for the other Actors when one MCP path leaves the standby origin', async () => {
        await withMcpServer(async (standbyUrl, mcpRequests) => {
            // The same server under another host name, so it would record a request that sends the token there.
            const offOriginHost = `localhost:${new URL(standbyUrl).port}`;
            const offOriginActor = makeActorInfo('off-origin-mcp', standbyUrl, `//${offOriginHost}${MCP_PATH}`);
            const githubActor = makeActorInfo('github-mcp', standbyUrl);

            const tools = await getMCPServersAsTools([offOriginActor, githubActor], APIFY_CLIENT);

            expect(tools.map(({ name }) => name)).toEqual(['apify--github-mcp--search']);
            expect(mcpRequests.map(({ headers }) => headers.host)).not.toContain(offOriginHost);
        });
    });
});

describe('connection to the MCP server of an Actor', () => {
    afterEach(() => vi.restoreAllMocks());

    it('uses the token and the request origin of the session', async () => {
        await withMcpServer(async (standbyUrl, mcpRequests) => {
            const { definition, actor } = makeActorInfo('github-mcp', standbyUrl);
            actorDefinitionCache.set(definition.actorFullName, { definition, info: actor });
            const apifyClient = new ApifyClient({ token: 'session-token', requestOrigin: REQUEST_ORIGIN.APIFY_AI });

            // A session loads its Actors by name.
            await getActorsAsTools([definition.actorFullName], apifyClient);

            // If the Actor were not cached, this would be an API request, which carries the same headers.
            expect(mcpRequests[0].url).toBe(MCP_PATH);
            expect(mcpRequests[0].headers.authorization).toBe('Bearer session-token');
            expect(mcpRequests[0].headers[REQUEST_ORIGIN_HEADER.toLowerCase()]).toBe(REQUEST_ORIGIN.APIFY_AI);
        });
    });

    it('is not made without a token', async () => {
        await withMcpServer(async (standbyUrl, mcpRequests) => {
            const tools = await getMCPServersAsTools([makeActorInfo('github-mcp', standbyUrl)], { token: undefined });

            expect(tools).toEqual([]);
            expect(mcpRequests).toHaveLength(0);
        });
    });

    it.each([
        ['the tools are loaded', MCP_PATH],
        ['loading the tools fails', MCP_PATH_WITHOUT_TOOLS],
    ])('is closed after %s', async (_outcome, mcpPath) => {
        const closeSpy = vi.spyOn(Client.prototype, 'close');

        await withMcpServer(async (standbyUrl) => {
            await getMCPServersAsTools([makeActorInfo('github-mcp', standbyUrl, mcpPath)], APIFY_CLIENT);

            expect(closeSpy).toHaveBeenCalledOnce();
        });
    });
});
