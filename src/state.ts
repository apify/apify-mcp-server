import type { ApiOperation } from './tools/api/apify_api_spec.js';
import type { ActorDefinitionWithInfo, ApifyDocsSearchResult } from './types.js';
import { TTLLRUCache } from './utils/ttl_lru.js';

const ACTOR_CACHE_MAX_SIZE = 500;
const ACTOR_CACHE_TTL_SECS = 30 * 60; // 30 minutes
const APIFY_DOCS_CACHE_MAX_SIZE = 500;
const APIFY_DOCS_CACHE_TTL_SECS = 60 * 60; // 1 hour
const APIFY_API_OPERATIONS_CACHE_TTL_SECS = 24 * 60 * 60; // 1 day
const ORIGIN_FALLBACK_ACTOR_CACHE_MAX_SIZE = 1000;
const ORIGIN_FALLBACK_ACTOR_CACHE_TTL_SECS = 24 * 60 * 60; // 1 day

export const actorDefinitionCache = new TTLLRUCache<ActorDefinitionWithInfo>(
    ACTOR_CACHE_MAX_SIZE,
    ACTOR_CACHE_TTL_SECS,
);
export const searchApifyDocsCache = new TTLLRUCache<ApifyDocsSearchResult[]>(
    APIFY_DOCS_CACHE_MAX_SIZE,
    APIFY_DOCS_CACHE_TTL_SECS,
);
/** Stores processed Markdown content */
export const fetchApifyDocsCache = new TTLLRUCache<string>(APIFY_DOCS_CACHE_MAX_SIZE, APIFY_DOCS_CACHE_TTL_SECS);
/** The Apify API operation index built from the published OpenAPI spec; one entry, keyed by the spec URL. */
export const apifyApiOperationsCache = new TTLLRUCache<Map<string, ApiOperation>>(
    1,
    APIFY_API_OPERATIONS_CACHE_TTL_SECS,
);
/**
 * Actors whose runs crash on a request origin, keyed by origin and Actor ID, see
 * `tools/actors/run_origin_fallback.ts`. An entry expires so that an Actor rebuilt on a fixed SDK gets the
 * session's origin back.
 */
export const originFallbackActorCache = new TTLLRUCache<true>(
    ORIGIN_FALLBACK_ACTOR_CACHE_MAX_SIZE,
    ORIGIN_FALLBACK_ACTOR_CACHE_TTL_SECS,
);
