import { describe, expect, it } from 'vitest';

import { ACTOR_DESCRIPTION_MAX_LENGTH, ACTOR_PRICING_MODEL, HELPER_TOOLS } from '../../src/const.js';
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

// An event whose title and description span several lines.
const multiLineEventPayPerEvent = {
    pricingModel: ACTOR_PRICING_MODEL.PAY_PER_EVENT,
    pricingPerEvent: {
        actorChargeEvents: {
            scraped: {
                eventTitle: 'Scraped\nplace',
                eventDescription: 'A Google Maps place\n\nscraped',
                eventPriceUsd: 0.004,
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
                },
                {
                    title: 'Actor start',
                    description: 'Initial fee for starting the Actor',
                    priceUsd: 0.00005,
                    tieredPricing: undefined,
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

    it('prints the unit name on the line of the price', () => {
        expect(pricingInfoToString({ ...multiTierDatasetItem, unitName: 'page\nresult' } as PricingInfo)).toBe(
            'This Actor has tiered pricing per 1000 page results: FREE: $5, BRONZE: $4, GOLD: $2.',
        );
    });

    it('prints the title and description of an event on its line', () => {
        expect(pricingInfoToString(multiLineEventPayPerEvent)).toBe(
            'This Actor is paid per event:\n' + '  - **Scraped place**: A Google Maps place scraped ($0.004 per event)',
        );
    });
});

// ─── Simplified mode: search-actors ───────────────────────────────────────────

describe('pricingInfoToSimplifiedStructured (simplified mode)', () => {
    it('E2: user on GOLD — resolved price reflects GOLD, pricingNote names GOLD', () => {
        expect(pricingInfoToSimplifiedStructured(multiTierPayPerEvent, 'GOLD')).toEqual({
            model: 'PAY_PER_EVENT',
            events: [
                {
                    title: 'Scraped place',
                    description: 'A Google Maps place scraped',
                    priceUsd: 0.0021,
                },
                {
                    title: 'Actor start',
                    description: 'Initial fee for starting the Actor',
                    priceUsd: 0.00005,
                },
            ],
            pricingNote: expect.stringContaining('GOLD'),
        });
    });

    it('E3: user on DIAMOND, actor offers only FREE — resolves to FREE price, note names FREE', () => {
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
            pricingNote: expect.stringContaining('FREE'),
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
        expect(out.pricingNote).toContain('BRONZE');
        expect(out.tieredPricing).toBeUndefined();
        expect(out.userTier).toBeUndefined();
    });

    it('E4: single-tier actor — no pricingNote (the "higher tiers" promise is vacuous)', () => {
        expect(pricingInfoToSimplifiedStructured(singleTierPayPerEvent, 'GOLD')).toEqual({
            model: 'PAY_PER_EVENT',
            events: [
                {
                    title: 'Scraped place',
                    description: 'A Google Maps place scraped',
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
            pricingNote: expect.stringContaining('GOLD'),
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
            pricingNote: expect.stringContaining('GOLD'),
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
        expect(text).toContain('GOLD');
    });

    it('E4: single-tier actor — flat price, no pricingNote', () => {
        expect(pricingInfoToSimplifiedString(singleTierPayPerEvent, 'GOLD')).toBe(
            'This Actor is paid per event:\n' + '  - **Scraped place**: A Google Maps place scraped ($0.004 per event)',
        );
    });

    it('E6: PRICE_PER_DATASET_ITEM simplified — single price + note', () => {
        const text = pricingInfoToSimplifiedString(multiTierDatasetItem, 'GOLD');
        expect(text).toContain(`This Actor costs $2 per 1000 results.`);
        expect(text).toContain('GOLD');
    });

    it('E7: FLAT_PRICE_PER_MONTH simplified — rental price + trial + note', () => {
        const text = pricingInfoToSimplifiedString(multiTierRental, 'GOLD');
        expect(text).toContain(`This Actor is rental and costs $20 per month, with a trial period of 7 days.`);
        expect(text).toContain('GOLD');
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

    it('prints the unit name on the line of the price', () => {
        const info = { ...multiTierDatasetItem, unitName: 'page\nresult' } as PricingInfo;

        expect(pricingInfoToSimplifiedString(info, 'FREE')).toMatch(/^This Actor costs \$5 per 1000 page results\./);
    });

    it('prints the title and description of an event on its line', () => {
        expect(pricingInfoToSimplifiedString(multiLineEventPayPerEvent, 'FREE')).toBe(
            'This Actor is paid per event:\n' + '  - **Scraped place**: A Google Maps place scraped ($0.004 per event)',
        );
    });

    it('prints the title of an event on its line when event descriptions are omitted', () => {
        const { pricingPerEvent } = longPayPerEvent as unknown as {
            pricingPerEvent: { actorChargeEvents: Record<string, object> };
        };
        const events = pricingPerEvent.actorChargeEvents;
        const info = {
            ...longPayPerEvent,
            pricingPerEvent: { actorChargeEvents: { ...events, a: { ...events.a, eventTitle: 'Re\nsult' } } },
        } as unknown as PricingInfo;

        expect(pricingInfoToSimplifiedString(info, 'FREE')).toContain('\n  - **Re sult**: $0.0037 per event\n');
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

describe('a pay-per-event description over the Actor text cap', () => {
    // The end of the text often says when the event is charged.
    it.each([
        ['complete', pricingInfoToString],
        ['simplified', (info: PricingInfo) => pricingInfoToSimplifiedString(info, 'FREE')],
    ])('is printed whole in %s mode', (_, format) => {
        const eventDescription = `Charged per review. ${'x'.repeat(ACTOR_DESCRIPTION_MAX_LENGTH)}`;
        const info = {
            pricingModel: ACTOR_PRICING_MODEL.PAY_PER_EVENT,
            pricingPerEvent: {
                actorChargeEvents: { review: { eventTitle: 'Review', eventDescription, eventPriceUsd: 0.001 } },
            },
        } as unknown as PricingInfo;

        expect(format(info)).toContain(eventDescription);
    });
});
