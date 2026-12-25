import type { ActorRun } from 'apify-client';
import { describe, expect, it, vi } from 'vitest';

import { getApifyAPIPublicBaseUrl } from '../../src/apify_client.js';
import { HELPER_TOOLS } from '../../src/const.js';
import {
    DEFAULT_DATASET_ITEMS_LIMIT,
    extractDotPrefixes,
    getDatasetItems,
} from '../../src/tools/storage/get_dataset_items.js';
import { datasetItemsOutputSchema } from '../../src/tools/structured_output_schemas.js';
import type { HelperTool, InternalToolArgs } from '../../src/types.js';
import { VERBATIM_LINKS_NUDGE } from '../../src/utils/console_link.js';
import { getUserInfoCached } from '../../src/utils/userid_cache.js';
import {
    type DatasetItemsReply,
    expectSchemaConformingStructuredContent,
    expectSoftFailInvalidInput,
    mockDatasetItemsClient,
    mockUserInfo,
    stubToolCallContext,
    type TextToolResult,
} from './helpers/tool_context.js';

// Only Console UI token sessions reach the users/me lookup.
vi.mock('../../src/utils/userid_cache.js', () => ({
    getUserInfoCached: vi.fn(),
}));

describe('extractDotPrefixes', () => {
    it('returns empty list when no fields contain a dot', () => {
        expect(extractDotPrefixes(['title', 'url'])).toEqual([]);
    });

    it('extracts unique top-level prefixes from dot-notation fields', () => {
        expect(extractDotPrefixes(['metadata.url', 'crawl.statusCode', 'title'])).toEqual(['metadata', 'crawl']);
    });

    it('deduplicates repeated prefixes', () => {
        expect(extractDotPrefixes(['metadata.url', 'metadata.title'])).toEqual(['metadata']);
    });

    it('handles mixed deep and shallow paths', () => {
        expect(extractDotPrefixes(['a.b.c', 'a.x', 'd'])).toEqual(['a']);
    });

    it('returns empty list for empty input', () => {
        expect(extractDotPrefixes([])).toEqual([]);
    });

    it('skips fields with leading dot (no top-level prefix)', () => {
        expect(extractDotPrefixes(['.a', '.b.c'])).toEqual([]);
    });

    it('extracts the prefix from fields with a trailing dot', () => {
        expect(extractDotPrefixes(['a.', 'b.c'])).toEqual(['a', 'b']);
    });

    it('skips a prefix that is also selected on its own', () => {
        expect(extractDotPrefixes(['metadata.url', 'metadata', 'crawl.statusCode'])).toEqual(['crawl']);
    });
});

const MOCK_ITEMS = [{ first_number: 3, second_number: 4, sum: 7 }];
const MANY_ITEMS = Array.from({ length: 20 }, (_, i) => ({ n: i }));

function stubApifyClient(
    reply: (params: Record<string, unknown>) => DatasetItemsReply = () => ({ items: MOCK_ITEMS, total: 1 }),
): InternalToolArgs['apifyClient'] {
    return mockDatasetItemsClient(reply);
}

describe('get-dataset-items', () => {
    it('has the expected tool name', () => {
        expect(getDatasetItems.name).toBe(HELPER_TOOLS.DATASET_GET_ITEMS);
    });

    it('returns dataset items in structuredContent on happy path', async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ datasetId: 'DsWkzbQMuFYuam3YF' }, stubApifyClient()),
        );
        const { content, structuredContent } = result as TextToolResult;

        expect(structuredContent).toMatchObject({
            datasetId: 'DsWkzbQMuFYuam3YF',
            itemCount: MOCK_ITEMS.length,
        });
        expect(JSON.parse(content[0].text)).toEqual(structuredContent);
    });

    it('defaults `limit` to 20 when caller omits it', async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ datasetId: 'DsWkzbQMuFYuam3YF' }, stubApifyClient()),
        );
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };

        expect(structuredContent).toHaveProperty('limit', 20);
    });

    it('echoes the caller-provided `limit` in structuredContent', async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ datasetId: 'DsWkzbQMuFYuam3YF', limit: 10 }, stubApifyClient()),
        );
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };

        expect(structuredContent).toHaveProperty('limit', 10);
    });

    it('emits structuredContent that validates against the outputSchema for an empty dataset', async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'DsWkzbQMuFYuam3YF' },
                stubApifyClient(() => ({ items: [], total: 0 })),
            ),
        );
        expectSchemaConformingStructuredContent(result, datasetItemsOutputSchema);
    });

    it('returns isError with a not-found message when the API returns 404', async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'missing' },
                stubApifyClient(() => ({ status: 404 })),
            ),
        );
        const { content, structuredContent } = result as TextToolResult & { structuredContent?: unknown };

        expectSoftFailInvalidInput(result);
        expect(structuredContent).toBeUndefined();
        expect(content[0].text).toContain("Dataset 'missing' not found");
    });

    it('throws an API error other than 404', async () => {
        await expect(
            (getDatasetItems as HelperTool).call(
                stubToolCallContext(
                    { datasetId: 'DsWkzbQMuFYuam3YF' },
                    stubApifyClient(() => ({ status: 403 })),
                ),
            ),
        ).rejects.toMatchObject({ statusCode: 403 });
    });

    // As apify-client's `call()`, which `listItems()` went through, retries them.
    it('retries a rate limit and a server error, then returns the page', async () => {
        const replies: DatasetItemsReply[] = [{ status: 429 }, { status: 503 }, { items: MOCK_ITEMS, total: 1 }];
        const requestSpy = vi.fn((_params: Record<string, unknown>) => replies.shift()!);
        const client = mockDatasetItemsClient(requestSpy);
        Object.assign(client.httpClient, { maxRetries: 2, minDelayBetweenRetriesMillis: 0 });

        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ datasetId: 'DsWkzbQMuFYuam3YF' }, client),
        );
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };

        expect(structuredContent.items).toEqual(MOCK_ITEMS);
        expect(requestSpy).toHaveBeenCalledTimes(3);
    });

    it('auto-derives flatten from dot-notation in fields', async () => {
        const requestSpy = vi.fn((_params: Record<string, unknown>) => ({ items: [], total: 0 }));

        await (getDatasetItems as HelperTool).call(
            stubToolCallContext(
                {
                    datasetId: 'DsWkzbQMuFYuam3YF',
                    fields: 'metadata.url,crawl.statusCode,crawl',
                },
                stubApifyClient(requestSpy),
            ),
        );

        expect(requestSpy).toHaveBeenCalledWith(expect.objectContaining({ flatten: ['metadata'] }));
    });

    it('rejects empty datasetId via ajv validation', () => {
        const tool = getDatasetItems as HelperTool;
        expect(tool.ajvValidate({ datasetId: '' })).toBe(false);
        expect(tool.ajvValidate({ datasetId: 'DsWkzbQMuFYuam3YF' })).toBe(true);
    });

    // `listItems()` rejected a negative offset before sending; the capped request does not check it.
    it('rejects a negative offset via ajv validation', () => {
        const tool = getDatasetItems as HelperTool;
        expect(tool.ajvValidate({ datasetId: 'DsWkzbQMuFYuam3YF', offset: -1 })).toBe(false);
        expect(tool.ajvValidate({ datasetId: 'DsWkzbQMuFYuam3YF', offset: 0 })).toBe(true);
    });

    it('passes the wrapper-stripped datasetId to client.dataset()', async () => {
        const datasetSpy = vi.fn((id: string) => ({ url: `https://api.apify.com/v2/datasets/${id}` }));
        const client = mockDatasetItemsClient(() => ({ items: MOCK_ITEMS, total: 1 }), { dataset: datasetSpy });

        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ datasetId: '`user~my-dataset`' }, client),
        );

        expect(datasetSpy).toHaveBeenCalledWith('user~my-dataset');
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };
        expect(structuredContent.datasetId).toBe('user~my-dataset');
    });

    it('adds the dataset Console link to structuredContent and content for Console UI token sessions', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());

        const result = await (getDatasetItems as HelperTool).call({
            ...stubToolCallContext({ datasetId: 'DsWkzbQMuFYuam3YF' }, stubApifyClient()),
            apifyToken: 'apify_ui_test',
        });
        const { structuredContent, content } = result as TextToolResult & {
            structuredContent: Record<string, unknown>;
        };

        expect(structuredContent.apifyConsoleUrl).toBe('https://console.apify.com/storage/datasets/DsWkzbQMuFYuam3YF');
        // content: [0] plain JSON, [1] summary/nextStep, [2] Apify Console link.
        expect(content).toHaveLength(3);
        expect(content[2].text).toBe(
            `Apify Console: https://console.apify.com/storage/datasets/DsWkzbQMuFYuam3YF\n${VERBATIM_LINKS_NUDGE}`,
        );
    });

    it('emits a last-page summary and a get-dataset nextStep when all items are returned', async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ datasetId: 'DsWkzbQMuFYuam3YF' }, stubApifyClient()),
        );
        const { content, structuredContent } = result as TextToolResult & {
            structuredContent: Record<string, unknown>;
        };

        expect(structuredContent.nextStep).toContain(HELPER_TOOLS.DATASET_GET);
        expect(structuredContent.nextStep).toContain('datasetId=DsWkzbQMuFYuam3YF');
        // summary + nextStep ship as a separate text block after the plain JSON.
        expect(content[1].text).toBe(`${structuredContent.summary}\n${structuredContent.nextStep}`);
    });

    it('emits a pagination nextStep when more items remain', async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'DsWkzbQMuFYuam3YF' },
                stubApifyClient(() => ({ items: MANY_ITEMS, total: 100 })),
            ),
        );
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };

        expect(structuredContent.nextStep).toContain(HELPER_TOOLS.DATASET_GET_ITEMS);
    });

    // The API drops items that `fields` leaves empty when clean=true, so the same miss is `[{}]` or an empty page.
    it.each([
        ['empty objects', { fields: 'titel' }, [{}]],
        ['an empty page with clean=true', { fields: 'titel', clean: true }, []],
    ])('says that the requested fields are missing when the API returns %s', async (_label, args, items) => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'DsWkzbQMuFYuam3YF', ...args },
                stubApifyClient(() => ({ items, total: 1 })),
                { loadedToolNames: [HELPER_TOOLS.DATASET_GET_ITEMS] },
            ),
        );
        const { content, structuredContent } = result as TextToolResult & {
            structuredContent: Record<string, unknown>;
        };

        expect(structuredContent).toMatchObject({ items, itemCount: items.length, totalItemCount: 1 });
        expect(structuredContent.summary).toContain('none of the requested fields');
        expect(structuredContent.nextStep).toContain('without `fields`');
        expect(content[1].text).toBe(`${structuredContent.summary}\n${structuredContent.nextStep}`);
    });

    it('does not report missing fields when an item has one of them', async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'DsWkzbQMuFYuam3YF', fields: 'sum' },
                stubApifyClient(() => ({ items: [{}, { sum: 7 }], total: 2 })),
            ),
        );
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };

        expect(structuredContent.summary).not.toContain('requested fields');
    });

    it('does not echo the desc input parameter in structuredContent', async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ datasetId: 'DsWkzbQMuFYuam3YF', desc: true }, stubApifyClient()),
        );
        const { structuredContent } = result as TextToolResult;

        expect(structuredContent).not.toHaveProperty('desc');
    });
});

describe('get-dataset-items with a bare dataset name', () => {
    it("reads the name as one of the caller's own datasets", async () => {
        const datasetSpy = vi.fn((id: string) => ({ url: `https://api.apify.com/v2/datasets/${id}` }));

        await (getDatasetItems as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'eval-ai-items' },
                mockDatasetItemsClient(() => ({ items: MOCK_ITEMS, total: 1 }), { dataset: datasetSpy }),
            ),
        );

        expect(datasetSpy).toHaveBeenCalledWith('~eval-ai-items');
    });

    it('links Console to the dataset ID, which the list response does not carry', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());
        const client = mockDatasetItemsClient(() => ({ items: MOCK_ITEMS, total: 1 }), {
            dataset: (id: string) => ({
                url: `https://api.apify.com/v2/datasets/${id}`,
                get: async () => ({ id: 'WkzbQMuFYuamGv3YF', name: 'eval-ai-items' }),
            }),
        });

        const result = await (getDatasetItems as HelperTool).call({
            ...stubToolCallContext({ datasetId: 'eval-ai-items' }, client),
            apifyToken: 'apify_ui_test',
        });
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };

        expect(structuredContent.apifyConsoleUrl).toBe('https://console.apify.com/storage/datasets/WkzbQMuFYuamGv3YF');
    });
});

describe('get-dataset-items with a runId', () => {
    function stubRunClient(
        run: Partial<ActorRun> | undefined,
        reply: () => DatasetItemsReply = () => ({ items: MOCK_ITEMS, total: 1 }),
    ) {
        const dataset = vi.fn((id: string) => ({ url: `https://api.apify.com/v2/datasets/${id}` }));
        const runClient = vi.fn().mockReturnValue({ get: async () => run });
        return { client: mockDatasetItemsClient(reply, { run: runClient, dataset }), dataset, runClient };
    }

    it("reads the run's default dataset and returns its ID", async () => {
        const { client, dataset, runClient } = stubRunClient({
            id: 'GZXcXAOgwCrKn8vCn',
            defaultDatasetId: 'yDyna1VW4FXLtXdnS',
        });

        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ runId: 'GZXcXAOgwCrKn8vCn' }, client),
        );

        expect(runClient).toHaveBeenCalledWith('GZXcXAOgwCrKn8vCn');
        expect(dataset).toHaveBeenCalledWith('yDyna1VW4FXLtXdnS');
        expectSchemaConformingStructuredContent(result, datasetItemsOutputSchema);
        expect((result as { structuredContent: { datasetId: string } }).structuredContent.datasetId).toBe(
            'yDyna1VW4FXLtXdnS',
        );
    });

    it("does not retry the run's missing default dataset as a dataset name", async () => {
        const { client, dataset } = stubRunClient(
            { id: 'GZXcXAOgwCrKn8vCn', defaultDatasetId: 'yDyna1VW4FXLtXdnS' },
            () => ({ status: 404 }),
        );

        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ runId: 'GZXcXAOgwCrKn8vCn' }, client),
        );

        expect(dataset.mock.calls).toEqual([['yDyna1VW4FXLtXdnS']]);
        expectSoftFailInvalidInput(result);
        expect((result as TextToolResult).content[0].text).toBe(
            "Default dataset 'yDyna1VW4FXLtXdnS' of Actor run 'GZXcXAOgwCrKn8vCn' not found.",
        );
    });

    it('rejects a missing run without reading a dataset', async () => {
        const { client, dataset } = stubRunClient(undefined);

        const result = await (getDatasetItems as HelperTool).call(stubToolCallContext({ runId: 'RunMissing' }, client));

        expectSoftFailInvalidInput(result);
        expect(dataset).not.toHaveBeenCalled();
    });

    it('rejects a run without a default dataset without reading a dataset', async () => {
        const { client, dataset } = stubRunClient({ id: 'GZXcXAOgwCrKn8vCn' });

        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ runId: 'GZXcXAOgwCrKn8vCn' }, client),
        );

        expectSoftFailInvalidInput(result);
        expect(dataset).not.toHaveBeenCalled();
    });

    it.each([
        ['both identifiers', { runId: 'GZXcXAOgwCrKn8vCn', datasetId: 'yDyna1VW4FXLtXdnS' }],
        ['neither identifier', {}],
    ])('returns a user error without any API request for %s', async (_label, args) => {
        const { client, dataset, runClient } = stubRunClient({
            id: 'GZXcXAOgwCrKn8vCn',
            defaultDatasetId: 'yDyna1VW4FXLtXdnS',
        });
        const tool = getDatasetItems as HelperTool;
        const validatedArgs = { ...args };
        expect(tool.ajvValidate(validatedArgs)).toBe(true);
        const result = await tool.call(stubToolCallContext(validatedArgs, client));

        expectSoftFailInvalidInput(result);
        expect(runClient).not.toHaveBeenCalled();
        expect(dataset).not.toHaveBeenCalled();
    });
});

describe('get-dataset-items with a page over the size limit', () => {
    const DATASET = {
        id: 'WkzbQMuFYuamGv3YF',
        itemCount: 400,
        itemsPublicUrl: 'https://api.apify.com/v2/datasets/WkzbQMuFYuamGv3YF/items?signature=MC4xNzQ2',
    };

    /** Every items request is over the limit; `get` answers the dataset read. The API URL is an internal one. */
    function overLimitClient(get: () => Promise<unknown>, onRequest = () => {}) {
        const client = mockDatasetItemsClient(
            () => {
                onRequest();
                return 'overLimit';
            },
            { dataset: (id: string) => ({ url: `http://apify-api.internal:8080/v2/datasets/${id}`, get }) },
        );
        Object.assign(client.httpClient, { maxRetries: 2, minDelayBetweenRetriesMillis: 0 });
        return client;
    }

    /** The link ends the error text. */
    function linkOf(result: unknown): string | undefined {
        return (result as TextToolResult).content[0].text.split(' ').at(-1);
    }

    it("returns an input error with the item count and the dataset's public link to the same page", async () => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'eval-ai-items', limit: 50, fields: 'title,url', desc: true },
                overLimitClient(async () => DATASET),
            ),
        );

        expectSoftFailInvalidInput(result);
        expect((result as TextToolResult).content[0].text).toContain('400 items');
        // The page's own query, as apify-client sends it: lists joined, booleans as 0 or 1, empty lists left out.
        expect(linkOf(result)).toBe(`${DATASET.itemsPublicUrl}&limit=50&fields=title%2Curl&desc=1`);
    });

    // The link is extra to the input error, so a failed dataset read must not replace the error.
    it.each([
        ['the dataset has no itemsPublicUrl', async () => ({ id: DATASET.id })],
        [
            'the dataset read fails',
            async () => {
                throw Object.assign(new Error('Internal server error'), { statusCode: 500 });
            },
        ],
    ])('links the items API URL on the client-facing origin when %s', async (_case, get) => {
        const result = await (getDatasetItems as HelperTool).call(
            stubToolCallContext({ datasetId: DATASET.id }, overLimitClient(get)),
        );

        expectSoftFailInvalidInput(result);
        expect(linkOf(result)).toBe(
            `${getApifyAPIPublicBaseUrl()}/v2/datasets/${DATASET.id}/items?limit=${DEFAULT_DATASET_ITEMS_LIMIT}`,
        );
    });

    // A retry would download the same page again only to stop at the limit again.
    it('does not retry the request', async () => {
        const onRequest = vi.fn();

        await (getDatasetItems as HelperTool).call(
            stubToolCallContext(
                { datasetId: DATASET.id },
                overLimitClient(async () => DATASET, onRequest),
            ),
        );

        expect(onRequest).toHaveBeenCalledTimes(1);
    });
});
