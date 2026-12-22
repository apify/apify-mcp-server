import type { ActorRun, Dataset, KeyValueClientListKeysResult } from 'apify-client';

import log from '@apify/log';

import type { ApifyClient } from '../../apify_client.js';
import {
    DATASET_SIZE_HINT_BYTES,
    HELPER_TOOLS,
    KV_KEYS_LIMIT,
    NARROW_OUTPUT_HINT,
    RAG_WEB_BROWSER,
    TIP_MESSAGE_LIMIT,
} from '../../const.js';
import { buildActorRunWidgetMeta } from '../../resources/widgets.js';
import type { ConsoleLinkContext } from '../../types.js';
import {
    buildConsoleDatasetUrl,
    buildConsoleKeyValueStoreUrl,
    buildConsoleRunUrl,
    VERBATIM_LINKS_NUDGE,
} from '../../utils/console_link.js';
import { stripTrailingChars } from '../../utils/generic.js';
import { LOG_LINES_MAX, readLogTail } from '../../utils/log_tail.js';
import { logHttpError, sanitizeMezmoMessage } from '../../utils/logging.js';
import { respondOk, respondUserError, type ToolResponse } from '../../utils/mcp.js';
import { formatRunStatusMessage, type ProgressTracker, TERMINAL_RUN_STATUSES } from '../../utils/progress.js';
import { cleanEmptyProperties } from '../../utils/schema_generation.js';
import { isRecord } from '../api/apify_api_spec.js';
import { buildLogTail } from '../runs/get_actor_run_log.js';
import { DEFAULT_DATASET_ITEMS_LIMIT } from '../storage/get_dataset_items.js';
import { getRejectedRunOriginLabel } from './python_sdk_run_origin_error.js';

/** Reserved key-value store key some Actors use to advertise advisory guidance about the run. */
const TIP_KVS_KEY = 'TIP';

/** nextStep text for widget-rendered responses: suppresses LLM polling. */
export const WIDGET_NO_POLL_NEXT_STEP =
    'Widget is rendering live progress. Do NOT poll — the widget self-updates until completion.';

/** Maximum value for `waitSecs`. Stays under the 60s tool-call ceiling several MCP clients impose. */
export const WAIT_SECS_MAX = 45;

/** Default seconds to wait for completion on `call-actor` and direct actor tools. `get-actor-run` also defaults to 30. */
export const CALL_ACTOR_WAIT_SECS_DEFAULT = 30;

const POLL_HINT_WAIT_SECS = 30;

/** How long a run response waits for the run log before it omits `logTail`. */
export const RUN_LOG_TAIL_TIMEOUT_MS = 3_000;

/** Limit for the dataset metadata `itemCount=0` lag-fallback probe. */
const ITEM_COUNT_PROBE_LIMIT = 1;

/**
 * Delays before each `itemCount=0` lag-fallback probe. Apify docs state `itemCount`
 * can lag up to ~5s after `pushItem`. We probe immediately, then again at +1s/+3s/+5s so a
 * SUCCEEDED-but-empty dataset has the full propagation window to surface real items.
 */
const ITEM_COUNT_PROBE_DELAYS_MS = [0, 1000, 2000, 2000] as const;

/** Sentinel used by `raceAbort` to signal that the abort signal won the race. */
export const ABORT = Symbol('ABORT');

/**
 * Race a promise against an abort signal. Returns the resolved value, or {@link ABORT} if the
 * signal fires first. Cleans up its abort listener on either branch so callers never leak.
 */
export async function raceAbort<T>(
    promise: Promise<T>,
    abortSignal: AbortSignal | undefined,
): Promise<T | typeof ABORT> {
    if (!abortSignal) return promise;
    // Already aborted: `addEventListener('abort', ...)` won't fire (the event has passed), so the
    // listener would never resolve and the race would block on `promise`.
    if (abortSignal.aborted) return ABORT;
    let listener: (() => void) | undefined;
    const abortPromise = new Promise<typeof ABORT>((resolve) => {
        listener = () => resolve(ABORT);
        abortSignal.addEventListener('abort', listener, { once: true });
    });
    try {
        return await Promise.race([promise, abortPromise]);
    } finally {
        if (listener) abortSignal.removeEventListener('abort', listener);
    }
}

// -----------------------------------------------------------------------------
// Response types
// -----------------------------------------------------------------------------

export type RunDataset = {
    id: string;
    /** Personalized Apify Console link; set only for Console UI token sessions. */
    apifyConsoleUrl?: string;
    name?: string;
    title?: string;
    itemCount?: number;
    /**
     * Uncompressed size of the dataset in bytes (Apify `stats.inflatedBytes`). Items are stored as BSON,
     * so this approximates — not exactly equals — the JSON size fetched into context. The single-dataset
     * GET response does not return it (only the dataset-list endpoint does), so it is normally absent.
     */
    inflatedBytes?: number;
    /** Dot-notation paths that work as a `fields` selection; a field holding an array appears by its top-level name. */
    fields?: string[];
};

export type RunKeyValueStore = {
    id: string;
    /** Personalized Apify Console link; set only for Console UI token sessions. */
    apifyConsoleUrl?: string;
    name?: string;
    title?: string;
    keyCount?: number;
    keys?: string[];
};

/**
 * Storage shape mirrors `ActorRunStorageIds` from the Apify client — a map of alias → storage
 * object where `default` is always the primary entry. Using the same plural alias-map structure
 * means named Actor storages (e.g. `storages.datasets.results`) can be added without introducing
 * new field names. On the completed-run path (`get-actor-run` / `call-actor` with wait) every entry
 * — `default` and aliases — is enriched with fetched metadata. The immediate start-run path returns
 * before any fetch, so there every entry carries `{ id }` only.
 */
export type RunStorages = {
    datasets?: { default: RunDataset; [alias: string]: RunDataset };
    keyValueStores?: { default: RunKeyValueStore; [alias: string]: RunKeyValueStore };
};

/**
 * Canonical run response shape returned by `call-actor` and `get-actor-run`.
 * content[0] mirrors structuredContent as JSON (spec compat); content[1] is the
 * LLM-readable summary + nextStep narrative.
 */
export type RunResponse = {
    runId: string;
    /** Personalized Apify Console link to the run; set only for Console UI token sessions. */
    apifyConsoleUrl?: string;
    actorId: string;
    actorName?: string;
    status: string;
    statusMessage?: string;
    exitCode?: number;
    /** End of the run log, redacted; set only for a FAILED run that wrote no statusMessage. */
    logTail?: string;
    startedAt?: string;
    finishedAt?: string;
    stats?: {
        runTimeSecs?: number;
        computeUnits?: number;
        memMaxBytes?: number;
    };
    storages: RunStorages;
    /** The run's `output` object, unchanged; see {@link getRunOutput}. */
    output?: Record<string, unknown>;
    /** Advisory guidance an Actor wrote under the reserved {@link TIP_KVS_KEY}, if any. */
    tip?: { message: string; level?: 'info' | 'warning'; recommendedActorId?: string; caveat?: string };
    summary: string;
    nextStep: string;
};

export type FetchActorRunResult = {
    run: ActorRun;
    structuredContent: RunResponse;
};

// -----------------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------------

/**
 * Apify expands array indices in dataset fields (`entities.hashtags.0.text`, ...
 * `entities.hashtags.14.text`), so array-heavy schemas balloon into hundreds of paths. A path to
 * or through an array also selects nothing: `get-dataset-items` flattens a dotted path's
 * top-level field and the API's flatten recurses into arrays, so no such key exists. Only the
 * top-level name selects an array, and listing nothing else keeps agents from copying a dead path.
 *
 * Exported for direct unit testing of edge cases (empty input, all-numeric paths) —
 * production callers go through `normalizeDatasetFields`.
 */
export function collapseArrayPaths(fields: string[]): string[] {
    const collapsed = fields.map((field) => {
        const segments = field.split('.');
        const indexAt = segments.findIndex((segment) => /^\d+$/.test(segment));
        if (indexAt === -1) return field;
        return indexAt > 0 ? segments[0] : '';
    });
    return [...new Set(collapsed.filter(Boolean))];
}

/**
 * Canonical normalization for an Apify-returned `dataset.fields` array: translate
 * slash-notation to dot-notation and collapse array paths. Used at every
 * MCP tool boundary that surfaces dataset field metadata (`buildRunDataset` for
 * `call-actor` / `get-actor-run`, and `get-dataset` for the raw API passthrough).
 */
export function normalizeDatasetFields(fields: string[]): string[] {
    return collapseArrayPaths(fields.map((f) => f.replace(/\//g, '.')));
}

export function toIsoString(value: Date | string | undefined | null): string | undefined {
    if (!value) return undefined;
    return value instanceof Date ? value.toISOString() : value;
}

export function buildStats(run: ActorRun): RunResponse['stats'] | undefined {
    const stats = run.stats as ActorRun['stats'] | undefined;
    if (!stats) return undefined;
    return cleanEmptyProperties({
        runTimeSecs: stats.runTimeSecs,
        computeUnits: stats.computeUnits,
        memMaxBytes: stats.memMaxBytes,
    }) as RunResponse['stats'] | undefined;
}

function buildRunDataset(id: string, datasetMeta: Dataset | null, resolvedItemCount?: number): RunDataset {
    if (!datasetMeta) {
        return { id };
    }
    const inflatedBytes = (datasetMeta.stats as { inflatedBytes?: number } | undefined)?.inflatedBytes;
    return cleanEmptyProperties({
        id,
        name: datasetMeta.name,
        title: datasetMeta.title,
        itemCount: resolvedItemCount ?? datasetMeta.itemCount,
        // Undeclared on the apify-client `DatasetStats` type and read defensively. The platform
        // reports `0` when it doesn't populate the size yet; treat that as absent (a literal
        // "0 bytes" is misleading for a non-empty dataset). `cleanEmptyProperties` drops undefined.
        inflatedBytes: inflatedBytes && inflatedBytes > 0 ? inflatedBytes : undefined,
        fields: datasetMeta.fields ? normalizeDatasetFields(datasetMeta.fields) : undefined,
    }) as RunDataset;
}

function buildRunKeyValueStore(id: string, listKeysResult: KeyValueClientListKeysResult | null): RunKeyValueStore {
    if (!listKeysResult) {
        return { id };
    }
    const keys = listKeysResult.items.map((k) => k.key);
    // Empty KV: surface only the id (matches non-terminal shape) instead of `keys: [], keyCount: 0`.
    if (keys.length === 0 && !listKeysResult.isTruncated) {
        return { id };
    }
    // The Apify listKeys endpoint does not report a true total. When the page is not truncated,
    // we know the page count equals the total; when truncated, omit keyCount and let the agent
    // detect "more keys exist" from `keys.length === KV_KEYS_LIMIT`.
    const keyCount = listKeysResult.isTruncated ? undefined : keys.length;
    return cleanEmptyProperties({ id, keys, keyCount }) as RunKeyValueStore;
}

/**
 * alias → id map for one storage type, with `default` (the run's `defaultXId`) guaranteed present
 * if known. Mirrors `ActorRunStorageIds`, whose `default` key is always populated for a real run.
 * The `if (defaultId && !ids.default)` guard is defensive: the platform guarantees
 * `storageIds.<type>.default` equals `run.defaultXId`, so the fallback only matters when `storageIds`
 * is absent entirely.
 */
function buildStorageAliasIds(
    aliasMap: Record<string, string> | undefined,
    defaultId?: string,
): Record<string, string> {
    const ids: Record<string, string> = { ...(aliasMap ?? {}) };
    if (defaultId && !ids.default) ids.default = defaultId;
    return ids;
}

/**
 * Wrap an alias → entry map with the `default`-presence guard: returns undefined when the map lacks
 * `default`, so the caller omits the storage type entirely (RunStorages requires `default` whenever a
 * storage type is present). The completed-run path passes its assembled enriched entries; the
 * start-run path passes id-only entries built from `buildStorageAliasIds`.
 */
function buildStorageEntries<T>(entries: Record<string, T>): { default: T; [alias: string]: T } | undefined {
    if (!('default' in entries)) return undefined;
    return entries as { default: T; [alias: string]: T };
}

async function buildStorageEntriesFromIds<T>(
    ids: Record<string, string>,
    buildEntry: (id: string) => Promise<T>,
): Promise<{ default: T; [alias: string]: T } | undefined> {
    const pairs = await Promise.all(
        Object.entries(ids).map(async ([alias, id]) => [alias, await buildEntry(id)] as const),
    );
    return buildStorageEntries(Object.fromEntries(pairs));
}

/**
 * Links to the run's results, keyed by the names in the Actor definition's `output` (not the dataset `fields`).
 * Not on the apify-client `ActorRun` type. The platform returns `{}` when no output template resolves to an
 * http(s) URL.
 */
function getRunOutput(run: ActorRun): Record<string, unknown> | undefined {
    const { output } = run as ActorRun & { output?: unknown };
    return isRecord(output) && Object.keys(output).length > 0 ? output : undefined;
}

/** Count only: the links and their names are in `output`. */
function summarizeRunOutput(output: Record<string, unknown> | undefined): string {
    if (!output) return '';
    const outputLinkCount = Object.keys(output).length;
    return ` ${outputLinkCount} output ${outputLinkCount === 1 ? 'link' : 'links'}.`;
}

function errMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** Fetch dataset metadata; a transient failure logs and yields null so the entry keeps its id only. */
async function fetchDatasetMeta(client: ApifyClient, id: string, mcpSessionId?: string): Promise<Dataset | null> {
    try {
        return (await client.dataset(id).get()) ?? null;
    } catch (error) {
        log.warning('Failed to fetch dataset metadata', { datasetId: id, mcpSessionId, errMessage: errMessage(error) });
        return null;
    }
}

/** List KV store keys; a transient failure logs and yields null so the entry keeps its id only. */
async function fetchKvKeys(
    client: ApifyClient,
    id: string,
    mcpSessionId?: string,
): Promise<KeyValueClientListKeysResult | null> {
    try {
        return await client.keyValueStore(id).listKeys({ limit: KV_KEYS_LIMIT });
    } catch (error) {
        log.warning('Failed to list KV store keys', {
            keyValueStoreId: id,
            mcpSessionId,
            errMessage: errMessage(error),
        });
        return null;
    }
}

/** Defensive parse of a TIP record's value: any Actor can write it, so shape isn't trusted. */
function parseActorTip(value: unknown): RunResponse['tip'] {
    if (!value || typeof value !== 'object') return undefined;
    const { message, level, recommendedActorId } = value as {
        message?: unknown;
        level?: unknown;
        recommendedActorId?: unknown;
    };
    if (typeof message !== 'string' || !message) return undefined;
    const codePoints = Array.from(message); // avoids splitting a surrogate pair at the cut
    const truncated =
        codePoints.length > TIP_MESSAGE_LIMIT ? `${codePoints.slice(0, TIP_MESSAGE_LIMIT).join('')}…` : message;
    return {
        message: truncated,
        ...(level === 'info' || level === 'warning' ? { level } : {}),
        ...(typeof recommendedActorId === 'string' &&
        recommendedActorId.length === 17 &&
        /^[a-zA-Z0-9]{17}$/.test(recommendedActorId)
            ? { recommendedActorId }
            : {}),
    };
}

/** Check the exact `TIP` key without fetching another page of keys. */
async function keyValueStoreHasTipKey(client: ApifyClient, id: string, mcpSessionId?: string): Promise<boolean> {
    try {
        return await client.keyValueStore(id).recordExists(TIP_KVS_KEY);
    } catch (error) {
        log.warning('Failed to look up Actor tip key', {
            keyValueStoreId: id,
            mcpSessionId,
            errMessage: errMessage(error),
        });
        return false;
    }
}

/** Fetch the run's advisory tip; a transient failure or malformed record logs and yields undefined. */
async function fetchActorTip(
    client: ApifyClient,
    keyValueStoreId: string,
    mcpSessionId?: string,
): Promise<RunResponse['tip']> {
    try {
        // TODO: read through `fetchRecordUnderCap`; `getRecord()` buffers a record of any size whole.
        const record = await client.keyValueStore(keyValueStoreId).getRecord(TIP_KVS_KEY);
        return parseActorTip(record?.value);
    } catch (error) {
        log.warning('Failed to fetch Actor tip', { keyValueStoreId, mcpSessionId, errMessage: errMessage(error) });
        return undefined;
    }
}

/** Fetch the run's tip; looks the key up separately only when the listed keys are truncated. */
async function fetchRunTip(
    client: ApifyClient,
    { id, keys = [], keyCount }: RunKeyValueStore,
    mcpSessionId?: string,
): Promise<RunResponse['tip']> {
    const isTruncated = keyCount === undefined && keys.length === KV_KEYS_LIMIT;
    const hasTipKey =
        keys.includes(TIP_KVS_KEY) || (isTruncated && (await keyValueStoreHasTipKey(client, id, mcpSessionId)));
    return hasTipKey ? fetchActorTip(client, id, mcpSessionId) : undefined;
}

/**
 * For Console UI token sessions, sets the Apify Console `apifyConsoleUrl` on the run and its default
 * storages and returns the narrative suffix (the links + the verbatim nudge) in a single pass.
 * No-op returning `''` for non-Console sessions (`linkContext` undefined).
 */
export function applyConsoleLinks(response: RunResponse, linkContext: ConsoleLinkContext | undefined): string {
    if (!linkContext) return '';
    response.apifyConsoleUrl = buildConsoleRunUrl(linkContext, response.runId);
    const parts = [`run ${response.apifyConsoleUrl}`];
    const dataset = response.storages.datasets?.default;
    if (dataset) {
        dataset.apifyConsoleUrl = buildConsoleDatasetUrl(linkContext, dataset.id);
        parts.push(`dataset ${dataset.apifyConsoleUrl}`);
    }
    const keyValueStore = response.storages.keyValueStores?.default;
    if (keyValueStore) {
        keyValueStore.apifyConsoleUrl = buildConsoleKeyValueStoreUrl(linkContext, keyValueStore.id);
        parts.push(`key-value store ${keyValueStore.apifyConsoleUrl}`);
    }
    return `\nApify Console: ${parts.join(' | ')}\n${VERBATIM_LINKS_NUDGE}`;
}

/**
 * Apify's pagination counter is eventually consistent (~5s post-terminal). Probe with `listItems({ limit: 1 })`
 * after a SUCCEEDED run reports `itemCount === 0`. Callers decide when the probe is needed.
 */
async function fetchDatasetItemCountWithLagFallback(
    client: ApifyClient,
    datasetId: string,
    waitSecs: number | undefined,
    abortSignal?: AbortSignal,
): Promise<number> {
    const delays = waitSecs !== 0 ? ITEM_COUNT_PROBE_DELAYS_MS : [0];
    let itemCount = 0;

    try {
        // `total` is the dataset's true count from the SDK; `items.length` is capped by `limit` and
        // would undercount whenever lag has hidden more than `ITEM_COUNT_PROBE_LIMIT` items.
        // When `waitSecs === 0` the caller asked for an immediate response (e.g. the widget's initial
        // render), so we do a single immediate probe and skip the delayed retries — otherwise the
        // ~5s lag-recovery schedule would block "immediate" callers for the full window.
        for (const delay of delays) {
            if (delay > 0) {
                const sleepResult = await raceAbort(
                    new Promise<void>((resolve) => {
                        setTimeout(resolve, delay);
                    }),
                    abortSignal,
                );
                if (sleepResult === ABORT) break;
            }
            const result = await raceAbort(
                client.dataset(datasetId).listItems({ limit: ITEM_COUNT_PROBE_LIMIT }),
                abortSignal,
            );
            if (result === ABORT) break;
            itemCount = result.total ?? 0;
            if (itemCount > 0) break;
        }
    } catch (error) {
        log.warning('itemCount lag-fallback probe failed', {
            datasetId,
            errMessage: errMessage(error),
        });
    }

    return itemCount;
}

async function actorNameForActorId(
    client: ApifyClient,
    actorId: string | undefined,
    mcpSessionId?: string,
): Promise<string | undefined> {
    if (!actorId) return undefined;
    try {
        const actor = await client.actor(actorId).get();
        return actor ? `${actor.username}/${actor.name}` : undefined;
    } catch (error) {
        log.warning('Failed to fetch actor name', { actId: actorId, mcpSessionId, errMessage: errMessage(error) });
        return undefined;
    }
}

/**
 * Read the end of a failed run's log once (`readLogTail`) for both the redacted `logTail` and the check for a
 * rejected run origin. The read stops after {@link RUN_LOG_TAIL_TIMEOUT_MS} or when the tool call is cancelled.
 * A timeout, a cancelled call or a failure yields undefined, so the response omits `logTail`; so does a missing or
 * blank log, which `isBlank` tells apart. The timer is the global `setTimeout`, not `AbortSignal.timeout`, so fake timers in tests can drive it.
 */
async function fetchFailedRunLog(params: {
    client: ApifyClient;
    run: ActorRun;
    abortSignal?: AbortSignal;
    mcpSessionId?: string;
}): Promise<{ isBlank: boolean; logTail?: string; rejectedRunOriginLabel?: string } | undefined> {
    const { client, run, abortSignal, mcpSessionId } = params;
    const { id: runId } = run;
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), RUN_LOG_TAIL_TIMEOUT_MS);
    const signal = abortSignal ? AbortSignal.any([abortSignal, timeoutController.signal]) : timeoutController.signal;
    try {
        const tail = await readLogTail(client, client.run(runId).log().url, signal);
        if (!tail?.text.trim()) {
            log.warning('Run log is missing or blank', { runId, mcpSessionId });
            return { isBlank: true };
        }
        const logTail = buildLogTail(tail, client.token);
        return {
            isBlank: false,
            logTail: logTail.trim() ? logTail : undefined,
            rejectedRunOriginLabel: getRejectedRunOriginLabel(run, tail.text),
        };
    } catch (error) {
        if (abortSignal?.aborted) return undefined;
        if (timeoutController.signal.aborted) {
            log.warning('Run log read timed out', { runId, mcpSessionId, timeoutMs: RUN_LOG_TAIL_TIMEOUT_MS });
        } else {
            log.warning('Failed to fetch run log tail', {
                runId,
                mcpSessionId,
                errMessage: sanitizeMezmoMessage(errMessage(error)),
            });
        }
    } finally {
        clearTimeout(timer);
    }
    return undefined;
}

// -----------------------------------------------------------------------------
// Status templates — one summary + nextStep per Apify status
// -----------------------------------------------------------------------------

function elapsedSecs(run: ActorRun): number {
    if (!run.startedAt) return 0;
    const startedAtMs = run.startedAt instanceof Date ? run.startedAt.getTime() : new Date(run.startedAt).getTime();
    return Math.max(0, Math.round((Date.now() - startedAtMs) / 1000));
}

function pollHint(runId: string): string {
    return `Use ${HELPER_TOOLS.ACTOR_RUNS_GET} with runId=${runId} and waitSecs=${POLL_HINT_WAIT_SECS} to`;
}

/**
 * Render an upstream `statusMessage` as a clearly-attributed suffix (` Actor status: "..."`).
 * Attribution prevents readers from mistaking the upstream message (which can be stale relative
 * to elapsed time) for our own narrative; the trailing period is stripped so the surrounding
 * template's period doesn't produce `..`.
 */
function statusMessageLine(statusMessage: string | null | undefined): string {
    if (!statusMessage) return '';
    const trimmed = stripTrailingChars(statusMessage.trim(), '.');
    if (!trimmed) return '';
    return ` Actor status: "${trimmed}".`;
}

/**
 * Suffix surfacing partial dataset progress on non-terminal runs (e.g. " 127 results so far.").
 * Empty when the count is unknown or zero so callers don't see "0 results so far" on early polls.
 * Worded generically — Actors aren't always scraping; "results" reads naturally for any output.
 */
function progressSuffix(dataset?: RunDataset): string {
    const n = dataset?.itemCount;
    if (n === undefined || n === 0) return '';
    return ` ${n} ${n === 1 ? 'result' : 'results'} so far.`;
}

type KvSummary =
    | { hasKv: true; kvId: string; keys: string[]; keyCountLabel: string; summarySuffix: string }
    | { hasKv: false; summarySuffix: '' };

/**
 * `buildRunKeyValueStore` omits `keyCount` on truncation; surface that as "at least N keys"
 * instead of silently substituting `keys.length`.
 *
 * The INPUT record (every run's own input echoed back by the platform) never counts: it is
 * not run output, and advertising it steers agents into get-key-value-store-record detours
 * when the real output sits in the dataset. `structuredContent.keys` still carries it.
 */
function summarizeKv(keyValueStore?: RunKeyValueStore): KvSummary {
    const kvId = keyValueStore?.id;
    const keys = keyValueStore?.keys ?? [];
    const outputKeys = keys.filter((key) => key !== 'INPUT');
    if (!kvId || outputKeys.length === 0) {
        return { hasKv: false, summarySuffix: '' };
    }
    const kvTruncated = keyValueStore.keyCount === undefined && keys.length === KV_KEYS_LIMIT;
    const n = outputKeys.length;
    // On truncation the fetched window itself may still hold INPUT; the output-key floor is
    // one lower than KV_KEYS_LIMIT whenever it does, or the label overstates by one.
    const truncatedFloor = KV_KEYS_LIMIT - (keys.length - outputKeys.length);
    const keyCountLabel = kvTruncated ? `at least ${truncatedFloor} keys` : `${n} ${n === 1 ? 'key' : 'keys'}`;
    return { hasKv: true, kvId, keys, keyCountLabel, summarySuffix: ` Key-value store has ${keyCountLabel}.` };
}

/**
 * Structured output already carries the field list. The array rule uses placeholder names: agents
 * copy the dataset's own paths (`results.url`) or bare inner names (`url`) into `fields` and get
 * nothing. Never show an indexed path (`results.0.url`): evals showed weak models copy it and
 * report one element as the whole result.
 */
export function fieldsProjectionHint(fields: string[] | undefined): string {
    if (!fields?.length) return '';
    const listClause = ' Each listed field path works in fields="...".';
    const hasArray = fields.some((field) => field.split('/').some((segment) => /^\d+$/.test(segment)));
    if (!hasArray) return listClause;
    return (
        `${listClause} Arrays come whole under their top-level field: for items shaped { a, b: [{ c }] },` +
        ' fields="b" returns every element of b, while fields="b.c" and fields="c" return nothing.'
    );
}

/**
 * nextStep suffix reporting dataset size. The byte size is always shown when known; the steer to
 * narrow is appended only when it exceeds DATASET_SIZE_HINT_BYTES. `inflatedBytes` is the
 * whole-dataset uncompressed size; shared by get-actor-run and get-dataset.
 */
export function datasetSizeNextStepHint(inflatedBytes: number | undefined): string {
    if (inflatedBytes === undefined || inflatedBytes <= 0) return '';
    const size = ` Full output is ~${inflatedBytes} bytes.`;
    if (inflatedBytes <= DATASET_SIZE_HINT_BYTES) return size;
    return `${size} Fetching all may exceed context; ${NARROW_OUTPUT_HINT}.`;
}

/**
 * The run log has the error details, and a run that fails before it writes a statusMessage has its
 * cause only there, so the log tool is named whenever the session has it (see
 * apify/apify-mcp-server#1698). Without the tool, the log is still stated as the source, so the text
 * is never a dead end.
 */
function buildFailedNextStep(params: {
    runId: string;
    statusMessage: string | null | undefined;
    loadedToolNames: readonly string[];
    hasLogTail: boolean;
    isLogBlank: boolean;
}): string {
    const { runId, statusMessage, loadedToolNames, hasLogTail, isLogBlank } = params;
    const retryPart = 'If the user wants another attempt, fix the cause before retrying.';
    if (isLogBlank) return `The run wrote no status message, and its run log is empty or missing. ${retryPart}`;
    const statusPart = statusMessageLine(statusMessage)
        ? 'Diagnose using the Actor status in the summary.'
        : 'The run wrote no status message.';
    const logSource = hasLogTail
        ? ' The logTail field has the last lines of the run log'
        : ' The run log may have the error details';
    const logTool = loadedToolNames.includes(HELPER_TOOLS.ACTOR_RUNS_LOG)
        ? `; ${HELPER_TOOLS.ACTOR_RUNS_LOG} with runId ${runId} returns its last lines (lines takes up to ${LOG_LINES_MAX})`
        : '';
    return `${statusPart}${logSource}${logTool}. ${retryPart}`;
}

function buildSucceededSummaryNextStep(
    runTimeSecs: number,
    statusMessage: string | null | undefined,
    dataset?: RunDataset,
    keyValueStore?: RunKeyValueStore,
    datasetMetadataFetched = true,
    datasetFields?: string[],
): { summary: string; nextStep: string } {
    const itemCount = dataset?.itemCount;
    const datasetId = dataset?.id;
    const kv = summarizeKv(keyValueStore);

    // Dataset is primary. nextStep stays dataset-only (one primary action) but the summary mentions
    // KV when both exist so the caller can see the run also produced key-value records.
    if (itemCount !== undefined && itemCount > 0 && datasetId) {
        const fields = dataset?.fields ?? [];
        return {
            summary: `SUCCEEDED in ${runTimeSecs}s. ${itemCount} ${itemCount === 1 ? 'item' : 'items'}; ${fields.length} fields available.${kv.summarySuffix}`,
            nextStep: `Use ${HELPER_TOOLS.DATASET_GET_ITEMS} with datasetId=${datasetId} and limit (for example ${DEFAULT_DATASET_ITEMS_LIMIT}) to fetch items (${itemCount} total).${datasetSizeNextStepHint(dataset?.inflatedBytes)}${fieldsProjectionHint(datasetFields)}`,
        };
    }

    // datasetId known but metadata unavailable (transient fetch failure on a terminal run). Don't
    // claim "no output found" — point the agent at dataset items so they can verify directly.
    if (itemCount === undefined && datasetId) {
        const metadataMsg = datasetMetadataFetched ? ' Dataset metadata unavailable.' : '';
        return {
            summary: `SUCCEEDED in ${runTimeSecs}s.${metadataMsg}${statusMessageLine(statusMessage)}${kv.summarySuffix}`,
            nextStep: `Use ${HELPER_TOOLS.DATASET_GET_ITEMS} with datasetId=${datasetId} and limit (for example ${DEFAULT_DATASET_ITEMS_LIMIT}) to inspect output.`,
        };
    }

    // Metadata can report itemCount === 0 after SUCCEEDED even past the lag-fallback probe window
    // (eventual consistency). The zero is unverified, so the summary must not state "no items" as a
    // conclusion — agents quote the summary and give up on it (observed in web-fetch evals: a run
    // with an item was reported as blocked). The nextStep is the only place a conclusion may form.
    if (itemCount === 0 && datasetId) {
        return {
            summary: `SUCCEEDED in ${runTimeSecs}s. Dataset item count reads 0 - counts can lag right after a run finishes.${statusMessageLine(statusMessage)}${kv.summarySuffix}`,
            nextStep: `Fetch ${HELPER_TOOLS.DATASET_GET_ITEMS} with datasetId=${datasetId} and limit (for example ${DEFAULT_DATASET_ITEMS_LIMIT}) before concluding the run produced no output.${fieldsProjectionHint(datasetFields)}`,
        };
    }

    // KV store is rarely the primary output for Apify actors (mostly SDK state / intermediate data),
    // so we don't recommend it as `nextStep` — but `kv.summarySuffix` keeps it visible in the summary
    // when records exist, so callers can still discover them. Surface the upstream statusMessage so
    // a text-only reader sees the actor's own diagnostic (often the only signal here). The nextStep
    // keeps any retry conditional on the user's intent (see #1559).
    return {
        summary: `SUCCEEDED in ${runTimeSecs}s. No dataset items found.${statusMessageLine(statusMessage)}${kv.summarySuffix}`,
        nextStep:
            'Inspect statusMessage and stats in this response. ' +
            'If the user wants another attempt, adjust the input before retrying.',
    };
}

function buildTimedOutSummaryNextStep(
    runTimeSecs: number,
    dataset?: RunDataset,
    keyValueStore?: RunKeyValueStore,
    datasetFields?: string[],
): { summary: string; nextStep: string } {
    const datasetId = dataset?.id;
    const kv = summarizeKv(keyValueStore);

    // TIMED-OUT branches on `datasetId` (not `itemCount > 0`) so an empty partial dataset is still
    // surfaced as the primary follow-up — partial output is the diagnostic signal here.
    if (datasetId) {
        const itemCount = dataset?.itemCount ?? 0;
        return {
            summary: `TIMED-OUT after ${runTimeSecs}s.${kv.summarySuffix}`,
            nextStep: `Use ${HELPER_TOOLS.DATASET_GET_ITEMS} with datasetId=${datasetId} and limit (for example ${DEFAULT_DATASET_ITEMS_LIMIT}) to fetch any partial output (${itemCount} ${itemCount === 1 ? 'item' : 'items'} written).${fieldsProjectionHint(datasetFields)}`,
        };
    }

    return {
        summary: `TIMED-OUT after ${runTimeSecs}s.${kv.summarySuffix}`,
        nextStep: `Inspect statusMessage and stats in this response; the run produced no dataset to fetch.`,
    };
}

/**
 * Build {summary, nextStep} per status. Returns one primary action, never two. For FAILED that
 * action is the diagnosis, which can point at both the Actor status and the run log.
 *
 * Every observed terminal status — including FAILED, ABORTED and TIMED-OUT — is a successful
 * observation, so responses stay `isError: false` and the MCP task lands in `completed`. Task
 * `failed` is reserved for tool-side failures (auth, validation, network): the agent learning
 * that a run failed is a normal result, not a protocol error.
 */
export function buildStatusSummaryNextStep(params: {
    run: ActorRun;
    /** Tools the session was served; the FAILED nextStep names the run log tool only when it is here. */
    loadedToolNames: readonly string[];
    dataset?: RunDataset;
    keyValueStore?: RunKeyValueStore;
    datasetMetadataFetched?: boolean;
    /** Raw metadata `fields`: the hint needs the array indices that `dataset.fields` drops. */
    datasetFields?: string[];
    /** True when the response carries `logTail`; only `fetchActorRunData` sets both. */
    hasLogTail?: boolean;
    /** True when the run log was read and holds no text, so nextStep does not point at it. */
    isLogBlank?: boolean;
    /** Where the run was started, when the Actor's SDK rejected its origin (`getRejectedRunOriginLabel`). */
    rejectedRunOriginLabel?: string;
}): { summary: string; nextStep: string } {
    const {
        run,
        loadedToolNames,
        dataset,
        keyValueStore,
        datasetMetadataFetched = true,
        datasetFields,
        hasLogTail = false,
        isLogBlank = false,
        rejectedRunOriginLabel,
    } = params;
    const { id: runId, status, statusMessage } = run;
    // The platform usually populates stats.runTimeSecs on terminal runs, but not always (e.g.
    // ABORTED before stats flushed). Fall back to `elapsedSecs(run)` so summaries don't render
    // as literal "undefined".
    const runTimeSecs = run.stats?.runTimeSecs ?? elapsedSecs(run);

    switch (status) {
        case 'READY':
            return {
                summary: `READY. Run ${runId} was created and is about to start.`,
                nextStep: `${pollHint(runId)} wait for progress.`,
            };
        case 'RUNNING':
            return {
                summary: `RUNNING for ${elapsedSecs(run)}s.${statusMessageLine(statusMessage) || ' In progress.'}${progressSuffix(dataset)}`,
                nextStep: `${pollHint(runId)} poll for completion.`,
            };
        case 'TIMING-OUT':
            return {
                summary: `TIMING-OUT after ${elapsedSecs(run)}s.${statusMessageLine(statusMessage) || ' Run-time limit reached; cleanup in progress.'}${progressSuffix(dataset)}`,
                nextStep: `${pollHint(runId)} observe terminal state.`,
            };
        case 'ABORTING':
            return {
                summary: `ABORTING after ${elapsedSecs(run)}s.${statusMessageLine(statusMessage) || ' Cancellation in progress.'}${progressSuffix(dataset)}`,
                nextStep: `${pollHint(runId)} observe terminal state.`,
            };
        case 'SUCCEEDED':
            return buildSucceededSummaryNextStep(
                runTimeSecs,
                statusMessage,
                dataset,
                keyValueStore,
                datasetMetadataFetched,
                datasetFields,
            );
        case 'FAILED':
            if (rejectedRunOriginLabel) {
                return {
                    summary: `FAILED after ${runTimeSecs}s. The Actor uses an old Apify SDK for Python that fails on runs started from ${rejectedRunOriginLabel}.`,
                    nextStep:
                        `This Actor cannot run from ${rejectedRunOriginLabel} until its developer updates it to Apify SDK for Python 4 or later. ` +
                        'A similar Actor from Apify Store may do the job instead.',
                };
            }
            return {
                summary: `FAILED after ${runTimeSecs}s.${statusMessageLine(statusMessage)}`,
                nextStep: buildFailedNextStep({ runId, statusMessage, loadedToolNames, hasLogTail, isLogBlank }),
            };
        case 'ABORTED':
            return {
                summary: `ABORTED after ${runTimeSecs}s.${statusMessageLine(statusMessage)}`,
                nextStep:
                    `Items written before the abort, if any, remain in the run's default dataset${dataset ? ` (datasetId=${dataset.id})` : ''}. ` +
                    'Retry only if the user wants another run.',
            };
        case 'TIMED-OUT':
            return buildTimedOutSummaryNextStep(runTimeSecs, dataset, keyValueStore, datasetFields);
        default:
            return {
                summary: `${status}. Run ${runId}.`,
                nextStep: `${pollHint(runId)} check current state.`,
            };
    }
}

// -----------------------------------------------------------------------------
// Wait + progress
// -----------------------------------------------------------------------------

type WaitResult =
    | { kind: 'ok'; run: ActorRun; actorName: string | undefined }
    | { kind: 'not-found' }
    | { kind: 'aborted' };

/**
 * Wait for an Actor run to reach a terminal state, racing against an optional client abort signal.
 *
 * `onAbort` is invoked when the client cancels the request mid-wait, before the function returns
 * `{ kind: 'aborted' }`. Callers that need to cancel the underlying run on client abort pass it;
 * read-only callers omit it.
 */
async function waitForRunWithProgress(opts: {
    client: ApifyClient;
    runId: string;
    waitSecs?: number;
    actorName?: string;
    progressTracker?: ProgressTracker | null;
    abortSignal?: AbortSignal;
    mcpSessionId?: string;
    onAbort?: (runId: string, client: ApifyClient) => Promise<void>;
}): Promise<WaitResult> {
    const { client, runId, waitSecs, progressTracker, abortSignal, mcpSessionId, onAbort } = opts;

    if (abortSignal?.aborted) {
        await onAbort?.(runId, client);
        return { kind: 'aborted' };
    }

    // Race the initial run.get() against the abort signal so a mid-call cancel returns promptly
    // instead of blocking on the HTTP fetch (the SDK does not accept an AbortSignal directly).
    const initial = await raceAbort(client.run(runId).get(), abortSignal);
    if (initial === ABORT) {
        await onAbort?.(runId, client);
        return { kind: 'aborted' };
    }
    if (!initial) return { kind: 'not-found' };
    let run = initial;

    // Callers that already know the actor name (e.g. `call-actor` just started the run) supply it to
    // skip the lookup entirely. Otherwise kick off the fetch in parallel with the wait/progress branch
    // below — it's only strictly needed for the progressTracker label and the response field.
    const actorNamePromise =
        opts.actorName !== undefined
            ? Promise.resolve<string | undefined>(opts.actorName)
            : actorNameForActorId(client, run.actId, mcpSessionId);

    if ((waitSecs === undefined || waitSecs > 0) && !TERMINAL_RUN_STATUSES.has(run.status)) {
        if (progressTracker) {
            // Before the first updateProgress() call, so it's on every notification.
            progressTracker.setRunId(runId);
            const trackerLabel = (await actorNamePromise) ?? 'actor';
            await progressTracker.updateProgress(formatRunStatusMessage(trackerLabel, run));
            progressTracker.startActorRunUpdates(runId, client, trackerLabel, run);
        }

        // Race waitForFinish against the client's abort signal so a cancelled request returns
        // promptly instead of blocking up to `waitSecs`. Behavior on abort is delegated to `onAbort`.
        let raced: ActorRun | typeof ABORT;
        try {
            raced = await raceAbort(client.run(runId).waitForFinish({ waitSecs }), abortSignal);
        } finally {
            progressTracker?.stop();
        }

        if (raced === ABORT) {
            await onAbort?.(runId, client);
            return { kind: 'aborted' };
        }
        run = raced;

        // The platform may write the final statusMessage just after the status flips; re-fetch on
        // terminal so the response (and any final progress emission) sees the freshest snapshot.
        if (TERMINAL_RUN_STATUSES.has(run.status)) {
            const finalRun =
                (await client
                    .run(runId)
                    .get()
                    .catch(() => undefined)) ?? run;
            if (progressTracker) {
                await progressTracker.updateProgress(
                    formatRunStatusMessage((await actorNamePromise) ?? 'actor', finalRun),
                );
            }
            run = finalRun;
        }
    }

    return { kind: 'ok', run, actorName: await actorNamePromise };
}

// -----------------------------------------------------------------------------
// Immediate start response — for callers that return without waiting
// -----------------------------------------------------------------------------

/**
 * Shared construction for the immediate start response, used by both the base and widget
 * builders below. Returns the full `RunResponse` with the computed (non-widget) `nextStep`;
 * `buildStartRunWidgetResponse` overrides `nextStep` on its own copy.
 */
function buildStartRunSharedContent(
    actorName: string,
    actorRun: ActorRun,
    loadedToolNames: readonly string[],
): RunResponse {
    // Start path returns before any metadata fetch, so every entry — default and aliases — is id-only.
    const datasetIds = buildStorageAliasIds(actorRun.storageIds?.datasets, actorRun.defaultDatasetId ?? undefined);
    const kvIds = buildStorageAliasIds(
        actorRun.storageIds?.keyValueStores,
        actorRun.defaultKeyValueStoreId ?? undefined,
    );
    const datasets = buildStorageEntries(
        Object.fromEntries(Object.entries(datasetIds).map(([alias, id]) => [alias, { id }])),
    );
    const keyValueStores = buildStorageEntries(
        Object.fromEntries(Object.entries(kvIds).map(([alias, id]) => [alias, { id }])),
    );

    const { summary, nextStep } = buildStatusSummaryNextStep({
        run: actorRun,
        dataset: datasets?.default,
        keyValueStore: keyValueStores?.default,
        loadedToolNames,
    });
    const output = getRunOutput(actorRun);

    return {
        runId: actorRun.id,
        actorId: actorRun.actId,
        actorName,
        status: actorRun.status,
        startedAt: toIsoString(actorRun.startedAt),
        storages: {
            ...(datasets && { datasets }),
            ...(keyValueStores && { keyValueStores }),
        },
        ...(output && { output }),
        summary: `${summary}${summarizeRunOutput(output)}`,
        nextStep,
    };
}

/**
 * Build a RunResponse from an already-started ActorRun without waiting.
 * Used when waitSecs=0 (default and apps modes).
 * Storage metadata contains IDs only; pollers fetch updates via get-actor-run.
 */
export function buildStartRunResponse(params: {
    actorName: string;
    actorRun: ActorRun;
    loadedToolNames: readonly string[];
    linkContext?: ConsoleLinkContext;
}): ToolResponse {
    const { actorName, actorRun, loadedToolNames, linkContext } = params;

    const structuredContent = buildStartRunSharedContent(actorName, actorRun, loadedToolNames);
    const consoleLinks = applyConsoleLinks(structuredContent, linkContext);

    return respondOk(
        [
            JSON.stringify(structuredContent),
            `${structuredContent.summary}\n${structuredContent.nextStep}${consoleLinks}`,
        ],
        { structuredContent },
    );
}

/**
 * Build a RunResponse from an already-started ActorRun for widget-rendered responses:
 * nextStep is replaced with a no-poll message and widget _meta is included so the UI renders
 * automatically. Used only by `*-widget` tools.
 */
export function buildStartRunWidgetResponse(params: {
    actorName: string;
    actorRun: ActorRun;
    loadedToolNames: readonly string[];
}): ToolResponse {
    const { actorName, actorRun, loadedToolNames } = params;

    const base = buildStartRunSharedContent(actorName, actorRun, loadedToolNames);
    const structuredContent = { ...base, nextStep: WIDGET_NO_POLL_NEXT_STEP };

    return respondOk(
        [JSON.stringify(structuredContent), `${structuredContent.summary}\n${structuredContent.nextStep}`],
        {
            structuredContent,
            meta: buildActorRunWidgetMeta(actorName),
        },
    );
}

// -----------------------------------------------------------------------------
// Main fetch — used by both default and widget variants
// -----------------------------------------------------------------------------

/**
 * Default `onAbort` for callers that want the run cancelled when the MCP request is cancelled.
 * Logs and swallows abort failures so a transient API error doesn't override the original
 * cancellation result.
 */
export const abortRunOnSignal = async (runId: string, client: ApifyClient): Promise<void> => {
    await client
        .run(runId)
        .abort({ gracefully: false })
        .catch((error) => {
            logHttpError(error, 'Error aborting Actor run', { runId });
        });
};

export async function fetchActorRunData(params: {
    runId: string;
    waitSecs?: number;
    actorName?: string;
    client: ApifyClient;
    loadedToolNames: readonly string[];
    progressTracker?: ProgressTracker | null;
    abortSignal?: AbortSignal;
    mcpSessionId?: string;
    onAbort?: (runId: string, client: ApifyClient) => Promise<void>;
}): Promise<{ error: ToolResponse } | { aborted: true } | { result: FetchActorRunResult }> {
    const { runId, waitSecs, client, loadedToolNames, progressTracker, abortSignal, mcpSessionId, onAbort } = params;

    const waitResult = await waitForRunWithProgress({
        client,
        runId,
        waitSecs,
        actorName: params.actorName,
        progressTracker,
        abortSignal,
        mcpSessionId,
        onAbort,
    });
    if (waitResult.kind === 'aborted') return { aborted: true };
    if (waitResult.kind === 'not-found') {
        return {
            error: respondUserError(`Run with ID '${runId}' not found.`),
        };
    }
    const { run, actorName } = waitResult;

    log.debug('Get Actor run', { runId, status: run.status, mcpSessionId, waitSecs });

    // Enrich every storage — default and aliases from `run.storageIds` — with fetched metadata.
    // Dataset metadata is fetched on every poll (not just terminal) so the summary can surface
    // partial progress on long-running scrapes (e.g. "127 results so far"), giving polling agents
    // real movement instead of the same "In progress." each cycle. KV listKeys stays terminal-only —
    // non-terminal summaries don't reference KV records. All fetches run in parallel, so latency is
    // one round-trip regardless of alias count. Per-fetch catches: a single transient failure must
    // not hard-fail the call — that entry still carries its id, enough to fetch items / records.
    const isTerminal = TERMINAL_RUN_STATUSES.has(run.status);
    const isSucceeded = run.status === 'SUCCEEDED';
    const datasetIds = buildStorageAliasIds(run.storageIds?.datasets, run.defaultDatasetId ?? undefined);
    const kvIds = buildStorageAliasIds(run.storageIds?.keyValueStores, run.defaultKeyValueStoreId ?? undefined);

    // A run that fails before it writes a statusMessage has its cause only in the run log (#1698).
    const shouldFetchLog = run.status === 'FAILED' && !statusMessageLine(run.statusMessage);

    let defaultDatasetFields: string[] | undefined;
    const [failedRunLog, datasets, keyValueStores] = await Promise.all([
        shouldFetchLog ? fetchFailedRunLog({ client, run, abortSignal, mcpSessionId }) : undefined,
        buildStorageEntriesFromIds(datasetIds, async (id) => {
            const meta = await fetchDatasetMeta(client, id, mcpSessionId);
            if (id === datasetIds.default) defaultDatasetFields = meta?.fields;
            let itemCount = meta?.itemCount;
            if (isSucceeded && itemCount === 0) {
                itemCount = await fetchDatasetItemCountWithLagFallback(client, id, waitSecs, abortSignal);
            }
            return buildRunDataset(id, meta, itemCount);
        }),
        buildStorageEntriesFromIds(kvIds, async (id) => {
            const keys = isTerminal ? await fetchKvKeys(client, id, mcpSessionId) : null;
            return buildRunKeyValueStore(id, keys);
        }),
    ]);

    // Narrative summarizes the default storages only; aliases are surfaced in structured output.
    const { summary, nextStep } = buildStatusSummaryNextStep({
        run,
        dataset: datasets?.default,
        keyValueStore: keyValueStores?.default,
        datasetFields: defaultDatasetFields,
        loadedToolNames,
        hasLogTail: failedRunLog?.logTail !== undefined,
        isLogBlank: failedRunLog?.isBlank,
        rejectedRunOriginLabel: failedRunLog?.rejectedRunOriginLabel,
    });

    const defaultKv = keyValueStores?.default;
    const tip =
        isTerminal && defaultKv && actorName === RAG_WEB_BROWSER
            ? await fetchRunTip(client, defaultKv, mcpSessionId)
            : undefined;
    const output = getRunOutput(run);

    const structuredContent: RunResponse = {
        runId: run.id,
        actorId: run.actId,
        actorName,
        status: run.status,
        statusMessage: run.statusMessage ?? undefined,
        exitCode: run.exitCode ?? undefined,
        logTail: failedRunLog?.logTail,
        startedAt: toIsoString(run.startedAt),
        finishedAt: toIsoString(run.finishedAt),
        stats: buildStats(run),
        storages: {
            ...(datasets && { datasets }),
            ...(keyValueStores && { keyValueStores }),
        },
        ...(output && { output }),
        tip,
        summary: `${summary}${summarizeRunOutput(output)}`,
        nextStep,
    };

    return { result: { run, structuredContent } };
}
