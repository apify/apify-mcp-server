import dedent from 'dedent';
import { z } from 'zod';

import { HELPER_TOOLS, KEY_VALUE_STORE_KEY_MAX_LENGTH, RESOURCE_ID_OR_NAME_MAX_LENGTH } from '../../const.js';
import type { InternalToolArgs, ToolDescriptionContext, ToolEntry } from '../../types.js';
import { ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import { buildZodToolInput } from '../../utils/ajv.js';
import { buildConsoleKeyValueStoreUrl, getConsoleLinkContext } from '../../utils/console_link.js';
import { stripQuoteWrappers } from '../../utils/generic.js';
import { respondUserError } from '../../utils/mcp.js';
import { keyValueStoreKeysOutputSchema } from '../structured_output_schemas.js';
import {
    buildKvsKeysSummaryNextStep,
    buildStorageResponse,
    fetchStorageByIdOrName,
    resolveStorageId,
    storageIdArgDescription,
    storageNotFoundText,
} from './storage_helpers.js';

const getKeyValueStoreKeysArgs = z.object({
    keyValueStoreId: z
        .string()
        .min(1)
        .max(RESOURCE_ID_OR_NAME_MAX_LENGTH)
        .describe(storageIdArgDescription('keyValueStore')),
    exclusiveStartKey: z
        .string()
        .max(KEY_VALUE_STORE_KEY_MAX_LENGTH)
        .optional()
        .describe('All keys up to this one (including) are skipped from the result.'),
    limit: z.number().max(10).optional().describe('Number of keys to be returned. Maximum is 10.'),
});

function buildDescription({ hasTool }: ToolDescriptionContext): string {
    return dedent`
        List the files and other records in a key-value store — the key and size of each, not their values.
        ${hasTool(HELPER_TOOLS.KEY_VALUE_STORE_RECORD_GET) ? `When the user names the record, ${HELPER_TOOLS.KEY_VALUE_STORE_RECORD_GET} reads it without this list.\n` : ''}Use exclusiveStartKey and limit to paginate.

        USAGE:
        - Use when the user asks what is in a store or what a run saved there.
        - Takes the store ID or name as given; no other call is needed first.

        USAGE EXAMPLES:
        - user_input: What did my run save in store username~my-store?
        - user_input: Continue listing keys in store a123 from key data.json`;
}

const { inputSchema, ajvValidate } = buildZodToolInput(getKeyValueStoreKeysArgs);

/**
 * https://docs.apify.com/api/v2/key-value-store-keys-get
 */
export const getKeyValueStoreKeys: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.KEY_VALUE_STORE_KEYS_GET,
    title: 'Get key-value store keys',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema,
    ajvValidate,
    outputSchema: keyValueStoreKeysOutputSchema,
    annotations: {
        title: 'Get key-value store keys',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args, apifyClient: client, apifyToken, loadedToolNames } = toolArgs;
        const parsed = getKeyValueStoreKeysArgs.parse(args);
        const keyValueStoreId = stripQuoteWrappers(parsed.keyValueStoreId);
        const found = await fetchStorageByIdOrName(keyValueStoreId, async (safeId) =>
            client.keyValueStore(safeId).listKeys({ exclusiveStartKey: parsed.exclusiveStartKey, limit: parsed.limit }),
        );
        if (!found) {
            return respondUserError(storageNotFoundText('keyValueStore', keyValueStoreId));
        }
        const { result: keys, safeId } = found;
        const linkContext = await getConsoleLinkContext(apifyToken, client);
        const { summary, nextStep } = buildKvsKeysSummaryNextStep({
            keyValueStoreId,
            count: keys.items.length,
            isTruncated: keys.isTruncated,
            nextExclusiveStartKey: keys.nextExclusiveStartKey,
            firstKey: keys.items[0]?.key,
            loadedToolNames,
        });
        return buildStorageResponse({
            structuredContent: { keyValueStoreId, ...keys },
            summary,
            nextStep,
            apifyConsoleUrl: linkContext
                ? buildConsoleKeyValueStoreUrl(
                      linkContext,
                      await resolveStorageId(safeId, async (id) => client.keyValueStore(id).get()),
                  )
                : undefined,
        });
    },
} as const);
