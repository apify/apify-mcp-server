import { ApifyApiError, type DatasetClientListItemOptions } from 'apify-client';
import { isAxiosError } from 'axios';

import type { ApifyClient } from '../../apify_client.js';
import { isMaxContentLengthAbort, isRetryable, sendApifyApiRequest, sleepBeforeRetry } from '../../apify_client.js';
import { HELPER_TOOLS, HTTP_NOT_FOUND } from '../../const.js';
import { assertValidRecordKey, getResourceByIdOrName, isAmbiguousResourceId } from '../../utils/apify_resource_id.js';
import { VERBATIM_LINKS_NUDGE } from '../../utils/console_link.js';
import { QUOTE_WRAPPER_CHARS, stripEdgeChars, stripQuoteWrappers } from '../../utils/generic.js';
import { getHttpStatusCode, toPlainError } from '../../utils/logging.js';
import { respondOk } from '../../utils/mcp.js';
import { isRecord } from '../api/apify_api_spec.js';

/**
 * Wrap a storage SDK promise to convert a 404 rejection into null.
 *
 * The Apify SDK soft-catches 404 on `.get()`, `.getStatistics()`, and `.getRecord()` (returning
 * falsy instead of throwing), but list methods like `.listItems()` and `.listKeys()` throw
 * ApifyApiError on a missing storage. This helper wraps those list calls to provide consistent
 * 404 handling: resolves with the promise's value, returns null if it rejects with a 404, or
 * rethrows any other error. Call sites check `if (!result) return respondUserError(...)` as usual.
 */
export async function catchNotFound<T>(promise: Promise<T>): Promise<T | null> {
    try {
        return await promise;
    } catch (err: unknown) {
        if (getHttpStatusCode(err) === HTTP_NOT_FOUND) {
            return null;
        }
        throw err;
    }
}

type StorageReference = string | { id: string; runId: string };

/**
 * Resolves a caller-supplied ID or name and reads a 404 as a miss.
 * Pass `{ id, runId }` for a run's default storage to skip the name fallback.
 */
export async function fetchStorageByIdOrName<T>(
    storageReference: StorageReference,
    fetch: (safeId: string) => Promise<T | undefined>,
): Promise<{ result: T; safeId: string } | undefined> {
    const fetchAt = async (safeId: string) => {
        const result = (await catchNotFound(fetch(safeId))) ?? undefined;
        return result === undefined ? undefined : { result, safeId };
    };
    return typeof storageReference === 'string'
        ? getResourceByIdOrName(storageReference, fetchAt)
        : fetchAt(storageReference.id);
}

/**
 * The storage's ID, for URLs that do not resolve a name: Console pages, and public record links, which
 * an anonymous `~name` cannot reach. A hit under an ID-shaped safe id was an ID; any other is read back
 * once through `get`.
 */
export async function resolveStorageId(
    safeId: string,
    get: (safeId: string) => Promise<{ id: string } | undefined>,
): Promise<string> {
    if (isAmbiguousResourceId(safeId)) return safeId;
    return (await get(safeId))?.id ?? safeId;
}

const STORAGE_ARG = {
    dataset: { noun: 'Dataset', arg: 'datasetId', plural: 'datasets', runField: 'defaultDatasetId' },
    keyValueStore: {
        noun: 'Key-value store',
        arg: 'keyValueStoreId',
        plural: 'key-value stores',
        runField: 'defaultKeyValueStoreId',
    },
} as const;

/** The `describe()` text of a storage id argument. */
export function storageIdArgDescription(kind: keyof typeof STORAGE_ARG): string {
    const { noun, plural } = STORAGE_ARG[kind];
    return `${noun} ID, name (resolved against your own ${plural}), or full name as username~name.`;
}

/** Include the accepted identifier forms when the caller supplied the storage argument. */
export function storageNotFoundText(kind: keyof typeof STORAGE_ARG, storageReference: StorageReference): string {
    const { noun, arg, plural } = STORAGE_ARG[kind];
    if (typeof storageReference !== 'string') {
        return `Default ${noun.toLowerCase()} '${storageReference.id}' of Actor run '${storageReference.runId}' not found.`;
    }
    return `${noun} '${storageReference}' not found. The ${arg} argument takes an ID, a name (resolved against your own ${plural}), or a full name as username~name.`;
}

/** Resolve the storage argument or the run's default storage ID; `id` is the ID or name the response echoes. */
export async function resolveStorageReference(
    client: ApifyClient,
    kind: keyof typeof STORAGE_ARG,
    { storageId, runId }: { storageId: string | undefined; runId: string | undefined },
): Promise<{ reference: StorageReference; id: string } | { error: string }> {
    const { noun, arg, runField } = STORAGE_ARG[kind];
    const identifierError = { error: `Provide exactly one of ${arg} or runId.` };

    if (runId === undefined) {
        if (storageId === undefined) return identifierError;
        const id = stripQuoteWrappers(storageId);
        return { reference: id, id };
    }
    if (storageId !== undefined) return identifierError;

    const run = await client.run(runId).get();
    if (!run) return { error: `Actor run '${runId}' not found.` };

    const defaultStorageId = run[runField];
    if (!defaultStorageId) return { error: `Actor run '${runId}' has no default ${noun.toLowerCase()}.` };
    return { reference: { id: defaultStorageId, runId }, id: defaultStorageId };
}

function suggestTool(toolName: string, loadedToolNames: readonly string[]): string | undefined {
    return loadedToolNames.includes(toolName) ? toolName : undefined;
}

/** `nextStep` when the session was served the sibling tool it names, otherwise `fallback`, which names no tool (see #1296). */
export function resolveSiblingNextStep(
    toolName: string,
    loadedToolNames: readonly string[],
    nextStep: string,
    fallback = 'No follow-up step.',
): string {
    return suggestTool(toolName, loadedToolNames) ? nextStep : fallback;
}

/**
 * The "Apify Console: <url>" line plus the verbatim-links nudge, or `undefined` when there is no
 * link (non-Console session). Single source for both the text-channel suffix in `buildStorageResponse`
 * and the standalone content item in `buildConsoleLinkContent` (binary KV records).
 */
export function apifyConsoleLinkText(apifyConsoleUrl: string | undefined): string | undefined {
    return apifyConsoleUrl ? `Apify Console: ${apifyConsoleUrl}\n${VERBATIM_LINKS_NUDGE}` : undefined;
}

/**
 * Optional extra text content item carrying the storage's personalized Console link
 * (Console UI token sessions only). Spread into a tool's `content` array — used by the
 * binary key-value-store-record path, which bypasses `buildStorageResponse`.
 */
export function buildConsoleLinkContent(apifyConsoleUrl: string | undefined): { type: 'text'; text: string }[] {
    const text = apifyConsoleLinkText(apifyConsoleUrl);
    return text ? [{ type: 'text', text }] : [];
}

/**
 * Build a storage tool response, mirroring `actor_run_response.ts`:
 * `structuredContent` carries the data plus `summary` (and `nextStep` unless terminal).
 * `nextStep` is omitted for terminal responses (e.g. get-key-value-store-record).
 *
 * `content[0]` is the returned `structuredContent` (with `summary`/`nextStep`) as JSON, as the MCP spec
 * recommends for backwards compatibility; `content[1]` carries `summary`/`nextStep`
 * as plain text. `structuredContent` is the lossless source of truth — programmatic consumers read
 * it, not `content[]`.
 */
export function buildStorageResponse(params: {
    structuredContent: Record<string, unknown>;
    summary: string;
    nextStep?: string;
    /** Personalized Apify Console link (Console UI token sessions); appended as a trailing text item. */
    apifyConsoleUrl?: string;
}) {
    const { structuredContent, summary, nextStep, apifyConsoleUrl } = params;
    const full = { ...structuredContent, summary, ...(nextStep !== undefined && { nextStep }) };
    const summaryText = nextStep !== undefined ? `${summary}\n${nextStep}` : summary;
    const consoleLinkText = apifyConsoleLinkText(apifyConsoleUrl);
    return respondOk([JSON.stringify(full), summaryText, ...(consoleLinkText ? [consoleLinkText] : [])], {
        structuredContent: full,
    });
}

/**
 * {summary, nextStep} for paginated storage listings (datasets, key-value stores).
 * When more items remain, nextStep points at the next page; on an empty last page, at what
 * `unnamed=true` adds when it is not set; otherwise at inspecting an entry.
 */
export function buildStorageListSummaryNextStep(params: {
    count: number;
    total: number;
    offset: number;
    noun: string;
    listToolName: string;
    inspectHint: string;
    /** The API's default `unnamed=false` lists only named storages; Actor runs write to unnamed ones. */
    isNamedOnly: boolean;
}): { summary: string; nextStep: string } {
    const { count, total, offset, noun, listToolName, inspectHint, isNamedOnly } = params;
    const summary = `Listed ${count} of ${total} ${isNamedOnly ? 'named ' : ''}${noun}.`;
    if (offset + count < total) {
        return {
            summary,
            nextStep: `Call ${listToolName} again with offset=${offset + count} to fetch the next page.`,
        };
    }
    if (count === 0) {
        return {
            summary,
            nextStep: isNamedOnly
                ? `unnamed=true includes the unnamed ${noun} that Actor runs create.`
                : 'No follow-up step.',
        };
    }
    return { summary, nextStep: inspectHint };
}

/**
 * {summary, nextStep} guidance for a dataset items page. The counts and offsets are in the structured
 * content, so the text does not repeat them. More pages remain while `offset + limit < totalItemCount`:
 * with `clean`, the API pages before it drops empty items, so `itemCount` can fall short of the page size.
 * An empty page counts as past the end only when its offset is, because `totalItemCount` lags new pushes.
 * A page that returned none of the requested fields says so in the summary. Its nextStep still points at the next
 * page while more remain, because a sparse field can first appear there.
 */
export function buildDatasetItemsSummaryNextStep(params: {
    datasetId: string;
    itemCount: number;
    totalItemCount: number;
    offset: number;
    limit: number;
    /** The requested `fields`; empty when the caller selected none. */
    fields: readonly string[];
    /** No returned item has a key; also true for a page without items. */
    hasOnlyEmptyItems: boolean;
    /** Active loaded tool set; gates the terminal get-dataset reference. */
    loadedToolNames: readonly string[];
}): { summary: string; nextStep: string } {
    const { datasetId, itemCount, totalItemCount, offset, limit, fields, hasOnlyEmptyItems, loadedToolNames } = params;
    if (itemCount === 0 && totalItemCount > 0 && offset >= totalItemCount) {
        return {
            summary: 'No items at this offset: it is past the end of the dataset.',
            nextStep: `Call ${HELPER_TOOLS.DATASET_GET_ITEMS} with a lower offset.`,
        };
    }
    const isDatasetEmpty = itemCount === 0 && totalItemCount === 0;
    const hasNoRequestedField = fields.length > 0 && hasOnlyEmptyItems && !isDatasetEmpty;
    const dottedPathNote = fields.some((field) => field.includes('.'))
        ? ' A dotted path to a whole object or array, or to a field of every array element, selects nothing; its top-level field returns all of it.'
        : '';
    const fieldsNote = hasNoRequestedField ? ` None of the requested fields were returned.${dottedPathNote}` : '';
    if (offset + limit < totalItemCount) {
        return {
            summary: `Fetched one page; more items remain.${fieldsNote}`,
            nextStep: `Call ${HELPER_TOOLS.DATASET_GET_ITEMS} again with offset increased by limit to fetch the next page.`,
        };
    }
    return {
        summary: `Fetched the last page; no more items remain.${fieldsNote}`,
        nextStep: resolveSiblingNextStep(
            HELPER_TOOLS.DATASET_GET,
            loadedToolNames,
            `Use ${HELPER_TOOLS.DATASET_GET} with datasetId=${datasetId} to see the field list if you need the data structure.`,
            hasNoRequestedField
                ? 'Items read without `fields` show their field names.'
                : 'Inspect the returned items directly.',
        ),
    };
}

/**
 * {summary, nextStep} for cursor-paginated key-value store key listings.
 * When truncated, nextStep points at the next page; otherwise at inspecting a record or the store.
 */
export function buildKvsKeysSummaryNextStep(params: {
    keyValueStoreId: string;
    count: number;
    isTruncated: boolean;
    nextExclusiveStartKey?: string;
    firstKey?: string;
    /** Active loaded tool set; gates the terminal record and store references (see #1296). */
    loadedToolNames: readonly string[];
}): { summary: string; nextStep: string } {
    const { keyValueStoreId, count, isTruncated, nextExclusiveStartKey, firstKey, loadedToolNames } = params;
    const noun = count === 1 ? 'key' : 'keys';
    const summary = `Listed ${count} ${noun}${isTruncated ? ' (more available)' : ''}.`;
    if (isTruncated && nextExclusiveStartKey) {
        return {
            summary,
            nextStep: `Call ${HELPER_TOOLS.KEY_VALUE_STORE_KEYS_GET} again with exclusiveStartKey=${nextExclusiveStartKey} to fetch the next page.`,
        };
    }
    return {
        summary,
        nextStep: firstKey
            ? resolveSiblingNextStep(
                  HELPER_TOOLS.KEY_VALUE_STORE_RECORD_GET,
                  loadedToolNames,
                  `Use ${HELPER_TOOLS.KEY_VALUE_STORE_RECORD_GET} with keyValueStoreId=${keyValueStoreId} and recordKey=${firstKey} to read a value.`,
              )
            : resolveSiblingNextStep(
                  HELPER_TOOLS.KEY_VALUE_STORE_GET,
                  loadedToolNames,
                  `Use ${HELPER_TOOLS.KEY_VALUE_STORE_GET} with keyValueStoreId=${keyValueStoreId} to inspect the store.`,
              ),
    };
}

/**
 * Normalize a key-value store record key before SDK lookup.
 *
 * Strips the same LLM-leaked wrapper chars as `stripQuoteWrappers` (shared
 * `QUOTE_WRAPPER_CHARS`), but preserves the apostrophe — Apify record keys
 * allow `'` as a valid character (`/^[a-zA-Z0-9!\-_.'()]{1,256}$/`), so
 * stripping it could corrupt a real key.
 */
export function normalizeRecordKey(key: string): string {
    return stripEdgeChars(key.trim(), QUOTE_WRAPPER_CHARS).trim();
}

/**
 * Base MIME type of a Content-Type header: parameters stripped, lowercased
 * (`Image/PNG; charset=…` → `image/png`), `undefined` when no header was declared.
 * Shared by the get-key-value-store-record tool and the API-resource proxy.
 */
export function parseBaseMimeType(contentType: string | undefined): string | undefined {
    return contentType?.split(';')[0].trim().toLowerCase();
}

/**
 * A record read by `fetchRecordUnderCap`: the value as apify-client parses it (JSON -> object, text/xml ->
 * string, else -> Buffer, empty -> `undefined`), `isOverLimit` when the body passed `MAX_INLINE_BYTES`, or
 * `isUnparsable` when the body does not match its Content-Type.
 */
export type FetchedRecord =
    | { isOverLimit: false; isUnparsable?: false; value: unknown; contentType?: string }
    | { isOverLimit: false; isUnparsable: true; contentType?: string }
    | { isOverLimit: true; contentType?: string };

/**
 * The Content-Type of a body apify-client could not parse as that type, e.g. gzip bytes stored as
 * `application/json`. `null` when the error is anything else.
 */
function readUnparsableBodyContentType(error: unknown): { contentType?: string } | null {
    if (!isRecord(error) || error.code !== 'invalid-response-body') return null;
    const headers = isRecord(error.response) ? error.response.headers : undefined;
    const contentType = isRecord(headers) ? headers['content-type'] : undefined;
    return typeof contentType === 'string' ? { contentType } : {};
}

/**
 * GETs `url` through `sendApifyApiRequest`, retrying what apify-client's `call()` retries, which
 * `sendApifyApiRequest` skips: rate limits, server errors and network failures, with the client's `maxRetries`
 * and backoff. A body over the limit is not retried, as it would stop at the limit again. An unparsable body is
 * read once more at once: an interrupted response can end early without an error. A failed request resolves to
 * `{ error }` for the caller to sort, a 404 to `undefined`, and another non-2xx status throws `ApifyApiError`.
 */
async function sendCappedGet(
    client: ApifyClient,
    url: string,
    params: object,
): Promise<{ response: Awaited<ReturnType<typeof sendApifyApiRequest>> } | { error: unknown } | undefined> {
    const { httpClient } = client;
    for (let attempt = 1; ; attempt++) {
        let response: Awaited<ReturnType<typeof sendApifyApiRequest>>;
        try {
            response = await sendApifyApiRequest(client, { url, method: 'GET', params });
        } catch (error) {
            if (attempt === 1 && readUnparsableBodyContentType(error)) continue;
            if (!(attempt <= httpClient.maxRetries && !isMaxContentLengthAbort(error) && isRetryable(error))) {
                return { error };
            }
            await sleepBeforeRetry(httpClient, attempt);
            continue;
        }
        if (response.status === HTTP_NOT_FOUND) return undefined;
        if (response.status < 300) return { response };
        const apiError = new ApifyApiError(response, attempt);
        if (!(attempt <= httpClient.maxRetries && isRetryable(apiError))) throw apiError;
        await sleepBeforeRetry(httpClient, attempt);
    }
}

/** The Content-Type of a response axios aborted mid-body; Node's request object keeps the response it got. */
function readAbortedResponseContentType(error: unknown): string | undefined {
    const request: unknown = isAxiosError(error) ? error.request : undefined;
    const headers = isRecord(request) && isRecord(request.res) ? request.res.headers : undefined;
    const contentType = isRecord(headers) ? headers['content-type'] : undefined;
    return typeof contentType === 'string' ? contentType : undefined;
}

/**
 * Reads a key-value store record without holding more than `MAX_INLINE_BYTES` of it: a record is as large
 * as its writer made it, and `getRecord()` buffers it whole. Over the limit the download stops and the
 * result has only the Content-Type, not the size: axios drops `Content-Encoding` once it decompresses, so
 * `Content-Length` cannot be told from a compressed length. `undefined` on a 404, as `getRecord()` returns.
 */
export async function fetchRecordUnderCap(
    client: ApifyClient,
    safeId: string,
    recordKey: string,
): Promise<FetchedRecord | undefined> {
    const url = `${client.keyValueStore(safeId).url}/records/${assertValidRecordKey(recordKey)}`;
    // The query `getRecord()` sends.
    const sent = await sendCappedGet(client, url, { attachment: 'true' });
    if (!sent) return undefined;
    if ('error' in sent) {
        // Still unparsable on the second read: the record's writer chose its bytes and its Content-Type,
        // so a mismatch is not a server fault.
        const unparsable = readUnparsableBodyContentType(sent.error);
        if (unparsable) return { isOverLimit: false, isUnparsable: true, ...unparsable };
        if (!isMaxContentLengthAbort(sent.error)) throw toPlainError(sent.error);
        const contentType = readAbortedResponseContentType(sent.error);
        return { isOverLimit: true, ...(contentType && { contentType }) };
    }
    const contentType = sent.response.headers['content-type'];
    return { isOverLimit: false, value: sent.response.data, ...(typeof contentType === 'string' && { contentType }) };
}

/** A page of dataset items, or `isOverLimit` when the response body passed `MAX_INLINE_BYTES`. */
export type FetchedDatasetItems = { isOverLimit: false; items: unknown[]; total: number } | { isOverLimit: true };

/**
 * Reads one page of dataset items, with the query `listItems()` sends, without holding more than
 * `MAX_INLINE_BYTES` of it: `listItems()` buffers a page of any size whole. `undefined` on a 404.
 */
export async function fetchDatasetItemsUnderCap(
    client: ApifyClient,
    safeId: string,
    params: DatasetClientListItemOptions,
): Promise<FetchedDatasetItems | undefined> {
    const sent = await sendCappedGet(client, `${client.dataset(safeId).url}/items`, params);
    if (!sent) return undefined;
    if ('error' in sent) {
        if (isMaxContentLengthAbort(sent.error)) return { isOverLimit: true };
        throw toPlainError(sent.error);
    }
    return {
        isOverLimit: false,
        items: sent.response.data as unknown[],
        total: Number(sent.response.headers['x-apify-pagination-total']),
    };
}
