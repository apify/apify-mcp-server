import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APIFY_STORE_URL, HELPER_TOOLS, MAX_INPUT_FIELDS_IN_ACTOR_CARD, RAG_WEB_BROWSER } from '../../src/const.js';
import { actorNameToToolName, getActorCallabilityCaveat } from '../../src/tools/actor_tool_naming.js';
import { ACTOR_DETAILS_HINT, searchActors, searchActorsBaseArgsSchema } from '../../src/tools/actors/search_actors.js';
import { actorInfoSchema } from '../../src/tools/structured_output_schemas.js';
import type { ActorStoreInputSchema, ActorStoreList, HelperTool } from '../../src/types.js';
import {
    DEFAULT_CARD_OPTIONS,
    formatActorToActorCard,
    formatActorToStructuredCard,
} from '../../src/utils/actor_card.js';
import { searchAgentSafeActors } from '../../src/utils/actor_search.js';
import { VERBATIM_LINKS_NUDGE } from '../../src/utils/console_link.js';
import { getUserInfoCached } from '../../src/utils/userid_cache.js';
import { mockApifyClient, mockUserInfo, only, stubToolCallContext } from './helpers/tool_context.js';
import {
    MOCK_PRICED_STORE_ACTOR,
    MOCK_STORE_ACTOR,
    NO_ACTORS_FOUND_TEXT,
    SEARCH_KEYWORDS,
} from './tools.search_actors.fixtures.js';

/**
 * Default server mode: search-actors returns markdown + structured cards for the LLM only
 * (no widgetActors, no tool _meta).
 */
vi.mock('../../src/utils/actor_search.js', () => ({
    searchAgentSafeActors: vi.fn(),
}));

vi.mock('../../src/utils/userid_cache.js', () => ({
    getUserInfoCached: vi.fn(),
}));

function buildInputSchema(fieldCount: number): ActorStoreInputSchema {
    const properties: ActorStoreInputSchema['properties'] = {};
    for (let i = 0; i < fieldCount; i++) {
        properties[`field${i}`] = { type: 'string' };
    }

    return {
        type: 'object',
        properties,
        required: Object.keys(properties),
    };
}

describe('search-actors without widget (searchActors)', () => {
    beforeEach(() => {
        vi.mocked(searchAgentSafeActors).mockReset();
        vi.mocked(getUserInfoCached).mockReset();
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo({ userId: null }));
    });

    it.each<{ loadedToolNames: string[] }>([
        { loadedToolNames: [] },
        { loadedToolNames: [HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET] },
        { loadedToolNames: [HELPER_TOOLS.ACTOR_GET_DETAILS] },
    ])('gates pricing recommendations on the base details tool in %j', async ({ loadedToolNames }) => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_PRICED_STORE_ACTOR]);
        const result = await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS }, mockApifyClient(), { loadedToolNames }),
        );
        const hasDetails = loadedToolNames.includes(HELPER_TOOLS.ACTOR_GET_DETAILS);
        const pricingNote = hasDetails
            ? 'Prices shown are for FREE tier. Higher tiers may offer lower prices — use fetch-actor-details to see the full pricing table.'
            : 'Prices shown are for FREE tier. Higher tiers may offer lower prices.';
        const eventDescriptionsNote = hasDetails
            ? 'Event descriptions were omitted because this actor has many pricing events. Use fetch-actor-details for full pricing details.'
            : 'Event descriptions were omitted because this actor has many pricing events.';
        const structured = result.structuredContent as {
            actors: {
                pricing: { pricingNote: string; eventDescriptionsNote: string; events: { priceUsd: number }[] };
            }[];
            widgetActors?: { currentPricingInfo: unknown }[];
        };
        expect(structured.actors[0].pricing).toMatchObject({ pricingNote, eventDescriptionsNote });
        expect(structured.actors[0].pricing.events).toHaveLength(6);
        expect(structured.actors[0].pricing.events.every((event) => event.priceUsd === 0.002)).toBe(true);
        const text = (result.content as { type: string; text: string }[]).map((item) => item.text).join('\n');
        expect(text).toContain(pricingNote);
        expect(text).toContain(eventDescriptionsNote);
        if (!hasDetails) expect(JSON.stringify(result)).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });

    it('returns structured actors and markdown text; no widget payload', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [HELPER_TOOLS.ACTOR_GET_DETAILS],
            }),
        );

        const { structuredContent, content } = result as {
            structuredContent: {
                actors: ReturnType<typeof formatActorToStructuredCard>[];
                query: string;
                count: number;
                userTier?: string;
                instructions?: string;
                widgetActors?: unknown;
            };
            content: { type: string; text: string }[];
            _meta?: unknown;
        };

        expect(structuredContent.widgetActors).toBeUndefined();
        expect(structuredContent.query).toBe(SEARCH_KEYWORDS);
        expect(structuredContent.count).toBe(1);
        expect(structuredContent.userTier).toBe('FREE');
        expect(structuredContent.actors).toHaveLength(1);
        expect(structuredContent.actors[0]).toStrictEqual(
            formatActorToStructuredCard(MOCK_STORE_ACTOR, {
                ...DEFAULT_CARD_OPTIONS,
                userTier: 'FREE',
                simplifyPricingForUserTier: true,
            }),
        );
        expect(structuredContent.instructions).toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);

        expect(content).toHaveLength(2);
        expect(JSON.parse(content[0].text)).toEqual(structuredContent);
        expect((result as { _meta?: unknown })._meta).toBeUndefined();

        const { text } = content[1];
        expect(text).toContain('# Search results:');
        expect(text).toContain(SEARCH_KEYWORDS);
        expect(text).toContain('Number of Actors found:** 1');
        expect(text).toContain('# Actors:');
        expect(text).toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        expect(text).toContain(`## [${MOCK_STORE_ACTOR.title}](${APIFY_STORE_URL}/apify/web-scraper)`);
        expect(text).toContain('`apify/web-scraper`');
        expect(text).not.toContain('do NOT print or summarize');
    });

    it('truncates structured inputFields for every Actor and keeps text cards unchanged', async () => {
        const total = MAX_INPUT_FIELDS_IN_ACTOR_CARD + 5;
        const actors = [
            { ...MOCK_STORE_ACTOR, inputSchema: buildInputSchema(total) },
            {
                ...MOCK_STORE_ACTOR,
                id: 'actor-id-2',
                name: 'web-scraper-2',
                title: 'Web Scraper 2',
                inputSchema: buildInputSchema(total),
            },
        ] as ActorStoreList[];
        vi.mocked(searchAgentSafeActors).mockResolvedValue(actors);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext(
                {
                    keywords: SEARCH_KEYWORDS,
                    limit: 5,
                    offset: 0,
                },
                mockApifyClient(),
                { loadedToolNames: [] },
            ),
        );

        const { structuredContent, content } = result as {
            structuredContent: {
                actors: ReturnType<typeof formatActorToStructuredCard>[];
            };
            content: { type: string; text: string }[];
        };

        expect(structuredContent.actors).toHaveLength(2);
        for (const actor of structuredContent.actors) {
            expect(Object.keys(actor.inputFields?.properties ?? {})).toHaveLength(MAX_INPUT_FIELDS_IN_ACTOR_CARD);
            expect(actor.inputFields?.properties[`field${MAX_INPUT_FIELDS_IN_ACTOR_CARD}`]).toBeUndefined();
            expect(actor.inputFieldsTruncated).toBe(true);
            expect(actor.inputFieldsTotalCount).toBe(total);
        }

        const expectedActorText = actors
            .map((actor) =>
                formatActorToActorCard(actor, {
                    ...DEFAULT_CARD_OPTIONS,
                    userTier: 'FREE',
                    simplifyPricingForUserTier: true,
                }),
            )
            .join('\n\n');
        expect(content[1].text).toContain(expectedActorText);
    });

    it('returns empty structured content and keyword guidance when no actors match', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([]);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext(
                {
                    keywords: SEARCH_KEYWORDS,
                    limit: 5,
                    offset: 0,
                },
                mockApifyClient(),
                { loadedToolNames: [] },
            ),
        );

        const { structuredContent, content } = result as {
            structuredContent: {
                actors: unknown[];
                query: string;
                count: number;
                instructions: string;
                widgetActors?: unknown;
            };
            content: { type: string; text: string }[];
        };

        expect(structuredContent.widgetActors).toBeUndefined();
        expect(structuredContent.actors).toEqual([]);
        expect(structuredContent.count).toBe(0);
        expect(structuredContent.query).toBe(SEARCH_KEYWORDS);
        expect(structuredContent.instructions).toBe(NO_ACTORS_FOUND_TEXT);

        expect(content).toHaveLength(2);
        expect(content[1].text).toBe(NO_ACTORS_FOUND_TEXT);
    });

    it('describes an empty page at a later offset without saying the results ended', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([]);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 8 }, mockApifyClient(), {
                loadedToolNames: [],
            }),
        );

        const { structuredContent, content } = result as {
            structuredContent: Record<string, unknown>;
            content: { type: string; text: string }[];
        };
        const text = `No Actors returned at offset 8 for the search query "${SEARCH_KEYWORDS}".`;
        expect(structuredContent).toEqual({ actors: [], query: SEARCH_KEYWORDS, count: 0, instructions: text });
        expect(content).toEqual([
            { type: 'text', text: JSON.stringify(structuredContent) },
            { type: 'text', text },
        ]);
    });

    it('declares every field the structured card emits (guards schema/runtime drift)', () => {
        // Regression guard for #889: the advertised output schema must declare every field
        // the runtime card actually emits. `pictureUrl` was emitted but undeclared — this
        // asserts no emitted key is missing from `actorInfoSchema`, so the next dropped
        // field fails here instead of silently shipping an inconsistent schema.
        const card = formatActorToStructuredCard(MOCK_STORE_ACTOR, {
            ...DEFAULT_CARD_OPTIONS,
            userTier: 'FREE',
            simplifyPricingForUserTier: true,
        });
        const declared = new Set(Object.keys(actorInfoSchema.properties));
        const undeclared = Object.keys(card).filter((key) => !declared.has(key));
        expect(undeclared).toEqual([]);
    });

    it('searches using the request-scoped apifyClient, not a token-only client', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);
        const taggedApifyClient = mockApifyClient({ marker: 'tagged-client' });

        await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, taggedApifyClient, {
                loadedToolNames: [],
            }),
        );

        expect(searchAgentSafeActors).toHaveBeenCalledWith(expect.objectContaining({ apifyClient: taggedApifyClient }));
    });

    // Org-prefixed and non-Console variants are covered by console_link.test.ts and
    // the get-actor-run response tests.
    it('mints Console links for a Console UI token', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActors as HelperTool).call({
            ...stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [],
            }),
            apifyToken: 'apify_ui_test',
        });
        const { structuredContent, content } = result as {
            structuredContent: { actors: { url: string }[] };
            content: { type: string; text: string }[];
        };
        const consoleUrl = `https://console.apify.com/actors/${MOCK_STORE_ACTOR.id}`;

        expect(structuredContent.actors[0].url).toBe(consoleUrl);
        expect(content[1].text).toContain(`## [${MOCK_STORE_ACTOR.title}](${consoleUrl})`);
        expect(content[1].text).not.toContain(`${APIFY_STORE_URL}/apify/web-scraper`);
    });

    it('places the verbatim-links nudge on its own line between the details hint and the caveat for a Console UI token', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActors as HelperTool).call({
            ...stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            }),
            apifyToken: 'apify_ui_test',
        });
        const { structuredContent, content } = result as {
            structuredContent: { instructions?: string };
            content: { type: string; text: string }[];
        };

        expect(structuredContent.instructions).toBe(
            `${ACTOR_DETAILS_HINT}\n${VERBATIM_LINKS_NUDGE}\n${getActorCallabilityCaveat()}`,
        );
        expect(content[1].text.endsWith(`\n\n${structuredContent.instructions}`)).toBe(true);
        expect(content[1].text.split(VERBATIM_LINKS_NUDGE)).toHaveLength(2);
    });

    // The footer is result text, which `tools.mode_contract.test.ts` cannot see — it renders
    // descriptions only. A `?tools=search-actors` session is served no fetch-actor-details.
    it('names no follow-up tool in the footer when the session was not served one', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [],
            }),
        );
        const { structuredContent, content } = result as {
            structuredContent: { instructions?: string };
            content: { type: string; text: string }[];
        };

        expect(structuredContent.instructions).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        expect(content[1].text).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });

    // `?tools=search-actors,call-actor` with an API token: no details hint, no caveat, no nudge.
    it('omits instructions and ends the text at the last card when no footer part applies', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_CALL],
            }),
        );
        const { structuredContent, content } = result as {
            structuredContent: Record<string, unknown>;
            content: { type: string; text: string }[];
        };
        const cardText = formatActorToActorCard(MOCK_STORE_ACTOR, {
            ...DEFAULT_CARD_OPTIONS,
            userTier: 'FREE',
            simplifyPricingForUserTier: true,
        });

        expect(Object.keys(structuredContent).sort()).toEqual(['actors', 'count', 'query', 'userTier']);
        expect(content[1].text).toBe(
            `# Search results:\n- **Search query:** ${SEARCH_KEYWORDS}\n- **Number of Actors found:** 1\n\n# Actors:\n\n${cardText}`,
        );
    });

    it('adds the not-runnable caveat to text and structured content when call-actor is absent', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [],
            }),
        );
        const { structuredContent, content } = result as {
            structuredContent: { instructions?: string };
            content: { type: string; text: string }[];
        };

        expect(structuredContent.instructions).toContain('cannot be run in this configuration');
        expect(content[1].text).toContain('cannot be run in this configuration');
    });

    it('omits the not-runnable caveat when call-actor is loaded', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [HELPER_TOOLS.ACTOR_CALL],
            }),
        );
        const { structuredContent, content } = result as {
            structuredContent: { instructions?: string };
            content: { type: string; text: string }[];
        };

        // No footer part applies in this session, so `instructions` is left out.
        expect(structuredContent.instructions).toBeUndefined();
        expect(content[1].text).not.toContain('cannot be run in this configuration');
    });

    it('omits the not-runnable caveat when call-actor is absent but every result is already loaded', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [],
                loadedActorIds: [MOCK_STORE_ACTOR.id],
            }),
        );
        const { structuredContent, content } = result as {
            structuredContent: { instructions?: string };
            content: { type: string; text: string }[];
        };

        // No footer part applies in this session, so `instructions` is left out.
        expect(structuredContent.instructions).toBeUndefined();
        expect(content[1].text).not.toContain('cannot be run in this configuration');
    });

    it('adds the not-runnable caveat for mixed results when call-actor is absent and only one result is loaded', async () => {
        const otherActor = { ...MOCK_STORE_ACTOR, id: 'actor-id-2' };
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR, otherActor]);

        const result = await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [],
                loadedActorIds: [MOCK_STORE_ACTOR.id],
            }),
        );
        const { structuredContent, content } = result as {
            structuredContent: { instructions?: string };
            content: { type: string; text: string }[];
        };

        expect(structuredContent.instructions).toContain('cannot be run in this configuration');
        expect(content[1].text).toContain('cannot be run in this configuration');
    });
});

describe('buildDescription()', () => {
    const renderDescription = (...present: string[]) => searchActors.buildDescription!(only(...present));

    it('states the run limitation after the input-fields sentence when call-actor and its widget are absent', () => {
        const description = renderDescription(HELPER_TOOLS.STORE_SEARCH);
        expect(description).toContain(
            `so you can see what input an Actor needs.\n${getActorCallabilityCaveat()}\nThe search is limited to publicly available Actors`,
        );
        // No hard directive — the directory review rejects MUST-style solicitation.
        expect(description).not.toContain('MUST');
    });

    it('keeps the run limitation and the details line on separate lines when fetch-actor-details is loaded', () => {
        expect(renderDescription(HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS)).toContain(
            `${getActorCallabilityCaveat()}\nFor complete Actor details (per-field descriptions, defaults, README), use the ${HELPER_TOOLS.ACTOR_GET_DETAILS} tool.\nThe search is limited to publicly available Actors`,
        );
    });

    it('omits the run limitation when the session has call-actor', () => {
        expect(renderDescription(HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_CALL)).not.toContain(
            getActorCallabilityCaveat(),
        );
    });

    it('states the run limitation when the session has only create-schedule', () => {
        expect(renderDescription(HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.SCHEDULE_CREATE)).toContain(
            getActorCallabilityCaveat(),
        );
    });

    // Regression: #1503 — the Usage bullet recommended platform-only keywords, against the keywords parameter.
    it('gives the same keyword strategy as the keywords parameter', () => {
        const usage =
            'Usage:\n- Use 1-3 simple terms from the platform and/or data type the user named (e.g. "Instagram posts", "Twitter", "Amazon products"). With neither named, empty keywords return the Store\'s default ordering. A platform-only query is an option if more specific results do not fit.\n\nImportant limitations:';
        for (const description of [searchActors.description, renderDescription(HELPER_TOOLS.STORE_SEARCH)]) {
            expect(description).toContain(usage);
            expect(description).not.toContain('broad keywords');
        }
        const keywordsDescription = searchActorsBaseArgsSchema.shape.keywords.description;
        expect(keywordsDescription).toContain(
            '- Use 1-3 simple keyword terms maximum (e.g., "Instagram posts", "Twitter", "Amazon products")',
        );
        expect(keywordsDescription).toContain(
            'Pass empty string ("") whenever the user has NOT named a specific platform',
        );
    });

    it('keeps the static description unchanged where the run limitation would go', () => {
        expect(searchActors.description).toContain(
            'so you can construct an Actor call directly without another tool call.\nFor complete Actor details',
        );
        expect(searchActors.description).not.toContain(getActorCallabilityCaveat());
    });

    it('describes Store discovery without referring to a web tool', () => {
        const description = renderDescription(HELPER_TOOLS.STORE_SEARCH, actorNameToToolName(RAG_WEB_BROWSER));

        expect(description).toBe(renderDescription(HELPER_TOOLS.STORE_SEARCH));
        expect(description).toContain('discovers Actors; it does not retrieve their output');
        expect(description).not.toContain(RAG_WEB_BROWSER);
    });

    // Regression: #1532 — "prefer searching the Store first" sent named-Actor questions to search (evals: typo-actor-name 7/10 → 2/10).
    it('tells the agent to look up a named Actor instead of searching', () => {
        const carveOut = 'When the user names a specific Actor, look up that Actor directly instead of searching.';
        expect(searchActors.description).toContain(carveOut);
        expect(renderDescription(HELPER_TOOLS.STORE_SEARCH)).toContain(carveOut);
    });

    it('passes the use case to the Store search', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);
        await (searchActors as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, useCase: 'compare prices' }, mockApifyClient()),
        );
        expect(searchAgentSafeActors).toHaveBeenCalledWith(expect.objectContaining({ useCase: 'compare prices' }));
    });
});
