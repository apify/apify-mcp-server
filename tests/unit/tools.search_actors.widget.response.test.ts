import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { WIDGET_URIS } from '../../src/resources/widgets.js';
import { getActorCallabilityCaveat } from '../../src/tools/actor_tool_naming.js';
import { searchActorsWidget } from '../../src/tools/widgets/search_actors_widget.js';
import type { HelperTool } from '../../src/types.js';
import type { formatActorToStructuredCard } from '../../src/utils/actor_card.js';
import { formatActorForWidget } from '../../src/utils/actor_card.js';
import { searchAgentSafeActors } from '../../src/utils/actor_search.js';
import { getUserInfoCached } from '../../src/utils/userid_cache.js';
import { mockApifyClient, mockUserInfo, only, stubToolCallContext } from './helpers/tool_context.js';
import {
    MOCK_PRICED_STORE_ACTOR,
    MOCK_STORE_ACTOR,
    NO_ACTORS_FOUND_TEXT,
    SEARCH_KEYWORDS,
} from './tools.search_actors.fixtures.js';

/**
 * Apps / UI mode: search-actors-widget renders an interactive UI element
 * (widget) with widgetActors in structuredContent and carries widget `_meta`
 * on both the tool definition and the response.
 */
vi.mock('../../src/utils/actor_search.js', () => ({
    searchAgentSafeActors: vi.fn(),
}));

vi.mock('../../src/utils/userid_cache.js', () => ({
    getUserInfoCached: vi.fn(),
}));

describe('search-actors-widget response', () => {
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
        const result = await (searchActorsWidget as HelperTool).call(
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
        expect(structured.widgetActors![0].currentPricingInfo).toStrictEqual(structured.actors[0].pricing);
        if (!hasDetails) expect(JSON.stringify(result)).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });

    it('returns widgetActors plus widget _meta and short pointer text', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        // call-actor loaded: this assertion is about the widget's content shape, not the caveat.
        const result = await (searchActorsWidget as HelperTool).call(
            stubToolCallContext(
                {
                    keywords: SEARCH_KEYWORDS,
                    limit: 5,
                    offset: 0,
                },
                mockApifyClient(),
                { loadedToolNames: [HELPER_TOOLS.ACTOR_CALL] },
            ),
        );

        const { structuredContent, content, _meta } = result as {
            structuredContent: {
                actors: ReturnType<typeof formatActorToStructuredCard>[];
                widgetActors?: ReturnType<typeof formatActorForWidget>[];
                query: string;
                count: number;
            };
            content: { type: string; text: string }[];
            _meta?: {
                ui?: { resourceUri?: string; visibility?: readonly string[]; csp?: unknown };
                'openai/widgetDescription'?: string;
            };
        };

        expect(structuredContent.query).toBe(SEARCH_KEYWORDS);
        expect(structuredContent.count).toBe(1);
        expect(structuredContent.actors).toHaveLength(1);

        expect(structuredContent.widgetActors).toBeDefined();
        expect(structuredContent.widgetActors!.length).toBe(structuredContent.actors.length);
        expect(structuredContent.widgetActors![0]).toStrictEqual(formatActorForWidget(MOCK_STORE_ACTOR, 'FREE', false));

        expect(content).toHaveLength(1);
        const { text } = content[0];
        expect(text).toContain('An interactive widget has been rendered');
        expect(text).toContain('do NOT print or summarize the Actor list');
        expect(JSON.stringify(content)).not.toContain(MOCK_STORE_ACTOR.name);

        expect(_meta?.ui?.resourceUri).toBe(WIDGET_URIS.SEARCH_ACTORS);
        expect(_meta?.ui?.visibility).toEqual(['model', 'app']);
        expect(_meta?.ui?.csp).toBeDefined();
        expect(_meta?.['openai/widgetDescription']).toContain('1 actor');
    });

    it('returns empty widgetActors and omits widget _meta when there are no results', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([]);

        const result = await (searchActorsWidget as HelperTool).call(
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

        const { structuredContent, content, _meta } = result as {
            structuredContent: {
                actors: unknown[];
                query: string;
                count: number;
                widgetActors: unknown[];
            };
            content: { type: string; text: string }[];
            _meta?: unknown;
        };

        expect(structuredContent.actors).toEqual([]);
        expect(structuredContent.count).toBe(0);
        expect(structuredContent.widgetActors).toEqual([]);
        expect(content).toHaveLength(1);
        expect(content[0].text).toBe(NO_ACTORS_FOUND_TEXT);
        expect(_meta).toBeUndefined();
    });

    it('describes an empty page at a later offset without saying the results ended', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([]);

        const result = await (searchActorsWidget as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 1 }, mockApifyClient(), {
                loadedToolNames: [],
            }),
        );

        const { structuredContent, content, _meta } = result as {
            structuredContent: Record<string, unknown>;
            content: { type: string; text: string }[];
            _meta?: unknown;
        };
        expect(structuredContent).toEqual({ actors: [], query: SEARCH_KEYWORDS, count: 0, widgetActors: [] });
        expect(content).toEqual([
            { type: 'text', text: `No Actors returned at offset 1 for the search query "${SEARCH_KEYWORDS}".` },
        ]);
        expect(_meta).toBeUndefined();
    });

    it('appends the not-runnable caveat when call-actor is absent', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActorsWidget as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [],
            }),
        );
        const { content } = result as { content: { type: string; text: string }[] };

        expect(content.at(-1)?.text).toContain('cannot be run in this configuration');
    });

    it('omits the not-runnable caveat when call-actor is loaded', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActorsWidget as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [HELPER_TOOLS.ACTOR_CALL],
            }),
        );
        const { content } = result as { content: { type: string; text: string }[] };

        expect(content.every((c) => !c.text.includes('cannot be run in this configuration'))).toBe(true);
    });

    it('omits the not-runnable caveat when call-actor is absent but every result is already loaded', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);

        const result = await (searchActorsWidget as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, limit: 5, offset: 0 }, mockApifyClient(), {
                loadedToolNames: [],
                loadedActorIds: [MOCK_STORE_ACTOR.id],
            }),
        );
        const { content } = result as { content: { type: string; text: string }[] };

        expect(content.every((c) => !c.text.includes('cannot be run in this configuration'))).toBe(true);
    });

    it('carries widget _meta on the tool definition', () => {
        const tool = searchActorsWidget as HelperTool;
        const meta = tool._meta as { ui?: { resourceUri?: string; visibility?: readonly string[]; csp?: unknown } };
        expect(meta.ui?.resourceUri).toBe(WIDGET_URIS.SEARCH_ACTORS);
        expect(meta.ui?.visibility).toEqual(['model', 'app']);
        expect(meta.ui?.csp).toBeDefined();
    });

    it('declares a strict input schema and strips stray keys at validation time', () => {
        const tool = searchActorsWidget as HelperTool;

        // Schema-level: strict shape (no extra properties allowed).
        const schema = tool.inputSchema as { additionalProperties?: boolean; properties?: Record<string, unknown> };
        expect(schema.additionalProperties).toBe(false);
        expect(Object.keys(schema.properties ?? {}).sort()).toEqual(['keywords', 'limit', 'offset', 'useCase']);

        // Runtime: AJV is configured with `removeAdditional: true`, so stray keys are silently
        // stripped from the input object in place — the widget contract can't be overridden.
        const input: Record<string, unknown> = { keywords: 'web scraper', extra: 'nope' };
        const ok = tool.ajvValidate(input);
        expect(ok).toBe(true);
        expect('extra' in input).toBe(false);
    });

    it('accepts a valid keywords-only input', () => {
        const tool = searchActorsWidget as HelperTool;
        const ok = tool.ajvValidate({ keywords: 'web scraper' });
        expect(ok).toBe(true);
    });
});

// Regression: #1532 — the widget told the model to find, fetch the schema of, and call an Actor it could not run.
describe('search-actors-widget buildDescription()', () => {
    const renderDescription = (...present: string[]) => searchActorsWidget.buildDescription!(only(...present));
    const FIND_SCHEMA_CALL = 'then fetch its schema and call it';
    const countCaveats = (description: string) => description.split(getActorCallabilityCaveat()).length - 1;

    it('drops the run-implying hint and states the run limitation once when no tool can run an Actor', () => {
        for (const tools of [
            [HELPER_TOOLS.STORE_SEARCH_WIDGET, HELPER_TOOLS.STORE_SEARCH],
            [HELPER_TOOLS.STORE_SEARCH_WIDGET],
        ]) {
            const description = renderDescription(...tools);
            expect(description).not.toContain(FIND_SCHEMA_CALL);
            expect(countCaveats(description)).toBe(1);
        }
    });

    it('keeps the original hint and no caveat with call-actor', () => {
        const description = renderDescription(
            HELPER_TOOLS.STORE_SEARCH_WIDGET,
            HELPER_TOOLS.STORE_SEARCH,
            HELPER_TOOLS.ACTOR_CALL,
        );
        expect(description).toContain(FIND_SCHEMA_CALL);
        expect(countCaveats(description)).toBe(0);
    });

    it('passes the use case to the Store search', async () => {
        vi.mocked(searchAgentSafeActors).mockResolvedValue([MOCK_STORE_ACTOR]);
        await (searchActorsWidget as HelperTool).call(
            stubToolCallContext({ keywords: SEARCH_KEYWORDS, useCase: 'compare prices' }, mockApifyClient()),
        );
        expect(searchAgentSafeActors).toHaveBeenCalledWith(expect.objectContaining({ useCase: 'compare prices' }));
    });
});
