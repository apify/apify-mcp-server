/** Store search through apify-core's `GET /unstable/store`, mapped to the `/v2/store` item the Actor card renders. */
import type { ActorRunPricingInfo } from 'apify-client';
import { z } from 'zod';

import log from '@apify/log';
import { parseBooleanOrNull } from '@apify/utilities';

import type { ApifyClient } from '../apify_client.js';
import type { ActorStoreList } from '../types.js';

// Read once at import, so the tool schema and the routing always agree.
export const IS_UNSTABLE_STORE_SEARCH_ENABLED = parseBooleanOrNull(process.env.APIFY_STORE_UNSTABLE_ENDPOINT) ?? false;

/**
 * The base fields every item has. The rest is apify-core's to change: a field the card knows is
 * rendered as such, and any other, or one in a shape the card does not know, is shown as it comes.
 */
const unstableStoreItemSchema = z.looseObject({
    id: z.string(),
    name: z.string(),
    username: z.string(),
    title: z.string(),
    url: z.string(),
    // `pricing_info.ts` reads the fields it knows and tolerates the rest.
    currentPricingInfo: z.custom<ActorRunPricingInfo>(
        (value) => typeof (value as { pricingModel?: unknown } | null)?.pricingModel === 'string',
    ),
});

const knownStoreFieldSchemas = {
    description: z.string(),
    pictureUrl: z.string(),
    modifiedAt: z.iso.datetime({ offset: true }),
    stats: z.object({ totalUsers: z.number().optional(), totalUsers30Days: z.number().optional() }),
    rating: z.object({ average: z.number().optional(), reviewCount: z.number().optional() }),
    categories: z.array(z.string()),
    inputSchema: z.object({
        type: z.literal('object'),
        properties: z.record(z.string(), z.object({ type: z.union([z.string(), z.array(z.string())]) })),
        required: z.array(z.string()).optional(),
    }),
};

type KnownStoreFields = { [K in keyof typeof knownStoreFieldSchemas]?: z.infer<(typeof knownStoreFieldSchemas)[K]> };

const isKnownStoreField = (key: string): key is keyof typeof knownStoreFieldSchemas =>
    Object.hasOwn(knownStoreFieldSchemas, key);

const BASE_STORE_FIELDS: ReadonlySet<string> = new Set(Object.keys(unstableStoreItemSchema.shape));

const unstableStorePageSchema = z.object({ data: z.object({ items: z.array(z.unknown()) }) });

export type UnstableStoreItem = z.infer<typeof unstableStoreItemSchema>;

export type UnstableStoreSearchOptions = {
    search: string;
    apifyClient: ApifyClient;
    /** Sent as `_traceId` and `_useCase`. */
    tracking?: ApifyClient['storeSearchTracking'];
};

/**
 * `apiBaseUrl` is the client's `baseUrl` (`<origin>/v2`), so the request goes where `/v2/store` goes. The query goes in
 * `params`: `ApifyClient` rejects a URL with a query outside `sendApifyApiRequest`.
 */
export function buildUnstableStoreSearchRequest(
    apiBaseUrl: string,
    options: Omit<UnstableStoreSearchOptions, 'apifyClient'>,
): { url: string; params: Record<string, string> } {
    return {
        url: apiBaseUrl.replace(/\/v2$/, '/unstable/store'),
        params: {
            ...(options.search && { search: options.search }),
            // Core reads Mongo only for what `include` asks for; without `currentPricingInfo` PPE Actors come without prices.
            include: 'inputSchema,currentPricingInfo',
            ...(options.tracking?.useCase && { _useCase: options.tracking.useCase }),
            ...(options.tracking?.traceId && { _traceId: options.tracking.traceId }),
        },
    };
}

/** `null`, a blank string, `[]` or `{}`: the card would show the label with nothing after it. */
const isEmptyStoreValue = (value: unknown) =>
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '') ||
    (typeof value === 'object' && Object.keys(value).length === 0);

/** A field the endpoint omits or leaves empty stays absent, as on `/v2/store`, so the card renders both the same. */
export function mapUnstableStoreItem(item: UnstableStoreItem): ActorStoreList {
    const known: KnownStoreFields = {};
    const extraFields: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(item)) {
        if (BASE_STORE_FIELDS.has(key) || isEmptyStoreValue(value)) continue;
        const parsed = isKnownStoreField(key) ? knownStoreFieldSchemas[key].safeParse(value) : undefined;
        if (parsed?.success) {
            Object.assign(known, { [key]: parsed.data });
        } else {
            extraFields[key] = value;
        }
    }

    const stats: ActorStoreList['stats'] = {
        ...(known.stats?.totalUsers !== undefined && { totalUsers: known.stats.totalUsers }),
        ...(known.stats?.totalUsers30Days !== undefined && { totalUsers30Days: known.stats.totalUsers30Days }),
    };
    const mapped: ActorStoreList & { modifiedAt?: Date } = {
        id: item.id,
        name: item.name,
        username: item.username,
        title: item.title,
        description: known.description,
        pictureUrl: known.pictureUrl,
        url: item.url,
        // apify-client parses the `/v2/store` dates, and the card formats a Date.
        ...(known.modifiedAt !== undefined && { modifiedAt: new Date(known.modifiedAt) }),
        currentPricingInfo: item.currentPricingInfo,
        stats,
        ...(known.rating?.average !== undefined && { actorReviewRating: known.rating.average }),
        ...(known.rating?.reviewCount !== undefined && { actorReviewCount: known.rating.reviewCount }),
        categories: known.categories,
        inputSchema: known.inputSchema,
        ...(Object.keys(extraFields).length > 0 && { extraFields }),
    };
    return mapped;
}

/** A server-side contract break, so it must not read as a client error. */
function unexpectedResponseError(issues?: z.core.$ZodIssue[]): Error {
    log.error('Store search: GET /unstable/store returned an unexpected response', { issues });
    return new Error('Store search failed: the store returned an unexpected response.');
}

/**
 * One page, sized by the endpoint: MCP sends no `limit` and does not page, so the `recommId` it returns is not used.
 */
export async function searchActorsViaUnstableEndpoint(options: UnstableStoreSearchOptions): Promise<ActorStoreList[]> {
    const { apifyClient, ...query } = options;
    // `httpClient.call()` retries 429, 5xx and network errors, as `/v2/store` does through `store().list()`,
    // and throws the API error with its status, like `store().list()`.
    const response = await apifyClient.httpClient.call({
        ...buildUnstableStoreSearchRequest(apifyClient.baseUrl, query),
        method: 'GET',
    });

    const parsed = unstableStorePageSchema.safeParse(response.data);
    if (!parsed.success) throw unexpectedResponseError(parsed.error.issues);

    const { items } = parsed.data.data;
    const actors: ActorStoreList[] = [];
    for (const item of items) {
        const parsedItem = unstableStoreItemSchema.safeParse(item);
        if (parsedItem.success) {
            actors.push(mapUnstableStoreItem(parsedItem.data));
        } else {
            log.warning('Store search: skipped an /unstable/store item that does not match the contract', {
                id: (item as { id?: unknown } | null)?.id,
                issues: parsedItem.error.issues,
            });
        }
    }
    // Every item failing is a contract break, not an empty result.
    if (items.length > 0 && actors.length === 0) throw unexpectedResponseError();
    return actors;
}
