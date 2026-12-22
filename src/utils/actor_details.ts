import type { ActorClient, ActorDefinition, Build } from 'apify-client';

import type { ApifyClient } from '../apify_client.js';
import { CODE_RUNTIME_ACTOR_NAME } from '../const.js';
import { getActorMCPServerPath } from '../mcp/actors.js';
import { buildActorInputSchema, omitHiddenProperties } from '../tools/actor_input_schema.js';
import { resolveActorInterfaces } from '../tools/actor_tool_naming.js';
import {
    getDeclaredDatasetItemsSchema,
    hasWebServerSchemaOperations,
    resolveServerInterfaceDefinition,
} from '../tools/actors/actor_definition.js';
import type {
    Actor,
    ActorCardOptions,
    ActorDefinitionPruned,
    ActorInputSchema,
    ActorInterfaces,
    ActorStore,
    ActorStoreList,
    DatasetItemsSchema,
    StructuredActorCard,
} from '../types.js';
import { formatActorForWidget, formatActorToActorCard, formatActorToStructuredCard } from './actor_card.js';
import { searchActorsByKeywords } from './actor_search.js';
import { getApifyErrorType } from './apify_errors.js';
import { isValidResourceId } from './apify_resource_id.js';
import { getHttpStatusCode, logHttpError } from './logging.js';
import type { PricingTier } from './pricing_info.js';

const ACTOR_DETAILS_PICTURE_SEARCH_LIMIT = 5;

/** Shown instead of the input schema, output schema and README of an Actor without a default build. */
export const NO_DEFAULT_BUILD_TEXT =
    'The Actor has no default build, so its input schema, output schema and README are not available.';

/**
 * Resolve README content with fallback: prefer readmeSummary, fall back to full readme.
 *
 * apify/code-runtime is hardcoded to always get its full README (see CODE_RUNTIME_ACTOR_NAME) —
 * its README documents an exact API contract (method names/shapes) that the auto-generated
 * summary can omit, and there's no per-call way to request the raw text otherwise.
 */
export function resolveActorReadme(details: {
    actorInfo: { username: string; name: string };
    readmeSummary?: string;
    readme?: string;
}): string | undefined {
    const actorName = `${details.actorInfo.username}/${details.actorInfo.name}`;
    if (actorName === CODE_RUNTIME_ACTOR_NAME) return details.readme;
    if (details.readmeSummary?.trim()) return details.readmeSummary;
    return details.readme;
}

// Keep the type here since it is a self-contained module
export type ActorDetailsResult = {
    actorInfo: Actor;
    actorCard: string;
    actorCardStructured: StructuredActorCard;
    inputSchema?: ActorInputSchema;
    /** JSON Schema the Actor declares for items of its default dataset, in full; absent when it declares none. */
    outputSchema?: DatasetItemsSchema;
    readme?: string;
    readmeSummary?: string;
    /** API schema of the build standby serves (`resolveServerInterfaceDefinition`); absent when unresolved. */
    webServerSchema?: unknown;
    /** MCP path of the same build; absent when the Actor declares none or the build is unresolved. */
    webServerMcpPath?: string;
    /** Absent without a default build, or when the Standby build is unresolved and its interfaces are unknown. */
    interfaces?: ActorInterfaces;
};

type FetchActorDetailsOptions = {
    cardOptions?: ActorCardOptions;
    actorStore?: ActorStore;
    shouldRequireServerInterface?: boolean;
};

/** The memory fields of a build's `actorDefinition`; apify-client's type omits `defaultMemoryMbytes`. */
type ActorDefinitionMemory = Pick<ActorDefinition, 'minMemoryMbytes' | 'maxMemoryMbytes'> & {
    /** A number, or an expression the platform evaluates against the run input. */
    defaultMemoryMbytes?: number | string;
};

/**
 * The memory the platform gives a run started without one: the build's `defaultMemoryMbytes` over the Actor's
 * default run memory, kept within the build's minimum and maximum. Undefined when the build sets an expression,
 * because the memory then depends on the input.
 */
export function getDefaultRunMemoryMbytes(actor: Actor, actorDefinition: ActorDefinitionMemory): number | undefined {
    const { defaultMemoryMbytes, minMemoryMbytes, maxMemoryMbytes } = actorDefinition;
    if (typeof defaultMemoryMbytes === 'string') return undefined;
    const memoryMbytes = defaultMemoryMbytes ?? actor.defaultRunOptions.memoryMbytes;
    if (minMemoryMbytes && memoryMbytes < minMemoryMbytes) return minMemoryMbytes;
    if (maxMemoryMbytes && memoryMbytes > maxMemoryMbytes) return maxMemoryMbytes;
    return memoryMbytes;
}

/** Returns `undefined` when the Actor exists but has no default build. */
async function getDefaultBuild(actor: ActorClient): Promise<Build | undefined> {
    try {
        return await (await actor.defaultBuild()).get();
    } catch (error) {
        const statusCode = getHttpStatusCode(error);
        if (statusCode === 404) return undefined;
        if (statusCode === 403 && getApifyErrorType(error) === 'unknown-build-tag') return undefined;
        throw error;
    }
}

export async function fetchActorDetails(
    apifyClient: ApifyClient,
    actorName: string,
    { cardOptions, actorStore, shouldRequireServerInterface = true }: FetchActorDetailsOptions = {},
): Promise<ActorDetailsResult | null> {
    try {
        // Use only the actor name part (after '/') for better keyword search relevance —
        // "apify/instagram-scraper" returns unrelated results, while "instagram-scraper" finds the correct actor.
        const actorSlug = actorName.split('/').pop() || actorName;
        const actor = apifyClient.actor(actorName);
        const [actorInfo, buildInfo, storeActors]: [Actor | undefined, Build | undefined, ActorStoreList[]] =
            await Promise.all([
                actor.get(),
                getDefaultBuild(actor),
                // Only needed when the host cannot proxy picture URLs.
                actorStore?.getProxiedPictureUrl
                    ? []
                    : searchActorsByKeywords({
                          search: actorSlug,
                          apifyClient,
                          limit: ACTOR_DETAILS_PICTURE_SEARCH_LIMIT,
                      }).catch(() => []),
            ]);
        if (!actorInfo) return null;
        const actorDefinition = buildInfo?.actorDefinition;
        const serverDefinition = await resolveServerInterfaceDefinition(actorInfo, buildInfo, apifyClient).catch(
            (error: unknown) => {
                if (shouldRequireServerInterface) throw error;
                logHttpError(error, 'Failed to read the Standby build, serving Actor details without it', {
                    actorFullName: `${actorInfo.username}/${actorInfo.name}`,
                });
                return undefined;
            },
        );

        const storeActor = storeActors?.find((item) => item.id === actorInfo.id);
        const pictureUrl =
            actorStore?.getProxiedPictureUrl && actorInfo.pictureUrl
                ? actorStore.getProxiedPictureUrl(actorInfo.pictureUrl)
                : storeActor?.pictureUrl;
        const actorInfoWithPicture = { ...actorInfo, pictureUrl: pictureUrl || actorInfo.pictureUrl } as Actor & {
            pictureUrl?: string;
        };

        // What `call-actor` is served for this Actor.
        const inputSchema =
            actorDefinition &&
            omitHiddenProperties(buildActorInputSchema(actorDefinition.input as ActorInputSchema | undefined));
        const webServerMcpPath = serverDefinition ? getActorMCPServerPath(serverDefinition) : null;
        const defaultRunMemoryMbytes = actorDefinition && getDefaultRunMemoryMbytes(actorInfo, actorDefinition);
        const actorCard = formatActorToActorCard(actorInfoWithPicture, cardOptions, defaultRunMemoryMbytes);
        const actorCardStructured = formatActorToStructuredCard(
            actorInfoWithPicture,
            cardOptions,
            defaultRunMemoryMbytes,
        );
        return {
            actorInfo: actorInfoWithPicture,
            actorCard,
            actorCardStructured,
            inputSchema,
            outputSchema: actorDefinition && getDeclaredDatasetItemsSchema(actorDefinition),
            readme: actorDefinition && (actorDefinition.readme || 'No README provided.'),
            readmeSummary: actorInfo.readmeSummary,
            webServerSchema: serverDefinition?.webServerSchema,
            webServerMcpPath: webServerMcpPath ?? undefined,
            // From the input the build declares: `inputSchema` above lacks hidden fields, which still make a run input.
            interfaces:
                actorDefinition && serverDefinition
                    ? resolveActorInterfaces({
                          actor: actorInfo,
                          definition: {
                              input: actorDefinition.input as ActorDefinitionPruned['input'],
                              hasWebServerSchema: hasWebServerSchemaOperations(serverDefinition.webServerSchema),
                          },
                          webServerMcpPath,
                      })
                    : undefined,
        };
    } catch (error) {
        // 404/400: the Actor does not exist. 401, 403 and 5xx propagate.
        const statusCode = getHttpStatusCode(error);
        if (statusCode === 404 || statusCode === 400) {
            logHttpError(error, 'Failed to fetch Actor details', isValidResourceId(actorName) ? { actorName } : {});
            return null;
        }
        throw error;
    }
}

/**
 * Build the widget actor-details payload for the apps variant.
 * Returns the Actor URL and the structured `actorDetails` object.
 */
export function buildActorDetailsForWidget(details: ActorDetailsResult, userTier: PricingTier) {
    const actorUrl = `https://apify.com/${details.actorInfo.username}/${details.actorInfo.name}`;
    const readme = details.readme ?? resolveActorReadme(details) ?? NO_DEFAULT_BUILD_TEXT;
    const formattedReadme = readme.replace(/^# /, `# [README](${actorUrl}/readme): `);
    return {
        actorUrl,
        actorDetails: {
            actorInfo: formatActorForWidget(details.actorInfo, userTier),
            actorCard: details.actorCard,
            readme: formattedReadme,
            inputSchema: details.inputSchema,
        },
    };
}

/**
 * Build card options from resolved output flags.
 * Maps boolean output flags to card rendering options (explicit true required).
 * Caller adds `userTier` if needed — this helper stays focused on flags.
 */
export function buildCardOptions(output: {
    description: boolean;
    stats: boolean;
    pricing: boolean;
    rating: boolean;
    metadata: boolean;
}): ActorCardOptions {
    return {
        includeDescription: output.description,
        includeStats: output.stats,
        includePricing: output.pricing,
        includeRating: output.rating,
        includeMetadata: output.metadata,
    };
}
