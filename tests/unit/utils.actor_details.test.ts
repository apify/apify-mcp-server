import { ApifyApiError } from 'apify-client';
import type { AxiosResponse } from 'axios';
import { describe, expect, it, vi } from 'vitest';

import type { ApifyClient } from '../../src/apify_client.js';
import { CODE_RUNTIME_ACTOR_NAME } from '../../src/const.js';
import type { ActorInputSchema, ActorStore } from '../../src/types.js';
import { fetchActorDetails, getDefaultRunMemoryMbytes, resolveActorReadme } from '../../src/utils/actor_details.js';
import type * as ActorSearchModule from '../../src/utils/actor_search.js';
import { searchActorsByKeywords } from '../../src/utils/actor_search.js';
import {
    DEFAULT_INPUT,
    mockActor,
    mockActorBuildClient,
    mockBuild,
    mockDefaultBuild,
    mockStandbyActor,
    SEARCH_SCHEMA,
    STANDBY_BUILD_ID,
} from './helpers/actor_build_client.js';
import { mockApifyClient } from './helpers/tool_context.js';

vi.mock('../../src/utils/actor_search.js', () => ({
    searchActorsByKeywords: vi.fn().mockResolvedValue([]),
}));

function apifyApiError(status: number, message: string): ApifyApiError {
    return new ApifyApiError({ data: { error: { type: message, message } }, status } as AxiosResponse, 1);
}

function stubApifyClient(getActor: () => Promise<unknown>, getBuild = getActor): ApifyClient {
    return mockApifyClient({
        token: 'test-token',
        actor: () => ({
            get: getActor,
            defaultBuild: async () => ({ get: getBuild }),
        }),
    });
}

const OTHER_ACTOR = { username: 'someone', name: 'some-other-actor' };
const [CODE_RUNTIME_USERNAME, CODE_RUNTIME_NAME] = CODE_RUNTIME_ACTOR_NAME.split('/');
const CODE_RUNTIME_ACTOR = { username: CODE_RUNTIME_USERNAME, name: CODE_RUNTIME_NAME };

describe('resolveActorReadme()', () => {
    it('prefers the summary when present for a regular Actor', () => {
        const result = resolveActorReadme({
            actorInfo: OTHER_ACTOR,
            readme: '# Full',
            readmeSummary: 'Short summary.',
        });
        expect(result).toBe('Short summary.');
    });

    it('falls back to the full readme when there is no summary', () => {
        const result = resolveActorReadme({ actorInfo: OTHER_ACTOR, readme: '# Full' });
        expect(result).toBe('# Full');
    });

    it('always returns the full readme for apify/code-runtime, even with a summary present', () => {
        const result = resolveActorReadme({
            actorInfo: CODE_RUNTIME_ACTOR,
            readme: '# Full',
            readmeSummary: 'Short summary.',
        });
        expect(result).toBe('# Full');
    });

    it('ignores a blank summary', () => {
        expect(resolveActorReadme({ actorInfo: OTHER_ACTOR, readme: '# Full', readmeSummary: '   ' })).toBe('# Full');
    });
});

describe('fetchActorDetails()', () => {
    const RAW_PICTURE_URL = 'https://bucket.s3.amazonaws.com/picture.png';
    const stubActorWithPicture = () =>
        stubApifyClient(
            async () => mockActor({ pictureUrl: RAW_PICTURE_URL }),
            async () => ({ actorDefinition: { input: { type: 'object', properties: {} } } }),
        );

    it('uses the picture URL proxied by the Actor store and skips the Store search', async () => {
        vi.mocked(searchActorsByKeywords).mockClear();
        const actorStore: ActorStore = {
            getProxiedPictureUrl: (url) => `https://proxy.example.com/${url}`,
        };

        const result = await fetchActorDetails(stubActorWithPicture(), 'apify/web-scraper', { actorStore });

        expect(result?.actorInfo.pictureUrl).toBe(`https://proxy.example.com/${RAW_PICTURE_URL}`);
        expect(searchActorsByKeywords).not.toHaveBeenCalled();
    });

    it('falls back to the Store search picture URL when the Actor store cannot proxy pictures', async () => {
        vi.mocked(searchActorsByKeywords).mockResolvedValueOnce([
            { id: 'actor-id', pictureUrl: 'https://images.example.com/store-picture.webp' },
        ] as Awaited<ReturnType<typeof searchActorsByKeywords>>);

        const result = await fetchActorDetails(stubActorWithPicture(), 'apify/web-scraper');

        expect(result?.actorInfo.pictureUrl).toBe('https://images.example.com/store-picture.webp');
    });

    it('sends no call tracking with the picture Store search', async () => {
        const actual = await vi.importActual<typeof ActorSearchModule>('../../src/utils/actor_search.js');
        vi.mocked(searchActorsByKeywords).mockImplementationOnce(actual.searchActorsByKeywords);
        const store = { params: {}, list: vi.fn().mockResolvedValue({ items: [] }) };
        const storeSearchTracking = { traceId: 'thread-1', useCase: 'find a scraper' };
        const client = mockApifyClient({ ...stubActorWithPicture(), store: () => store, storeSearchTracking });

        await fetchActorDetails(client, 'apify/web-scraper');

        expect(store.list).toHaveBeenCalled();
        expect(store.params).not.toHaveProperty('_traceId');
        expect(store.params).not.toHaveProperty('_useCase');
    });

    it('shows the run memory the build sets in the Actor card', async () => {
        const client = stubApifyClient(
            async () => mockActor({ defaultRunOptions: { build: 'latest', memoryMbytes: 1024, timeoutSecs: 300 } }),
            async () => ({ actorDefinition: { input: { type: 'object', properties: {} }, minMemoryMbytes: 4096 } }),
        );

        const result = await fetchActorDetails(client, 'apify/web-scraper');

        expect(result?.actorCardStructured.defaultMemoryMbytes).toBe(4096);
    });

    // Regression: fetch-actor-details applied only the description and enum caps, so it showed another schema.
    it('returns the input schema an Actor tool is served with, keeping the Actor property names', async () => {
        const input = {
            type: 'object',
            required: ['search.query'],
            properties: {
                'search.query': {
                    type: 'string',
                    title: 'Query',
                    description: 'Search query',
                    prefill: 'coffee',
                    sectionCaption: 'Search',
                },
                internal: { type: 'string', title: 'Internal', description: 'Internal', editor: 'hidden' },
            },
        };
        const client = stubApifyClient(
            async () => mockActor(),
            async () => ({ actorDefinition: { input } }),
        );

        const result = await fetchActorDetails(client, 'someone/search');

        const inputSchema = result?.inputSchema as ActorInputSchema;
        expect(Object.keys(inputSchema.properties)).toEqual(['search.query']);
        expect(inputSchema.required).toEqual(['search.query']);
        expect(inputSchema).not.toHaveProperty('$id');
        expect(inputSchema.properties['search.query']).not.toHaveProperty('sectionCaption');
        expect(inputSchema.properties['search.query']).not.toHaveProperty('prefill');
    });

    it('returns null on a genuine 404 (Actor does not exist)', async () => {
        const client = stubApifyClient(() => Promise.reject(apifyApiError(404, 'Actor was not found')));

        const result = await fetchActorDetails(client, 'apify/no-such-actor');

        expect(result).toBeNull();
    });

    it('propagates a permission denial from the default build read', async () => {
        const client = mockApifyClient({
            actor: () => ({
                get: async () => mockActor(),
                defaultBuild: async () => {
                    throw apifyApiError(403, 'insufficient-permissions');
                },
            }),
        });

        await expect(fetchActorDetails(client, 'acme/mcp-server')).rejects.toMatchObject({ statusCode: 403 });
    });

    it('propagates a 401 (invalid/expired token) instead of reporting not-found', async () => {
        const client = stubApifyClient(() => Promise.reject(apifyApiError(401, 'Authentication token is not valid')));

        await expect(fetchActorDetails(client, 'apify/instagram-scraper')).rejects.toMatchObject({ statusCode: 401 });
    });
});

describe('fetchActorDetails() reads the server interface from the standby build', () => {
    // Build resolution is covered in `tools.actor_definition.test.ts`; these cases cover only this reader's wiring.
    const STANDBY_DEFINITION = {
        actorSpecification: 1,
        name: 'mcp-server',
        version: '2.0',
        readme: '# Standby build README',
        input: { type: 'object', properties: { url: { type: 'string' } } },
        webServerMcpPath: '/mcp',
        webServerSchema: SEARCH_SCHEMA,
    };

    it('takes the API schema from the tagged standby build and the input schema and README from the default build', async () => {
        const { apifyClient } = mockActorBuildClient({
            actor: mockStandbyActor('beta', { taggedBuilds: { beta: { buildId: STANDBY_BUILD_ID } } }),
            defaultBuild: mockDefaultBuild(),
            builds: { [STANDBY_BUILD_ID]: mockBuild(STANDBY_BUILD_ID, STANDBY_DEFINITION) },
        });

        const result = await fetchActorDetails(apifyClient, 'acme/mcp-server');

        expect(result).toMatchObject({
            webServerMcpPath: '/mcp',
            webServerSchema: SEARCH_SCHEMA,
            inputSchema: DEFAULT_INPUT,
            readme: '# Default build README',
        });
    });

    it("serves no API schema, not the default build's, when the standby build is deleted", async () => {
        const { apifyClient } = mockActorBuildClient({
            actor: mockStandbyActor('beta', { taggedBuilds: { beta: { buildId: STANDBY_BUILD_ID } } }),
            defaultBuild: mockDefaultBuild(),
            builds: { [STANDBY_BUILD_ID]: undefined },
        });

        const result = await fetchActorDetails(apifyClient, 'acme/mcp-server');

        expect(result).toMatchObject({ inputSchema: DEFAULT_INPUT, readme: '# Default build README' });
        expect(result?.webServerSchema).toBeUndefined();
        expect(result?.webServerMcpPath).toBeUndefined();
    });

    it('propagates a 403 from the standby build read instead of reporting not-found', async () => {
        const { apifyClient, buildGet } = mockActorBuildClient({
            actor: mockStandbyActor('beta', { taggedBuilds: { beta: { buildId: STANDBY_BUILD_ID } } }),
            defaultBuild: mockDefaultBuild(),
        });
        buildGet.mockRejectedValue(apifyApiError(403, 'Insufficient permissions'));

        await expect(fetchActorDetails(apifyClient, 'acme/mcp-server')).rejects.toMatchObject({ statusCode: 403 });
    });
});

describe('getDefaultRunMemoryMbytes() follows the platform order', () => {
    const actorWithDefaultMemory = (memoryMbytes: number) =>
        mockActor({ defaultRunOptions: { build: 'latest', memoryMbytes, timeoutSecs: 300 } });

    it("uses the Actor's default run memory when the build sets no memory", () => {
        expect(getDefaultRunMemoryMbytes(actorWithDefaultMemory(2048), {})).toBe(2048);
    });

    it("prefers the build's default memory over the Actor's", () => {
        expect(getDefaultRunMemoryMbytes(actorWithDefaultMemory(4096), { defaultMemoryMbytes: 1024 })).toBe(1024);
    });

    it("raises the memory to the build's minimum", () => {
        expect(getDefaultRunMemoryMbytes(actorWithDefaultMemory(1024), { minMemoryMbytes: 4096 })).toBe(4096);
    });

    it("lowers the memory to the build's maximum", () => {
        expect(getDefaultRunMemoryMbytes(actorWithDefaultMemory(8192), { maxMemoryMbytes: 4096 })).toBe(4096);
    });

    it('returns nothing when the build computes the memory from the input', () => {
        const actorDefinition = { defaultMemoryMbytes: "get(input, 'startUrls.length', 1) * 1024" };

        expect(getDefaultRunMemoryMbytes(actorWithDefaultMemory(1024), actorDefinition)).toBeUndefined();
    });
});
