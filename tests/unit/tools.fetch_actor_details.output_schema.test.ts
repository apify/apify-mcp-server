import { describe, expect, it } from 'vitest';

import { MAX_DATASET_ITEMS_SCHEMA_BYTES } from '../../src/tools/actors/actor_definition.js';
import { buildFetchActorDetailsResult, fetchActorDetails } from '../../src/tools/actors/fetch_actor_details.js';
import { mockActor, mockActorBuildClient, mockDefaultBuild } from './helpers/actor_build_client.js';
import {
    expectSchemaConformingStructuredContent,
    mockApifyClient,
    stubToolCallContext,
    textOf,
} from './helpers/tool_context.js';

/** `fields` of a dataset schema as a creator writes it, shaped like `apify/instagram-profile-scraper`'s. */
const PROFILE_FIELDS = {
    type: 'object',
    properties: {
        username: { type: ['string', 'null'], examples: ['humansofny'], description: 'Instagram username' },
        latestPosts: { type: 'array', description: 'Most recent posts', items: { type: 'object' } },
    },
};

/** `fields` with one row shape per `anyOf` branch, shaped like `apify/google-search-scraper`'s. */
const SEARCH_FIELDS = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    anyOf: [
        { type: 'object', properties: { organicResults: { type: 'array', description: 'Organic results' } } },
        { type: 'object', properties: { '#error': { type: 'boolean', description: 'Whether an error occurred' } } },
    ],
};

async function callFetchActorDetails(output: Record<string, unknown> | undefined, storages: unknown) {
    const { apifyClient } = mockActorBuildClient({
        actor: mockActor({ username: 'apify', name: 'instagram-profile-scraper' }),
        defaultBuild: mockDefaultBuild({ storages } as Parameters<typeof mockDefaultBuild>[0]),
    });
    const client = mockApifyClient({
        ...apifyClient,
        store: () => ({ list: async () => ({ total: 0, count: 0, offset: 0, limit: 10, desc: false, items: [] }) }),
    });
    const context = stubToolCallContext(
        { actor: 'apify/instagram-profile-scraper', ...(output && { output }) },
        client,
    );
    const result = await buildFetchActorDetailsResult(context);
    return {
        result,
        text: (result.content ?? []).map(textOf).join('\n'),
        structuredContent: result.structuredContent as Record<string, unknown>,
    };
}

describe('fetch-actor-details output schema', () => {
    it('returns the full declared dataset schema in one text block', async () => {
        const { result, structuredContent } = await callFetchActorDetails(
            { outputSchema: true },
            { dataset: { fields: PROFILE_FIELDS } },
        );

        expect(result.content).toHaveLength(1);
        expect(JSON.parse(textOf(result.content![0]))).toEqual(structuredContent);
        expect(structuredContent.outputSchema).toEqual(PROFILE_FIELDS);
        expectSchemaConformingStructuredContent(result, fetchActorDetails.outputSchema as object);
    });

    it('returns a declared schema with a top-level `anyOf` in full', async () => {
        const { result, structuredContent } = await callFetchActorDetails(
            { outputSchema: true },
            { dataset: { fields: SEARCH_FIELDS } },
        );

        expect(result.content).toHaveLength(1);
        expect(structuredContent.outputSchema).toEqual(SEARCH_FIELDS);
        expectSchemaConformingStructuredContent(result, fetchActorDetails.outputSchema as object);
    });

    it('says the Actor declares no schema and returns an empty one when it declares no dataset fields', async () => {
        const { result, structuredContent } = await callFetchActorDetails(
            { outputSchema: true },
            { dataset: { views: {} } },
        );

        expect(result.content).toHaveLength(2);
        expect(structuredContent.outputSchema).toEqual({});
    });

    it('returns field names and types only when the declared schema is over the size limit', async () => {
        const longDescription = 'x'.repeat(MAX_DATASET_ITEMS_SCHEMA_BYTES);
        const fields = { type: 'object', properties: { username: { type: 'string', description: longDescription } } };

        const { result, text, structuredContent } = await callFetchActorDetails(
            { outputSchema: true },
            { dataset: { fields } },
        );

        expect(structuredContent.outputSchema).toEqual({
            type: 'object',
            properties: { username: { type: 'string' } },
        });
        expect(text).toContain(`over the ${MAX_DATASET_ITEMS_SCHEMA_BYTES}-byte limit`);
        expect(text).toContain('{"type":"object","properties":{"username":{"type":"string"}}}');
        expect(text).not.toContain(longDescription);
        expectSchemaConformingStructuredContent(result, fetchActorDetails.outputSchema as object);
    });

    it('returns the field names and types of every row shape when a top-level `anyOf` schema is over the limit', async () => {
        const longDescription = 'x'.repeat(MAX_DATASET_ITEMS_SCHEMA_BYTES);
        const fields = {
            anyOf: [
                { type: 'object', properties: { organicResults: { type: 'array', description: longDescription } } },
                { type: 'object', properties: { '#error': { type: 'boolean' } } },
            ],
        };

        const { text, structuredContent } = await callFetchActorDetails(
            { outputSchema: true },
            { dataset: { fields } },
        );

        expect(structuredContent.outputSchema).toEqual({
            type: 'object',
            properties: { organicResults: { type: 'array' }, '#error': { type: 'boolean' } },
        });
        expect(text).toContain('Field names and types only');
    });

    it('omits a reduced schema when its properties fit but the full object exceeds the byte limit', async () => {
        const field = { type: 'string' };
        const overhead = Buffer.byteLength(JSON.stringify({ '': field }));
        const fieldName = 'fieldOverLimit'.padEnd(MAX_DATASET_ITEMS_SCHEMA_BYTES - overhead, 'x');
        const properties = { [fieldName]: field };

        const { text, structuredContent } = await callFetchActorDetails(
            { outputSchema: true },
            { dataset: { fields: { type: 'object', properties } } },
        );

        expect(Object.keys(structuredContent.outputSchema as object)).toEqual([]);
        expect(text).toContain(`over the ${MAX_DATASET_ITEMS_SCHEMA_BYTES}-byte limit`);
        expect(text).not.toContain('fieldOverLimit');
    });

    it('leaves the output schema out unless it is requested', async () => {
        const { text, structuredContent } = await callFetchActorDetails(undefined, {
            dataset: { fields: PROFILE_FIELDS },
        });

        expect(text).not.toContain('# Output schema');
        expect(structuredContent.outputSchema).toBeUndefined();
    });
});
