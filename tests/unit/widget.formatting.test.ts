import { describe, expect, it } from 'vitest';

import { ACTOR_PRICING_MODEL } from '../../src/const.js';
import type { ActorStoreList } from '../../src/types.js';
import { formatActorForWidget } from '../../src/utils/actor_card.js';
import type { PricingInfo } from '../../src/utils/pricing_info.js';
import type { StructuredPricingInfo } from '../../src/web/src/types.js';
import { formatPricing } from '../../src/web/src/utils/formatting.js';

/**
 * Mirrors xtdata/twitter-x-scraper live PAY_PER_EVENT pricing (apify/apify-mcp-server#905).
 * Store badge: "from $0.25 / 1,000 each tweet. cheaper for higher plans" (GOLD = Business plan).
 */
const twitterXScraperPricing = {
    pricingModel: ACTOR_PRICING_MODEL.PAY_PER_EVENT,
    pricingPerEvent: {
        actorChargeEvents: {
            start: {
                eventTitle: 'Actor Start',
                eventDescription: 'Actor start event',
                isOneTimeEvent: true,
                eventTieredPricingUsd: {
                    FREE: { tieredEventPriceUsd: 0.0005 },
                    BRONZE: { tieredEventPriceUsd: 0.00047 },
                    SILVER: { tieredEventPriceUsd: 0.00043 },
                    GOLD: { tieredEventPriceUsd: 0.0004 },
                    PLATINUM: { tieredEventPriceUsd: 0.0004 },
                    DIAMOND: { tieredEventPriceUsd: 0.0004 },
                },
            },
            'result-item': {
                eventTitle: 'Each tweet. Cheaper for higher plans',
                eventDescription: 'Each tweet. Cheaper for higher plans to avoid abusers.',
                isPrimaryEvent: true,
                isOneTimeEvent: false,
                eventTieredPricingUsd: {
                    FREE: { tieredEventPriceUsd: 0.005 },
                    BRONZE: { tieredEventPriceUsd: 0.0008 },
                    SILVER: { tieredEventPriceUsd: 0.0006 },
                    GOLD: { tieredEventPriceUsd: 0.00025 },
                    PLATINUM: { tieredEventPriceUsd: 0.00025 },
                    DIAMOND: { tieredEventPriceUsd: 0.00025 },
                },
            },
        },
    },
} as unknown as PricingInfo;

const twitterXScraperStoreActor = {
    id: 'twitter-x-scraper',
    name: 'twitter-x-scraper',
    username: 'xtdata',
    title: 'X.com Twitter API Scraper',
    description: 'Scrape Twitter (X) data efficiently.',
    currentPricingInfo: twitterXScraperPricing,
    stats: { totalUsers: 2400, actorReviewCount: 5, actorReviewRating: 3.4 },
} as unknown as ActorStoreList;

describe('widget pricing badge', () => {
    it('renders the primary event through the server pricing: own price plus the Store price (#905)', () => {
        // FREE user pays $0.005 per tweet; the Store advertises the GOLD price, $0.25 / 1,000.
        expect(formatPricing(formatActorForWidget(twitterXScraperStoreActor, 'FREE').currentPricingInfo)).toBe(
            '$5.00 / 1,000 each tweet. cheaper for higher plans · from $0.25 on paid plans',
        );
        // GOLD user already pays the advertised price: no hint.
        expect(formatPricing(formatActorForWidget(twitterXScraperStoreActor, 'GOLD').currentPricingInfo)).toBe(
            '$0.25 / 1,000 each tweet. cheaper for higher plans',
        );
    });

    it('quotes repeatable events per 1,000, like the Store, whatever the unit price', () => {
        expect(
            formatPricing({
                model: 'PAY_PER_EVENT',
                events: [{ title: 'Result', priceUsd: 0.00025, isPrimaryEvent: true }],
            }),
        ).toBe('$0.25 / 1,000 results');
        expect(
            formatPricing({
                model: 'PAY_PER_EVENT',
                events: [{ title: 'Competitor analysis', priceUsd: 0.05, isPrimaryEvent: true }],
            }),
        ).toBe('$50.00 / 1,000 competitor analyses');
    });

    // Actor start is charged once per started GB of run memory, so a one-time event is not a per-run price.
    it('quotes one-time events per event', () => {
        expect(
            formatPricing({
                model: 'PAY_PER_EVENT',
                events: [
                    {
                        title: 'Actor start',
                        priceUsd: 0.0005,
                        isPrimaryEvent: true,
                        isOneTimeEvent: true,
                        paidPlanPriceUsd: 0.0004,
                    },
                ],
            }),
        ).toBe('$0.0005 per event · from $0.0004 on paid plans');
    });

    it('keeps sub-cent per-1,000 prices precise instead of rounding to $0.00', () => {
        expect(
            formatPricing({
                model: 'PAY_PER_EVENT',
                events: [{ title: 'Review', priceUsd: 0.0000945, isPrimaryEvent: true }],
            }),
        ).toBe('$0.0945 / 1,000 reviews');
    });

    it('renders the default dataset item event when no event is flagged primary', () => {
        // As the Store does (getPrimaryEvent in apify-core): no flag, so the default dataset item event is advertised.
        const actor = {
            ...twitterXScraperStoreActor,
            currentPricingInfo: {
                pricingModel: ACTOR_PRICING_MODEL.PAY_PER_EVENT,
                pricingPerEvent: {
                    actorChargeEvents: {
                        'apify-default-dataset-item': {
                            eventTitle: 'Scraped place',
                            eventDescription: 'A Google Maps place scraped',
                            eventTieredPricingUsd: {
                                FREE: { tieredEventPriceUsd: 0.004 },
                                GOLD: { tieredEventPriceUsd: 0.0021 },
                            },
                        },
                        start: {
                            eventTitle: 'Actor start',
                            eventDescription: 'Initial fee',
                            eventPriceUsd: 0.00005,
                            isOneTimeEvent: true,
                        },
                    },
                },
            },
        } as unknown as ActorStoreList;
        // The note says "Paid plans from $2.10 / 1,000 events (Scraped place)"; the badge must agree.
        expect(formatPricing(formatActorForWidget(actor, 'FREE').currentPricingInfo)).toBe(
            '$4.00 / 1,000 scraped places · from $2.10 on paid plans',
        );
        // A Business user already pays the advertised price: same event, no hint. Not "Pay per event".
        expect(formatPricing(formatActorForWidget(actor, 'GOLD').currentPricingInfo)).toBe(
            '$2.10 / 1,000 scraped places',
        );
    });

    it('falls back to Pay per event without a flagged event, events, or a price', () => {
        expect(
            formatPricing({
                model: 'PAY_PER_EVENT',
                events: [
                    { title: 'Actor Start', priceUsd: 0.0005 },
                    { title: 'Each tweet', priceUsd: 0.005 },
                ],
            }),
        ).toBe('Pay per event');
        expect(formatPricing({ model: 'PAY_PER_EVENT', events: [] })).toBe('Pay per event');
        expect(formatPricing({ model: 'PAY_PER_EVENT' })).toBe('Pay per event');
        expect(formatPricing({ model: 'PAY_PER_EVENT', events: [{ title: 'Result', isPrimaryEvent: true }] })).toBe(
            'Pay per event',
        );
    });

    it('renders Pay per usage without pricing or for an unknown model', () => {
        expect(formatPricing(null as unknown as StructuredPricingInfo)).toBe('Pay per usage');
        expect(formatPricing({ model: 'PAY_PER_USAGE' })).toBe('Pay per usage');
    });

    it('renders a $0 price as $0.00', () => {
        expect(
            formatPricing({ model: 'PAY_PER_EVENT', events: [{ title: 'Result', priceUsd: 0, isPrimaryEvent: true }] }),
        ).toBe('$0.00 / 1,000 results');
    });

    it('formats PRICE_PER_DATASET_ITEM per 1,000 with the paid-plan hint when the server sets one', () => {
        expect(
            formatPricing({
                model: 'PRICE_PER_DATASET_ITEM',
                unitName: 'result',
                pricePerUnit: 0.004,
                paidPlanPricePerUnit: 0.0015,
            }),
        ).toBe('$4.00 / 1,000 results · from $1.50 on paid plans');
        expect(formatPricing({ model: 'PRICE_PER_DATASET_ITEM', unitName: 'page', pricePerUnit: 0.002 })).toBe(
            '$2.00 / 1,000 pages',
        );
    });

    it('formats FLAT_PRICE_PER_MONTH with the paid-plan hint when the server sets one', () => {
        expect(
            formatPricing({
                model: 'FLAT_PRICE_PER_MONTH',
                pricePerUnit: 30,
                trialMinutes: 0,
                paidPlanPricePerUnit: 20,
            }),
        ).toBe('$30.00/month + usage · from $20.00 on paid plans');
        expect(formatPricing({ model: 'FLAT_PRICE_PER_MONTH', pricePerUnit: 30 })).toBe('$30.00/month + usage');
    });
});
