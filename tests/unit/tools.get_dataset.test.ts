import { describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { getDataset } from '../../src/tools/storage/get_dataset.js';
import { datasetMetadataOutputSchema } from '../../src/tools/structured_output_schemas.js';
import type { HelperTool, InternalToolArgs } from '../../src/types.js';
import {
    expectSchemaConformingStructuredContent,
    expectSoftFailInvalidInput,
    mockApifyClient,
    stubToolCallContext,
    type TextToolResult,
} from './helpers/tool_context.js';

const MOCK_DATASET = {
    id: 'ds-1',
    name: 'my-dataset',
    itemCount: 42,
    fields: ['title', 'url'],
};

function stubApifyClient(dataset: unknown): InternalToolArgs['apifyClient'] {
    return mockApifyClient({
        dataset: (_id: string) => ({ get: async () => dataset }),
    });
}

describe('get-dataset', () => {
    it('has the expected tool name', () => {
        expect(getDataset.name).toBe(HELPER_TOOLS.DATASET_GET);
    });

    it('returns dataset metadata plus a summary and nextStep in structuredContent', async () => {
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: 'ds-1' }, stubApifyClient(MOCK_DATASET)),
        );
        const { content, isError, structuredContent } = result as TextToolResult & {
            structuredContent: Record<string, unknown>;
        };

        expect(isError).not.toBe(true);
        // structuredContent preserves the metadata and adds the narrative fields.
        expect(structuredContent).toMatchObject(MOCK_DATASET);
        expect(structuredContent.summary).toBe("Dataset 'my-dataset' has 42 items, 2 fields.");
        expect(structuredContent.nextStep).toContain(HELPER_TOOLS.DATASET_GET_ITEMS);
        expect(structuredContent.nextStep).toContain('datasetId=ds-1');
        expect(structuredContent.nextStep).toContain('Each listed field path works in fields="..."');
        // content[0] mirrors structuredContent as JSON; content[1] is the narrative.
        const { summary, nextStep } = structuredContent;
        expect(JSON.parse(content[0].text)).toEqual(structuredContent);
        expect(content[1].text).toBe(`${summary}\n${nextStep}`);
    });

    it.each([
        ['RESTRICTED', 'mock-signing-secret'],
        ['ANYONE_WITH_ID_CAN_READ', 'mock-signing-secret'],
        ['RESTRICTED', null],
    ])('omits the signing key and keeps public URLs for %s access (%s)', async (generalAccess, urlSigningSecretKey) => {
        const metadata = {
            ...MOCK_DATASET,
            generalAccess,
            itemsPublicUrl: 'https://api.apify.com/v2/datasets/ds-1/items?signature=sig-1',
        };
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: MOCK_DATASET.id }, stubApifyClient({ ...metadata, urlSigningSecretKey })),
        );
        const { content, structuredContent } = result as TextToolResult & {
            structuredContent: Record<string, unknown>;
        };
        const { summary, nextStep, ...data } = structuredContent;

        expectSchemaConformingStructuredContent(result, datasetMetadataOutputSchema);
        expect(data).toEqual(metadata);
        expect(JSON.parse(content[0].text)).toEqual(structuredContent);
        expect(JSON.stringify(result)).not.toContain('urlSigningSecretKey');
        expect(JSON.stringify(result)).not.toContain('mock-signing-secret');
    });

    // The schema can be over 90% of the API response, and it can list fields that the data does not have.
    it('omits the raw dataset schema', async () => {
        const schema = { fields: { properties: { title: { type: 'string' } } } };

        const result = await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: 'ds-1' }, stubApifyClient({ ...MOCK_DATASET, schema })),
        );
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };

        expect(structuredContent).toMatchObject(MOCK_DATASET);
        expect(structuredContent).not.toHaveProperty('schema');
    });

    it('steers nextStep away from fetching when the dataset is large', async () => {
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'ds-1' },
                stubApifyClient({ ...MOCK_DATASET, itemCount: 47, stats: { inflatedBytes: 2_400_000 } }),
            ),
        );
        const { structuredContent } = result as { structuredContent: Record<string, string> };

        expect(structuredContent.summary).toContain('has 47 items');
        expect(structuredContent.nextStep).toContain('Full output is ~2400000 bytes');
    });

    it('reports size but omits the large-output warning below the threshold', async () => {
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'ds-1' },
                stubApifyClient({ ...MOCK_DATASET, itemCount: 2, stats: { inflatedBytes: 4000 } }),
            ),
        );
        const { structuredContent } = result as { structuredContent: Record<string, string> };

        expect(structuredContent.nextStep).toContain('Full output is ~4000 bytes');
        expect(structuredContent.nextStep).not.toContain('may exceed context');
    });

    it('emits structuredContent that validates against the outputSchema for an unnamed dataset', async () => {
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: 'ds-1' }, stubApifyClient({ ...MOCK_DATASET, name: null })),
        );
        expectSchemaConformingStructuredContent(result, datasetMetadataOutputSchema);
    });

    it('returns isError with a not-found message when the dataset does not exist', async () => {
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: 'missing' }, stubApifyClient(undefined)),
        );
        const { content, structuredContent } = result as TextToolResult & { structuredContent?: unknown };

        expectSoftFailInvalidInput(result);
        expect(structuredContent).toBeUndefined();
        expect(content[0].text).toContain("Dataset 'missing' not found");
        expect(content[0].text).toContain('a name (resolved against your own datasets)');
    });

    it('rejects empty datasetId via ajv validation', () => {
        const tool = getDataset as HelperTool;
        expect(tool.ajvValidate({ datasetId: '' })).toBe(false);
        expect(tool.ajvValidate({ datasetId: 'ds-1' })).toBe(true);
    });

    it('ignores backticks around the dataset name', async () => {
        const datasetSpy = vi.fn().mockReturnValue({ get: async () => MOCK_DATASET });

        await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: '`user~my-dataset`' }, mockApifyClient({ dataset: datasetSpy })),
        );

        expect(datasetSpy).toHaveBeenCalledWith('user~my-dataset');
    });

    it('has no Console link for an API token', async () => {
        const result = await (getDataset as HelperTool).call({
            ...stubToolCallContext({ datasetId: 'ds-1' }, stubApifyClient(MOCK_DATASET)),
            apifyToken: 'apify_api_test',
        });
        const { content } = result as TextToolResult;

        // The data, then the summary with the next step. The link would come third.
        expect(content).toHaveLength(2);
    });

    // A failed account lookup also gives a personal link, so only an organization link proves the lookup.
    it('links to the dataset in Console for a Console session in an organization', async () => {
        const client = mockApifyClient({
            dataset: () => ({ get: async () => MOCK_DATASET }),
            user: () => ({ get: async () => ({ id: 'org-1', organizationOwnerUserId: 'user-1' }) }),
        });

        // The link needs the ID that the API returned, not the name.
        const result = await (getDataset as HelperTool).call({
            ...stubToolCallContext({ datasetId: 'user~my-dataset' }, client),
            apifyToken: 'apify_ui_test',
        });
        const { content } = result as TextToolResult;

        expect(content[2].text).toContain('https://console.apify.com/organization/org-1/storage/datasets/ds-1');
    });

    // Regression: #1296 — nextStep named a sibling tool the session was not served.
    it('falls back without naming get-dataset-items when it is not loaded', async () => {
        const result = (await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: 'ds-1' }, stubApifyClient(MOCK_DATASET), {
                loadedToolNames: [HELPER_TOOLS.DATASET_GET],
            }),
        )) as TextToolResult & { structuredContent: Record<string, unknown> };

        expect(result.structuredContent.nextStep).toBe('No follow-up step.');
        expect(JSON.stringify([result.content, result.structuredContent])).not.toContain(
            HELPER_TOOLS.DATASET_GET_ITEMS,
        );
        expectSchemaConformingStructuredContent(result, datasetMetadataOutputSchema);
    });
});

/**
 * The Apify `/v2/datasets/{id}` endpoint returns `fields` slash-separated with
 * array indices expanded (e.g. `latestComments/0/owner/username`). The tool
 * normalizes it so every listed path works as a `get-dataset-items` `fields="..."`
 * selection.
 */
describe('get-dataset fields normalization', () => {
    it('translates slash-notation to dot-notation', async () => {
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'ds-1' },
                stubApifyClient({
                    id: 'ds-1',
                    itemCount: 1,
                    fields: ['crawl/httpStatusCode', 'metadata/url', 'markdown'],
                }),
            ),
        );
        const { structuredContent } = result as { structuredContent: { fields: string[] } };
        expect(structuredContent.fields).toEqual(['crawl.httpStatusCode', 'metadata.url', 'markdown']);
    });

    it('collapses array paths to their top-level name and dedupes', async () => {
        // Real-world shape from `apify/instagram-scraper`: Apify expands every array index,
        // bloating ~30 schema fields into hundreds of paths.
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext(
                { datasetId: 'ds-1' },
                stubApifyClient({
                    id: 'ds-1',
                    itemCount: 1,
                    fields: [
                        'latestComments/0/id',
                        'latestComments/0/text',
                        'latestComments/1/id',
                        'latestComments/1/text',
                        'latestComments/2/owner/username',
                        'images/0',
                        'images/1',
                        'images/2',
                    ],
                }),
            ),
        );
        const { structuredContent } = result as { structuredContent: { fields: string[]; nextStep: string } };
        expect(structuredContent.fields).toEqual(['latestComments', 'images']);
        expect(structuredContent.nextStep).toContain('Arrays come whole under their top-level field');
    });

    it('preserves non-`fields` keys from the raw API response unchanged', async () => {
        const raw = {
            id: 'ds-1',
            name: null,
            userId: 'u-1',
            itemCount: 3,
            stats: { storageBytes: 15557, readCount: 4, writeCount: 3 },
            fields: ['a/b/0/c', 'a/b/1/c'],
        };
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: 'ds-1' }, stubApifyClient(raw)),
        );
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };
        expect(structuredContent).toMatchObject({
            id: 'ds-1',
            name: null,
            userId: 'u-1',
            itemCount: 3,
            stats: { storageBytes: 15557, readCount: 4, writeCount: 3 },
            fields: ['a'],
        });
    });

    it('passes through a response with no `fields` key untouched', async () => {
        const raw = { id: 'ds-empty', itemCount: 0 };
        const result = await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: 'ds-empty' }, stubApifyClient(raw)),
        );
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };
        expect(structuredContent).toMatchObject(raw);
        expect(structuredContent).not.toHaveProperty('fields');
    });
});

describe('get-dataset with a bare dataset name', () => {
    it("reads the name as one of the caller's own datasets", async () => {
        const datasetSpy = vi.fn().mockReturnValue({ get: async () => MOCK_DATASET });

        await (getDataset as HelperTool).call(
            stubToolCallContext({ datasetId: 'eval-ai-items' }, mockApifyClient({ dataset: datasetSpy })),
        );

        expect(datasetSpy).toHaveBeenCalledWith('~eval-ai-items');
    });
});
