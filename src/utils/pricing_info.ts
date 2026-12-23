/**
 * Pricing output contract for Actor cards.
 *
 * Text callers:
 * - `pricingInfoToString`: complete mode for `fetch-actor-details`
 * - `pricingInfoToSimplifiedString`: simplified mode for `search-actors`
 *
 * Structured callers:
 * - `pricingInfoToStructured`: complete mode
 * - `pricingInfoToSimplifiedStructured`: simplified mode
 *
 * Structured output shape is mostly the same in both modes:
 * {
 *   model: string,
 *   userTier?: PricingTier,
 *   pricePerUnit?: number,
 *   paidPlanPricePerUnit?: number,   // simplified only: the Store's "from" price when cheaper
 *   unitName?: string,
 *   trialMinutes?: number,
 *   tieredPricing?: [{ tier: string, pricePerUnit: number }],
 *   events?: [{
 *     title: string,
 *     description?: string,
 *     priceUsd?: number,
 *     paidPlanPriceUsd?: number,     // simplified only, on the primary event
 *     tieredPricing?: [{ tier: string, priceUsd: number }],
 *     isPrimaryEvent?: boolean,      // the event the Store badge prices, see getPrimaryEvent()
 *     isOneTimeEvent?: boolean,
 *   }],
 *   pricingNote?: string,
 *   eventDescriptionsOmitted?: boolean,
 *   eventDescriptionsNote?: string,
 * }
 *
 * Complete mode keeps full tier matrices (`tieredPricing` arrays), sets `userTier`,
 * and never sets `pricingNote`.
 *
 * Simplified mode resolves a single tier from each tiered map
 * (requested tier -> FREE -> first entry) and carries that resolved price in
 * `pricePerUnit` / event `priceUsd`. It drops the `tieredPricing` arrays (a single
 * resolved tier makes them redundant) and omits `userTier` (a session constant
 * returned once at the search-response top level). It emits `pricingNote` only when
 * the Actor actually has multiple tiers *and* they resolve consistently. The
 * note is omitted for single-tier Actors (every plan pays the same) and when
 * PAY_PER_EVENT events resolve to different tiers (no truthful single label).
 *
 * Simplified mode also carries the price the Store page advertises as "from"
 * (`paidPlanPricePerUnit` / event `paidPlanPriceUsd`) when a paid plan is cheaper than
 * what the user pays. The widget badge renders it (src/web/src/utils/formatting.ts) and
 * `pricingNote` quotes it.
 *
 * Simplified `PAY_PER_EVENT` also trims long event lists:
 * - `events.length <= 5`: keep event descriptions
 * - `events.length > 5`: omit event descriptions and set
 *   `eventDescriptionsOmitted` / `eventDescriptionsNote`
 *
 * `FREE` or `null` input returns the free text / structured shape.
 *
 * Full examples and contract details are documented inline in this module.
 */

import type {
    ActorRunPricingInfo,
    PricePerEventActorPricingInfo as PricePerEventActorPricingInfoOutdated,
} from 'apify-client';

import { ACTOR_PRICING_MODEL } from '../const.js';

type TieredEventPrice = {
    tieredEventPriceUsd: number;
};

export const PRICING_TIERS = ['FREE', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'DIAMOND'] as const;
export type PricingTier = (typeof PRICING_TIERS)[number];

/** Plan names as Apify Console shows them for each tier. */
const PLAN_NAME_BY_TIER: Record<string, string> = {
    FREE: 'Free',
    BRONZE: 'Starter',
    SILVER: 'Scale',
    GOLD: 'Business',
    PLATINUM: 'Platinum',
    DIAMOND: 'Diamond',
} satisfies Record<PricingTier, string>;

export type ActorChargeEvent = {
    eventTitle: string;
    eventDescription?: string;
    eventPriceUsd?: number;
    eventTieredPricingUsd?: Partial<Record<PricingTier, TieredEventPrice>>;
    isPrimaryEvent?: boolean;
    /** A one-time run charge (e.g. "Actor start"), so the widget quotes it per event instead of per 1,000. */
    isOneTimeEvent?: boolean;
};

export type TieredPricing = {
    [tier: string]: {
        tieredPricePerUnitUsd: number;
    };
};

type PricePerEventActorPricingInfo = PricePerEventActorPricingInfoOutdated & {
    pricingPerEvent: {
        actorChargeEvents: Record<string, ActorChargeEvent>;
    };
};

export type PricingInfo =
    | (ActorRunPricingInfo & {
          tieredPricing?: TieredPricing;
      })
    | PricePerEventActorPricingInfo;

/**
 * Public structured pricing contract returned by actor cards.
 *
 * `tieredPricing` and event-level `tieredPricing` always use arrays.
 * The difference between modes is array length:
 * - complete mode: full tier matrix
 * - simplified mode: 1 resolved tier
 */
export type StructuredPricingInfo = {
    model: string;
    userTier?: PricingTier;
    pricePerUnit?: number;
    /** Simplified mode: the Store page's "from" price (Business, else cheapest Starter/Scale) when it is below `pricePerUnit`. */
    paidPlanPricePerUnit?: number;
    unitName?: string;
    trialMinutes?: number;
    tieredPricing?: {
        tier: string;
        pricePerUnit: number;
    }[];
    events?: {
        title: string;
        description?: string;
        priceUsd?: number;
        /** Simplified mode, primary event only: the Store's "from" price when it is below `priceUsd`. */
        paidPlanPriceUsd?: number;
        tieredPricing?: {
            tier: string;
            priceUsd: number;
        }[];
        isPrimaryEvent?: boolean;
        isOneTimeEvent?: boolean;
    }[];
    pricingNote?: string;
    eventDescriptionsOmitted?: boolean;
    eventDescriptionsNote?: string;
};

type DatasetItemLike = {
    pricePerUnitUsd?: number;
    unitName?: string;
    tieredPricing?: TieredPricing;
};

type RentalLike = {
    pricePerUnitUsd?: number;
    trialMinutes?: number;
    tieredPricing?: TieredPricing;
};

type SimplifiedResult = {
    patch: Partial<StructuredPricingInfo>;
    noteTier: string | null;
};

export const FREE_ACTOR_TEXT = 'Runs are charged for Apify platform usage.';
const UNKNOWN_PRICING_TEXT = 'Pricing information is not available.';
const EVENTS_UNAVAILABLE_TEXT = 'Pricing information for events is not available.';
const EVENT_DESCRIPTION_LIMIT = 5;
const EVENT_DESCRIPTIONS_OMITTED_NOTE = 'Event descriptions were omitted because this Actor has many pricing events.';

function resolveTier<T>(map: Record<string, T>, userTier: PricingTier): { tier: string; value: T } {
    if (map[userTier]) return { tier: userTier, value: map[userTier] };
    if (map.FREE) return { tier: 'FREE', value: map.FREE };
    // Pathological fallback: actor provides neither the user's tier nor FREE.
    // `Object.entries` order is spec-guaranteed to be insertion order for string keys,
    // so we pick whichever tier the API serialised first. Rarely fires — virtually every
    // actor defines FREE.
    const [firstTier, firstValue] = Object.entries(map)[0];
    return { tier: firstTier, value: firstValue };
}

/** The cheaper higher-plan price, in the unit the simplified text uses for this pricing model. */
function formatHigherPlanPrice(pricing: Partial<StructuredPricingInfo>): string | null {
    const primaryEvent = pricing.events?.find((event) => event.isPrimaryEvent);
    if (primaryEvent?.paidPlanPriceUsd !== undefined) {
        return `$${primaryEvent.paidPlanPriceUsd} per event (${primaryEvent.title})`;
    }

    const { paidPlanPricePerUnit, unitName } = pricing;
    if (paidPlanPricePerUnit === undefined) return null;
    // Only dataset item pricing has a unit name; the other per-unit model is monthly rental.
    if (!unitName) return `$${paidPlanPricePerUnit} per month`;
    // Rounding drops floating-point noise (0.00007 * 1000 is 0.06999999999999999).
    const pricePer1000Units = Number((paidPlanPricePerUnit * 1000).toFixed(10));
    return `$${pricePer1000Units} per 1000 ${unitName}s`;
}

/**
 * Names the plan the prices are for and, when the patch carries one, the paid-plan price.
 * Returns null when there is no single tier to name, and for DIAMOND, the top tier.
 */
function buildPricingNote({ patch, noteTier }: SimplifiedResult, userTier: PricingTier): string | null {
    if (!noteTier || noteTier === 'DIAMOND') return null;
    const planNote = `Prices shown are for the ${PLAN_NAME_BY_TIER[noteTier] ?? noteTier} plan.`;
    const higherPlanPrice = formatHigherPlanPrice(patch);
    if (higherPlanPrice) return `${planNote} Higher plans from ${higherPlanPrice}.`;
    // Store search returns no PLATINUM/DIAMOND prices, so enterprise users are shown the FREE price.
    return noteTier === userTier ? planNote : `${planNote} The price on your plan may differ.`;
}

/** Paid tiers below GOLD that a visitor can buy on apify.com/pricing (Starter, Scale). */
const PUBLIC_PAID_TIERS_BELOW_GOLD: PricingTier[] = ['BRONZE', 'SILVER'];
/** Tiers with a public paid plan above them; only these users get a paid-plan price. */
const UPGRADABLE_TIER_SET: ReadonlySet<PricingTier> = new Set(['FREE', 'BRONZE', 'SILVER']);

/**
 * Price the public Store page advertises as "from": GOLD (Business, the best plan on
 * apify.com/pricing), else the cheapest priced Starter/Scale tier above the user's own.
 * PLATINUM/DIAMOND are enterprise-only and never advertised; with no public paid tier there
 * is no "from" price.
 */
function resolveAdvertisedPriceUsd(pricesUsdByTier: Record<string, number>, userTier: PricingTier): number | undefined {
    if (pricesUsdByTier.GOLD > 0) return pricesUsdByTier.GOLD;
    const userTierRank = PRICING_TIERS.indexOf(userTier);
    const publicPricesUsd = PUBLIC_PAID_TIERS_BELOW_GOLD.filter((tier) => PRICING_TIERS.indexOf(tier) > userTierRank)
        .map((tier) => pricesUsdByTier[tier])
        .filter((price) => price > 0);
    return publicPricesUsd.length > 0 ? Math.min(...publicPricesUsd) : undefined;
}

/**
 * The advertised price, only when it undercuts what this user pays and a public paid plan can
 * still lower it. Business and enterprise users never get one: not when a developer priced a
 * lower tier below theirs, and not when the Actor has no price for their tier and the Free
 * price is shown instead.
 */
function resolvePaidPlanPriceUsd(
    pricesUsdByTier: Record<string, number>,
    userTier: PricingTier,
    userPriceUsd: number,
): number | undefined {
    if (!UPGRADABLE_TIER_SET.has(userTier)) return undefined;
    const advertisedPriceUsd = resolveAdvertisedPriceUsd(pricesUsdByTier, userTier);
    return advertisedPriceUsd !== undefined && advertisedPriceUsd < userPriceUsd ? advertisedPriceUsd : undefined;
}

function getUnitPricesUsdByTier(tieredPricing: TieredPricing): Record<string, number> {
    return Object.fromEntries(
        Object.entries(tieredPricing).map(([tier, entry]) => [tier, entry.tieredPricePerUnitUsd]),
    );
}

function getEventPricesUsdByTier(tieredMap: Record<string, TieredEventPrice>): Record<string, number> {
    return Object.fromEntries(Object.entries(tieredMap).map(([tier, entry]) => [tier, entry.tieredEventPriceUsd]));
}

/** The platform event charged at every run start, once per started GB of run memory. */
const ACTOR_START_SYNTHETIC_EVENT_NAME = 'apify-actor-start';
const DEFAULT_DATASET_ITEM_SYNTHETIC_EVENT_NAME = 'apify-default-dataset-item';

/**
 * Event whose price the Store badge shows, by the Store's own rule: the only event, else the one the API
 * flags primary, else the default dataset item event. Otherwise the Store shows no price.
 */
function getPrimaryEvent(actorChargeEvents: Record<string, ActorChargeEvent>): ActorChargeEvent | undefined {
    const events = Object.values(actorChargeEvents);
    if (events.length === 1) return events[0];
    return events.find((event) => event.isPrimaryEvent) ?? actorChargeEvents[DEFAULT_DATASET_ITEM_SYNTHETIC_EVENT_NAME];
}

/** The platform charges Actor start once per started GB of memory, so the Store treats it as one-time without the flag. */
function isOneTimeActorEvent(eventKey: string, event: ActorChargeEvent): boolean {
    return eventKey === ACTOR_START_SYNTHETIC_EVENT_NAME || !!event.isOneTimeEvent;
}

function getSingleResolvedTier(resolvedTiers: Set<string>): string | null {
    if (resolvedTiers.size !== 1) return null;
    return resolvedTiers.values().next().value ?? null;
}

function isFreeActor(
    info: PricingInfo | null,
): info is null | (PricingInfo & { pricingModel: typeof ACTOR_PRICING_MODEL.FREE }) {
    return !info || info.pricingModel === ACTOR_PRICING_MODEL.FREE;
}

function hasTiers<T>(map: Record<string, T> | undefined): map is Record<string, T> {
    return !!map && Object.keys(map).length > 0;
}

/** `tier` is set only when the price came from the tiered map, so callers can build the tier note. */
function resolveEventPrice(
    event: ActorChargeEvent,
    userTier: PricingTier,
): { priceUsd: number; tier?: string } | undefined {
    if (typeof event.eventPriceUsd === 'number') return { priceUsd: event.eventPriceUsd };
    if (!hasTiers(event.eventTieredPricingUsd)) return undefined;
    const { tier, value } = resolveTier(event.eventTieredPricingUsd, userTier);
    return { priceUsd: value.tieredEventPriceUsd, tier };
}

function hasMultipleTiers(map: Record<string, unknown> | undefined): boolean {
    return !!map && Object.keys(map).length > 1;
}

function shouldOmitEventDescriptions(eventCount: number): boolean {
    return eventCount > EVENT_DESCRIPTION_LIMIT;
}

function convertMinutesToGreatestUnit(minutes: number): { value: number; unit: string } {
    if (minutes < 60) return { value: minutes, unit: 'minutes' };
    if (minutes < 60 * 24) return { value: Math.floor(minutes / 60), unit: 'hours' };
    return { value: Math.floor(minutes / (60 * 24)), unit: 'days' };
}

export function getCurrentPricingInfo(pricingInfos: PricingInfo[], now: Date): PricingInfo | null {
    const validPricingInfos = pricingInfos.filter((info) => {
        if (!info.startedAt) return false;
        return new Date(info.startedAt) <= now;
    });

    validPricingInfos.sort((a, b) => {
        const aDate = new Date(a.startedAt || 0);
        const bDate = new Date(b.startedAt || 0);
        return bDate.getTime() - aDate.getTime();
    });

    return validPricingInfos[0] ?? null;
}

const ACTOR_START_EVENT_MEMORY_MBYTES = 1024;

/**
 * The price of one run's `apify-actor-start` events for `userTier`, for a run with `memoryMbytes` of memory.
 * Undefined when the Actor does not charge the event.
 */
export function getActorStartCostUsd(
    pricingInfo: PricingInfo | null,
    memoryMbytes: number,
    userTier: PricingTier,
): number | undefined {
    if (pricingInfo?.pricingModel !== ACTOR_PRICING_MODEL.PAY_PER_EVENT) return undefined;
    const event = pricingInfo.pricingPerEvent?.actorChargeEvents?.[ACTOR_START_SYNTHETIC_EVENT_NAME];
    const priceUsd = event && resolveEventPrice(event, userTier)?.priceUsd;
    if (priceUsd === undefined) return undefined;
    // Rounding drops floating-point noise (0.1 * 3 is 0.30000000000000004) and keeps every digit a real price has.
    return Number((priceUsd * Math.ceil(memoryMbytes / ACTOR_START_EVENT_MEMORY_MBYTES)).toFixed(10));
}

/** Complete text contract used by `fetch-actor-details`. */
export function pricingInfoToString(pricingInfo: PricingInfo | null): string {
    if (isFreeActor(pricingInfo)) return FREE_ACTOR_TEXT;

    switch (pricingInfo.pricingModel) {
        case ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM:
            return formatDatasetItemComplete(pricingInfo);
        case ACTOR_PRICING_MODEL.FLAT_PRICE_PER_MONTH:
            return formatRentalComplete(pricingInfo);
        case ACTOR_PRICING_MODEL.PAY_PER_EVENT:
            return formatPayPerEventComplete(pricingInfo.pricingPerEvent);
        default:
            return UNKNOWN_PRICING_TEXT;
    }
}

function formatDatasetItemComplete(info: DatasetItemLike): string {
    const unitLabel = info.unitName ? `${info.unitName}s` : 'results';
    const tierEntries = info.tieredPricing ? Object.entries(info.tieredPricing) : [];

    if (tierEntries.length > 1) {
        const tierList = tierEntries.map(([tier, obj]) => `${tier}: $${obj.tieredPricePerUnitUsd * 1000}`).join(', ');
        return `This Actor has tiered pricing per 1000 ${unitLabel}: ${tierList}.`;
    }

    const price = tierEntries.length === 1 ? tierEntries[0][1].tieredPricePerUnitUsd : (info.pricePerUnitUsd ?? 0);
    return `This Actor costs $${price * 1000} per 1000 ${unitLabel}.`;
}

function formatRentalComplete(info: RentalLike): string {
    const { value, unit } = convertMinutesToGreatestUnit(info.trialMinutes || 0);
    const tierEntries = info.tieredPricing ? Object.entries(info.tieredPricing) : [];

    if (tierEntries.length > 1) {
        const tierList = tierEntries.map(([tier, obj]) => `${tier}: $${obj.tieredPricePerUnitUsd}`).join(', ');
        return (
            `This Actor is rental and has tiered pricing per month: ${tierList}, ` +
            `with a trial period of ${value} ${unit}.`
        );
    }

    const price = tierEntries.length === 1 ? tierEntries[0][1].tieredPricePerUnitUsd : (info.pricePerUnitUsd ?? 0);
    return `This Actor is rental and costs $${price} per month, with a trial period of ${value} ${unit}.`;
}

function formatPayPerEventComplete(
    pricingPerEvent: { actorChargeEvents: Record<string, ActorChargeEvent> } | undefined,
): string {
    if (!pricingPerEvent?.actorChargeEvents) return EVENTS_UNAVAILABLE_TEXT;

    const eventLines = Object.values(pricingPerEvent.actorChargeEvents).map((event) => {
        const detail = formatCompleteEventDetail(event);
        return `  - **${event.eventTitle}**: ${event.eventDescription ?? ''} (${detail})`;
    });

    return `This Actor is paid per event:\n${eventLines.join('\n')}`;
}

function formatCompleteEventDetail(event: ActorChargeEvent): string {
    if (typeof event.eventPriceUsd === 'number') return `$${event.eventPriceUsd} per event`;
    const tiered = event.eventTieredPricingUsd as Record<string, TieredEventPrice> | undefined;
    if (!hasTiers(tiered)) return 'No price info';
    if (hasMultipleTiers(tiered)) {
        return `${Object.entries(tiered)
            .map(([tier, price]) => `${tier}: $${price.tieredEventPriceUsd}`)
            .join(', ')} per event`;
    }
    const [price] = Object.values(tiered);
    return `$${price.tieredEventPriceUsd} per event`;
}

/** Complete structured contract used by `fetch-actor-details`. */
export function pricingInfoToStructured(pricingInfo: PricingInfo | null, userTier: PricingTier): StructuredPricingInfo {
    const base = createStructuredBase(pricingInfo, userTier);
    if (isFreeActor(pricingInfo)) return base;

    switch (pricingInfo.pricingModel) {
        case ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM:
            return { ...base, unitName: pricingInfo.unitName || 'result', ...structureTieredUnitComplete(pricingInfo) };
        case ACTOR_PRICING_MODEL.FLAT_PRICE_PER_MONTH:
            return { ...base, trialMinutes: pricingInfo.trialMinutes, ...structureTieredUnitComplete(pricingInfo) };
        case ACTOR_PRICING_MODEL.PAY_PER_EVENT:
            return { ...base, ...structurePayPerEventComplete(pricingInfo.pricingPerEvent) };
        default:
            return base;
    }
}

function createStructuredBase(pricingInfo: PricingInfo | null, userTier: PricingTier): StructuredPricingInfo {
    return {
        model: pricingInfo?.pricingModel || ACTOR_PRICING_MODEL.FREE,
        userTier,
    };
}

function structureTieredUnitComplete(info: DatasetItemLike | RentalLike): Partial<StructuredPricingInfo> {
    const patch: Partial<StructuredPricingInfo> = { pricePerUnit: info.pricePerUnitUsd ?? 0 };

    if (hasTiers(info.tieredPricing)) {
        patch.tieredPricing = Object.entries(info.tieredPricing).map(([tier, obj]) => ({
            tier,
            pricePerUnit: obj.tieredPricePerUnitUsd,
        }));
    }

    return patch;
}

function structurePayPerEventComplete(
    pricingPerEvent: { actorChargeEvents: Record<string, ActorChargeEvent> } | undefined,
): Partial<StructuredPricingInfo> {
    if (!pricingPerEvent?.actorChargeEvents) return {};

    const primaryEvent = getPrimaryEvent(pricingPerEvent.actorChargeEvents);
    return {
        events: Object.entries(pricingPerEvent.actorChargeEvents).map(([eventKey, event]) => ({
            title: event.eventTitle,
            description: event.eventDescription || '',
            priceUsd: typeof event.eventPriceUsd === 'number' ? event.eventPriceUsd : undefined,
            tieredPricing: event.eventTieredPricingUsd
                ? Object.entries(event.eventTieredPricingUsd).map(([tier, price]) => ({
                      tier,
                      priceUsd: (price as TieredEventPrice).tieredEventPriceUsd,
                  }))
                : undefined,
            ...(event === primaryEvent ? { isPrimaryEvent: true } : {}),
            ...(isOneTimeActorEvent(eventKey, event) ? { isOneTimeEvent: true } : {}),
        })),
    };
}

/** Simplified text contract used by `search-actors`. */
export function pricingInfoToSimplifiedString(pricingInfo: PricingInfo | null, userTier: PricingTier): string {
    if (isFreeActor(pricingInfo)) return FREE_ACTOR_TEXT;

    const pricingNote = buildPricingNote(resolveSimplifiedPatch(pricingInfo, userTier), userTier);
    switch (pricingInfo.pricingModel) {
        case ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM:
            return formatDatasetItemSimplified(pricingInfo, userTier, pricingNote);
        case ACTOR_PRICING_MODEL.FLAT_PRICE_PER_MONTH:
            return formatRentalSimplified(pricingInfo, userTier, pricingNote);
        case ACTOR_PRICING_MODEL.PAY_PER_EVENT:
            return formatPayPerEventSimplified(pricingInfo.pricingPerEvent, userTier, pricingNote);
        default:
            return UNKNOWN_PRICING_TEXT;
    }
}

function formatDatasetItemSimplified(info: DatasetItemLike, userTier: PricingTier, pricingNote: string | null): string {
    const unitLabel = info.unitName ? `${info.unitName}s` : 'results';
    if (hasTiers(info.tieredPricing)) {
        const { value } = resolveTier(info.tieredPricing, userTier);
        const base = `This Actor costs $${value.tieredPricePerUnitUsd * 1000} per 1000 ${unitLabel}.`;
        return pricingNote ? `${base} ${pricingNote}` : base;
    }
    return `This Actor costs $${(info.pricePerUnitUsd ?? 0) * 1000} per 1000 ${unitLabel}.`;
}

function formatRentalSimplified(info: RentalLike, userTier: PricingTier, pricingNote: string | null): string {
    const { value, unit } = convertMinutesToGreatestUnit(info.trialMinutes || 0);
    if (hasTiers(info.tieredPricing)) {
        const { value: entry } = resolveTier(info.tieredPricing, userTier);
        const base =
            `This Actor is rental and costs $${entry.tieredPricePerUnitUsd} per month, ` +
            `with a trial period of ${value} ${unit}.`;
        return pricingNote ? `${base} ${pricingNote}` : base;
    }
    return `This Actor is rental and costs $${info.pricePerUnitUsd ?? 0} per month, with a trial period of ${value} ${unit}.`;
}

function formatPayPerEventSimplified(
    pricingPerEvent: { actorChargeEvents: Record<string, ActorChargeEvent> } | undefined,
    userTier: PricingTier,
    pricingNote: string | null,
): string {
    if (!pricingPerEvent?.actorChargeEvents) return EVENTS_UNAVAILABLE_TEXT;

    const events = Object.values(pricingPerEvent.actorChargeEvents);
    const omitDescriptions = shouldOmitEventDescriptions(events.length);
    const eventLines = events.map((event) => {
        const price = resolveEventPrice(event, userTier)?.priceUsd;
        const detail = typeof price === 'number' ? `$${price} per event` : 'No price info';
        if (omitDescriptions) return `  - **${event.eventTitle}**: ${detail}`;
        return `  - **${event.eventTitle}**: ${event.eventDescription ?? ''} (${detail})`;
    });

    const body = `This Actor is paid per event:\n${eventLines.join('\n')}`;
    const tail = [pricingNote, omitDescriptions ? EVENT_DESCRIPTIONS_OMITTED_NOTE : null]
        .filter((n): n is string => !!n)
        .join('\n');
    return tail ? `${body}\n${tail}` : body;
}

/** Simplified structured contract used by `search-actors`. */
export function pricingInfoToSimplifiedStructured(
    pricingInfo: PricingInfo | null,
    userTier: PricingTier,
): StructuredPricingInfo {
    // Simplified mode (search-actors) omits `userTier` from each pricing block — it is a
    // session constant returned once at the search-response top level, not per Actor.
    const base: StructuredPricingInfo = { model: pricingInfo?.pricingModel || ACTOR_PRICING_MODEL.FREE };
    if (isFreeActor(pricingInfo)) return base;

    const simplified = resolveSimplifiedPatch(pricingInfo, userTier);
    const pricingNote = buildPricingNote(simplified, userTier);
    return {
        ...base,
        ...simplified.patch,
        ...(pricingNote ? { pricingNote } : {}),
    };
}

function resolveSimplifiedPatch(pricingInfo: PricingInfo, userTier: PricingTier): SimplifiedResult {
    switch (pricingInfo.pricingModel) {
        case ACTOR_PRICING_MODEL.PRICE_PER_DATASET_ITEM: {
            const r = structureTieredUnitSimplified(pricingInfo, userTier);
            return { patch: { unitName: pricingInfo.unitName || 'result', ...r.patch }, noteTier: r.noteTier };
        }
        case ACTOR_PRICING_MODEL.FLAT_PRICE_PER_MONTH: {
            const r = structureTieredUnitSimplified(pricingInfo, userTier);
            return { patch: { trialMinutes: pricingInfo.trialMinutes, ...r.patch }, noteTier: r.noteTier };
        }
        case ACTOR_PRICING_MODEL.PAY_PER_EVENT:
            return structurePayPerEventSimplified(pricingInfo.pricingPerEvent, userTier);
        default:
            return { patch: {}, noteTier: null };
    }
}

function structureTieredUnitSimplified(info: DatasetItemLike | RentalLike, userTier: PricingTier): SimplifiedResult {
    const patch: Partial<StructuredPricingInfo> = { pricePerUnit: info.pricePerUnitUsd ?? 0 };
    if (hasTiers(info.tieredPricing)) {
        const { tier, value } = resolveTier(info.tieredPricing, userTier);
        // Simplified mode resolves to one tier; the resolved price lives in `pricePerUnit`,
        // so the 1-element `tieredPricing` array just duplicates it. Drop it.
        patch.pricePerUnit = value.tieredPricePerUnitUsd;
        const paidPlanPricePerUnit = resolvePaidPlanPriceUsd(
            getUnitPricesUsdByTier(info.tieredPricing),
            userTier,
            value.tieredPricePerUnitUsd,
        );
        if (paidPlanPricePerUnit !== undefined) patch.paidPlanPricePerUnit = paidPlanPricePerUnit;
        return { patch, noteTier: hasMultipleTiers(info.tieredPricing) ? tier : null };
    }
    return { patch, noteTier: null };
}

/** The Store's "from" price of an event, when it is below what this user pays. A flat price is the same on every plan. */
function resolveEventPaidPlanPriceUsd(
    event: ActorChargeEvent,
    userTier: PricingTier,
    userPriceUsd: number,
): number | undefined {
    const hasFlatPrice = typeof event.eventPriceUsd === 'number';
    if (hasFlatPrice || !event.eventTieredPricingUsd) return undefined;
    return resolvePaidPlanPriceUsd(getEventPricesUsdByTier(event.eventTieredPricingUsd), userTier, userPriceUsd);
}

function structurePayPerEventSimplified(
    pricingPerEvent: { actorChargeEvents: Record<string, ActorChargeEvent> } | undefined,
    userTier: PricingTier,
): SimplifiedResult {
    if (!pricingPerEvent?.actorChargeEvents) return { patch: {}, noteTier: null };

    const rawEvents = Object.values(pricingPerEvent.actorChargeEvents);
    const omitDescriptions = shouldOmitEventDescriptions(rawEvents.length);
    const primaryEvent = getPrimaryEvent(pricingPerEvent.actorChargeEvents);
    const resolvedTiers = new Set<string>();
    const events = Object.entries(pricingPerEvent.actorChargeEvents).map(([eventKey, event]) => {
        const baseEvent = {
            title: event.eventTitle,
            ...(omitDescriptions ? {} : { description: event.eventDescription || '' }),
            ...(event === primaryEvent ? { isPrimaryEvent: true as const } : {}),
            ...(isOneTimeActorEvent(eventKey, event) ? { isOneTimeEvent: true as const } : {}),
        };

        const resolved = resolveEventPrice(event, userTier);
        if (!resolved) return baseEvent;

        if (resolved.tier) resolvedTiers.add(resolved.tier);
        const paidPlanPriceUsd =
            event === primaryEvent ? resolveEventPaidPlanPriceUsd(event, userTier, resolved.priceUsd) : undefined;
        // Simplified mode resolves to one tier; `priceUsd` carries the resolved price
        // (the widget reads it — src/web/src/utils/formatting.ts), so the 1-element
        // `tieredPricing` array just duplicates it. Drop it.
        return {
            ...baseEvent,
            priceUsd: resolved.priceUsd,
            ...(paidPlanPriceUsd !== undefined ? { paidPlanPriceUsd } : {}),
        };
    });

    const anyMultiTier = rawEvents.some((event) => hasMultipleTiers(event.eventTieredPricingUsd));
    const noteTier = anyMultiTier ? getSingleResolvedTier(resolvedTiers) : null;
    return {
        patch: {
            events,
            ...(omitDescriptions
                ? {
                      eventDescriptionsOmitted: true,
                      eventDescriptionsNote: EVENT_DESCRIPTIONS_OMITTED_NOTE,
                  }
                : {}),
        },
        noteTier,
    };
}
