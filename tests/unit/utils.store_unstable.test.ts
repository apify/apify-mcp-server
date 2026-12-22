import type { InternalAxiosRequestConfig } from 'axios';
import { describe, expect, it, vi } from 'vitest';

import { ApifyClient } from '../../src/apify_client.js';
import { MAX_EXTRA_FIELD_VALUE_LENGTH } from '../../src/const.js';
import { searchActors } from '../../src/tools/actors/search_actors.js';
import { searchActorsWidget } from '../../src/tools/widgets/search_actors_widget.js';
import type { ActorStoreList, HelperTool } from '../../src/types.js';
import {
    DEFAULT_CARD_OPTIONS,
    formatActorToActorCard,
    formatActorToStructuredCard,
} from '../../src/utils/actor_card.js';
import { searchAgentSafeActors } from '../../src/utils/actor_search.js';
import {
    mapUnstableStoreItem,
    searchActorsViaUnstableEndpoint,
    type UnstableStoreItem,
} from '../../src/utils/store_unstable.js';

const tieredEventPrices = (priceUsd: number) =>
    Object.fromEntries(
        ['FREE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'].map((tier, index) => [
            tier,
            { tieredEventPriceUsd: priceUsd - index * 0.0005 },
        ]),
    );

const PRICING_PER_EVENT = {
    actorChargeEvents: {
        'actor-start': {
            eventTitle: 'Actor start',
            eventDescription: 'Charged once per run.',
            eventPriceUsd: 0.01,
            isOneTimeEvent: true,
        },
        result: {
            eventTitle: 'Result',
            eventDescription: 'Per scraped post.',
            eventTieredPricingUsd: tieredEventPrices(0.005),
            isPrimaryEvent: true,
        },
    },
};

const INPUT_SCHEMA = {
    type: 'object' as const,
    properties: { directUrls: { type: 'array' }, resultsLimit: { type: 'integer' } },
    required: ['directUrls'],
};

/** `apify/instagram-scraper` as `GET /v2/store` returns it through apify-client, which parses the dates. */
const V2_STORE_ITEM = {
    id: 'shu8hvrXbJbY3Eb9W',
    name: 'instagram-scraper',
    username: 'apify',
    title: 'Instagram Scraper',
    description: 'Scrape Instagram posts, profiles and comments.',
    pictureUrl: 'https://images.apifyusercontent.com/instagram.png',
    url: 'https://apify.com/apify/instagram-scraper',
    modifiedAt: new Date('2026-09-14T08:15:00.000Z'),
    bookmarkCount: 812,
    actorReviewRating: 4.37,
    actorReviewCount: 213,
    stats: { totalUsers: 145_000, totalUsers30Days: 12_400, totalBuilds: 900, totalRuns: 9_000_000 },
    categories: ['SOCIAL_MEDIA'],
    currentPricingInfo: {
        pricingModel: 'PAY_PER_EVENT',
        pricingPerEvent: PRICING_PER_EVENT,
        minimalMaxTotalChargeUsd: 0.5,
        apifyMarginPercentage: 0.2,
        startedAt: new Date('2025-01-01T00:00:00.000Z'),
    },
    inputSchema: INPUT_SCHEMA,
} as unknown as ActorStoreList;

/** The same Actor as `GET /unstable/store` returns it with the card fields. */
const UNSTABLE_STORE_ITEM: UnstableStoreItem = {
    id: 'shu8hvrXbJbY3Eb9W',
    name: 'instagram-scraper',
    username: 'apify',
    title: 'Instagram Scraper',
    description: 'Scrape Instagram posts, profiles and comments.',
    pictureUrl: 'https://images.apifyusercontent.com/instagram.png',
    url: 'https://apify.com/apify/instagram-scraper',
    modifiedAt: '2026-09-14T08:15:00.000Z',
    currentPricingInfo: {
        pricingModel: 'PAY_PER_EVENT',
        pricingPerEvent: PRICING_PER_EVENT,
        minimalMaxTotalChargeUsd: 0.5,
    } as unknown as UnstableStoreItem['currentPricingInfo'],
    stats: { totalUsers: 145_000, totalUsers30Days: 12_400, bookmarkCount: 812 },
    rating: { average: 4.37, reviewCount: 213 },
    categories: ['SOCIAL_MEDIA'],
    inputSchema: INPUT_SCHEMA,
};

type StubResponse = { status: number; data: unknown };

/**
 * Requests of `apifyClient` stop at a stub adapter answering with `responses` in order, after the real interceptor
 * chain, so the client's URL check runs. `sent` lists the dispatched configs.
 */
const stubAdapter = (apifyClient: ApifyClient, ...responses: StubResponse[]) => {
    const sent: InternalAxiosRequestConfig[] = [];
    apifyClient.httpClient.axios.defaults.adapter = async (config) => {
        sent.push(config);
        const { status, data } = responses[sent.length - 1];
        return {
            status,
            statusText: '',
            headers: { 'content-type': 'application/json' },
            config,
            data: Buffer.from(JSON.stringify(data)),
        };
    };
    const requestedUrl = (call = 0) => new URL(apifyClient.httpClient.axios.getUri(sent[call]));
    return { sent, requestedUrl };
};

/** A real apify-client, so its retries and request interceptors run. */
const mockUnstableStoreClient = (...responses: StubResponse[]) => {
    const apifyClient = new ApifyClient({ token: 'test-token', minDelayBetweenRetriesMillis: 1 });
    return { apifyClient, ...stubAdapter(apifyClient, ...responses) };
};

describe('the Actor card renders an /unstable/store item exactly like the /v2/store item', () => {
    // Both paths feed the same card builder, so the mapping is the only place they can diverge.
    it.each(['FREE', 'GOLD'] as const)('for the %s tier', (userTier) => {
        const options = { ...DEFAULT_CARD_OPTIONS, userTier, simplifyPricingForUserTier: true };
        const mapped = mapUnstableStoreItem(UNSTABLE_STORE_ITEM);

        expect(formatActorToActorCard(mapped, options)).toBe(formatActorToActorCard(V2_STORE_ITEM, options));
        expect(formatActorToStructuredCard(mapped, options)).toStrictEqual(
            formatActorToStructuredCard(V2_STORE_ITEM, options),
        );
    });

    it('leaves out the stats and rating lines when the endpoint omits them, as /v2/store does', () => {
        const { stats: _stats, rating: _rating, ...bareItem } = UNSTABLE_STORE_ITEM;
        const {
            stats: _v2Stats,
            bookmarkCount,
            actorReviewRating,
            actorReviewCount,
            ...bareV2Item
        } = V2_STORE_ITEM as ActorStoreList & Record<string, unknown>;

        const card = formatActorToActorCard(mapUnstableStoreItem(bareItem));

        expect(card).not.toContain('**Stats:**');
        expect(card).not.toContain('**Rating:**');
        expect(card).toBe(formatActorToActorCard({ ...bareV2Item, stats: {} } as unknown as ActorStoreList));
    });
});

describe('free-form /unstable/store items', () => {
    it('shows a field the card does not know as it comes, in the text and the structured card', () => {
        const mapped = mapUnstableStoreItem({ ...UNSTABLE_STORE_ITEM, agentHint: 'Prefer for public profiles.' });

        expect(formatActorToActorCard(mapped)).toContain('- **Agent hint:** Prefer for public profiles.');
        expect(formatActorToStructuredCard(mapped).extraFields).toEqual({ agentHint: 'Prefer for public profiles.' });
    });

    it('shows a known field in a shape the card does not know as it comes, instead of rejecting the page', () => {
        const mapped = mapUnstableStoreItem({ ...UNSTABLE_STORE_ITEM, stats: { totalUsers: '145k' } });

        expect(formatActorToActorCard(mapped)).not.toContain('total users');
        expect(formatActorToActorCard(mapped)).toContain('- **Stats:** {"totalUsers":"145k"}');
    });

    it('keeps the stats and rating lines when core adds a key to them', () => {
        const mapped = mapUnstableStoreItem({
            ...UNSTABLE_STORE_ITEM,
            stats: { totalUsers: 145_000, totalUsers30Days: 12_400, totalRuns: 9_000_000 },
            rating: { average: 4.37, reviewCount: 213, histogram: [1, 2, 3, 4, 5] },
        });

        expect(mapped.extraFields).toBeUndefined();
        expect(formatActorToActorCard(mapped)).toBe(formatActorToActorCard(mapUnstableStoreItem(UNSTABLE_STORE_ITEM)));
    });

    it('puts a multi-line value on one card line, so it cannot open its own markdown section', () => {
        const mapped = mapUnstableStoreItem({ ...UNSTABLE_STORE_ITEM, agentHint: 'Prefer for profiles.\n\n# Actors:' });

        expect(formatActorToActorCard(mapped)).toContain('- **Agent hint:** Prefer for profiles. # Actors:');
    });

    it('caps a long value', () => {
        const mapped = mapUnstableStoreItem({ ...UNSTABLE_STORE_ITEM, agentHint: 'x'.repeat(5000) });

        const line = formatActorToActorCard(mapped)
            .split('\n')
            .find((cardLine) => cardLine.startsWith('- **Agent hint:**'));
        expect(line).toHaveLength('- **Agent hint:** '.length + MAX_EXTRA_FIELD_VALUE_LENGTH);
    });

    // The raw value replaces the card's fallback line, so the field is not shown twice with different values.
    it.each([
        ['description', '- **Description:** No description provided.'],
        ['categories', '- **Categories:** Uncategorized'],
    ])('shows %s in an unknown shape once', (field, fallbackLine) => {
        const mapped = mapUnstableStoreItem({ ...UNSTABLE_STORE_ITEM, [field]: { primary: 'SOCIAL_MEDIA' } });

        const card = formatActorToActorCard(mapped);
        expect(card).not.toContain(fallbackLine);
        expect(card.match(new RegExp(`\\*\\*${field}:\\*\\*`, 'gi'))).toHaveLength(1);
    });

    // `description` is required in the structured card; the fallback text would contradict `extraFields.description`.
    it('leaves the structured description empty when the description comes in an unknown shape', () => {
        const mapped = mapUnstableStoreItem({ ...UNSTABLE_STORE_ITEM, description: { short: 'Scrape posts.' } });

        const structured = formatActorToStructuredCard(mapped);
        expect(structured.description).toBe('');
        expect(structured.extraFields).toEqual({ description: { short: 'Scrape posts.' } });
    });

    it('leaves out a field holding null', () => {
        expect(mapUnstableStoreItem({ ...UNSTABLE_STORE_ITEM, badge: null })).not.toHaveProperty('extraFields');
    });
});

describe('the /unstable/store request', () => {
    const EMPTY_PAGE = { status: 200, data: { data: { items: [] } } };

    // The endpoint decides how many Actors it returns, so MCP sends no `limit` and no paging.
    it('sends the query in params, with tracking, without include, limit or paging', async () => {
        const { apifyClient, sent } = mockUnstableStoreClient(EMPTY_PAGE);

        await searchActorsViaUnstableEndpoint({
            search: 'instagram',
            apifyClient,
            tracking: { useCase: 'compare prices', traceId: 'trace-1' },
        });

        // `ApifyClient` rejects a URL holding a query outside `sendApifyApiRequest`.
        expect(new URL(sent[0].url!).pathname).toBe('/unstable/store');
        expect(sent[0].url).not.toContain('?');
        expect(sent[0].params).toEqual({
            search: 'instagram',
            _useCase: 'compare prices',
            _traceId: 'trace-1',
        });
    });

    it('browses without a search when the keywords are empty', async () => {
        const { apifyClient, sent } = mockUnstableStoreClient(EMPTY_PAGE);

        await searchActorsViaUnstableEndpoint({ search: '', apifyClient });

        expect(sent[0].params).not.toHaveProperty('search');
    });

    // `/v2/store` goes to the client's `baseUrl`, which an explicit option sets over the env default.
    it("goes to the client's API host, like /v2/store", async () => {
        const apifyClient = new ApifyClient({ token: 'test-token', baseUrl: 'https://api.staging.example/proxy' });
        const { requestedUrl } = stubAdapter(apifyClient, EMPTY_PAGE);

        await searchActorsViaUnstableEndpoint({ search: 'instagram', apifyClient });

        const url = requestedUrl();
        expect(`${url.origin}${url.pathname}`).toBe('https://api.staging.example/proxy/unstable/store');
    });
});

describe('reading the /unstable/store response', () => {
    // Core sends a `recommId` on every page; MCP reads one page and drops it.
    const page = (items: UnstableStoreItem[]) => ({
        status: 200,
        data: { data: { items, count: items.length, limit: 5, recommId: 'recomm-1' } },
    });

    it('returns the mapped Actors of the one page', async () => {
        const { apifyClient } = mockUnstableStoreClient(page([UNSTABLE_STORE_ITEM]));

        expect(await searchActorsViaUnstableEndpoint({ search: 'instagram', apifyClient })).toEqual([
            mapUnstableStoreItem(UNSTABLE_STORE_ITEM),
        ]);
    });

    it('throws the API message with the HTTP status on an error response', async () => {
        const { apifyClient } = mockUnstableStoreClient({
            status: 400,
            data: {
                error: {
                    type: 'schema-validation-failed',
                    message: "Schema validation failed: Parameter 'search' is invalid.",
                },
            },
        });

        await expect(searchActorsViaUnstableEndpoint({ search: 'instagram', apifyClient })).rejects.toMatchObject({
            statusCode: 400,
            message: "Schema validation failed: Parameter 'search' is invalid.",
        });
    });

    // The /v2/store path retries through apify-client, so one 503 must not fail the search here either.
    it('retries a 503', async () => {
        const { apifyClient } = mockUnstableStoreClient(
            { status: 503, data: { error: { type: 'service-unavailable', message: 'Service unavailable.' } } },
            page([UNSTABLE_STORE_ITEM]),
        );

        const actors = await searchActorsViaUnstableEndpoint({ search: 'instagram', apifyClient });

        expect(actors).toHaveLength(1);
    });

    it('skips an item that does not match the contract and returns the rest', async () => {
        const { apifyClient } = mockUnstableStoreClient({
            status: 200,
            data: { data: { items: [{ id: 'broken', name: 'no-pricing' }, UNSTABLE_STORE_ITEM] } },
        });

        expect(await searchActorsViaUnstableEndpoint({ search: 'instagram', apifyClient })).toEqual([
            mapUnstableStoreItem(UNSTABLE_STORE_ITEM),
        ]);
    });

    it('throws a server-side error when the response does not match the contract', async () => {
        const { apifyClient } = mockUnstableStoreClient({ status: 200, data: { data: { items: [{ id: 1 }] } } });

        const error = await searchActorsViaUnstableEndpoint({ search: 'instagram', apifyClient }).catch(
            (caught: unknown) => caught,
        );
        expect(error).toBeInstanceOf(Error);
        expect(error).not.toHaveProperty('statusCode');
        expect(error).not.toHaveProperty('issues');
    });
});

describe('search-actors Store search', () => {
    const EMPTY_PAGE = { status: 200, data: { data: { items: [] } } };

    it('reads /unstable/store, not /v2/store', async () => {
        const { requestedUrl, apifyClient } = mockUnstableStoreClient({
            status: 200,
            data: { data: { items: [UNSTABLE_STORE_ITEM], count: 1, limit: 10, recommId: 'recomm-1' } },
        });
        const store = vi.spyOn(apifyClient, 'store');

        const actors = await searchAgentSafeActors({ keywords: 'instagram', apifyClient });

        expect(store).not.toHaveBeenCalled();
        expect(requestedUrl().pathname).toBe('/unstable/store');
        expect(actors).toEqual([mapUnstableStoreItem(UNSTABLE_STORE_ITEM)]);
    });

    it('sends keywords without letters or digits as empty keywords', async () => {
        const { sent, apifyClient } = mockUnstableStoreClient(EMPTY_PAGE);

        await searchAgentSafeActors({ keywords: ' ... ', apifyClient });

        expect(sent[0].params).not.toHaveProperty('search');
    });

    it('forwards the trace id of the client and the use case of the call, sanitized', async () => {
        const { sent, apifyClient } = mockUnstableStoreClient(EMPTY_PAGE);
        apifyClient.storeSearchTracking = { traceId: 'thread-1' };

        await searchAgentSafeActors({
            keywords: 'instagram',
            apifyClient,
            useCase: ` compare prices for apify_api_${'x'.repeat(36)} `,
        });

        expect(sent[0].params).toMatchObject({ _traceId: 'thread-1', _useCase: 'compare prices for apify_api_***' });
    });

    it('sends no use case when the call has none', async () => {
        const { sent, apifyClient } = mockUnstableStoreClient(EMPTY_PAGE);

        await searchAgentSafeActors({ keywords: 'instagram', apifyClient });

        expect(sent[0].params).not.toHaveProperty('_useCase');
    });
});

describe('search-actors input', () => {
    // `/unstable/store` decides how many Actors it returns and MCP does not page it.
    it('takes no limit or offset in either tool', () => {
        // A client that still sends them must not fail the strict widget schema.
        const widgetInput: Record<string, unknown> = { keywords: 'instagram', limit: 5, offset: 20 };

        expect(Object.keys(searchActors.inputSchema.properties ?? {})).toEqual(['keywords', 'useCase']);
        expect(Object.keys(searchActorsWidget.inputSchema.properties ?? {})).toEqual(['keywords', 'useCase']);
        expect((searchActorsWidget as HelperTool).ajvValidate(widgetInput)).toBe(true);
        expect(widgetInput).toEqual({ keywords: 'instagram' });
    });
});
