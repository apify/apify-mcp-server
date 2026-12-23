import { describe, expect, it } from 'vitest';

import { ACTOR_PRICING_MODEL, HELPER_TOOLS } from '../../src/const.js';
import {
    type PricingInfo,
    pricingInfoToSimplifiedString,
    pricingInfoToSimplifiedStructured,
    pricingInfoToString,
    pricingInfoToStructured,
} from '../../src/utils/pricing_info.js';

// Fixtures: shape mirrors the Apify API raw data (see src/utils/pricing_info.ts types).
// E1–E8 below are the worked-example oracle for the two output modes: complete
// (fetch-actor-details) and simplified (search-actors).

// E1/E2/E3: compass/crawler-google-places — PAY_PER_EVENT, multi-tier "Scraped place" event,
// flat "Actor start" event.
const multiTierPayPerEvent = {
    pricingModel: ACTOR_PRICING_MODEL.PAY_PER_EVENT,
    pricingPerEvent: {
        actorChargeEvents: {
            scraped: {
                eventTitle: 'Scraped place',
                eventDescription: 'A Google Maps place scraped',
                isPrimaryEvent: true,
                eventTieredPricingUsd: {
                    FREE: { tieredEventPriceUsd: 0.004 },
                    BRONZE: { tieredEventPriceUsd: 0.004 },
                    SILVER: { tieredEventPriceUsd: 0.003 },
                    GOLD: { tieredEventPriceUsd: 0.0021 },
                    PLATINUM: { tieredEventPriceUsd: 0.00126 },
                    DIAMOND: { tieredEventPriceUsd: 0.00076 },
                },
            },
            start: {
                eventTitle: 'Actor start',
                eventDescription: 'Initial fee for starting the Actor',
                eventPriceUsd: 0.00005,
                isOneTimeEvent: true,
            },
        },
    },
} as unknown as PricingInfo;

const mixedTierPayPerEvent = {
    pricingModel: ACTOR_PRICING_MODEL.PAY_PER_EVENT,
    pricingPerEvent: {
        actorChargeEvents: {
            a: {
                eventTitle: 'A',
                eventDescription: '',
                eventTieredPricingUsd: {
                    FREE: { tieredEventPriceUsd: 0.01 },
                    GOLD: { tieredEventPriceUsd: 0.005 },
                },
            },
            b: {
                eventTitle: 'B',
                eventDescription: '',
                eventTieredPricingUsd: {
                    FREE: { tieredEventPriceUsd: 0.02 },
                    BRONZE: { tieredEventPriceUsd: 0.015 },
                },
            },
        },
    },
} as unknown as PricingInfo;

const longPayPerEvent = {
    pricingModel: ACTOR_PRICING_MODEL.PAY_PER_EVENT,
    pricingPerEvent: {
        actorChargeEvents: {
            a: {
                eventTitle: 'Result',
                eventDescription: 'Cost per result returned.',
                eventTieredPricingUsd: { FREE: { tieredEventPriceUsd: 0.0037 } },
            },
            b: {
                eventTitle: 'Add-on: Date filter',
                eventDescription: 'Extra cost when date filtering is used.',
                eventTieredPricingUsd: { FREE: { tieredEventPriceUsd: 0.0013 } },
            },
            c: {
                eventTitle: 'Add-on: Popularity filter',
                eventDescription: 'Extra cost when filtering by popularity is used.',
                eventTieredPricingUsd: { FREE: { tieredEventPriceUsd: 0.0013 } },
            },
            d: {
                eventTitle: 'Add-on: Follower / Following',
                eventDescription: 'Extra cost per follower / following profile returned.',
                eventTieredPricingUsd: { FREE: { tieredEventPriceUsd: 0.004 } },
            },
            e: {
                eventTitle: 'Add-on: Search video sorting',
                eventDescription: 'Extra cost for scraping the sorted videos.',
                eventTieredPricingUsd: { FREE: { tieredEventPriceUsd: 0.0013 } },
            },
            f: {
                eventTitle: 'Actor start',
                eventDescription: 'Flat fee for starting an Actor run.',
                eventTieredPricingUsd: { FREE: { tieredEventPriceUsd: 0.001 } },
            },
        },
    },
} as unknown as PricingInfo;

// E4: single-tier actor — raw data has only one bucket.
const singleTierPayPerEvent = {
    pricingModel: ACTOR_PRICING_MODEL.PAY_PER_EVENT,
    pricingPerEvent: {
        actorChargeEvents: {
            scraped: {
                eventTitle: 'Scraped place',
                eventDescription: 'A Google Maps place scraped',
                eventTieredPricingUsd: {
                    FREE: { tieredEventPriceUsd: 0.004 },
                },
            },
        },
    },
} as unknown as PricingInfo;

// E5/E6: PRICE_PER_DATASET_ITEM with multi-tier pricing.
const multiTierDatasetItem = {
    pricingModel: ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM,
    pricePerUnitUsd: 0.005,
    unitName: 'result',
    tieredPricing: {
        FREE: { tieredPricePerUnitUsd: 0.005 },
        BRONZE: { tieredPricePerUnitUsd: 0.004 },
        GOLD: { tieredPricePerUnitUsd: 0.002 },
    },
} as unknown as PricingInfo;

// E7: FLAT_PRICE_PER_MONTH with multi-tier pricing, 7-day trial.
const multiTierRental = {
    pricingModel: ACTOR_PRICING_MODEL.FLAT_PRICE_PER_MONTH,
    pricePerUnitUsd: 30,
    trialMinutes: 60 * 24 * 7,
    tieredPricing: {
        FREE: { tieredPricePerUnitUsd: 30 },
        GOLD: { tieredPricePerUnitUsd: 20 },
    },
} as unknown as PricingInfo;

const freeActor = { pricingModel: ACTOR_PRICING_MODEL.FREE } as PricingInfo;

// ─── Complete mode: fetch-actor-details ───────────────────────────────────────

describe('pricingInfoToStructured (complete mode)', () => {
    it('E1: PAY_PER_EVENT multi-tier preserves full matrix, includes userTier, no pricingNote', () => {
        expect(pricingInfoToStructured(multiTierPayPerEvent, 'GOLD')).toEqual({
            model: 'PAY_PER_EVENT',
            userTier: 'GOLD',
            events: [
                {
                    title: 'Scraped place',
                    description: 'A Google Maps place scraped',
                    priceUsd: undefined,
                    tieredPricing: [
                        { tier: 'FREE', priceUsd: 0.004 },
                        { tier: 'BRONZE', priceUsd: 0.004 },
                        { tier: 'SILVER', priceUsd: 0.003 },
                        { tier: 'GOLD', priceUsd: 0.0021 },
                        { tier: 'PLATINUM', priceUsd: 0.00126 },
                        { tier: 'DIAMOND', priceUsd: 0.00076 },
                    ],
                    isPrimaryEvent: true,
                },
                {
                    title: 'Actor start',
                    description: 'Initial fee for starting the Actor',
                    priceUsd: 0.00005,
                    tieredPricing: undefined,
                    isOneTimeEvent: true,
                },
            ],
        });
    });

    it('E4: single-tier actor preserves the 1-element tieredPricing array, no pricingNote', () => {
        expect(pricingInfoToStructured(singleTierPayPerEvent, 'GOLD')).toEqual({
            model: 'PAY_PER_EVENT',
            userTier: 'GOLD',
            events: [
                {
                    title: 'Scraped place',
                    description: 'A Google Maps place scraped',
                    priceUsd: undefined,
                    tieredPricing: [{ tier: 'FREE', priceUsd: 0.004 }],
                    isPrimaryEvent: true,
                },
            ],
        });
    });

    it('E5: PRICE_PER_DATASET_ITEM preserves full tiered matrix', () => {
        expect(pricingInfoToStructured(multiTierDatasetItem, 'GOLD')).toEqual({
            model: 'PRICE_PER_DATASET_ITEM',
            userTier: 'GOLD',
            pricePerUnit: 0.005,
            unitName: 'result',
            tieredPricing: [
                { tier: 'FREE', pricePerUnit: 0.005 },
                { tier: 'BRONZE', pricePerUnit: 0.004 },
                { tier: 'GOLD', pricePerUnit: 0.002 },
            ],
        });
    });

    it('E8: FREE actor returns the minimal shape + userTier', () => {
        expect(pricingInfoToStructured(freeActor, 'GOLD')).toEqual({
            model: 'FREE',
            userTier: 'GOLD',
        });
        expect(pricingInfoToStructured(null, 'FREE')).toEqual({
            model: 'FREE',
            userTier: 'FREE',
        });
    });
});

describe('pricingInfoToString (complete mode)', () => {
    it('E1: PAY_PER_EVENT lists all tiers inline for tiered events, flat for non-tiered', () => {
        const out = pricingInfoToString(multiTierPayPerEvent);
        expect(out).toBe(
            'This Actor is paid per event:\n' +
                '  - **Scraped place**: A Google Maps place scraped ' +
                '(FREE: $0.004, BRONZE: $0.004, SILVER: $0.003, ' +
                'GOLD: $0.0021, PLATINUM: $0.00126, DIAMOND: $0.00076 per event)\n' +
                '  - **Actor start**: Initial fee for starting the Actor ($0.00005 per event)',
        );
    });

    it('E4: single-tier event renders as flat (no tier label)', () => {
        expect(pricingInfoToString(singleTierPayPerEvent)).toBe(
            'This Actor is paid per event:\n' + '  - **Scraped place**: A Google Maps place scraped ($0.004 per event)',
        );
    });

    it('E5: PRICE_PER_DATASET_ITEM lists all tiers per 1000 results', () => {
        expect(pricingInfoToString(multiTierDatasetItem)).toBe(
            'This Actor has tiered pricing per 1000 results: FREE: $5, BRONZE: $4, GOLD: $2.',
        );
    });

    it('E8: FREE actor', () => {
        expect(pricingInfoToString(freeActor)).toBe('Runs are charged for Apify platform usage.');
        expect(pricingInfoToString(null)).toBe('Runs are charged for Apify platform usage.');
    });
});

// ─── Simplified mode: search-actors ───────────────────────────────────────────

describe('pricingInfoToSimplifiedStructured (simplified mode)', () => {
    it('E2: user on GOLD — resolved price reflects GOLD, pricingNote names Business', () => {
        expect(pricingInfoToSimplifiedStructured(multiTierPayPerEvent, 'GOLD')).toEqual({
            model: 'PAY_PER_EVENT',
            events: [
                {
                    title: 'Scraped place',
                    description: 'A Google Maps place scraped',
                    isPrimaryEvent: true,
                    priceUsd: 0.0021,
                },
                {
                    title: 'Actor start',
                    description: 'Initial fee for starting the Actor',
                    isOneTimeEvent: true,
                    priceUsd: 0.00005,
                },
            ],
            pricingNote: expect.stringContaining('Business'),
        });
    });

    it('E3: user on DIAMOND, actor offers only FREE — resolves to FREE price, note names Free', () => {
        const info = {
            pricingModel: ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM,
            pricePerUnitUsd: 0.005,
            unitName: 'result',
            tieredPricing: {
                FREE: { tieredPricePerUnitUsd: 0.005 },
                BRONZE: { tieredPricePerUnitUsd: 0.004 },
            },
        } as unknown as PricingInfo;
        expect(pricingInfoToSimplifiedStructured(info, 'DIAMOND')).toEqual({
            model: 'PRICE_PER_DATASET_ITEM',
            pricePerUnit: 0.005,
            unitName: 'result',
            pricingNote: expect.stringContaining('Free'),
        });
    });

    it('resolves to the first entry when neither user tier nor FREE exist; omits the tieredPricing array', () => {
        const info = {
            pricingModel: ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM,
            pricePerUnitUsd: 0.005,
            unitName: 'result',
            tieredPricing: {
                BRONZE: { tieredPricePerUnitUsd: 0.004 },
                SILVER: { tieredPricePerUnitUsd: 0.003 },
            },
        } as unknown as PricingInfo;
        const out = pricingInfoToSimplifiedStructured(info, 'DIAMOND');
        expect(out.pricePerUnit).toBe(0.004);
        expect(out.pricingNote).toContain('Starter');
        expect(out.tieredPricing).toBeUndefined();
        expect(out.userTier).toBeUndefined();
    });

    it('E4: single-tier actor — no pricingNote (every plan pays the same)', () => {
        expect(pricingInfoToSimplifiedStructured(singleTierPayPerEvent, 'GOLD')).toEqual({
            model: 'PAY_PER_EVENT',
            events: [
                {
                    title: 'Scraped place',
                    description: 'A Google Maps place scraped',
                    isPrimaryEvent: true,
                    priceUsd: 0.004,
                },
            ],
        });
    });

    it('E6: PRICE_PER_DATASET_ITEM simplified — top-level pricePerUnit reflects resolved tier', () => {
        expect(pricingInfoToSimplifiedStructured(multiTierDatasetItem, 'GOLD')).toEqual({
            model: 'PRICE_PER_DATASET_ITEM',
            pricePerUnit: 0.002,
            unitName: 'result',
            pricingNote: expect.stringContaining('Business'),
        });
    });

    it('user on DIAMOND — resolved price is DIAMOND, pricingNote is suppressed (top tier)', () => {
        const info = {
            pricingModel: ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM,
            pricePerUnitUsd: 0.005,
            unitName: 'result',
            tieredPricing: {
                FREE: { tieredPricePerUnitUsd: 0.005 },
                GOLD: { tieredPricePerUnitUsd: 0.002 },
                DIAMOND: { tieredPricePerUnitUsd: 0.001 },
            },
        } as unknown as PricingInfo;
        const out = pricingInfoToSimplifiedStructured(info, 'DIAMOND');
        expect(out.pricePerUnit).toBe(0.001);
        expect(out.pricingNote).toBeUndefined();
        expect(out.tieredPricing).toBeUndefined();
    });

    it('E7: FLAT_PRICE_PER_MONTH simplified includes trialMinutes + resolved tier price', () => {
        expect(pricingInfoToSimplifiedStructured(multiTierRental, 'GOLD')).toEqual({
            model: 'FLAT_PRICE_PER_MONTH',
            pricePerUnit: 20,
            trialMinutes: 60 * 24 * 7,
            pricingNote: expect.stringContaining('Business'),
        });
    });

    it('E8: FREE actor — minimal shape, no userTier in simplified mode', () => {
        expect(pricingInfoToSimplifiedStructured(freeActor, 'GOLD')).toEqual({
            model: 'FREE',
        });
    });

    it('omits pricingNote when PAY_PER_EVENT events resolve to different tiers', () => {
        expect(pricingInfoToSimplifiedStructured(mixedTierPayPerEvent, 'GOLD')).toEqual({
            model: 'PAY_PER_EVENT',
            events: [
                {
                    title: 'A',
                    description: '',
                    priceUsd: 0.005,
                },
                {
                    title: 'B',
                    description: '',
                    priceUsd: 0.02,
                },
            ],
        });
    });

    it('omits event descriptions and adds omission metadata when PAY_PER_EVENT has more than 5 events (single-tier: no pricingNote)', () => {
        expect(pricingInfoToSimplifiedStructured(longPayPerEvent, 'FREE')).toEqual({
            model: 'PAY_PER_EVENT',
            events: [
                { title: 'Result', priceUsd: 0.0037 },
                { title: 'Add-on: Date filter', priceUsd: 0.0013 },
                { title: 'Add-on: Popularity filter', priceUsd: 0.0013 },
                { title: 'Add-on: Follower / Following', priceUsd: 0.004 },
                { title: 'Add-on: Search video sorting', priceUsd: 0.0013 },
                { title: 'Actor start', priceUsd: 0.001 },
            ],
            eventDescriptionsOmitted: true,
            eventDescriptionsNote: expect.any(String),
        });
    });
});

describe('pricingInfoToSimplifiedString (simplified mode)', () => {
    it('E2: user on GOLD — one price per event, pricingNote appended', () => {
        const text = pricingInfoToSimplifiedString(multiTierPayPerEvent, 'GOLD');
        expect(text).toContain(
            `This Actor is paid per event:\n` +
                `  - **Scraped place**: A Google Maps place scraped ($0.0021 per event)\n` +
                `  - **Actor start**: Initial fee for starting the Actor ($0.00005 per event)`,
        );
        expect(text).toContain('Business');
    });

    it('E4: single-tier actor — flat price, no pricingNote', () => {
        expect(pricingInfoToSimplifiedString(singleTierPayPerEvent, 'GOLD')).toBe(
            'This Actor is paid per event:\n' + '  - **Scraped place**: A Google Maps place scraped ($0.004 per event)',
        );
    });

    it('E6: PRICE_PER_DATASET_ITEM simplified — single price + note', () => {
        const text = pricingInfoToSimplifiedString(multiTierDatasetItem, 'GOLD');
        expect(text).toContain(`This Actor costs $2 per 1000 results.`);
        expect(text).toContain('Business');
    });

    it('E7: FLAT_PRICE_PER_MONTH simplified — rental price + trial + note', () => {
        const text = pricingInfoToSimplifiedString(multiTierRental, 'GOLD');
        expect(text).toContain(`This Actor is rental and costs $20 per month, with a trial period of 7 days.`);
        expect(text).toContain('Business');
    });

    it('user on DIAMOND — resolved tier is DIAMOND, pricingNote is suppressed (top tier)', () => {
        const info = {
            pricingModel: ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM,
            pricePerUnitUsd: 0.005,
            unitName: 'result',
            tieredPricing: {
                FREE: { tieredPricePerUnitUsd: 0.005 },
                GOLD: { tieredPricePerUnitUsd: 0.002 },
                DIAMOND: { tieredPricePerUnitUsd: 0.001 },
            },
        } as unknown as PricingInfo;
        expect(pricingInfoToSimplifiedString(info, 'DIAMOND')).toBe('This Actor costs $1 per 1000 results.');
    });

    it('E8: FREE actor', () => {
        expect(pricingInfoToSimplifiedString(freeActor, 'GOLD')).toBe('Runs are charged for Apify platform usage.');
    });
    it('omits pricingNote text when PAY_PER_EVENT events resolve to different tiers', () => {
        expect(pricingInfoToSimplifiedString(mixedTierPayPerEvent, 'GOLD')).toBe(
            'This Actor is paid per event:\n' + '  - **A**:  ($0.005 per event)\n' + '  - **B**:  ($0.02 per event)',
        );
    });

    it('omits event descriptions in text when PAY_PER_EVENT has more than 5 events', () => {
        expect(pricingInfoToSimplifiedString(longPayPerEvent, 'FREE')).toContain(
            'This Actor is paid per event:\n' +
                '  - **Result**: $0.0037 per event\n' +
                '  - **Add-on: Date filter**: $0.0013 per event\n' +
                '  - **Add-on: Popularity filter**: $0.0013 per event\n' +
                '  - **Add-on: Follower / Following**: $0.004 per event\n' +
                '  - **Add-on: Search video sorting**: $0.0013 per event\n' +
                `  - **Actor start**: $0.001 per event`,
        );
    });

    // Notes are result text, and a session may not serve the details tool.
    it.each([multiTierPayPerEvent, longPayPerEvent])(
        'appends the structured note without naming the details tool',
        (info) => {
            const { pricingNote, eventDescriptionsNote } = pricingInfoToSimplifiedStructured(info, 'FREE');
            const text = pricingInfoToSimplifiedString(info, 'FREE');
            expect(text).toContain(pricingNote ?? eventDescriptionsNote);
            expect(text).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        },
    );
});

describe('higher-plan price in the pricing note', () => {
    it.each([
        ['per event, with the event it applies to', multiTierPayPerEvent, '$0.0021 per event (Scraped place)'],
        ['per 1000 results', multiTierDatasetItem, '$2 per 1000 results'],
        [
            'per 1000 results without floating-point noise',
            {
                ...multiTierDatasetItem,
                tieredPricing: { FREE: { tieredPricePerUnitUsd: 0.0001 }, GOLD: { tieredPricePerUnitUsd: 0.00007 } },
            } as PricingInfo,
            '$0.07 per 1000 results',
        ],
        ['per month', multiTierRental, '$20 per month'],
    ])('is quoted %s', (_unit, info, higherPlanPrice) => {
        expect(pricingInfoToSimplifiedStructured(info, 'FREE').pricingNote).toContain(higherPlanPrice);
    });

    // Store search returns no enterprise prices, so these users are shown the Free price.
    it('is replaced by a caveat for an enterprise user, whose own price the Store does not list', () => {
        const { pricingNote } = pricingInfoToSimplifiedStructured(multiTierDatasetItem, 'PLATINUM');
        expect(pricingNote).toContain('Free');
        expect(pricingNote).toMatch(/your plan/i);
    });

    it('is left out for a Business user, whose price no public plan undercuts', () => {
        expect(pricingInfoToSimplifiedStructured(multiTierPayPerEvent, 'GOLD').pricingNote).not.toContain('$');
    });
});

describe('paid-plan price in simplified structured pricing', () => {
    const datasetItem = (tieredPricing: Record<string, number>) =>
        ({
            pricingModel: ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM,
            pricePerUnitUsd: 0.005,
            unitName: 'result',
            tieredPricing: Object.fromEntries(
                Object.entries(tieredPricing).map(([tier, price]) => [tier, { tieredPricePerUnitUsd: price }]),
            ),
        }) as unknown as PricingInfo;
    const tieredEvent = (title: string, prices: Record<string, number>, flags: object = {}) => ({
        eventTitle: title,
        eventDescription: '',
        ...flags,
        eventTieredPricingUsd: Object.fromEntries(
            Object.entries(prices).map(([tier, price]) => [tier, { tieredEventPriceUsd: price }]),
        ),
    });
    const payPerEvent = (events: Record<string, object>) =>
        ({
            pricingModel: ACTOR_PRICING_MODEL.PAY_PER_EVENT,
            pricingPerEvent: { actorChargeEvents: events },
        }) as unknown as PricingInfo;

    it('carries the Business price on the primary event for a Free user', () => {
        const out = pricingInfoToSimplifiedStructured(multiTierPayPerEvent, 'FREE');
        expect(out.events).toEqual([
            {
                title: 'Scraped place',
                description: 'A Google Maps place scraped',
                isPrimaryEvent: true,
                priceUsd: 0.004,
                paidPlanPriceUsd: 0.0021,
            },
            {
                title: 'Actor start',
                description: 'Initial fee for starting the Actor',
                isOneTimeEvent: true,
                priceUsd: 0.00005,
            },
        ]);
    });

    it('takes the primary event from the API flag when several events are tiered', () => {
        const info = payPerEvent({
            a: tieredEvent('A', { FREE: 0.01, GOLD: 0.005 }),
            b: tieredEvent('B', { FREE: 0.02, GOLD: 0.01 }, { isPrimaryEvent: true }),
        });
        const out = pricingInfoToSimplifiedStructured(info, 'FREE');
        expect(out.events?.map((event) => [event.isPrimaryEvent, event.paidPlanPriceUsd])).toEqual([
            [undefined, undefined],
            [true, 0.01],
        ]);
    });

    it('takes the default dataset item event when no event is flagged primary', () => {
        const info = payPerEvent({
            a: tieredEvent('A', { FREE: 0.01, GOLD: 0.005 }),
            'apify-default-dataset-item': tieredEvent('Result', { FREE: 0.02, GOLD: 0.01 }),
        });
        const out = pricingInfoToSimplifiedStructured(info, 'FREE');
        expect(out.events?.map((event) => [event.isPrimaryEvent, event.paidPlanPriceUsd])).toEqual([
            [undefined, undefined],
            [true, 0.01],
        ]);
    });

    it('flags no event when only one is tiered, none is flagged and none is the default dataset item', () => {
        // cheapapi/backlink-checker: the Store shows "Pay per event + usage", not the tiered add-on's price.
        const info = payPerEvent({
            report: { eventTitle: 'Domain report', eventPriceUsd: 0.035 },
            'extra-page': tieredEvent('Low-yield extra page', { FREE: 0.0303, GOLD: 0.0303 }),
        });
        const out = pricingInfoToSimplifiedStructured(info, 'FREE');
        expect(out.events?.map((event) => event.isPrimaryEvent)).toEqual([undefined, undefined]);
    });

    it('flags Actor start as one-time when the API leaves the flag out', () => {
        const info = payPerEvent({
            'apify-actor-start': tieredEvent('Actor start', { FREE: 0.00005, GOLD: 0.000035 }),
            'apify-default-dataset-item': tieredEvent('Result', { FREE: 0.0015, GOLD: 0.00105 }),
        });
        for (const out of [pricingInfoToSimplifiedStructured(info, 'FREE'), pricingInfoToStructured(info, 'FREE')]) {
            expect(out.events?.map((event) => event.isOneTimeEvent)).toEqual([true, undefined]);
        }
    });

    it('carries no paid-plan price when the primary event has a flat price, even if it also lists tiers', () => {
        const info = payPerEvent({
            tweet: {
                ...tieredEvent('Tweet', { FREE: 0.005, GOLD: 0.00025 }, { isPrimaryEvent: true }),
                eventPriceUsd: 0.01,
            },
            profile: tieredEvent('Profile', { FREE: 0.02, GOLD: 0.01 }),
        });
        const out = pricingInfoToSimplifiedStructured(info, 'FREE');
        expect(out.events?.[0]).toEqual({ title: 'Tweet', description: '', isPrimaryEvent: true, priceUsd: 0.01 });
    });

    it('advertises the Business price per result for a Free user', () => {
        const out = pricingInfoToSimplifiedStructured(multiTierDatasetItem, 'FREE');
        expect([out.pricePerUnit, out.paidPlanPricePerUnit]).toEqual([0.005, 0.002]);
    });

    it('carries the Business price for Starter and Scale users too', () => {
        const info = datasetItem({ FREE: 0.005, BRONZE: 0.004, SILVER: 0.003, GOLD: 0.002 });
        expect(pricingInfoToSimplifiedStructured(info, 'BRONZE').paidPlanPricePerUnit).toBe(0.002);
        expect(pricingInfoToSimplifiedStructured(info, 'SILVER').paidPlanPricePerUnit).toBe(0.002);
    });

    it('carries no paid-plan price when the paid plan costs the same', () => {
        const out = pricingInfoToSimplifiedStructured(datasetItem({ FREE: 0.004, GOLD: 0.004 }), 'FREE');
        expect(out.paidPlanPricePerUnit).toBeUndefined();
    });

    it('excludes a $0 paid tier from the advertised price', () => {
        const out = pricingInfoToSimplifiedStructured(
            datasetItem({ FREE: 0.005, BRONZE: 0.004, SILVER: 0, GOLD: 0 }),
            'FREE',
        );
        expect(out.paidPlanPricePerUnit).toBe(0.004);
    });

    it('advertises the cheapest Starter/Scale price when Business has none, never an enterprise tier', () => {
        const out = pricingInfoToSimplifiedStructured(
            datasetItem({ FREE: 0.004, BRONZE: 0.003, SILVER: 0.0035, DIAMOND: 0.0005 }),
            'FREE',
        );
        expect(out.paidPlanPricePerUnit).toBe(0.003);
    });

    it('never advertises the price of a plan below the one the user is on', () => {
        const info = datasetItem({ FREE: 0.005, BRONZE: 0.003, SILVER: 0.004 });
        expect(pricingInfoToSimplifiedStructured(info, 'SILVER').paidPlanPricePerUnit).toBeUndefined();
    });

    it('carries no paid-plan price when the only paid tiers are enterprise', () => {
        const out = pricingInfoToSimplifiedStructured(
            datasetItem({ FREE: 0.004, PLATINUM: 0.0006, DIAMOND: 0.0005 }),
            'FREE',
        );
        expect(out.paidPlanPricePerUnit).toBeUndefined();
    });

    it('carries no paid-plan price for Business and enterprise users, whose price no public plan undercuts', () => {
        // A developer priced a lower tier below DIAMOND, and a Business user sees the Free price of an Actor that does
        // not price GOLD: neither gets an upsell.
        const underpriced = datasetItem({ FREE: 0.005, GOLD: 0.001, DIAMOND: 0.002 });
        const noGoldPrice = datasetItem({ FREE: 0.005, BRONZE: 0.004 });
        expect(pricingInfoToSimplifiedStructured(underpriced, 'DIAMOND').paidPlanPricePerUnit).toBeUndefined();
        expect(pricingInfoToSimplifiedStructured(noGoldPrice, 'GOLD').paidPlanPricePerUnit).toBeUndefined();
        expect(
            pricingInfoToSimplifiedStructured(multiTierPayPerEvent, 'PLATINUM').events?.[0].paidPlanPriceUsd,
        ).toBeUndefined();
    });
});
