import dedent from 'dedent';
import { z } from 'zod';

import { HELPER_TOOLS, RESOURCE_ID_OR_NAME_MAX_LENGTH } from '../../const.js';
import type { InternalToolArgs, ToolDescriptionContext, ToolEntry, ToolInputSchema } from '../../types.js';
import { ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import { compileSchema } from '../../utils/ajv.js';
import { buildConsoleDatasetUrl, getConsoleLinkContext } from '../../utils/console_link.js';
import { stripQuoteWrappers } from '../../utils/generic.js';
import { respondUserError } from '../../utils/mcp.js';
import { datasetSizeNextStepHint, fieldsProjectionHint, normalizeDatasetFields } from '../actors/actor_run_response.js';
import { datasetMetadataOutputSchema } from '../structured_output_schemas.js';
import { DEFAULT_DATASET_ITEMS_LIMIT } from './get_dataset_items.js';
import {
    buildStorageResponse,
    fetchStorageByIdOrName,
    resolveSiblingNextStep,
    storageIdArgDescription,
    storageNotFoundText,
} from './storage_helpers.js';

const getDatasetArgs = z.object({
    datasetId: z.string().min(1).max(RESOURCE_ID_OR_NAME_MAX_LENGTH).describe(storageIdArgDescription('dataset')),
});

/**
 * Use this format for storage tools so clients can distinguish related calls. Describe the return
 * value first, then differences from siblings, caveats, `USAGE:`, and `USAGE EXAMPLES:` with `user_input:` bullets.
 */
function buildDescription({ hasTool }: ToolDescriptionContext): string {
    const rowHints = [
        hasTool(HELPER_TOOLS.DATASET_GET_ITEMS) ? `use ${HELPER_TOOLS.DATASET_GET_ITEMS} for the data` : '',
        hasTool(HELPER_TOOLS.DATASET_SCHEMA_GET)
            ? `use ${HELPER_TOOLS.DATASET_SCHEMA_GET} for inferred field types`
            : '',
    ]
        .filter(Boolean)
        .join(', ');
    return dedent`
        Get metadata for a dataset — a collection of structured data produced by an Actor run.
        Returns the field list and item counts, not the row data${rowHints ? ` — ${rowHints}` : ''}.
        Do not use when the user asks to retrieve, show, or get results/data/rows${hasTool(HELPER_TOOLS.DATASET_GET_ITEMS) ? ` — use ${HELPER_TOOLS.DATASET_GET_ITEMS}` : ''}.
        stats.inflatedBytes (when present) is the approximate uncompressed byte size — use it with itemCount to pick a safe limit and fields before fetching.
        Note: itemCount updates may be delayed by up to ~5 seconds.

        USAGE:
        - Use when you need dataset metadata: item count, stats, or the field list.
        - Call this tool alone${hasTool(HELPER_TOOLS.DATASET_SCHEMA_GET) ? ` — do not also call ${HELPER_TOOLS.DATASET_SCHEMA_GET}` : ''}.

        USAGE EXAMPLES:
        - user_input: Show info for dataset xyz123
        - user_input: How many items does dataset xyz123 have?`;
}

/**
 * https://docs.apify.com/api/v2/dataset-get
 */
export const getDataset: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.DATASET_GET,
    title: 'Get dataset',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema: z.toJSONSchema(getDatasetArgs) as ToolInputSchema,
    outputSchema: datasetMetadataOutputSchema,
    ajvValidate: compileSchema(z.toJSONSchema(getDatasetArgs)),
    annotations: {
        title: 'Get dataset',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args, apifyClient: client, apifyToken, loadedToolNames } = toolArgs;
        const parsed = getDatasetArgs.parse(args);
        const datasetId = stripQuoteWrappers(parsed.datasetId);
        const dataset = (await fetchStorageByIdOrName(datasetId, async (safeId) => client.dataset(safeId).get()))
            ?.result;
        if (!dataset) {
            return respondUserError(storageNotFoundText('dataset', datasetId));
        }
        const linkContext = await getConsoleLinkContext(apifyToken, client);
        // The API also returns a raw `schema` (untyped in apify-client). It is 93–95% of the
        // response bytes on top store Actors and declares fields that may be absent from the
        // data, so drop it — get-dataset-schema infers a compact schema from real items (#882).
        // The URL signing key mints non-expiring links; the *PublicUrl fields expire, so they stay (apify/ai-team#330).
        const { schema, urlSigningSecretKey, ...metadata } = dataset as typeof dataset & { schema?: unknown };
        // Apify returns `fields` slash-separated AND with array indices expanded
        // (e.g. `latestComments/0/owner/username`). For a real Instagram-scraper
        // dataset this inflates ~78 schema fields into 528 paths (~85% bloat). Run the same
        // normalization `buildRunDataset` applies so this tool's `fields` matches the structured
        // `storages.datasets.default.fields` shape.
        const normalized = metadata.fields
            ? { ...metadata, fields: normalizeDatasetFields(metadata.fields) }
            : metadata;
        const fieldCount = Array.isArray(normalized.fields) ? normalized.fields.length : undefined;
        // `inflatedBytes` is undeclared on the apify-client `DatasetStats` type and absent from the GET
        // response today (only the dataset-list endpoint returns it), so read it defensively.
        const inflatedBytes = (dataset.stats as { inflatedBytes?: number } | undefined)?.inflatedBytes;
        const summary = `Dataset '${normalized.name ?? datasetId}' has ${normalized.itemCount ?? 0} items${fieldCount !== undefined ? `, ${fieldCount} fields` : ''}.`;
        const nextStep = resolveSiblingNextStep(
            HELPER_TOOLS.DATASET_GET_ITEMS,
            loadedToolNames,
            `Use ${HELPER_TOOLS.DATASET_GET_ITEMS} with datasetId=${datasetId} and limit (for example ${DEFAULT_DATASET_ITEMS_LIMIT}) to fetch items.${datasetSizeNextStepHint(inflatedBytes)}${fieldsProjectionHint(metadata.fields)}`,
        );
        return buildStorageResponse({
            structuredContent: normalized,
            summary,
            nextStep,
            apifyConsoleUrl: buildConsoleDatasetUrl(linkContext, dataset.id),
        });
    },
} as const);
