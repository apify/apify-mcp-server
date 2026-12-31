import { describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { getKeyValueStore } from '../../src/tools/storage/get_key_value_store.js';
import { keyValueStoreOutputSchema } from '../../src/tools/structured_output_schemas.js';
import type { HelperTool, InternalToolArgs } from '../../src/types.js';
import {
    expectSchemaConformingStructuredContent,
    expectSoftFailInvalidInput,
    mockApifyClient,
    stubToolCallContext,
    type TextToolResult,
} from './helpers/tool_context.js';

const MOCK_STORE = {
    id: 'kv-1',
    name: 'my-store',
    accessedAt: '2026-05-20T10:00:00.000Z',
};

function stubApifyClient(store: unknown): InternalToolArgs['apifyClient'] {
    return mockApifyClient({
        keyValueStore: (_id: string) => ({ get: async () => store }),
    });
}

describe('get-key-value-store', () => {
    it('has the expected tool name', () => {
        expect(getKeyValueStore.name).toBe(HELPER_TOOLS.KEY_VALUE_STORE_GET);
    });

    it('returns store metadata plus a summary and nextStep in structuredContent', async () => {
        const result = await (getKeyValueStore as HelperTool).call(
            stubToolCallContext({ keyValueStoreId: 'kv-1' }, stubApifyClient(MOCK_STORE)),
        );
        const { content, isError, structuredContent } = result as TextToolResult & {
            structuredContent: Record<string, unknown>;
        };

        expect(isError).not.toBe(true);
        expect(structuredContent).toMatchObject(MOCK_STORE);
        expect(structuredContent.summary).toBe("Key-value store 'my-store'.");
        expect(structuredContent.nextStep).toContain(HELPER_TOOLS.KEY_VALUE_STORE_KEYS_GET);
        expect(structuredContent.nextStep).toContain('keyValueStoreId=kv-1');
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
            ...MOCK_STORE,
            generalAccess,
            keysPublicUrl: 'https://api.apify.com/v2/key-value-stores/kv-1/keys?signature=sig-1',
            recordsPublicUrl: 'https://api.apify.com/v2/key-value-stores/kv-1/records?signature=sig-1',
        };
        const result = await (getKeyValueStore as HelperTool).call(
            stubToolCallContext(
                { keyValueStoreId: MOCK_STORE.id },
                stubApifyClient({ ...metadata, urlSigningSecretKey }),
            ),
        );
        const { content, structuredContent } = result as TextToolResult & {
            structuredContent: Record<string, unknown>;
        };
        const { summary, nextStep, ...data } = structuredContent;

        expectSchemaConformingStructuredContent(result, keyValueStoreOutputSchema);
        expect(data).toEqual(metadata);
        expect(JSON.parse(content[0].text)).toEqual(structuredContent);
        expect(JSON.stringify(result)).not.toContain('urlSigningSecretKey');
        expect(JSON.stringify(result)).not.toContain('mock-signing-secret');
    });

    it('includes the byte count in the summary when stats are present', async () => {
        const result = await (getKeyValueStore as HelperTool).call(
            stubToolCallContext(
                { keyValueStoreId: 'kv-1' },
                stubApifyClient({ ...MOCK_STORE, stats: { storageBytes: 2048 } }),
            ),
        );
        const { structuredContent } = result as { structuredContent: Record<string, unknown> };

        expect(structuredContent.summary).toBe("Key-value store 'my-store' holds 2048 bytes.");
    });

    it('emits structuredContent that validates against the outputSchema for an unnamed store', async () => {
        const result = await (getKeyValueStore as HelperTool).call(
            stubToolCallContext({ keyValueStoreId: 'kv-1' }, stubApifyClient({ ...MOCK_STORE, name: null })),
        );
        expectSchemaConformingStructuredContent(result, keyValueStoreOutputSchema);
    });

    it('returns isError with a not-found message when the store does not exist', async () => {
        const result = await (getKeyValueStore as HelperTool).call(
            stubToolCallContext({ keyValueStoreId: 'missing' }, stubApifyClient(undefined)),
        );
        const { content, structuredContent } = result as TextToolResult & { structuredContent?: unknown };

        expectSoftFailInvalidInput(result);
        expect(structuredContent).toBeUndefined();
        expect(content[0].text).toContain("Key-value store 'missing' not found");
        expect(content[0].text).toContain('a name (resolved against your own key-value stores)');
    });

    it('rejects empty keyValueStoreId via ajv validation', () => {
        const tool = getKeyValueStore as HelperTool;
        expect(tool.ajvValidate({ keyValueStoreId: '' })).toBe(false);
        expect(tool.ajvValidate({ keyValueStoreId: 'kv-1' })).toBe(true);
    });

    it('ignores backticks around the store name', async () => {
        const kvStoreSpy = vi.fn().mockReturnValue({ get: async () => MOCK_STORE });

        await (getKeyValueStore as HelperTool).call(
            stubToolCallContext({ keyValueStoreId: '`user~my-store`' }, mockApifyClient({ keyValueStore: kvStoreSpy })),
        );

        expect(kvStoreSpy).toHaveBeenCalledWith('user~my-store');
    });

    it('has no Console link for an API token', async () => {
        const result = await (getKeyValueStore as HelperTool).call({
            ...stubToolCallContext({ keyValueStoreId: 'kv-1' }, stubApifyClient(MOCK_STORE)),
            apifyToken: 'apify_api_test',
        });
        const { content } = result as TextToolResult;

        // The data, then the summary with the next step. The link would come third.
        expect(content).toHaveLength(2);
    });

    // A failed account lookup also gives a personal link, so only an organization link proves the lookup.
    it('links to the store in Console for a Console session in an organization', async () => {
        const client = mockApifyClient({
            keyValueStore: () => ({ get: async () => MOCK_STORE }),
            user: () => ({ get: async () => ({ id: 'org-1', organizationOwnerUserId: 'user-1' }) }),
        });

        // The link needs the ID that the API returned, not the name.
        const result = await (getKeyValueStore as HelperTool).call({
            ...stubToolCallContext({ keyValueStoreId: 'user~my-store' }, client),
            apifyToken: 'apify_ui_test',
        });
        const { content } = result as TextToolResult;

        expect(content[2].text).toContain('https://console.apify.com/organization/org-1/storage/key-value-stores/kv-1');
    });

    // Regression: #1296 — nextStep named a sibling tool the session was not served.
    it('falls back without naming get-key-value-store-keys when it is not loaded', async () => {
        const result = (await (getKeyValueStore as HelperTool).call(
            stubToolCallContext({ keyValueStoreId: 'kv-1' }, stubApifyClient(MOCK_STORE), {
                loadedToolNames: [HELPER_TOOLS.KEY_VALUE_STORE_GET],
            }),
        )) as TextToolResult & { structuredContent: Record<string, unknown> };

        expect(result.structuredContent.nextStep).toBe('No follow-up step.');
        expect(JSON.stringify([result.content, result.structuredContent])).not.toContain(
            HELPER_TOOLS.KEY_VALUE_STORE_KEYS_GET,
        );
        expectSchemaConformingStructuredContent(result, keyValueStoreOutputSchema);
    });
});

describe('get-key-value-store with a bare store name', () => {
    it("reads the name as one of the caller's own stores", async () => {
        const kvStoreSpy = vi.fn().mockReturnValue({ get: async () => MOCK_STORE });

        await (getKeyValueStore as HelperTool).call(
            stubToolCallContext({ keyValueStoreId: 'eval-ai-store' }, mockApifyClient({ keyValueStore: kvStoreSpy })),
        );

        expect(kvStoreSpy).toHaveBeenCalledWith('~eval-ai-store');
    });
});
