import dedent from 'dedent';
import { z } from 'zod';

import { HELPER_TOOLS } from '../../const.js';
import type { InternalToolArgs, ToolDescriptionContext, ToolEntry } from '../../types.js';
import { ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import { buildZodToolInput } from '../../utils/ajv.js';
import { respondOk } from '../../utils/mcp.js';
import { apifyApiSearchOutputSchema } from '../structured_output_schemas.js';
import { fetchApiOperationIndex, searchApiOperations } from './apify_api_spec.js';

/**
 * Keyword queries are a few words, and this still fits a long phrase. The search scans every operation for each word,
 * so searching only this much of a longer query bounds one call's time.
 */
const QUERY_MAX_LENGTH = 300;

const apifyApiSearchArgs = z.object({
    query: z
        .string()
        .min(1)
        .describe('Keywords for what the operation does, for example "list webhooks" or "update dataset".'),
    limit: z
        .number()
        .int()
        .min(1)
        .max(20)
        .describe('Maximum number of operations to return. Default is 10. Maximum is 20.')
        .default(10),
});

function buildDescription({ hasTool }: ToolDescriptionContext): string {
    const callTools = [
        hasTool(HELPER_TOOLS.API_READ) && `${HELPER_TOOLS.API_READ} for a GET`,
        hasTool(HELPER_TOOLS.API_WRITE) && `${HELPER_TOOLS.API_WRITE} for a POST, PUT, PATCH, or DELETE`,
    ].filter(Boolean);
    const nextSteps = [
        hasTool(HELPER_TOOLS.API_DETAILS) &&
            `get its parameters with ${HELPER_TOOLS.API_DETAILS} by its method and path`,
        callTools.length > 0 && `call it with ${callTools.join(' or ')}`,
    ].filter(Boolean);
    const nextStepsSentence = nextSteps.length > 0 ? `\nAfter finding an operation, ${nextSteps.join(', then ')}.` : '';
    return dedent`
        Search the Apify API reference for operations by keywords. Returns each operation's method, path
        template, summary, and link to the API reference.${nextStepsSentence}
        To call an operation, fill its path template with real values: /v2/datasets/{datasetId}/items
        becomes /v2/datasets/abc/items. A name is written username~name, or ~name for one you own, as in
        /v2/actors/~my-actor.
        Prefer a dedicated Apify tool when one does what the user asks.

        USAGE:
        - Use when no dedicated tool does what the user asks and the Apify API might.

        USAGE EXAMPLES:
        - user_input: Did my webhooks deliver their last calls?
        - user_input: What is my monthly spending limit?
    `;
}

const { inputSchema, ajvValidate } = buildZodToolInput(apifyApiSearchArgs);

/**
 * Searches the operations of the published Apify API spec, https://docs.apify.com/api/v2.
 */
export const apifyApiSearch: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.API_SEARCH,
    title: 'Search Apify API',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema,
    ajvValidate,
    outputSchema: apifyApiSearchOutputSchema,
    annotations: {
        title: 'Search Apify API',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const parsed = apifyApiSearchArgs.parse(toolArgs.args);
        const isCut = parsed.query.length > QUERY_MAX_LENGTH;
        // Cut at a whole character: the query is repeated in the summary.
        const query = isCut ? parsed.query.slice(0, QUERY_MAX_LENGTH).replace(/[\uD800-\uDBFF]$/, '') : parsed.query;
        const cutNote = isCut ? ` Searched only the first ${QUERY_MAX_LENGTH} characters of the query.` : '';
        const index = await fetchApiOperationIndex();
        const operations = searchApiOperations(index, query, parsed.limit).map((operation) => ({
            method: operation.method,
            path: operation.path,
            summary: operation.summary,
            docsUrl: operation.docsUrl,
        }));
        const result = { operations };
        const summary =
            operations.length > 0
                ? `Found ${operations.length} API operations for "${query}".${cutNote}`
                : `No API operation matches "${query}".${cutNote} Try other keywords.`;
        return respondOk([JSON.stringify(result), summary], { structuredContent: result });
    },
} as const);
