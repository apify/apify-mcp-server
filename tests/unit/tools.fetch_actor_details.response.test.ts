import { ApifyApiError } from 'apify-client';
import type { AxiosResponse } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import {
    actorDetailsOutputDefaults,
    buildActorDetailsTextResponse,
    buildActorNotFoundResponse,
    buildActorNotRunnableGuidance,
    buildFetchActorDetailsResult,
} from '../../src/tools/actors/fetch_actor_details.js';
import { actorDetailsOutputSchema } from '../../src/tools/structured_output_schemas.js';
import { formatActorToStructuredCard } from '../../src/utils/actor_card.js';
import type * as ActorDetailsModule from '../../src/utils/actor_details.js';
import type { ActorDetailsResult } from '../../src/utils/actor_details.js';
import { fetchActorDetails } from '../../src/utils/actor_details.js';
import { VERBATIM_LINKS_NUDGE } from '../../src/utils/console_link.js';
import { FREE_ACTOR_TEXT } from '../../src/utils/pricing_info.js';
import { getUserInfoCached } from '../../src/utils/userid_cache.js';
import { mockActor } from './helpers/actor_build_client.js';
import {
    expectSchemaConformingStructuredContent,
    mockApifyClient,
    mockUserInfo,
    stubToolCallContext,
    textOf,
} from './helpers/tool_context.js';

vi.mock('../../src/utils/actor_details.js', async () => {
    const actual = await vi.importActual<Record<string, unknown>>('../../src/utils/actor_details.js');
    return {
        ...actual,
        fetchActorDetails: vi.fn(),
    };
});

vi.mock('../../src/utils/userid_cache.js', () => ({
    getUserInfoCached: vi.fn(),
}));

const MOCK_DETAILS = {
    actorInfo: {
        id: 'actor-id-1',
        name: 'example-mcp-server',
        username: 'apify',
        title: 'Example MCP Server',
        description: 'An example MCP server actor.',
        categories: ['MCP Servers'],
    },
    actorCard: '# Actor card',
    actorCardStructured: {
        id: 'actor-id-1',
        fullName: 'apify/example-mcp-server',
        url: 'https://apify.com/apify/example-mcp-server',
        title: 'Example MCP Server',
        description: 'An example MCP server actor.',
        categories: ['MCP Servers'],
        isDeprecated: false,
        developer: { username: 'apify', isOfficialApify: true, url: 'https://apify.com/apify' },
    },
    inputSchema: { type: 'object', properties: {} },
    readme: '# Example MCP Server',
    readmeSummary: 'Short summary.',
} as unknown as ActorDetailsResult;

describe('buildActorDetailsTextResponse()', () => {
    describe('with a Console link context', () => {
        const linkContext = {};
        const inputSchemaOnlyOutput = {
            ...actorDetailsOutputDefaults,
            description: false,
            stats: false,
            pricing: false,
            rating: false,
            metadata: false,
            readme: false,
        };

        it('links to the Console Actor page for an input-schema-only result', () => {
            const { texts } = buildActorDetailsTextResponse({
                details: MOCK_DETAILS,
                output: inputSchemaOnlyOutput,
                linkContext,
            });

            expect(texts.join('\n')).toContain('https://console.apify.com/actors/actor-id-1');
            expect(texts).toContain(VERBATIM_LINKS_NUDGE);
        });

        it('appends the verbatim-links nudge as the last text when the Actor card is returned', () => {
            const { texts } = buildActorDetailsTextResponse({
                details: MOCK_DETAILS,
                output: { ...inputSchemaOnlyOutput, metadata: true },
                linkContext,
            });

            expect(texts.at(-1)).toBe(VERBATIM_LINKS_NUDGE);
        });
    });

    describe('with facts the mirror alone does not state', () => {
        const noOutput = {
            ...actorDetailsOutputDefaults,
            description: false,
            stats: false,
            pricing: false,
            rating: false,
            metadata: false,
            inputSchema: false,
            readme: false,
        };

        it('says runs are charged for platform usage when the pricing model is FREE', () => {
            const details = {
                ...MOCK_DETAILS,
                actorCardStructured: { ...MOCK_DETAILS.actorCardStructured, pricing: { model: 'FREE' as const } },
            };

            const { texts } = buildActorDetailsTextResponse({ details, output: { ...noOutput, pricing: true } });

            expect(texts).toContain(FREE_ACTOR_TEXT);
        });

        it('says the README is a summary when the summary is returned', () => {
            const { texts, structuredContent } = buildActorDetailsTextResponse({
                details: MOCK_DETAILS,
                output: { ...noOutput, readme: true },
            });

            expect(structuredContent.readme).toBe(MOCK_DETAILS.readmeSummary);
            expect(texts).toHaveLength(1);
        });

        it('adds no README text when the full README is returned', () => {
            const { texts, structuredContent } = buildActorDetailsTextResponse({
                details: { ...MOCK_DETAILS, readmeSummary: undefined },
                output: { ...noOutput, readme: true },
            });

            expect(structuredContent.readme).toBe(MOCK_DETAILS.readme);
            expect(texts).toEqual([]);
        });
    });
});

describe('buildFetchActorDetailsResult()', () => {
    beforeEach(() => {
        vi.mocked(fetchActorDetails).mockReset();
        vi.mocked(getUserInfoCached).mockReset();
        vi.mocked(fetchActorDetails).mockResolvedValue(MOCK_DETAILS);
    });

    // pricing: false → the users/me lookup is needed only for Console UI tokens.
    // call-actor loaded so these unrelated assertions aren't perturbed by the not-runnable guidance.
    const callWithToken = async (apifyToken: string) => {
        const result = await buildFetchActorDetailsResult({
            ...stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { inputSchema: true } },
                mockApifyClient(),
                { loadedToolNames: [HELPER_TOOLS.ACTOR_CALL] },
            ),
            apifyToken,
        });
        return result as { content: { type: string; text: string }[] };
    };

    it('skips the users/me lookup for API tokens when pricing is not rendered', async () => {
        const { content } = await callWithToken('apify_api_test');

        expect(getUserInfoCached).not.toHaveBeenCalled();
        expect(content[1].text).toContain('https://apify.com/apify/example-mcp-server/input');
        expect(content).toHaveLength(2);
    });

    it('resolves the link context for Console UI tokens', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());

        await callWithToken('apify_ui_test');

        expect(getUserInfoCached).toHaveBeenCalledOnce();
        expect(vi.mocked(fetchActorDetails).mock.calls[0][2]?.cardOptions?.linkContext).toBeDefined();
    });

    const paidDeprecatedActor = mockActor({
        name: 'example-mcp-server',
        username: 'apify',
        description: 'An example MCP server Actor.',
        isDeprecated: true,
        categories: ['AI'],
        pricingInfos: [
            {
                pricingModel: 'PAY_PER_EVENT',
                pricingPerEvent: {
                    actorChargeEvents: {
                        'apify-actor-start': { eventTitle: 'Actor Start', eventPriceUsd: 0.25 },
                    },
                },
                startedAt: new Date(0),
                createdAt: new Date(0),
                apifyMarginPercentage: 0.2,
            },
        ],
    });
    const selectableSections = [
        'pricing',
        'defaultMemoryMbytes',
        'actorStartCostAtDefaultMemoryUsd',
        'developer',
        'categories',
        'modifiedAt',
        'isDeprecated',
        'description',
    ];

    const callWithOutput = async (output: Record<string, boolean>) => {
        vi.mocked(fetchActorDetails).mockImplementation(async (_client, _actorName, options) => ({
            ...MOCK_DETAILS,
            actorCardStructured: formatActorToStructuredCard(paidDeprecatedActor, options?.cardOptions, 4096),
        }));
        const result = await buildFetchActorDetailsResult(
            stubToolCallContext({ actor: 'apify/example-mcp-server', output }, mockApifyClient()),
        );
        expectSchemaConformingStructuredContent(result, actorDetailsOutputSchema);
        return (result as { structuredContent: { actorInfo: Record<string, unknown> } }).structuredContent.actorInfo;
    };

    it('returns only the requested sections in structuredContent.actorInfo', async () => {
        const actorInfo = await callWithOutput({ stats: true });

        expect(actorInfo.stats).toBeDefined();
        for (const section of selectableSections) {
            expect(actorInfo).not.toHaveProperty(section);
        }
    });

    it('returns every section in structuredContent.actorInfo when output is an empty object', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());

        const actorInfo = await callWithOutput({});

        expect(actorInfo).toMatchObject({
            description: paidDeprecatedActor.description,
            developer: { username: 'apify', isOfficialApify: true },
            categories: ['AI'],
            modifiedAt: paidDeprecatedActor.modifiedAt.toISOString(),
            isDeprecated: true,
            pricing: { model: 'PAY_PER_EVENT', events: [{ title: 'Actor Start', priceUsd: 0.25 }] },
            defaultMemoryMbytes: 4096,
            actorStartCostAtDefaultMemoryUsd: 1,
        });
    });

    it.each([
        { status: 404, type: 'record-not-found' },
        { status: 403, type: 'unknown-build-tag' },
    ])('returns stats without build schemas when defaultBuild reports $type', async ({ status, type }) => {
        const actual = await vi.importActual<typeof ActorDetailsModule>('../../src/utils/actor_details.js');
        vi.mocked(fetchActorDetails).mockImplementationOnce(actual.fetchActorDetails);
        const actor = mockActor({ username: 'apify', name: 'example-mcp-server' });
        const result = await buildFetchActorDetailsResult({
            ...stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { stats: true, inputSchema: true, outputSchema: true } },
                mockApifyClient({
                    actor: () => ({
                        get: async () => actor,
                        defaultBuild: async () => {
                            throw new ApifyApiError({ data: { error: { type } }, status } as AxiosResponse, 1);
                        },
                    }),
                }),
            ),
            actorStore: { getProxiedPictureUrl: (url) => url },
        });

        expect(result).not.toHaveProperty('isError', true);
        expectSchemaConformingStructuredContent(result, actorDetailsOutputSchema);
        expect(result.structuredContent).toMatchObject({
            actorInfo: { id: actor.id, stats: { totalUsers: 0, monthlyUsers: 0 } },
        });
        const wireContent = JSON.parse(textOf(result.content![0]));
        expect(wireContent).not.toHaveProperty('inputSchema');
        expect(wireContent).not.toHaveProperty('outputSchema');
    });

    // The direct buildActorNotFoundResponse() tests below cannot see whether this function
    // forwards the session's tool names, so a hardcoded [] here would go unnoticed.
    it('forwards the session tool names to the not-found response', async () => {
        vi.mocked(fetchActorDetails).mockResolvedValue(null as unknown as ActorDetailsResult);

        // output narrowed as in callWithToken above: pricing: false skips the users/me lookup.
        const notFoundArgs = { actor: 'jane.doe/typo', output: { inputSchema: true } };
        const served = await buildFetchActorDetailsResult(
            stubToolCallContext(notFoundArgs, mockApifyClient(), { loadedToolNames: [HELPER_TOOLS.STORE_SEARCH] }),
        );
        const unserved = await buildFetchActorDetailsResult(
            stubToolCallContext(notFoundArgs, mockApifyClient(), { loadedToolNames: [] }),
        );

        expect((served.content ?? []).map(textOf).join('\n')).toContain(HELPER_TOOLS.STORE_SEARCH);
        expect((unserved.content ?? []).map(textOf).join('\n')).not.toContain(HELPER_TOOLS.STORE_SEARCH);
    });

    // Regression: a 401 (invalid/expired APIFY_TOKEN) must not surface as "Actor ... was not
    // found" — that message wrongly nudges the caller to retry search-actors instead of fixing
    // the credential. fetchActorDetails() is expected to propagate auth errors (see
    // utils.actor_details.test.ts); this asserts the tool handler doesn't swallow them either.
    it('propagates a 401 from fetchActorDetails instead of returning the not-found response', async () => {
        vi.mocked(fetchActorDetails).mockRejectedValue(
            Object.assign(new Error('Authentication token is not valid'), {
                statusCode: 401,
            }),
        );

        await expect(callWithToken('apify_api_test')).rejects.toMatchObject({ statusCode: 401 });
    });

    it('returns the Actor card through a single JSON text block', async () => {
        const result = await buildFetchActorDetailsResult(
            stubToolCallContext({ actor: 'apify/example-mcp-server', output: { metadata: true } }, mockApifyClient(), {
                loadedToolNames: [HELPER_TOOLS.ACTOR_CALL],
            }),
        );
        const content = (result.content ?? []).map(textOf);

        expect(content).toHaveLength(1);
        expect(JSON.parse(content[0])).toEqual(result.structuredContent);
    });

    it('appends not-runnable guidance when neither call-actor nor a dedicated tool is loaded', async () => {
        const result = await buildFetchActorDetailsResult(
            stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { inputSchema: true } },
                mockApifyClient(),
                { loadedToolNames: [] },
            ),
        );
        const text = ((result as { content: { text: string }[] }).content ?? []).map((c) => c.text).join('\n');

        expect(text).toContain('This Actor is not exposed as a tool and cannot be run in this configuration.');
    });

    it('omits not-runnable guidance when call-actor is loaded', async () => {
        const result = await buildFetchActorDetailsResult(
            stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { inputSchema: true } },
                mockApifyClient(),
                { loadedToolNames: [HELPER_TOOLS.ACTOR_CALL] },
            ),
        );
        const text = ((result as { content: { text: string }[] }).content ?? []).map((c) => c.text).join('\n');

        expect(text).not.toContain('cannot be run in this configuration');
    });

    it('omits not-runnable guidance when the Actor has its own dedicated tool loaded', async () => {
        const result = await buildFetchActorDetailsResult(
            stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { inputSchema: true } },
                mockApifyClient(),
                { loadedToolNames: [], loadedActorIds: [MOCK_DETAILS.actorInfo.id] },
            ),
        );
        const text = ((result as { content: { text: string }[] }).content ?? []).map((c) => c.text).join('\n');

        expect(text).not.toContain('cannot be run in this configuration');
    });
});

describe('buildActorNotRunnableGuidance()', () => {
    it('is empty when call-actor is loaded', () => {
        expect(buildActorNotRunnableGuidance('actor-id-1', [HELPER_TOOLS.ACTOR_CALL], new Set())).toBe('');
    });

    it('names no tool, only states the Actor cannot run, when neither is loaded', () => {
        const text = buildActorNotRunnableGuidance('actor-id-1', [], new Set());
        expect(text).toContain('cannot be run in this configuration');
    });
});

// Result text has no `hasTool`, so tools.mode_contract.test.ts does not cover it. A guessed Actor
// name is the common way to land here, and naming a recovery tool the session never received
// sends the model after something that does not exist.
describe('buildActorNotFoundResponse()', () => {
    it('points at the search tool when the session was served it', () => {
        const text = (buildActorNotFoundResponse('jane.doe/typo', [HELPER_TOOLS.STORE_SEARCH]).content ?? [])
            .map(textOf)
            .join('\n');
        expect(text).toContain('was not found');
        expect(text).toContain(HELPER_TOOLS.STORE_SEARCH);
    });

    it('names no tool when the session was not served one', () => {
        const text = (buildActorNotFoundResponse('jane.doe/typo', []).content ?? []).map(textOf).join('\n');
        expect(text).toContain('was not found');
        expect(text).not.toContain(HELPER_TOOLS.STORE_SEARCH);
    });
});
