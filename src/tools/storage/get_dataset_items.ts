import type { Dataset, DatasetClientListItemOptions } from 'apify-client';
import dedent from 'dedent';
import { z } from 'zod';

import type { ApifyClient } from '../../apify_client.js';
import { getApifyAPIPublicBaseUrl } from '../../apify_client.js';
import { APIFY_RUN_ID_LENGTH, HELPER_TOOLS, MAX_INLINE_BYTES, RESOURCE_ID_OR_NAME_MAX_LENGTH } from '../../const.js';
import { buildUrlOnOrigin } from '../../resources/api_resources.js';
import type { InternalToolArgs, ToolEntry } from '../../types.js';
import { TOOL_TYPE } from '../../types.js';
import { buildZodToolInput } from '../../utils/ajv.js';
import { buildConsoleDatasetUrl, getConsoleLinkContext } from '../../utils/console_link.js';
import { parseCommaSeparatedList } from '../../utils/generic.js';
import { logHttpError } from '../../utils/logging.js';
import { respondUserError } from '../../utils/mcp.js';
import { datasetItemsOutputSchema } from '../structured_output_schemas.js';
import {
    buildDatasetItemsSummaryNextStep,
    buildStorageResponse,
    fetchDatasetItemsUnderCap,
    fetchStorageByIdOrName,
    resolveStorageId,
    resolveStorageReference,
    storageIdArgDescription,
    storageNotFoundText,
} from './storage_helpers.js';

export const DEFAULT_DATASET_ITEMS_LIMIT = 20;

/**
 * Top-level prefixes of dotted `fields` to flatten. Apify's `flatten` recurses, so the first
 * segment suffices. A prefix also selected on its own stays whole: flattening it would remove it.
 */
export function extractDotPrefixes(fields: string[]): string[] {
    const prefixes = new Set<string>();
    for (const field of fields) {
        const dotIndex = field.indexOf('.');
        const prefix = field.slice(0, dotIndex);
        if (dotIndex > 0 && !fields.includes(prefix)) {
            prefixes.add(prefix);
        }
    }
    return [...prefixes];
}

/**
 * The input error for a page over the limit, with the dataset's item count and a link to the page. The link
 * is the dataset's `itemsPublicUrl`, which names the dataset by ID and opens without a token (signed under
 * restricted access); apify-client's `createItemsPublicUrl` would keep a `~name` and needs write access to
 * sign. Without it, when the read fails or the API leaves it out, the link is the items API URL.
 */
async function fetchOverLimitPageText(
    client: ApifyClient,
    safeId: string,
    datasetId: string,
    params: DatasetClientListItemOptions,
): Promise<string> {
    const datasetClient = client.dataset(safeId);
    let dataset: Partial<Pick<Dataset, 'itemsPublicUrl' | 'itemCount'>> | undefined;
    try {
        dataset = await datasetClient.get();
    } catch (err) {
        logHttpError(err, `Failed to read dataset ${safeId} for its public items URL; falling back to API URL`);
    }
    const url = new URL(
        dataset?.itemsPublicUrl ?? buildUrlOnOrigin(`${datasetClient.url}/items`, getApifyAPIPublicBaseUrl()),
    );
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || (Array.isArray(value) && value.length === 0)) continue;
        // apify-client serializes booleans as 0 or 1.
        url.searchParams.set(key, String(typeof value === 'boolean' ? Number(value) : value));
    }
    return (
        `This page of dataset '${datasetId}' is over the ${MAX_INLINE_BYTES}-byte response limit, so no items are returned.${dataset?.itemCount === undefined ? '' : ` The dataset has ${dataset.itemCount} items.`}\n` +
        'A lower `limit` argument, or selecting fewer fields with `fields` or `omit`, can reduce the page size.\n' +
        (dataset?.itemsPublicUrl
            ? `The user can download this page from this link, exactly as returned: ${url.href}`
            : `The user can download this page with an Apify API token from: ${url.href}`)
    );
}

const getDatasetItemsArgs = z.object({
    datasetId: z
        .string()
        .min(1)
        .max(RESOURCE_ID_OR_NAME_MAX_LENGTH)
        .optional()
        .describe(`${storageIdArgDescription('dataset')} Provide exactly one of datasetId or runId.`),
    runId: z
        .string()
        .min(1)
        .max(APIFY_RUN_ID_LENGTH)
        .optional()
        .describe("Actor run ID; reads the run's default dataset. Provide exactly one of runId or datasetId."),
    clean: z
        .boolean()
        .optional()
        .describe(
            'If true, returns only non-empty items and skips hidden fields (starting with #). Shortcut for skipHidden=true and skipEmpty=true.',
        ),
    offset: z.number().min(0).optional().describe('Number of items to skip at the start. Default is 0.'),
    limit: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe(`Maximum number of items to return. Default is ${DEFAULT_DATASET_ITEMS_LIMIT}.`),
    fields: z.string().optional().describe(dedent`
            Comma-separated list of fields to include in results.
            Fields in output are sorted as specified.
            Use dot notation for nested objects (e.g. "metadata.url"); the server auto-flattens parent prefixes and returns flat keys, unless the parent itself is listed (e.g. "metadata,metadata.url" returns metadata whole).
            A dotted path to a whole object or array, or to a field of every array element (e.g. "results.url"), returns nothing: select its top-level field (e.g. "results") to get all of it.
            Items that have none of the requested fields come back as {}, or are dropped when clean=true.
        `),
    omit: z.string().optional().describe('Comma-separated list of fields to exclude from results.'),
    desc: z.boolean().optional().describe('If true, results are returned in reverse order (newest to oldest).'),
    flatten: z.string().optional().describe(dedent`
            Comma-separated list of fields to flatten (e.g. flatten="metadata" turns {"metadata":{"url":"x"}} into {"metadata.url":"x"}).
            Normally derived automatically from dot-notation in \`fields\`; specify only as a diagnostic override.
        `),
});

const { inputSchema, ajvValidate } = buildZodToolInput(getDatasetItemsArgs);

/**
 * https://docs.apify.com/api/v2/dataset-items-get
 */
export const getDatasetItems: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.DATASET_GET_ITEMS,
    title: 'Get dataset items',
    description: dedent`
        Get items (rows) from a dataset — the output/results produced by an Actor run.
        Returns the rows themselves, not dataset metadata, counts, or a schema.
        When the user provides a datasetId and asks to retrieve results, output, data, or rows, call this tool directly.
        Takes a dataset ID or name, or a runId to read that run's default dataset.
        Default limit is ${DEFAULT_DATASET_ITEMS_LIMIT}. Use clean=true to skip empty items and hidden fields.
        A page over ${MAX_INLINE_BYTES} bytes is returned as an error with a link to download it, not as its items.

        USAGE:
        - Use when you need to read data from a dataset (all items or only selected fields).

        USAGE EXAMPLES:
        - user_input: Retrieve results from dataset abc123
        - user_input: Get only metadata.url and title from dataset username~my-dataset`,
    inputSchema,
    ajvValidate,
    outputSchema: datasetItemsOutputSchema,
    annotations: {
        title: 'Get dataset items',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args, apifyClient: client, apifyToken, loadedToolNames } = toolArgs;
        const parsed = getDatasetItemsArgs.parse(args);

        const fields = parseCommaSeparatedList(parsed.fields);
        const omit = parseCommaSeparatedList(parsed.omit);
        const flatten =
            parsed.flatten !== undefined ? parseCommaSeparatedList(parsed.flatten) : extractDotPrefixes(fields);

        const effectiveLimit = parsed.limit ?? DEFAULT_DATASET_ITEMS_LIMIT;
        const resolved = await resolveStorageReference(client, 'dataset', {
            storageId: parsed.datasetId,
            runId: parsed.runId,
        });
        if ('error' in resolved) return respondUserError(resolved.error);
        const { reference: datasetReference, id: datasetId } = resolved;
        const params = {
            clean: parsed.clean,
            offset: parsed.offset,
            limit: effectiveLimit,
            fields,
            omit,
            desc: parsed.desc,
            flatten,
        };
        const found = await fetchStorageByIdOrName(datasetReference, async (safeId) =>
            fetchDatasetItemsUnderCap(client, safeId, params),
        );
        if (!found) {
            return respondUserError(storageNotFoundText('dataset', datasetReference));
        }
        const { result: v, safeId } = found;
        if (v.isOverLimit) {
            return respondUserError(await fetchOverLimitPageText(client, safeId, datasetId, params));
        }

        const offset = parsed.offset ?? 0;
        const linkContext = await getConsoleLinkContext(apifyToken, client);
        const apifyConsoleUrl = linkContext
            ? buildConsoleDatasetUrl(
                  linkContext,
                  await resolveStorageId(safeId, async (id) => client.dataset(id).get()),
              )
            : undefined;
        const structuredContent = {
            datasetId,
            apifyConsoleUrl,
            items: v.items,
            itemCount: v.items.length,
            totalItemCount: v.total,
            offset,
            limit: effectiveLimit,
        };

        const { summary, nextStep } = buildDatasetItemsSummaryNextStep({
            datasetId,
            itemCount: v.items.length,
            totalItemCount: v.total,
            offset,
            limit: effectiveLimit,
            fields,
            hasOnlyEmptyItems: v.items.every((item) => Object.keys(item as object).length === 0),
            loadedToolNames,
        });
        return buildStorageResponse({ structuredContent, summary, nextStep, apifyConsoleUrl });
    },
} as const);
