import { z } from 'zod';

import { DOCS_SOURCES, HELPER_TOOLS } from '../../const.js';
import type { InternalToolArgs, ToolDescriptionContext, ToolEntry, ToolInputSchema } from '../../types.js';
import { ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import { compileSchema } from '../../utils/ajv.js';
import { searchDocsBySource } from '../../utils/apify_docs.js';
import { respondOk } from '../../utils/mcp.js';
import { searchApifyDocsToolOutputSchema } from '../structured_output_schemas.js';

/**
 * Algolia rejects a query of 512 bytes or more with a 400. A character is at most 3 bytes in
 * UTF-8, so this cap keeps any query under that limit.
 */
const QUERY_MAX_LENGTH = 150;

const PLATFORM_DOCS_PREFERENCE = `When results contain both platform documentation (\`docs.apify.com/platform\`) \
and Academy content (\`docs.apify.com/academy\`) on the same topic, prefer the platform documentation.`;

/**
 * Build docSource parameter description dynamically from DOCS_SOURCES
 */
function buildDocSourceDescription(): string {
    const options = DOCS_SOURCES.map((idx) => `• "${idx.id}" - ${idx.label}`).join('\n');
    return `Documentation source to search. Defaults to "apify".\n${options}`;
}

/**
 * Build tool description dynamically from DOCS_SOURCES
 */
function buildDescription({ hasTool }: ToolDescriptionContext): string {
    const sources = DOCS_SOURCES.map((idx) => `• docSource="${idx.id}" - ${idx.label}:\n  ${idx.description}`).join(
        '\n\n',
    );

    return `Search Apify and Crawlee documentation using full-text search.
Use this when the user asks how something on Apify or in Crawlee works or how to do it: building, deploying and publishing Actors, input schema, SDKs, CLI, REST API, storages, webhooks, schedules, integrations, account, billing and limits. The documentation is updated often, so search it before answering: an answer from recalled knowledge, with an offer to check the documentation afterwards, is often out of date.
Do not also search the Apify Store unless the user asks to find Actors.

You must explicitly select which documentation source to search using the docSource parameter:

${sources}

The results will include the URL of the documentation page (which may include an anchor),
and a limited piece of content that matches the search query.
${hasTool(HELPER_TOOLS.DOCS_FETCH) ? `\nFetch the full content of the document using the ${HELPER_TOOLS.DOCS_FETCH} tool by providing the URL.\n` : ''}
${PLATFORM_DOCS_PREFERENCE}`;
}

const searchApifyDocsToolArgsSchema = z.object({
    docSource: z
        .enum(DOCS_SOURCES.map((source) => source.id) as [string, ...string[]])
        .optional()
        .default('apify')
        .describe(buildDocSourceDescription()),
    query: z
        .string()
        .min(1)
        .max(QUERY_MAX_LENGTH)
        .describe(
            `Algolia full-text search query to find relevant documentation pages.
Use only keywords, do not use full sentences or questions.
For example, "standby actor" will return documentation pages that contain the words "standby" and "actor".`,
        ),
    limit: z
        .number()
        .min(1)
        .max(20) // Algolia does not return more than 20 results anyway
        .optional()
        .default(5).describe(`Maximum number of search results to return. Defaults to 5. Maximum is 20.
You can increase this limit if you need more results, but keep in mind that the search results are limited to the most relevant pages.`),
    offset: z.number().optional().default(0).describe(`Offset for the search results. Defaults to 0.
Use this to paginate through the search results. For example, if you want to get the next 5 results, set the offset to 5 and limit to 5.`),
});

const searchApifyDocsToolInputSchema = z.toJSONSchema(searchApifyDocsToolArgsSchema) as ToolInputSchema;

export const searchApifyDocs: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.DOCS_SEARCH,
    title: 'Search Apify docs',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema: searchApifyDocsToolInputSchema,
    outputSchema: searchApifyDocsToolOutputSchema,
    ajvValidate: compileSchema(searchApifyDocsToolInputSchema),
    annotations: {
        title: 'Search Apify docs',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args } = toolArgs;

        const parsed = searchApifyDocsToolArgsSchema.parse(args);

        const query = parsed.query.trim();
        const resultsRaw = await searchDocsBySource(parsed.docSource, query);

        const results = resultsRaw.slice(parsed.offset, parsed.offset + parsed.limit);

        if (results.length === 0) {
            const instructions = `No results found for the query "${query}" in the "${parsed.docSource}" documentation source.
Please try a different query with different keywords, or adjust the limit and offset parameters.
You can also try using more specific or alternative keywords related to your search topic.`;
            const structuredContent = {
                results: [],
                query,
                count: 0,
                instructions,
            };
            return respondOk([JSON.stringify(structuredContent), instructions], { structuredContent });
        }

        const instructions = `You can use the Apify docs fetch tool to retrieve the full content of a document by its URL. ${PLATFORM_DOCS_PREFERENCE}`;
        const textResult = `Search results for "${query}" in ${parsed.docSource}:

${results
    .map((result) => {
        let line = `- Document URL: ${result.url}`;
        if (result.content) {
            line += `\n  Content: ${result.content}`;
        }
        return line;
    })
    .join('\n\n')}`;

        const structuredContent = {
            results: results.map((result) => ({
                url: result.url,
                ...(result.content ? { content: result.content } : {}),
            })),
            query,
            count: results.length,
            instructions,
        };
        // We put the instructions at the end so that they are more likely to be acknowledged by the LLM
        return respondOk([JSON.stringify(structuredContent), textResult, instructions], { structuredContent });
    },
} as const);
