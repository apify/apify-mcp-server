/**
 * Store search. The `search-actors` tools (plain and widget) search through `GET /unstable/store`
 * ({@link searchAgentSafeActors}). The Actor details picture lookup still reads `GET /v2/store`
 * ({@link searchActorsByKeywords}).
 *
 * Both endpoints return only `[FREE, PAY_PER_EVENT]` Actors by default
 * (apify-core's `AGENT_SAFE_PRICING_MODELS`) and additionally drop Actors
 * that fail safety checks (KYC, full-permission low-usage, etc.) — so no
 * MCP-side rental over-fetch / filter is needed.
 */

import type { ApifyClient } from '../apify_client.js';
import type { ActorStoreList } from '../types.js';
import { sanitizeUseCase } from './mcp_clients.js';
import { searchActorsViaUnstableEndpoint } from './store_unstable.js';

export type SearchActorsByKeywordsOptions = {
    search: string;
    /** Caller's already-configured client — reused so the request-origin header stays correct. */
    apifyClient: ApifyClient;
    limit: number;
    offset?: number;
    /** Sent as `_traceId` and `_useCase`. */
    tracking?: ApifyClient['storeSearchTracking'];
};

export type SearchAgentSafeActorsOptions = {
    keywords: string;
    apifyClient: ApifyClient;
    /** Why the user is searching, as the model wrote it; sent as `_useCase` after {@link sanitizeUseCase}. */
    useCase?: string;
};

export async function searchActorsByKeywords(options: SearchActorsByKeywordsOptions): Promise<ActorStoreList[]> {
    const { search, apifyClient, limit, offset, tracking } = options;
    const storeClient = apifyClient.store();
    storeClient.params = { ...storeClient.params, _useNewStoreBackend: true };
    const { traceId, useCase } = tracking ?? {};
    if (traceId) storeClient.params = { ...storeClient.params, _traceId: traceId };
    if (useCase) storeClient.params = { ...storeClient.params, _useCase: useCase };

    const results = await storeClient.list({ search, limit, offset });
    return results.items as ActorStoreList[];
}

/**
 * Store search used by the `search-actors` tools (plain and widget). `/unstable/store` returns one page
 * and decides how many Actors are on it, so there is no `limit` or `offset`.
 */
export async function searchAgentSafeActors(options: SearchAgentSafeActorsOptions): Promise<ActorStoreList[]> {
    const { keywords, apifyClient, useCase } = options;
    // The Store returns no Actors for keywords without letters or digits (" ", "%", "..."),
    // so send them as empty keywords.
    const search = /[\p{L}\p{N}]/u.test(keywords) ? keywords : '';
    const tracking = { ...apifyClient.storeSearchTracking, useCase: sanitizeUseCase(useCase) };

    return searchActorsViaUnstableEndpoint({ search, apifyClient, tracking });
}
