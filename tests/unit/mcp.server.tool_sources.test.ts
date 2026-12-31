import { InMemoryTaskStore } from '@modelcontextprotocol/sdk/experimental/tasks/stores/in-memory.js';
import { ApifyClient } from 'apify-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ActorsMcpServer } from '../../src/mcp/server.js';
import { actorNameToToolName } from '../../src/tools/actor_tool_naming.js';
import type { Input } from '../../src/types.js';
import { SERVER_MODE } from '../../src/types.js';
import type * as ToolsLoaderModule from '../../src/utils/tools_loader.js';
import { getActors } from '../../src/utils/tools_loader.js';
import { makeActorTool } from './helpers/mcp_server.js';

// Stub getActors so a load runs without a network fetch to the Apify platform.
vi.mock('../../src/utils/tools_loader.js', async (importOriginal) => {
    const actual = await importOriginal<typeof ToolsLoaderModule>();
    return { ...actual, getActors: vi.fn() };
});

vi.mocked(getActors).mockResolvedValue([]);

/** `toolSources` is private and has no reader yet; read it directly to assert it stays bounded. */
function toolSourceKeys(server: ActorsMcpServer): string[] {
    return [...(server as unknown as { toolSources: Map<string, unknown> }).toolSources.keys()];
}

/** The pending queue is private too; read it directly to assert reloads replace instead of append. */
function pendingToolKeys(server: ActorsMcpServer): string[] {
    const { pendingToolsUntilClientKnown } = server as unknown as {
        pendingToolsUntilClientKnown: Map<string, unknown>;
    };
    return [...pendingToolsUntilClientKnown.keys()];
}

const servers: ActorsMcpServer[] = [];

afterEach(async () => {
    while (servers.length > 0) {
        const server = servers.pop();
        await server?.close();
    }
});

function makeServer(options: Partial<ConstructorParameters<typeof ActorsMcpServer>[0]> = {}): ActorsMcpServer {
    const server = new ActorsMcpServer({
        taskStore: new InMemoryTaskStore(),
        setupSigintHandler: false,
        serverMode: SERVER_MODE.DEFAULT,
        telemetry: { enabled: false },
        ...options,
    });
    servers.push(server);
    return server;
}

const load = async (server: ActorsMcpServer, input: Input) =>
    server.loadToolsFromInput(input, new ApifyClient({ token: 'test-token' }));

describe('registerFetchedActorTools()', () => {
    it('retains one source per distinct input when the same input is loaded repeatedly', async () => {
        const server = makeServer();

        await load(server, { actors: ['apify/rag-web-browser'] });
        await load(server, { actors: ['apify/rag-web-browser'] });
        await load(server, { actors: ['apify/rag-web-browser'] });

        expect(toolSourceKeys(server)).toHaveLength(1);
    });

    it('treats inputs differing only in property order as the same source', async () => {
        const server = makeServer();

        await load(server, { actors: ['apify/rag-web-browser'], tools: ['docs'] });
        await load(server, { tools: ['docs'], actors: ['apify/rag-web-browser'] });

        expect(toolSourceKeys(server)).toHaveLength(1);
    });

    it('retains distinct inputs separately', async () => {
        const server = makeServer();

        await load(server, { actors: ['apify/rag-web-browser'] });
        await load(server, { actors: ['apify/website-content-crawler'] });

        expect(toolSourceKeys(server)).toHaveLength(2);
    });

    it('re-queues a reloaded input in place while the client is unknown', async () => {
        // A facade that never sees a legacy initialize (the stateless-only host shape) never drains
        // the pending queue, so a reload must replace its entry — like `toolSources` — not append.
        const server = makeServer();

        await load(server, { actors: ['apify/rag-web-browser'] });
        await load(server, { actors: ['apify/rag-web-browser'] });
        await load(server, { actors: ['apify/rag-web-browser'] });

        expect(pendingToolKeys(server)).toHaveLength(1);
    });
});

describe('Actor tool name collisions', () => {
    // A dot in a username becomes `-dot-`, so both of these Actors get the tool name `my-dot-org--my-actor`.
    const firstActor = { actorFullName: 'my.org/my-actor', actorId: 'first-actor-id' };
    const secondActor = { actorFullName: 'my-dot-org/my-actor', actorId: 'second-actor-id' };
    const firstToolName = actorNameToToolName(firstActor.actorFullName);
    const secondToolName = actorNameToToolName(secondActor.actorFullName);

    it('keeps the first Actor when tools are registered directly', () => {
        const server = makeServer();

        server.upsertTools([makeActorTool({ name: firstToolName, ...firstActor })]);
        server.upsertTools([makeActorTool({ name: secondToolName, ...secondActor })]);

        expect(server.tools.get(firstToolName)).toMatchObject(firstActor);
    });

    it('keeps the existing tool when another Actor loads on retry', async () => {
        const server = makeServer();
        vi.mocked(getActors)
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([makeActorTool({ name: firstToolName, ...firstActor })])
            .mockResolvedValueOnce([makeActorTool({ name: secondToolName, ...secondActor })]);

        await load(server, { actors: [secondActor.actorFullName] });
        await load(server, { actors: [firstActor.actorFullName] });
        await load(server, { actors: [secondActor.actorFullName] });

        const snapshot = await server.createRequestSnapshot(undefined);
        expect(server.tools.get(firstToolName)).toMatchObject(firstActor);
        expect(snapshot.tools.get(firstToolName)).toMatchObject(firstActor);
    });

    it('keeps the original tool when the same Actor name resolves to a different ID', async () => {
        const server = makeServer();
        const input = { actors: [firstActor.actorFullName] };
        vi.mocked(getActors)
            .mockResolvedValueOnce([makeActorTool({ name: firstToolName, ...firstActor })])
            .mockResolvedValueOnce([
                makeActorTool({ name: firstToolName, ...firstActor, actorId: secondActor.actorId }),
            ]);

        await load(server, input);
        await load(server, input);

        const snapshot = await server.createRequestSnapshot(undefined);
        expect(snapshot.tools.get(firstToolName)).toMatchObject(firstActor);
    });
});

describe('close()', () => {
    it('releases both retained source maps, so a later snapshot composes no tools', async () => {
        // Each retained source holds its fetched `ToolEntry` list with a compiled AJV validator per
        // tool, and neither map is drained while serving — close is the only release point, and a
        // long-lived host churning facades per session depends on it.
        const server = makeServer();
        await load(server, { tools: ['docs'] });
        expect((await server.createRequestSnapshot(undefined)).tools.size).toBeGreaterThan(0);

        await server.close();

        expect(toolSourceKeys(server)).toEqual([]);
        expect(pendingToolKeys(server)).toEqual([]);
        expect((await server.createRequestSnapshot(undefined)).tools.size).toBe(0);
    });
});
