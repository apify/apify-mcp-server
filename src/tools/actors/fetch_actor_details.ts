import dedent from 'dedent';
import { z } from 'zod';

import { HELPER_TOOLS, MAX_INLINE_BYTES, RESOURCE_ID_OR_NAME_MAX_LENGTH } from '../../const.js';
import type {
    ConsoleLinkContext,
    DatasetItemsSchema,
    HelperTool,
    InternalToolArgs,
    ToolDescriptionContext,
    ToolEntry,
    ToolInputSchema,
} from '../../types.js';
import { ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import {
    type ActorDetailsResult,
    buildCardOptions,
    fetchActorDetails as fetchActorDetailsFromApi,
    resolveReadmeContent,
} from '../../utils/actor_details.js';
import { fixActorNameInput } from '../../utils/actor_name_normalization.js';
import { compileSchema } from '../../utils/ajv.js';
import { getConsoleLinkContext, VERBATIM_LINKS_NUDGE } from '../../utils/console_link.js';
import { respondOk, respondUserError, type ToolResponse } from '../../utils/mcp.js';
import { FREE_ACTOR_TEXT } from '../../utils/pricing_info.js';
import { getUserInfoCached } from '../../utils/userid_cache.js';
import { canRunActor, getOwnServerRemedy, hasMcpInterface } from '../actor_tool_naming.js';
import { actorDetailsOutputSchema } from '../structured_output_schemas.js';
import { MAX_DATASET_ITEMS_SCHEMA_BYTES, reduceToFieldNamesAndTypes } from './actor_definition.js';
import { EMPTY_ACTOR_NAME_MESSAGE } from './actor_tools_factory.js';
import type { ServerInterfaceSection } from './server_interface_details.js';
import { buildServerInterfaceDetails } from './server_interface_details.js';

/**
 * Shared schema for actor details output options.
 *
 * Behavior:
 * - If output is undefined or empty object: use defaults (all true except outputSchema and serverInterface)
 * - If any property is explicitly set: only include sections with explicit true values
 */
export const actorDetailsOutputOptionsSchema = z.object({
    description: z.boolean().optional().describe('Include Actor description text only.'),
    stats: z.boolean().optional().describe('Include usage statistics (users, runs, success rate).'),
    pricing: z.boolean().optional().describe('Include pricing model and costs.'),
    rating: z.boolean().optional().describe('Include user rating (out of 5 stars).'),
    metadata: z
        .boolean()
        .optional()
        .describe('Include developer, categories, last modified date, and deprecation status.'),
    inputSchema: z.boolean().optional().describe('Include required input parameters schema.'),
    readme: z
        .boolean()
        .optional()
        .describe('Include Actor README documentation (summary when available, full otherwise).'),
    outputSchema: z
        .boolean()
        .optional()
        .describe(
            `Include the JSON Schema the Actor declares for items of its default dataset. Over ${MAX_DATASET_ITEMS_SCHEMA_BYTES} bytes it is reduced to field names and types, and left out when those are over the limit too.`,
        ),
    serverInterface: z.union([z.boolean(), z.string()]).optional().describe(dedent`
            Server Actor HTTP API. true: every operation with its parameters and request body schema when they fit; otherwise an index with one entry per operation.
            "METHOD /path" (e.g. "GET /search"): that one operation in full.
            Each is limited to ${MAX_INLINE_BYTES} UTF-8 bytes.
        `),
});

export const actorDetailsOutputDefaults = {
    description: true,
    stats: true,
    pricing: true,
    rating: true,
    metadata: true,
    inputSchema: true,
    readme: true,
    outputSchema: false,
    serverInterface: false as boolean | string,
};

export type ResolvedOutputOptions = typeof actorDetailsOutputDefaults;

/**
 * Resolves `output` per {@link actorDetailsOutputOptionsSchema}'s documented defaulting behavior:
 * undefined/empty → defaults; otherwise undefined properties are treated as false.
 */
export function resolveOutputOptions(output?: z.infer<typeof actorDetailsOutputOptionsSchema>): ResolvedOutputOptions {
    const hasExplicitOptions = output && Object.values(output).some((v) => v !== undefined);

    if (!hasExplicitOptions) {
        return actorDetailsOutputDefaults;
    }

    return {
        description: output?.description === true,
        stats: output?.stats === true,
        pricing: output?.pricing === true,
        rating: output?.rating === true,
        metadata: output?.metadata === true,
        inputSchema: output?.inputSchema === true,
        readme: output?.readme === true,
        outputSchema: output?.outputSchema === true,
        serverInterface: output?.serverInterface ?? false,
    };
}

/**
 * Zod schema for fetch-actor-details arguments — used by the mode-independent
 * base tool. The `-widget` sibling has its own `actor`-only schema in
 * `src/tools/widgets/fetch_actor_details_widget.ts`.
 */
export const fetchActorDetailsToolArgsSchema = z.object({
    actor: z
        .string()
        .min(1)
        .max(RESOURCE_ID_OR_NAME_MAX_LENGTH)
        .describe(`Actor ID or full name in the format "username/name", e.g., "apify/rag-web-browser".`),
    output: actorDetailsOutputOptionsSchema
        .optional()
        .describe('Specify which information to include in the response to save tokens.'),
});

function buildDescription({ hasTool }: ToolDescriptionContext): string {
    const mcpToolList = hasTool(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST)
        ? `\nIt does not connect to an MCP server Actor; ${HELPER_TOOLS.ACTOR_MCP_TOOL_LIST} lists its MCP tools.`
        : '';
    return dedent`Get detailed information about an Actor by its ID or full name (format: "username/name", e.g., "apify/rag-web-browser").

Requires the exact ID or full name — do not construct a plausible-looking name and call this tool with it.${
        hasTool(HELPER_TOOLS.STORE_SEARCH)
            ? ` If you only have a description, a partial name, or a name you have not seen in this conversation, \
find it with ${HELPER_TOOLS.STORE_SEARCH} first.`
            : ''
    }

Use 'output' to control returned information:
- Default: all fields except outputSchema and serverInterface.${
        hasTool(HELPER_TOOLS.ACTOR_SERVER_REQUEST)
            ? ' Server Actors always get a one-line server interface summary unless serverInterface is true or a selector.'
            : ''
    }
- Selective: set only the fields you need to true, e.g. output: { inputSchema: true }
- Common patterns: inputSchema only, description + readme, serverInterface: true (every operation in full when they fit, an index of them otherwise) or "GET /search" (one operation in full) for Server Actors

The 'readme' field returns the summary when available, full README otherwise.
Use when querying Actor details, documentation, or input requirements.${mcpToolList}

EXAMPLES:
- What does apify/web-fetch do?
- What is the input schema for apify/web-scraper?
- What HTTP operations does this Server Actor expose?`;
}

/**
 * Build error response for when actor is not found. The recovery tool is named only when the
 * session was served it: a name the client never received in `tools/list` invites a call to a
 * tool that does not exist.
 * See apify/apify-mcp-server#1296.
 */
export function buildActorNotFoundResponse(actorName: string, loadedToolNames: readonly string[]): ToolResponse {
    const recovery = loadedToolNames.includes(HELPER_TOOLS.STORE_SEARCH)
        ? `\nSearch for the Actor by keyword with ${HELPER_TOOLS.STORE_SEARCH} rather than trying another spelling.`
        : '';
    return respondUserError(
        dedent`
            Actor information for '${actorName}' was not found.
            Please verify Actor ID or name format and ensure that the Actor exists.
        ` + recovery,
    );
}

/** Guidance appended when the Actor exists but `canRunActor` says this session can't run it. */
export function buildActorNotRunnableGuidance(
    actorId: string,
    loadedToolNames: readonly string[],
    loadedActorIds: ReadonlySet<string>,
): string {
    if (canRunActor(actorId, loadedToolNames, loadedActorIds)) return '';
    return dedent`
        This Actor is not exposed as a tool and cannot be run in this configuration. To use it,
        ${getOwnServerRemedy()}
    `;
}

/**
 * `nextStep` for an MCP server Actor whose own MCP tools the session does not serve. It names only tools the
 * session has and replaces the not-runnable guidance.
 */
function buildMcpServerNextStep(
    details: ActorDetailsResult,
    loadedToolNames: readonly string[],
    loadedActorIds: ReadonlySet<string>,
): string | undefined {
    const { actorInfo, webServerMcpPath } = details;
    if (loadedActorIds.has(actorInfo.id) || !hasMcpInterface(actorInfo, webServerMcpPath)) return undefined;
    const canList = loadedToolNames.includes(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST);
    const canCall = loadedToolNames.includes(HELPER_TOOLS.ACTOR_MCP_TOOL_CALL);
    const remedy = `To use them, ${getOwnServerRemedy()}`;
    if (canList && canCall) return `This Actor is an MCP server; ${HELPER_TOOLS.ACTOR_MCP_TOOL_LIST} lists its tools.`;
    if (canList) {
        return (
            `This Actor is an MCP server; ${HELPER_TOOLS.ACTOR_MCP_TOOL_LIST} lists its tools. ` +
            `They cannot be called in this configuration. ${remedy}`
        );
    }
    if (canCall) return `This Actor is an MCP server; ${HELPER_TOOLS.ACTOR_MCP_TOOL_CALL} calls its tools by name.`;
    return `This Actor is an MCP server. Its MCP tools cannot be listed or called in this configuration. ${remedy}`;
}

/**
 * The dataset schema an Actor declares, as `fetch-actor-details` returns it: in full up to
 * `MAX_DATASET_ITEMS_SCHEMA_BYTES`, above that reduced to field names and types, and not at all when the reduced
 * one is over the limit too. The schema is written by the Actor's creator, so without the limit one Actor can fill
 * the caller's context. `note` says why the schema is absent or reduced; the schema itself is not repeated in it.
 */
function resolveOutputSchema(declared: DatasetItemsSchema | undefined): {
    schema?: Record<string, unknown>;
    note?: string;
} {
    if (!declared) return { note: 'The Actor declares no schema for items of its default dataset.' };
    const declaredBytes = Buffer.byteLength(JSON.stringify(declared));
    if (declaredBytes <= MAX_DATASET_ITEMS_SCHEMA_BYTES) return { schema: declared };
    const tooLarge = `The JSON Schema the Actor declares for items of its default dataset has ${declaredBytes} bytes, over the ${MAX_DATASET_ITEMS_SCHEMA_BYTES}-byte limit.`;
    const properties = reduceToFieldNamesAndTypes(declared.properties);
    if (!properties) return { note: `${tooLarge} It was not returned.` };
    return {
        schema: { type: 'object', properties },
        note: `${tooLarge} Field names and types only, without descriptions and examples.`,
    };
}

/**
 * Build the structured response for actor details, plus the texts that carry what `structuredContent`
 * does not (notices and guidance). The data itself reaches text-only clients through the JSON mirror,
 * so it is not repeated as prose.
 */
export function buildActorDetailsTextResponse(options: {
    details: ActorDetailsResult;
    output: ResolvedOutputOptions;
    serverInterface?: ServerInterfaceSection;
    linkContext?: ConsoleLinkContext;
    nextStep?: string;
}): {
    texts: string[];
    structuredContent: Record<string, unknown>;
} {
    const { details, output, serverInterface, linkContext, nextStep } = options;

    const texts: string[] = [];

    const needsCard = output.description || output.stats || output.pricing || output.rating || output.metadata;
    const resolvedReadme = output.readme ? resolveReadmeContent(details) : undefined;

    // `pricing.model: 'FREE'` alone reads as an Actor that costs nothing to run.
    if (output.pricing && details.actorCardStructured.pricing?.model === 'FREE') {
        texts.push(`Pricing model FREE: the Actor adds no fee of its own. ${FREE_ACTOR_TEXT}`);
    }

    // `readme` alone does not say whether it is the full README.
    if (resolvedReadme !== undefined && resolvedReadme !== details.readme) {
        texts.push('The `readme` field is a summary of the Actor README, not the full text.');
    }

    // A schema that is absent or reduced does not say why, so the reason stays as text.
    const outputSchema = output.outputSchema ? resolveOutputSchema(details.outputSchema) : undefined;
    if (outputSchema?.note) texts.push(`# Output schema\n${outputSchema.note}`);

    // Besides the operations, the text says how to call them and why a section is cut or absent.
    if (serverInterface?.text) texts.push(serverInterface.text);

    // Console links come only from the Actor card; without it there is no URL to keep verbatim.
    if (linkContext && needsCard) {
        texts.push(VERBATIM_LINKS_NUDGE);
    }

    const structuredContent: Record<string, unknown> = {
        actorInfo: needsCard ? details.actorCardStructured : undefined,
        readme: resolvedReadme,
        inputSchema: output.inputSchema ? details.inputSchema : undefined,
        outputSchema: outputSchema && (outputSchema.schema ?? {}),
        serverInterface: serverInterface?.serverInterface,
        ...(nextStep && { nextStep }),
    };

    return { texts, structuredContent };
}

/**
 * Shared handler for the base fetch-actor-details tool.
 * Returns the same text + structured response in both modes.
 */
export async function buildFetchActorDetailsResult(toolArgs: InternalToolArgs): Promise<ToolResponse> {
    const { args, apifyToken, apifyClient, actorStore, loadedToolNames, loadedActorIds } = toolArgs;
    const parsed = fetchActorDetailsToolArgsSchema.parse(args);
    const actorName = fixActorNameInput(parsed.actor);
    if (!actorName) return respondUserError(EMPTY_ACTOR_NAME_MESSAGE);

    const resolvedOutput = resolveOutputOptions(parsed.output);
    // Skip the /users/me round-trip when pricing isn't rendered (e.g. inputSchema-only requests). The card then
    // has no pricing, so `userTier` is never read: defaulting to 'FREE' is safe and saves a request.
    const userPlanTier = resolvedOutput.pricing
        ? (await getUserInfoCached(apifyToken, apifyClient)).userPlanTier
        : 'FREE';
    // Console UI tokens hit the same cached users/me lookup; non-UI tokens short-circuit.
    const linkContext = await getConsoleLinkContext(apifyToken, apifyClient);
    const cardOptions = { ...buildCardOptions(resolvedOutput), userTier: userPlanTier, linkContext };
    const details = await fetchActorDetailsFromApi(apifyClient, actorName, { cardOptions, actorStore });
    if (!details) {
        return buildActorNotFoundResponse(actorName, loadedToolNames);
    }

    const serverInterface = buildServerInterfaceDetails({
        actor: details.actorInfo,
        actorFullName: `${details.actorInfo.username}/${details.actorInfo.name}`,
        schema: details.webServerSchema,
        serverInterface: resolvedOutput.serverInterface,
        loadedToolNames,
    });
    if ('error' in serverInterface) return respondUserError(serverInterface.error);

    const nextStep = buildMcpServerNextStep(details, loadedToolNames, loadedActorIds);

    // Some MCP clients only read text content, while others only read structured content. The JSON
    // mirror in content[0] serves the first; repeating the data as prose would double the response.
    const { texts, structuredContent } = buildActorDetailsTextResponse({
        details,
        output: resolvedOutput,
        serverInterface,
        linkContext,
        nextStep,
    });

    // Resolved Actor ID, not the raw `actor` input — that may itself be an ID.
    const runnableGuidance = nextStep
        ? ''
        : buildActorNotRunnableGuidance(details.actorInfo.id, loadedToolNames, loadedActorIds);
    if (runnableGuidance) texts.push(runnableGuidance);

    return respondOk([JSON.stringify(structuredContent), ...texts], { structuredContent });
}

/**
 * Default mode fetch-actor-details tool.
 * Returns full text response with output schema fetch.
 */
export const fetchActorDetails: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.ACTOR_GET_DETAILS,
    title: 'Fetch Actor details',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema: z.toJSONSchema(fetchActorDetailsToolArgsSchema) as ToolInputSchema,
    outputSchema: actorDetailsOutputSchema,
    ajvValidate: compileSchema(z.toJSONSchema(fetchActorDetailsToolArgsSchema)),
    annotations: {
        title: 'Fetch Actor details',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs) => buildFetchActorDetailsResult(toolArgs),
} as const satisfies HelperTool);
