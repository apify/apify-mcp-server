import type { ApiOperation } from './tools/api/apify_api_spec.js';
import type { ActorDefinitionWithInfo } from './types.js';
import { TTLLRUCache } from './utils/ttl_lru.js';

const ACTOR_CACHE_MAX_SIZE = 500;
const ACTOR_CACHE_TTL_SECS = 30 * 60; // 30 minutes
const APIFY_API_OPERATIONS_CACHE_TTL_SECS = 24 * 60 * 60; // 1 day
const DOCS_VERSION_CACHE_MAX_SIZE = 10;
const DOCS_VERSION_CACHE_TTL_SECS = 24 * 60 * 60; // 1 day

export const actorDefinitionCache = new TTLLRUCache<ActorDefinitionWithInfo>(
    ACTOR_CACHE_MAX_SIZE,
    ACTOR_CACHE_TTL_SECS,
);
/** The latest released version of each versioned docs source, keyed by source ID. */
export const docsVersionCache = new TTLLRUCache<string>(DOCS_VERSION_CACHE_MAX_SIZE, DOCS_VERSION_CACHE_TTL_SECS);
/** The Apify API operation index built from the published OpenAPI spec; one entry, keyed by the spec URL. */
export const apifyApiOperationsCache = new TTLLRUCache<Map<string, ApiOperation>>(
    1,
    APIFY_API_OPERATIONS_CACHE_TTL_SECS,
);
