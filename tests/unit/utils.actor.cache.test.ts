import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActorDefinitionWithInfo } from '../../src/types.js';
import { ACTOR_TOOL_MODE } from '../../src/types.js';

vi.mock('../../src/tools/actors/actor_definition.js', () => ({ getActorDefinition: vi.fn() }));

import { actorDefinitionCache } from '../../src/state.js';
import { getActorDefinition } from '../../src/tools/actors/actor_definition.js';
import { getActorDefinitionCached, getActorToolResolutionCached } from '../../src/utils/actor.js';
import { mockApifyClient } from './helpers/tool_context.js';

const getActorDefinitionMock = vi.mocked(getActorDefinition);

// Each test uses a unique Actor name, so the shared module-level cache never collides between cases.
function seedCache(
    name: string,
    opts: {
        id?: string;
        webServerMcpPath?: string;
        isStandbyEnabled?: boolean;
        input?: unknown;
        hasWebServerSchema?: boolean;
    } = {},
): ActorDefinitionWithInfo {
    const id = opts.id ?? name;
    const entry = {
        definition: {
            id,
            actorFullName: name,
            ...(opts.webServerMcpPath && { webServerMcpPath: opts.webServerMcpPath }),
            ...(opts.input !== undefined && { input: opts.input }),
            hasWebServerSchema: opts.hasWebServerSchema ?? false,
        },
        info: {
            id,
            isPublic: true,
            ...(opts.isStandbyEnabled && {
                actorStandby: { isEnabled: true },
                standbyUrl: `https://${name.replace('/', '-')}.apify.actor`,
            }),
        },
    } as unknown as ActorDefinitionWithInfo;
    actorDefinitionCache.set(name, entry);
    return entry;
}

const client = mockApifyClient({ token: 'caller-token' });

beforeEach(() => {
    getActorDefinitionMock.mockReset();
});

describe('getActorDefinitionCached — API origin isolation', () => {
    it('fetches again for a server with another API origin instead of serving the cached definition', async () => {
        const cached = seedCache('acme/two-origins');
        const fetched = { definition: { id: 'other' }, info: { id: 'other', isPublic: true } };
        getActorDefinitionMock.mockResolvedValue(fetched as unknown as ActorDefinitionWithInfo);
        const otherOriginClient = mockApifyClient({
            token: 'caller-token',
            platformUrls: {
                apiBaseUrl: 'http://api.internal.example:3333',
                apiPublicBaseUrl: 'https://api.example.test',
                consoleBaseUrl: 'https://console.example.test',
            },
        });

        expect(await getActorDefinitionCached('acme/two-origins', otherOriginClient)).toBe(fetched);
        // The default origin still gets its own entry.
        expect(await getActorDefinitionCached('acme/two-origins', client)).toBe(cached);
    });
});

describe('getActorDefinitionCached — tenant isolation', () => {
    it('serves a cached public Actor to any caller', async () => {
        const cached = seedCache('acme/public-1');

        const result = await getActorDefinitionCached('acme/public-1', client);

        expect(result).toBe(cached);
        expect(getActorDefinitionMock).not.toHaveBeenCalled();
    });

    it('never caches a private Actor, so the platform checks every lookup', async () => {
        const privateActor = {
            definition: {},
            info: { isPublic: false, userId: 'owner-2' },
        } as unknown as ActorDefinitionWithInfo;
        getActorDefinitionMock.mockResolvedValueOnce(privateActor).mockResolvedValueOnce(null);

        await expect(getActorDefinitionCached('acme/private-owner', client)).resolves.toBe(privateActor);
        expect(actorDefinitionCache.get('acme/private-owner')).toBeNull();
        // The second caller acts for the same account, but the platform refuses its token.
        const scopedClient = mockApifyClient({ token: 'scoped-token' });
        await expect(getActorDefinitionCached('acme/private-owner', scopedClient)).resolves.toBeNull();
    });
});

describe('getActorDefinitionCached — caller-relative names', () => {
    // The platform resolves `~name` to the caller's own Actor, so one string names a different Actor per token.
    it('does not serve a cached public Actor for a "~name" lookup', async () => {
        const cached = seedCache('~website-scraper');
        const callersOwn = {
            definition: {},
            info: { isPublic: false, userId: 'caller-9' },
        } as unknown as ActorDefinitionWithInfo;
        getActorDefinitionMock.mockResolvedValue(callersOwn);

        const result = await getActorDefinitionCached('~website-scraper', client);

        expect(result).toBe(callersOwn);
        expect(result).not.toBe(cached);
        expect(getActorDefinitionMock).toHaveBeenCalledWith('~website-scraper', client);
    });

    // apify-client sends `/name` as `~name`.
    it('does not cache the Actor fetched for a "/name" lookup', async () => {
        getActorDefinitionMock.mockResolvedValue({
            definition: {},
            info: { isPublic: true, userId: 'owner-10' },
        } as unknown as ActorDefinitionWithInfo);

        await getActorDefinitionCached('/price-tracker', client);

        expect(actorDefinitionCache.get('/price-tracker')).toBeNull();
    });
});

describe('getActorDefinitionCached — names that are object keys', () => {
    it.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
        'looks up %s like any other name and keeps serving cached Actors',
        async (name) => {
            const ownNamesBefore = Object.getOwnPropertyNames(Object.prototype);
            try {
                const cached = seedCache(`acme/public-${name}`);
                getActorDefinitionMock.mockResolvedValue(null);

                await expect(getActorDefinitionCached(name, client)).resolves.toBeNull();
                expect(getActorDefinitionMock).toHaveBeenCalledWith(name, client);
                await expect(getActorDefinitionCached(`acme/public-${name}`, client)).resolves.toBe(cached);
                expect(Object.getOwnPropertyNames(Object.prototype)).toEqual(ownNamesBefore);
            } finally {
                for (const key of Object.getOwnPropertyNames(Object.prototype)) {
                    if (!ownNamesBefore.includes(key)) delete (Object.prototype as Record<string, unknown>)[key];
                }
            }
        },
    );
});

describe('getActorToolResolutionCached()', () => {
    it('classifies a cached MCP server Actor without resolving its MCP URL, so a path off its origin does not throw', async () => {
        seedCache('acme/mcp-public', {
            id: 'actorpub',
            webServerMcpPath: 'https://elsewhere.example/mcp',
            isStandbyEnabled: true,
        });

        const result = await getActorToolResolutionCached('acme/mcp-public', client);

        expect(result).toEqual({
            toolMode: ACTOR_TOOL_MODE.MCP,
            actorFullName: 'acme/mcp-public',
            interfaces: { input: false, mcp: true, server: false },
        });
        expect(getActorDefinitionMock).not.toHaveBeenCalled();
    });

    it('returns null for a non-existent Actor', async () => {
        getActorDefinitionMock.mockResolvedValue(null);

        await expect(getActorToolResolutionCached('acme/missing', client)).resolves.toBeNull();
    });

    it('returns RUN when standby is disabled despite a leftover webServerMcpPath', async () => {
        seedCache('acme/stale-path', { id: 'actorstale', webServerMcpPath: '/mcp' });

        await expect(getActorToolResolutionCached('acme/stale-path', client)).resolves.toEqual({
            toolMode: ACTOR_TOOL_MODE.RUN,
            actorFullName: 'acme/stale-path',
            interfaces: { input: true, mcp: false, server: false },
        });
    });

    it('reports both the input and HTTP interfaces for a server Actor with an input schema', async () => {
        seedCache('acme/input-and-http', {
            isStandbyEnabled: true,
            input: { type: 'object', properties: { url: { type: 'string' } } },
            hasWebServerSchema: true,
        });

        await expect(getActorToolResolutionCached('acme/input-and-http', client)).resolves.toEqual({
            toolMode: ACTOR_TOOL_MODE.RUN,
            actorFullName: 'acme/input-and-http',
            interfaces: { input: true, mcp: false, server: true },
        });
    });

    it('reports the server-only interface set and the canonical Actor full name when addressed by ID', async () => {
        const entry = seedCache('acme/standby-empty-by-id', {
            isStandbyEnabled: true,
            hasWebServerSchema: true,
        });
        actorDefinitionCache.set('aBcD1234', entry);

        await expect(getActorToolResolutionCached('aBcD1234', client)).resolves.toEqual({
            toolMode: ACTOR_TOOL_MODE.SERVER_ACTOR_WITHOUT_MCP,
            actorFullName: 'acme/standby-empty-by-id',
            interfaces: { input: false, mcp: false, server: true },
        });
    });
});
