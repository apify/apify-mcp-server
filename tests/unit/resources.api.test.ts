import { Readable } from 'node:stream';

import type { ReadResourceResult } from '@modelcontextprotocol/sdk/types.js';
import { AxiosError } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApifyClient } from '../../src/apify_client.js';
import { MAX_INLINE_BYTES } from '../../src/const.js';
import { InternalError, InvalidParamsError } from '../../src/mcp/errors.js';
import { isApifyApiUri, isApiLogPath, readApiResource, redactJsonSecrets } from '../../src/resources/api_resources.js';
import { REDACTION_PLACEHOLDER } from '../../src/utils/access_key_token_mask.js';
import { mockApifyClient } from './helpers/tool_context.js';

const API = 'https://api.apify.com';

const METHOD_PARAM_REFUSAL =
    'The method query parameter is not allowed because it can turn a read request into a write request.';

const SYNC_RUN_REFUSAL =
    'A GET to the synchronous run endpoints starts a paid run, as a POST does, so the API tools do not send it.';

// `contents[0]` is a text|blob union; narrow it in tests that read one shape.
function firstContent(result: ReadResourceResult): { mimeType?: string; text?: string; blob?: string } {
    return result.contents[0] as { mimeType?: string; text?: string; blob?: string };
}

/** Await a read that must reject, returning the caught domain error for class/message/data checks. */
async function expectReadError(promise: Promise<unknown>): Promise<InvalidParamsError | InternalError> {
    const error = await promise.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    return error as InvalidParamsError | InternalError;
}

/** Captures what the logger prints. */
function captureLogOutput(): () => string {
    const spies = [
        vi.spyOn(console, 'log').mockImplementation(() => {}),
        vi.spyOn(console, 'warn').mockImplementation(() => {}),
        vi.spyOn(console, 'error').mockImplementation(() => {}),
    ];
    return () => spies.flatMap((spy) => spy.mock.calls.flat()).join('\n');
}

/** Body stream the stubbed request returns; chunked to prove multi-chunk reassembly. */
function streamOf(...chunks: (string | Buffer)[]): Readable {
    return Readable.from(chunks.map((c) => Buffer.from(c)));
}

/**
 * Models the axios stream `maxContentLength` enforcement (axios ≥1.16 wraps streamed responses in a
 * byte-counting generator): yields a prefix, then throws the same abort axios raises over the limit.
 */
function abortingStream(prefix: string | Buffer = 'partial'): Readable {
    return Readable.from(
        (async function* generate() {
            yield Buffer.from(prefix);
            throw new AxiosError(`maxContentLength size of ${MAX_INLINE_BYTES} exceeded`, 'ERR_BAD_RESPONSE');
        })(),
    );
}

/** A body stream that drops mid-body, as a reset connection does. */
function droppedStream(): Readable {
    return Readable.from(
        (async function* generate() {
            yield Buffer.from('{"items":[');
            throw new Error('socket hang up');
        })(),
    );
}

type RequestConfig = { url: string; responseType?: string; maxContentLength?: number };
type RequestResult = { data: unknown; headers: Record<string, unknown>; status: number; statusText: string };

type StubOptions = {
    request?: (config: RequestConfig) => Promise<RequestResult>;
    /** Throw from getRecordPublicUrl to exercise the download-link fallback. */
    recordPublicUrlThrows?: boolean;
    token?: string;
};

/** Signed public URL the stubbed getRecordPublicUrl returns for a (storeId, key) pair. */
function signedUrl(storeId: string, key: string): string {
    return `${API}/v2/key-value-stores/${storeId}/records/${key}?signature=sig`;
}

function stubApifyClient(opts: StubOptions = {}): ApifyClient {
    return mockApifyClient({
        token: opts.token,
        keyValueStore: (storeId: string) => ({
            getRecordPublicUrl: async (key: string) => {
                if (opts.recordPublicUrlThrows) throw new Error('boom');
                return signedUrl(storeId, key);
            },
        }),
        httpClient: {
            axios: {
                request:
                    opts.request ?? (async () => ({ data: streamOf(), headers: {}, status: 200, statusText: 'OK' })),
            },
        },
    });
}

/** Build a request stub returning a fixed 200 response body, capturing the requested config. */
function requestReturning(data: Readable, contentType?: string) {
    const captured: RequestConfig = { url: '' };
    const request = async (config: RequestConfig): Promise<RequestResult> => {
        Object.assign(captured, config);
        return { data, headers: contentType ? { 'content-type': contentType } : {}, status: 200, statusText: 'OK' };
    };
    return { request, captured };
}

/** Request stub resolving a non-2xx response (`validateStatus: null` semantics) with a body stream. */
function requestFailing(status: number, statusText: string, body?: object) {
    return async (): Promise<RequestResult> => ({
        data: body ? streamOf(JSON.stringify(body)) : streamOf(),
        headers: { 'content-type': 'application/json; charset=utf-8' },
        status,
        statusText,
    });
}

describe('isApifyApiUri()', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('accepts both the client-facing and the egress origin when they differ', () => {
        // The hosted server sends requests to an internal host; URIs on that host stay readable.
        vi.stubEnv('APIFY_API_BASE_URL', 'http://api.internal.example:3333');
        expect(isApifyApiUri(`${API}/v2/datasets/ds-1/items`)).toBe(true);
        expect(isApifyApiUri('http://api.internal.example:3333/v2/datasets/ds-1/items')).toBe(true);
        expect(isApifyApiUri('https://example.com/v2/datasets/ds-1/items')).toBe(false);
    });

    it('returns true for Apify API URLs', () => {
        expect(isApifyApiUri(`${API}/v2/datasets/ds-1/items`)).toBe(true);
        expect(isApifyApiUri(`${API}/v2/key-value-stores/kv-1/records/INPUT`)).toBe(true);
    });

    it('returns false for other hosts and schemes', () => {
        expect(isApifyApiUri('https://example.com/v2/datasets/ds-1/items')).toBe(false);
        expect(isApifyApiUri('apify://datasets/ds-1/items')).toBe(false);
        expect(isApifyApiUri('file://readme.md')).toBe(false);
        expect(isApifyApiUri('ui://widget/search.html')).toBe(false);
        expect(isApifyApiUri('not a url')).toBe(false);
    });

    it('rejects userinfo-bearing URLs even on the API host', () => {
        // axios drops the default Authorization header for credentials-bearing URLs, so such a
        // read would silently run unauthenticated; refuse it at the gate instead.
        expect(isApifyApiUri('https://evil.com@api.apify.com/v2/datasets/ds-1/items')).toBe(false);
        expect(isApifyApiUri('https://user:pass@api.apify.com/v2/datasets/ds-1/items')).toBe(false);
    });
});

describe('redactJsonSecrets()', () => {
    it.each([
        [
            'in pretty-printed JSON',
            JSON.stringify({ data: { id: 'ds-1', urlSigningSecretKey: 'Xq9abc' } }, null, 2),
            JSON.stringify({ data: { id: 'ds-1', urlSigningSecretKey: '[REDACTED]' } }, null, 2),
        ],
        [
            'in compact JSON, at depth and in arrays, with a space before the colon',
            '[{"urlSigningSecretKey":"s","items":[{"urlSigningSecretKey" : "t"}]}]',
            '[{"urlSigningSecretKey":"[REDACTED]","items":[{"urlSigningSecretKey" : "[REDACTED]"}]}]',
        ],
        [
            'with an escaped quote and backslash in the value',
            '{"urlSigningSecretKey":"a\\"b\\\\","n":1}',
            '{"urlSigningSecretKey":"[REDACTED]","n":1}',
        ],
        [
            'beside an integer above 2^53',
            '{"rowId":12345678901234567890,"urlSigningSecretKey":"a\\"b","items":[{"urlSigningSecretKey" : "c"}]}',
            '{"rowId":12345678901234567890,"urlSigningSecretKey":"[REDACTED]","items":[{"urlSigningSecretKey" : "[REDACTED]"}]}',
        ],
        ['when it is empty', '{"urlSigningSecretKey":""}', '{"urlSigningSecretKey":"[REDACTED]"}'],
        [
            'with line breaks around the colon',
            '{"urlSigningSecretKey"\n:\n"s"}',
            '{"urlSigningSecretKey"\n:\n"[REDACTED]"}',
        ],
        [
            'of the password key, at depth and in arrays',
            '{"proxy":{"password":"fake-password","groups":[]},"items":[{"password" : "p"}]}',
            '{"proxy":{"password":"[REDACTED]","groups":[]},"items":[{"password" : "[REDACTED]"}]}',
        ],
    ])('redacts the value %s', (_kind, json, expected) => {
        expect(redactJsonSecrets(json)).toBe(expected);
    });

    it.each([
        ['a null value', '{"urlSigningSecretKey":null}'],
        ['the name as a value', '{"note":"urlSigningSecretKey","fields":["urlSigningSecretKey"]}'],
        ['a number or object value', '{"urlSigningSecretKey":1,"o":{"urlSigningSecretKey":{"a":"b"}}}'],
        ['a longer name', '{"myurlSigningSecretKey":"s","urlSigningSecretKeyX":"s"}'],
        ['a longer password name', '{"mypassword":"s","passwordX":"s"}'],
        ['the name inside a string value', '{"note":"\\"urlSigningSecretKey\\": \\"s\\""}'],
    ])('returns JSON with %s as it is', (_kind, json) => {
        expect(redactJsonSecrets(json)).toBe(json);
    });
});

describe('isApiLogPath()', () => {
    it.each([
        ['a run log', '/v2/actor-runs/run-1/log'],
        ['the last run log of an Actor, with a trailing slash', '/v2/acts/apify~hello-world/runs/last/log/'],
        ['the last run log of a task', '/v2/actor-tasks/user~task/runs/last/log'],
        ['the logs endpoint', '/v2/logs/run-1'],
        ['a path in another case', '/v2/actor-builds/build-1/LOG'],
        ['a path with repeated slashes', '/v2//logs//run-1'],
        ['a last run log with a trailing segment', '/v2/acts/apify~hello-world/runs/last/log/x'],
        [
            'a last run log behind a repeated prefix',
            '/v2/actor-tasks/user~task/runs/last/dataset/user~task/runs/last/log',
        ],
        ['a run log behind a storage prefix', '/v2/actor-runs/run-1/key-value-store/run-1/log'],
        ['a path with an escaped letter', '/v2/actor-runs/run-1/lo%67'],
    ])('matches %s', (_kind, pathname) => {
        expect(isApiLogPath(pathname)).toBe(true);
    });

    it.each([
        ['a run', '/v2/actor-runs/run-1'],
        ['a record whose key ends in log', '/v2/key-value-stores/kv-1/records/changelog'],
        ['a record whose key is log', '/v2/key-value-stores/kv-1/records/log'],
        ['a record of a run whose key is log', '/v2/actor-runs/run-1/key-value-store/records/log'],
    ])('does not match %s', (_kind, pathname) => {
        expect(isApiLogPath(pathname)).toBe(false);
    });
});

describe('readApiResource()', () => {
    afterEach(() => vi.restoreAllMocks());

    it('throws InvalidParams when there is no token', async () => {
        const error = await expectReadError(readApiResource(`${API}/v2/datasets/ds-1/items`, undefined));

        expect(error).toBeInstanceOf(InvalidParamsError);
        expect(error.message).toContain('no Apify token');
    });

    it('throws InvalidParams for a non-Apify URL (no token leak to other hosts)', async () => {
        const error = await expectReadError(readApiResource('https://example.com/steal-my-token', stubApifyClient()));

        expect(error).toBeInstanceOf(InvalidParamsError);
        expect(error.message).toContain('only Apify API URLs');
        // Spec error shape: the failing URI rides in error.data, not only in the message text.
        expect(error.data).toEqual({ uri: 'https://example.com/steal-my-token' });
    });

    it.each([
        [`${API}/v2/datasets/ds-1?method=DELETE`, METHOD_PARAM_REFUSAL],
        [`${API}/v2/datasets/ds-1?%6Dethod=DELETE`, METHOD_PARAM_REFUSAL],
        [`${API}/v2/acts/apify~hello-world/run-sync`, SYNC_RUN_REFUSAL],
        [`${API}//v2/acts/apify~hello-world/run-sync`, SYNC_RUN_REFUSAL],
        [`${API}///v2/acts/apify~hello-world/run-sync`, SYNC_RUN_REFUSAL],
        [`${API}/%76%32/acts/apify~hello-world/run-sync`, SYNC_RUN_REFUSAL],
        [`${API}/v%32/acts/apify~hello-world/run-sync`, SYNC_RUN_REFUSAL],
        [`${API}/v2/actor-tasks/abc/run-sync-get-dataset-items`, SYNC_RUN_REFUSAL],
    ])('throws InvalidParams without a request for %s, as the API tools refuse it', async (uri, refusal) => {
        const { request, captured } = requestReturning(streamOf('{}'), 'application/json');

        const error = await expectReadError(readApiResource(uri, stubApifyClient({ request })));

        expect(error).toBeInstanceOf(InvalidParamsError);
        // readApiResource does not know the session's tools, so the refusal names none.
        expect(error.message).toBe(`Failed to read ${uri}: ${refusal}`);
        expect(error.data).toEqual({ uri });
        expect(captured.url).toBe('');
    });

    it('throws InvalidParams without a request for a path outside /v2/', async () => {
        const { request, captured } = requestReturning(streamOf('{}'), 'application/json');
        const uri = `${API}/v2/../x`;

        const error = await expectReadError(readApiResource(uri, stubApifyClient({ request })));

        expect(error).toBeInstanceOf(InvalidParamsError);
        expect(error.data).toEqual({ uri });
        expect(captured.url).toBe('');
    });

    it('requests the full URL as a stream capped at MAX_INLINE_BYTES', async () => {
        // The size cap is enforced by axios itself mid-consumption (streamed responses are wrapped in a
        // byte-counting generator since axios 1.16), so the contract under test is the request config.
        const { request, captured } = requestReturning(streamOf('[]'), 'application/json');
        const uri = `${API}/v2/datasets/ds-1/items?limit=5`;

        await readApiResource(uri, stubApifyClient({ request }));

        expect(captured.url).toBe(uri);
        expect(captured.responseType).toBe('stream');
        expect(captured.maxContentLength).toBe(MAX_INLINE_BYTES);
    });

    it('returns a JSON body verbatim, reassembling chunks, with its full content-type', async () => {
        const { request } = requestReturning(streamOf('{"query"', ':"hi"}'), 'application/json; charset=utf-8');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/INPUT`,
            stubApifyClient({ request }),
        );

        expect(firstContent(result).mimeType).toBe('application/json; charset=utf-8');
        expect(firstContent(result).text).toBe('{"query":"hi"}');
    });

    it('returns a JSON null body as the literal "null", not empty text', async () => {
        // The body is never parsed, so a literal JSON `null` passes through byte-exact instead of
        // collapsing to empty text (which would look like an absent record).
        const { request } = requestReturning(streamOf('null'), 'application/json');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/OUTPUT`,
            stubApifyClient({ request }),
        );

        expect(firstContent(result).mimeType).toBe('application/json');
        expect(firstContent(result).text).toBe('null');
    });

    it('returns a bare JSON string body with its quotes intact', async () => {
        const { request } = requestReturning(streamOf('"hello"'), 'application/json');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/GREETING`,
            stubApifyClient({ request }),
        );

        expect(firstContent(result).text).toBe('"hello"');
        expect(JSON.parse(firstContent(result).text as string)).toBe('hello');
    });

    it('returns a text body verbatim with its content-type', async () => {
        const { request } = requestReturning(streamOf('hello world'), 'text/plain; charset=utf-8');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/NOTE`,
            stubApifyClient({ request }),
        );

        expect(firstContent(result).mimeType).toBe('text/plain; charset=utf-8');
        expect(firstContent(result).text).toBe('hello world');
    });

    it('decodes a text body with its declared non-UTF-8 charset', async () => {
        // latin1 bytes are not valid UTF-8; a hardcoded UTF-8 decode would mangle them to U+FFFD.
        const body = Buffer.from('Café à côté', 'latin1');
        const { request } = requestReturning(streamOf(body), 'text/plain; charset=latin1');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/NOTE`,
            stubApifyClient({ request }),
        );

        expect(firstContent(result).text).toBe('Café à côté');
        expect(firstContent(result).mimeType).toBe('text/plain; charset=latin1');
    });

    it('returns a lossless blob instead of text for a charset Node cannot decode', async () => {
        // `iso-8859-1` is not a Buffer encoding label. Decoding with the wrong charset would corrupt
        // the bytes irreversibly, so the body ships as base64 — same rule as apify-client's body_parser.
        const body = Buffer.from('Café à côté', 'latin1');
        const { request } = requestReturning(streamOf(body), 'text/plain; charset=iso-8859-1');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/NOTE`,
            stubApifyClient({ request }),
        );

        const contents = firstContent(result);
        expect(contents.blob).toBe(body.toString('base64'));
        expect(contents).not.toHaveProperty('text');
        expect(contents.mimeType).toBe('text/plain');
    });

    it('returns an XML body as text', async () => {
        const { request } = requestReturning(streamOf('<a>1</a>'), 'application/xml');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/FEED`,
            stubApifyClient({ request }),
        );

        expect(firstContent(result).mimeType).toBe('application/xml');
        expect(firstContent(result).text).toBe('<a>1</a>');
    });

    it('returns binary values as a base64 blob with the base mimeType', async () => {
        // Content-Type parameters are stripped for blobs — only the base type is meaningful.
        const { request } = requestReturning(streamOf(Buffer.from('binary-data')), 'Image/PNG; name=a.png');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/IMG`,
            stubApifyClient({ request }),
        );

        const contents = firstContent(result);
        expect(contents.mimeType).toBe('image/png');
        expect(contents.blob).toBe(Buffer.from('binary-data').toString('base64'));
        expect(contents).not.toHaveProperty('text');
    });

    it('returns a body with no content-type as a blob without a mimeType', async () => {
        // No declared Content-Type → base64 blob, the lossless choice (the real API always declares one).
        const { request } = requestReturning(streamOf('mystery'));

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/RAW`,
            stubApifyClient({ request }),
        );

        const contents = firstContent(result);
        expect(contents.blob).toBe(Buffer.from('mystery').toString('base64'));
        expect(contents).not.toHaveProperty('mimeType');
    });

    it('returns empty text preserving the content-type for an empty body', async () => {
        // e.g. an Actor that writes an empty OUTPUT record.
        const { request } = requestReturning(streamOf(), 'application/json');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/OUTPUT`,
            stubApifyClient({ request }),
        );

        expect(firstContent(result).text).toBe('');
        expect(firstContent(result)).not.toHaveProperty('blob');
        expect(firstContent(result).mimeType).toBe('application/json');
    });

    it('links to the signed record URL when a KVS record body crosses the inline limit', async () => {
        // Inlining a multi-MB body would blow up the client's context; link out instead. The link is
        // the store's signed recordPublicUrl, so a client can fetch it without a token.
        const uri = `${API}/v2/key-value-stores/kv-1/records/BIG`;
        const { request } = requestReturning(abortingStream(), 'application/octet-stream');

        const result = await readApiResource(uri, stubApifyClient({ request }));

        const contents = firstContent(result);
        expect(contents.mimeType).toBe('text/plain');
        expect(contents).not.toHaveProperty('blob');
        expect(contents.text).toContain('exceeds');
        expect(contents.text).toContain(String(MAX_INLINE_BYTES));
        expect(contents.text).toContain(signedUrl('kv-1', 'BIG'));
        // The partial body is never returned.
        expect(contents.text).not.toContain('partial');
        // A record is not pageable, so the dataset/list paging clause must not appear.
        expect(contents.text).not.toContain('offset');
        expect(contents.text).not.toContain('dataset/list');
    });

    it('still mints a signed link for a record key with malformed percent-encoding', async () => {
        // A stray `%` in the key path used to throw in decodeURIComponent and drop the link to the
        // token-gated API URL; safeDecodeURIComponent keeps the raw segment so the signed link survives.
        const uri = `${API}/v2/key-value-stores/kv-1/records/BIG%`;
        const { request } = requestReturning(abortingStream(), 'application/octet-stream');

        const result = await readApiResource(uri, stubApifyClient({ request }));

        expect(firstContent(result).text).toContain(signedUrl('kv-1', 'BIG%'));
    });

    it('falls back to the API URL when minting the signed link fails', async () => {
        const uri = `${API}/v2/key-value-stores/kv-1/records/BIG`;
        const { request } = requestReturning(abortingStream(), 'application/octet-stream');

        const result = await readApiResource(uri, stubApifyClient({ request, recordPublicUrlThrows: true }));

        expect(firstContent(result).text).toContain(uri);
    });

    it('falls back to the API URL when the record key is not a platform key', async () => {
        const uri = `${API}/v2/key-value-stores/a1B2c3D4e5F6g7H8i/records/a%2Fb`;
        const { request: readRecord } = requestReturning(abortingStream(), 'application/octet-stream');
        const client = new ApifyClient({ token: 'test-token', baseUrl: API });
        // The record read overflows; a store read, if any, finds the store.
        vi.spyOn(client.httpClient.axios, 'request').mockImplementation((async (config: RequestConfig) =>
            config.url.includes('/records/')
                ? readRecord(config)
                : {
                      data: { data: { id: 'a1B2c3D4e5F6g7H8i' } },
                      headers: {},
                      status: 200,
                      statusText: 'OK',
                  }) as never);

        const result = await readApiResource(uri, client);

        expect(firstContent(result).text).toContain(uri);
    });

    it('links an oversized dataset body to its API URL with a paging hint', async () => {
        // A non-record endpoint has no signed URL, so the link is the same (token-gated) API URL;
        // a dataset/list can shrink below the cap via limit/offset, so the hint names both.
        const uri = `${API}/v2/datasets/ds-1/items`;
        const { request } = requestReturning(abortingStream(), 'application/json');

        const result = await readApiResource(uri, stubApifyClient({ request }));

        const contents = firstContent(result);
        expect(contents.mimeType).toBe('text/plain');
        expect(contents.text).toContain('exceeds');
        expect(contents.text).toContain(uri);
        expect(contents.text).toContain('limit');
        expect(contents.text).toContain('offset');
    });

    it('throws when the request fails, mapping the error status to a code', async () => {
        const client = stubApifyClient({
            request: async () => {
                throw Object.assign(new Error('not found'), { statusCode: 404 });
            },
        });

        const error = await expectReadError(readApiResource(`${API}/v2/datasets/missing/items`, client));

        expect(error).toBeInstanceOf(InvalidParamsError);
        expect(error.message).toContain('Failed to read');
        expect(error.message).toContain('404');
    });

    it('throws InternalError when the body is interrupted mid-stream (never partial content)', async () => {
        const dropped = Readable.from(
            (async function* generate() {
                yield Buffer.from('{"items":[');
                throw new Error('socket hang up');
            })(),
        );
        const { request } = requestReturning(dropped, 'application/json');

        const error = await expectReadError(
            readApiResource(`${API}/v2/datasets/ds-1/items`, stubApifyClient({ request })),
        );

        expect(error).toBeInstanceOf(InternalError);
        expect(error.message).toContain('response interrupted');
        expect(error.message).toContain('socket hang up');
    });

    it('throws InvalidParams with the parsed error message for a resolved non-2xx 4xx response', async () => {
        const uri = `${API}/v2/datasets/missing/items`;
        const client = stubApifyClient({
            request: requestFailing(404, 'Not Found', {
                error: { message: 'Dataset was not found', type: 'record-not-found' },
            }),
        });

        const error = await expectReadError(readApiResource(uri, client));

        expect(error).toBeInstanceOf(InvalidParamsError);
        expect(error.message).toContain(`Failed to read ${uri}: HTTP 404: Dataset was not found`);
        expect(error.data).toEqual({ uri });
    });

    it('throws InternalError falling back to statusText for a resolved 5xx with no parsable error body', async () => {
        const uri = `${API}/v2/datasets/missing/items`;
        const client = stubApifyClient({ request: requestFailing(500, 'Internal Server Error') });

        const error = await expectReadError(readApiResource(uri, client));

        expect(error).toBeInstanceOf(InternalError);
        expect(error.message).toContain(`Failed to read ${uri}: HTTP 500: Internal Server Error`);
        expect(error.message).toContain('this is usually temporary');
    });

    it('falls back to statusText when a non-2xx error body itself crosses the limit', async () => {
        const uri = `${API}/v2/datasets/missing/items`;
        const client = stubApifyClient({
            request: async () => ({
                data: abortingStream(),
                headers: {},
                status: 502,
                statusText: 'Bad Gateway',
            }),
        });

        const error = await expectReadError(readApiResource(uri, client));

        expect(error).toBeInstanceOf(InternalError);
        expect(error.message).toContain('HTTP 502: Bad Gateway');
    });

    it('appends the auth hint for a 401 response', async () => {
        const uri = `${API}/v2/datasets/ds-1/items`;
        const client = stubApifyClient({
            request: requestFailing(401, 'Unauthorized', { error: { message: 'Token invalid' } }),
        });

        const error = await expectReadError(readApiResource(uri, client));

        expect(error).toBeInstanceOf(InvalidParamsError);
        expect(error.message).toContain('HTTP 401: Token invalid');
        expect(error.message).toContain('check APIFY_TOKEN');
    });

    it('appends the back-off hint for a 429 response and classifies it as transient', async () => {
        const uri = `${API}/v2/datasets/ds-1/items`;
        const client = stubApifyClient({
            request: requestFailing(429, 'Too Many Requests', { error: { message: 'Too many requests' } }),
        });

        const error = await expectReadError(readApiResource(uri, client));

        expect(error).toBeInstanceOf(InternalError);
        expect(error.message).toContain('HTTP 429: Too many requests');
        expect(error.message).toContain('rate limit was reached');
    });

    it('appends the private-resource hint for a 403 response', async () => {
        const uri = `${API}/v2/datasets/ds-1/items`;
        const client = stubApifyClient({
            request: requestFailing(403, 'Forbidden', { error: { message: 'Forbidden' } }),
        });

        const error = await expectReadError(readApiResource(uri, client));

        expect(error).toBeInstanceOf(InvalidParamsError);
        expect(error.message).toContain('HTTP 403: Forbidden');
        expect(error.message).toContain('may be private');
    });

    it('inlines a body of exactly MAX_INLINE_BYTES (boundary — link-out is strictly over the limit)', async () => {
        // axios aborts only when bytes exceed maxContentLength, so a body of exactly the limit is not
        // aborted and inlines; only MAX_INLINE_BYTES + 1 links out (covered by the abortingStream tests).
        const exact = Buffer.alloc(MAX_INLINE_BYTES, 0x61); // 'a' repeated to exactly the limit
        const { request } = requestReturning(streamOf(exact), 'text/plain; charset=utf-8');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/EXACT`,
            stubApifyClient({ request }),
        );

        const contents = firstContent(result);
        expect(contents.text).toHaveLength(MAX_INLINE_BYTES);
        expect(contents.text).not.toContain('exceeds');
        expect(contents.mimeType).toBe('text/plain; charset=utf-8');
    });

    it.each([
        ['/v2/datasets/ds-1', { id: 'ds-1', itemsPublicUrl: `${API}/v2/datasets/ds-1/items?signature=sig-1` }],
        [
            '/v2/actor-runs/run-1/key-value-store',
            {
                id: 'kv-1',
                keysPublicUrl: `${API}/v2/key-value-stores/kv-1/keys?signature=sig-1`,
                recordsPublicUrl: `${API}/v2/key-value-stores/kv-1/records?signature=sig-1`,
            },
        ],
    ])('redacts the URL signing key in the storage object read from %s', async (path, fields) => {
        const storage = { ...fields, name: null, stats: { readCount: 1, writeCount: 2 }, generalAccess: 'RESTRICTED' };
        const body = JSON.stringify({ data: { ...storage, urlSigningSecretKey: 'mock-signing-secret' } }, null, 2);
        // Split inside the name, so the text is redacted only after the chunks are joined.
        const splitAt = body.indexOf('urlSigning') + 'urlSigning'.length;
        const { request } = requestReturning(
            streamOf(body.slice(0, splitAt), body.slice(splitAt)),
            'application/json; charset=utf-8',
        );

        const result = await readApiResource(`${API}${path}`, stubApifyClient({ request }));

        expect(firstContent(result).text).toBe(body.replace('"mock-signing-secret"', '"[REDACTED]"'));
        expect(firstContent(result).mimeType).toBe('application/json; charset=utf-8');
        expect(JSON.stringify(result)).not.toContain('mock-signing-secret');
    });

    it('redacts the proxy password read from /v2/users/me', async () => {
        const body = JSON.stringify({
            data: { id: 'user-1', username: 'test-user', proxy: { password: 'fake-proxy-password', groups: [] } },
        });
        const { request } = requestReturning(streamOf(body), 'application/json; charset=utf-8');

        const result = await readApiResource(`${API}/v2/users/me`, stubApifyClient({ request }));

        expect(firstContent(result).text).toBe(body.replace('"fake-proxy-password"', '"[REDACTED]"'));
        expect(JSON.stringify(result)).not.toContain('fake-proxy-password');
    });

    it('redacts the secrets an Actor printed in a run log', async () => {
        const log = 'Proxy: http://auto:apify_proxy_Xk29fLq@proxy.apify.com:8000\nAPIFY_TOKEN=apify_api_AbC123xYz789\n';
        const { request } = requestReturning(streamOf(log), 'text/plain; charset=utf-8');

        const result = await readApiResource(`${API}/v2/actor-runs/run-1/log?raw=1`, stubApifyClient({ request }));

        expect(firstContent(result).mimeType).toBe('text/plain; charset=utf-8');
        expect(firstContent(result).text).toBe(
            `Proxy: http://auto:${REDACTION_PLACEHOLDER}@proxy.apify.com:8000\nAPIFY_TOKEN=${REDACTION_PLACEHOLDER}\n`,
        );
    });

    it('keeps the URL signing key in a binary body', async () => {
        const body = Buffer.from('{"urlSigningSecretKey": "abc123"}');
        const { request } = requestReturning(streamOf(body), 'application/octet-stream');

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/ENV`,
            stubApifyClient({ request }),
        );

        expect(firstContent(result).blob).toBe(body.toString('base64'));
    });

    it('redacts the URL signing key and masks the session token in a malformed JSON body', async () => {
        const uri = `${API}/v2/key-value-stores/kv-1/records/BROKEN`;
        const { request } = requestReturning(
            streamOf('{"urlSigningSecretKey": "abc123", "token": "test-token",'),
            'application/json',
        );

        const result = await readApiResource(uri, stubApifyClient({ request, token: 'test-token' }));

        expect(firstContent(result)).toEqual({
            uri,
            mimeType: 'application/json',
            text: '{"urlSigningSecretKey": "[REDACTED]", "token": "[REDACTED]",',
        });
    });

    it.each([
        ['application/json', '[REDACTED]'],
        ['application/json; charset=utf-8', '[REDACTED]'],
        ['text/plain', 'signing-secret'],
        ['text/csv', 'signing-secret'],
        ['application/xml', 'signing-secret'],
        ['application/ld+json', 'signing-secret'],
    ])('masks the token across chunks and respects the %s content type', async (contentType, expectedKey) => {
        const body =
            '{"urlSigningSecretKey":"signing-secret","authorization":"Bearer test-token","token":"test-token"}';
        const splitAt = body.indexOf('test-token') + 4;
        const { request } = requestReturning(streamOf(body.slice(0, splitAt), body.slice(splitAt)), contentType);

        const result = await readApiResource(
            `${API}/v2/browser-info`,
            stubApifyClient({ request, token: 'test-token' }),
        );

        expect(firstContent(result).text).toBe(
            body.replace('signing-secret', expectedKey).replaceAll('test-token', '[REDACTED]'),
        );
        expect(firstContent(result).mimeType).toBe(contentType);
    });

    it('masks the session token in a binary body split across chunks and keeps every other byte', async () => {
        const body = Buffer.concat([Buffer.from([0xff, 0x00]), Buffer.from('token=test-token'), Buffer.from([0x80])]);
        const { request } = requestReturning(
            streamOf(body.subarray(0, 10), body.subarray(10)),
            'application/octet-stream',
        );

        const result = await readApiResource(
            `${API}/v2/key-value-stores/kv-1/records/ENV`,
            stubApifyClient({ request, token: 'test-token' }),
        );

        expect(Buffer.from(firstContent(result).blob as string, 'base64')).toEqual(
            Buffer.concat([Buffer.from([0xff, 0x00]), Buffer.from('token=[REDACTED]'), Buffer.from([0x80])]),
        );
    });

    it.each([
        [
            'a JSON',
            'application/json',
            '[{"rowId":12345678901234567890, "f":1.50}]',
            { text: '[{"rowId":12345678901234567890, "f":1.50}]' },
        ],
        ['a binary', 'application/octet-stream', Buffer.from([0xff, 0x00, 0x80]), { blob: '/wCA' }],
    ])('returns %s body without the session token as it is', async (_kind, contentType, body, expected) => {
        const uri = `${API}/v2/key-value-stores/kv-1/records/DATA`;
        const { request } = requestReturning(streamOf(body), contentType);

        const result = await readApiResource(uri, stubApifyClient({ request, token: 'test-token' }));

        expect(firstContent(result)).toEqual({ uri, mimeType: contentType, ...expected });
    });

    it.each([
        [400, InvalidParamsError],
        [500, InternalError],
    ])('masks the session token in the API error message of an HTTP %s response', async (status, ErrorClass) => {
        const client = stubApifyClient({
            request: requestFailing(status, 'Status', { error: { message: 'Bearer test-token rejected' } }),
            token: 'test-token',
        });

        const error = await expectReadError(readApiResource(`${API}/v2/datasets/ds-1`, client));

        expect(error).toBeInstanceOf(ErrorClass);
        expect(error.message).toContain(`HTTP ${status}: Bearer [REDACTED] rejected`);
        expect(JSON.stringify({ message: error.message, data: error.data })).not.toContain('test-token');
    });

    it('masks the token the client sends in its Authorization header, not another one', async () => {
        const client = new ApifyClient({ token: 'sent-token' });
        // Echo the Authorization header apify-client adds, as GET /v2/browser-info does.
        client.httpClient.axios.defaults.adapter = async (config) => ({
            data: streamOf(`authorization: ${String(config.headers.Authorization)}; configured: other-token`),
            status: 200,
            statusText: 'OK',
            headers: { 'content-type': 'text/plain' },
            config,
        });

        const result = await readApiResource(`${API}/v2/browser-info`, client);

        expect(firstContent(result).text).toBe('authorization: Bearer [REDACTED]; configured: other-token');
    });

    it('logs a failed request without the session token', async () => {
        const client = new ApifyClient({ token: 'test-token' });
        // axios rejects a connection failure with the request config, which holds the Authorization header.
        client.httpClient.axios.defaults.adapter = async (config) => {
            throw new AxiosError('connect ECONNREFUSED 127.0.0.1:443', 'ECONNREFUSED', config);
        };
        const logOutput = captureLogOutput();

        await expectReadError(readApiResource(`${API}/v2/datasets/ds-1`, client));

        expect(logOutput()).toContain('resources/read request failed');
        expect(logOutput()).not.toContain('test-token');
    });

    it('logs a failed signed-link request without the session token', async () => {
        const uri = `${API}/v2/key-value-stores/kv-1/records/BIG`;
        const client = new ApifyClient({ token: 'test-token', maxRetries: 0 });
        // The record crosses the inline limit, then the store request for its signing key fails to connect.
        client.httpClient.axios.defaults.adapter = async (config) => {
            if (config.responseType === 'stream') {
                return { data: abortingStream(), status: 200, statusText: 'OK', headers: {}, config };
            }
            throw new AxiosError('connect ECONNREFUSED 127.0.0.1:443', 'ECONNREFUSED', config);
        };
        const logOutput = captureLogOutput();

        const result = await readApiResource(uri, client);

        expect(firstContent(result).text).toContain(uri);
        expect(logOutput()).toContain('Failed to mint signed download URL');
        expect(logOutput()).not.toContain('test-token');
    });

    it.each([
        [
            'the request fails',
            async () => {
                throw Object.assign(new Error('not found'), { statusCode: 404 });
            },
        ],
        [
            'the body is interrupted',
            async () => ({ data: droppedStream(), headers: {}, status: 200, statusText: 'OK' }),
        ],
        ['the response is non-2xx', requestFailing(404, 'Not Found')],
        // No status and a 5xx take the error and exception log branches, not softFail.
        [
            'the request fails without a status',
            async () => {
                throw new Error('connect ECONNREFUSED');
            },
        ],
        ['the response is 5xx', requestFailing(500, 'Internal Server Error')],
    ])('logs the URI without its query values when %s', async (_case, request) => {
        const uri = `${API}/v2/datasets/ds-1/items?token=query-token&limit=5`;
        const logOutput = captureLogOutput();

        await expectReadError(readApiResource(uri, stubApifyClient({ request })));

        expect(logOutput()).toContain(`${API}/v2/datasets/ds-1/items?[REDACTED]`);
        expect(logOutput()).not.toContain('query-token');
    });

    it('logs the URI without its query values when minting the signed link fails', async () => {
        const uri = `${API}/v2/key-value-stores/kv-1/records/BIG?token=query-token`;
        const { request } = requestReturning(abortingStream(), 'application/octet-stream');
        const logOutput = captureLogOutput();

        await readApiResource(uri, stubApifyClient({ request, recordPublicUrlThrows: true }));

        expect(logOutput()).toContain('Failed to mint signed download URL');
        expect(logOutput()).not.toContain('query-token');
    });

    it('logs the parsed URI, not the raw string, when minting the signed link fails', async () => {
        // new URL() drops tabs and newlines; the raw string keeps them.
        const uri = `${API}/v2/key-value-stores/kv-1/records/BI\nG`;
        const { request } = requestReturning(abortingStream(), 'application/octet-stream');
        const logOutput = captureLogOutput();

        await readApiResource(uri, stubApifyClient({ request, recordPublicUrlThrows: true }));

        expect(logOutput()).toContain(`${API}/v2/key-value-stores/kv-1/records/BIG`);
        expect(logOutput()).not.toContain('BI\nG');
    });

    describe('with the egress origin separate from the client-facing one', () => {
        const EGRESS = 'http://api.internal.example:3333';
        beforeEach(() => vi.stubEnv('APIFY_API_BASE_URL', EGRESS));
        afterEach(() => vi.unstubAllEnvs());

        it('sends a client-facing URI to the egress origin and returns it under the URI as given', async () => {
            const { request, captured } = requestReturning(streamOf('[]'), 'application/json');
            const uri = `${API}/v2/datasets/ds-1/items?limit=5`;

            const result = await readApiResource(uri, stubApifyClient({ request }));

            expect(captured.url).toBe(`${EGRESS}/v2/datasets/ds-1/items?limit=5`);
            expect(result.contents[0].uri).toBe(uri);
        });

        it('links an oversized body read on the egress origin to its client-facing URL', async () => {
            const { request } = requestReturning(abortingStream(), 'application/json');

            const result = await readApiResource(`${EGRESS}/v2/datasets/ds-1/items`, stubApifyClient({ request }));

            expect(firstContent(result).text).toContain(`${API}/v2/datasets/ds-1/items`);
            expect(firstContent(result).text).not.toContain('api.internal.example');
        });
    });
});
