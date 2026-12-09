import type { PricingTier } from './pricing_info.js';

type PriceQuantilesUsd = {
    median: number;
    p90: number;
};

type StorePriceBaseline = {
    /** The `apify-actor-start` event, among Actors that charge it. */
    actorStartUsd: PriceQuantilesUsd;
    /** The event an Actor marks as its main per-result charge (`isPrimaryEvent`). */
    mainResultEventUsd: PriceQuantilesUsd;
};

/**
 * Event prices of non-deprecated pay-per-event Actors used in the last 30 days, from `GET /v2/store` on 2026-12-07:
 * 48,452 Actors charge Actor start and 70,545 mark a main per-result event. Medians, not averages: a few Actors
 * charge up to $100 per event, which pulls the average start price to about 290 times the median. Rounded to 2 significant figures.
 * A snapshot: measure again from `GET /v2/store` and update the date in the description when Store prices shift.
 */
const STORE_PRICE_BASELINE_BY_TIER: Record<PricingTier, StorePriceBaseline> = {
    FREE: { actorStartUsd: { median: 0.00005, p90: 0.01 }, mainResultEventUsd: { median: 0.0025, p90: 0.015 } },
    BRONZE: { actorStartUsd: { median: 0.00005, p90: 0.01 }, mainResultEventUsd: { median: 0.002, p90: 0.014 } },
    SILVER: { actorStartUsd: { median: 0.00005, p90: 0.01 }, mainResultEventUsd: { median: 0.002, p90: 0.012 } },
    GOLD: { actorStartUsd: { median: 0.00005, p90: 0.01 }, mainResultEventUsd: { median: 0.002, p90: 0.012 } },
    PLATINUM: { actorStartUsd: { median: 0.00005, p90: 0.01 }, mainResultEventUsd: { median: 0.002, p90: 0.011 } },
    DIAMOND: { actorStartUsd: { median: 0.00005, p90: 0.01 }, mainResultEventUsd: { median: 0.002, p90: 0.011 } },
};

const STORE_PRICE_BASELINE_DESCRIPTION =
    'Typical pay-per-event prices across Apify Store for your plan tier, to judge whether the prices in these results are normal: the median and 90th percentile of the Actor start price and of the main per-result price, over Actors used in the last 30 days (measured 2026-12-07). An Actor priced far above the 90th percentile is unusually expensive: tell the user, and do not recommend it as a normal choice.';

export function getStorePriceBaseline(userTier: PricingTier): StorePriceBaseline & { description: string } {
    return { description: STORE_PRICE_BASELINE_DESCRIPTION, ...STORE_PRICE_BASELINE_BY_TIER[userTier] };
}
