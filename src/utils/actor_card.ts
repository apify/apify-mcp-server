import { truncate } from '@apify/utilities';

import {
    APIFY_STORE_URL,
    MAX_EXTRA_FIELD_VALUE_LENGTH,
    MAX_INPUT_FIELDS_IN_ACTOR_CARD,
    OFFICIAL_APIFY_USERNAMES,
} from '../const.js';
import type { Actor, ActorCardOptions, ActorStoreInputSchema, ActorStoreList, StructuredActorCard } from '../types.js';
import { buildConsoleActorUrl } from './console_link.js';
import {
    getActorStartCostUsd,
    getCurrentPricingInfo,
    type PricingInfo,
    pricingInfoToSimplifiedString,
    pricingInfoToSimplifiedStructured,
    pricingInfoToString,
    pricingInfoToStructured,
    type PricingTier,
    type StructuredPricingInfo,
} from './pricing_info.js';

function getInputSchema(actor: Actor | ActorStoreList): ActorStoreInputSchema | undefined {
    return 'inputSchema' in actor ? actor.inputSchema : undefined;
}

/** Caps an Actor input schema at {@link MAX_INPUT_FIELDS_IN_ACTOR_CARD} fields — single truncation point for both the text and structured Actor cards. */
function truncateInputSchema(inputSchema: ActorStoreInputSchema): ActorStoreInputSchema {
    const entries = Object.entries(inputSchema.properties);
    if (entries.length <= MAX_INPUT_FIELDS_IN_ACTOR_CARD) return inputSchema;

    const requiredNames = new Set(inputSchema.required);
    const shownEntries = [
        ...entries.filter(([name]) => requiredNames.has(name)),
        ...entries.filter(([name]) => !requiredNames.has(name)),
    ].slice(0, MAX_INPUT_FIELDS_IN_ACTOR_CARD);
    const shownPropertyNames = new Set(shownEntries.map(([name]) => name));

    return {
        ...inputSchema,
        properties: Object.fromEntries(shownEntries) as ActorStoreInputSchema['properties'],
        required: inputSchema.required?.filter((name) => shownPropertyNames.has(name)),
    };
}

function inputFieldsToString(inputSchema: ActorStoreInputSchema): string | null {
    const truncated = truncateInputSchema(inputSchema);
    const entries = Object.entries(truncated.properties);
    if (entries.length === 0) return null;

    const requiredSet = new Set(truncated.required ?? []);
    const fields = entries
        .map(
            ([name, prop]) =>
                `${name}${requiredSet.has(name) ? '' : '?'}: ${Array.isArray(prop.type) ? prop.type.join('|') : prop.type}`,
        )
        .join(', ');
    const overflow = Object.keys(inputSchema.properties).length - entries.length;
    const suffix = overflow > 0 ? ` ... (+${overflow} more)` : '';

    return `- **Input fields:** ${fields}${suffix}`;
}

function formatCategories(categories?: string[]): string[] {
    if (!categories) return [];

    return categories.map((category) => {
        const formatted = category
            .toLowerCase()
            .split('_')
            .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
            .join(' ');
        // Special case for MCP server, AI, and SEO tools
        return formatted.replace('Mcp Server', 'MCP Server').replace('Ai', 'AI').replace('Seo', 'SEO');
    });
}

/**
 * Resolves pricing info from either ActorStoreList (has currentPricingInfo)
 * or Actor (has pricingInfos array).
 */
function getActorPricingInfo(actor: Actor | ActorStoreList): PricingInfo | null {
    if ('currentPricingInfo' in actor) {
        return actor.currentPricingInfo;
    }
    return getCurrentPricingInfo(actor.pricingInfos || [], new Date());
}

export const DEFAULT_CARD_OPTIONS: ActorCardOptions = {
    includeDescription: true,
    includeStats: true,
    includePricing: true,
    includeRating: true,
    includeMetadata: true,
};

/**
 * Private intermediate representation holding all extracted actor data.
 * Preserves raw PricingInfo so both markdown (pricingInfoToString) and
 * structured (pricingInfoToStructured) conversions produce correct output.
 */
type ExtractedActorData = {
    actorFullName: string;
    actorUrl: string;
    title?: string;
    pictureUrl?: string;
    description: string;
    pricingInfo: PricingInfo | null;
    /** Only when the caller resolved the run memory from the Actor and its build; Store listings have neither. */
    defaultMemory?: {
        memoryMbytes: number;
        actorStartCostUsd?: number;
    };
    stats?: {
        totalUsers: number;
        monthlyUsers: number;
    };
    rating?: {
        average: number;
        count: number;
    };
    developer: {
        username: string;
        isOfficialApify: boolean;
        url: string;
    };
    categories: string[];
    modifiedAt?: string;
    isDeprecated?: boolean;
};

/**
 * Extracts all actor data into a normalized intermediate form.
 * Both formatActorToActorCard and formatActorToStructuredCard consume this.
 */
function extractActorData(
    actor: Actor | ActorStoreList,
    options: ActorCardOptions,
    defaultRunMemoryMbytes?: number,
): ExtractedActorData {
    const actorFullName = `${actor.username}/${actor.name}`;
    const actorUrl = buildConsoleActorUrl(options.linkContext, actor.id) ?? `${APIFY_STORE_URL}/${actorFullName}`;

    const data: ExtractedActorData = {
        actorFullName,
        actorUrl,
        title: actor.title,
        pictureUrl: actor.pictureUrl || undefined,
        description: options.includeDescription ? actor.description || 'No description provided.' : '',
        pricingInfo: options.includePricing ? getActorPricingInfo(actor) : null,
        developer: { username: '', isOfficialApify: false, url: '' },
        categories: [],
    };

    if (options.includePricing && defaultRunMemoryMbytes) {
        data.defaultMemory = {
            memoryMbytes: defaultRunMemoryMbytes,
            actorStartCostUsd: getActorStartCostUsd(
                data.pricingInfo,
                defaultRunMemoryMbytes,
                options.userTier ?? 'FREE',
            ),
        };
    }

    if (options.includeStats && 'stats' in actor) {
        const { stats } = actor;

        if (stats.totalUsers !== undefined && stats.totalUsers30Days !== undefined) {
            data.stats = {
                totalUsers: stats.totalUsers,
                monthlyUsers: stats.totalUsers30Days,
            };
        }
    }

    // Extract rating — only actorReviewRating is required (count is optional)
    if (options.includeRating) {
        const actorReviewRating =
            ('actorReviewRating' in actor && actor.actorReviewRating) ||
            ('stats' in actor && actor.stats && 'actorReviewRating' in actor.stats && actor.stats.actorReviewRating);
        if (actorReviewRating) {
            const actorReviewCount =
                ('actorReviewCount' in actor && actor.actorReviewCount) ||
                ('stats' in actor && actor.stats && 'actorReviewCount' in actor.stats && actor.stats.actorReviewCount);
            data.rating = {
                average: Number(Number(actorReviewRating).toFixed(2)),
                count: actorReviewCount ? Number(actorReviewCount) : 0,
            };
        }
    }

    // Extract metadata
    if (options.includeMetadata) {
        data.developer = {
            username: actor.username,
            isOfficialApify: OFFICIAL_APIFY_USERNAMES.has(actor.username),
            url: `${APIFY_STORE_URL}/${actor.username}`,
        };
        data.categories = formatCategories('categories' in actor ? actor.categories : undefined);
        if ('modifiedAt' in actor && actor.modifiedAt) {
            data.modifiedAt = actor.modifiedAt.toISOString();
        }
        data.isDeprecated = ('isDeprecated' in actor && actor.isDeprecated) || false;
    }

    return data;
}

const getExtraFields = (actor: Actor | ActorStoreList) => ('extraFields' in actor ? actor.extraFields : undefined);

// `agentHint` → `Agent hint`
const formatFieldLabel = (key: string) => {
    const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
};

const stringifyFieldValue = (value: unknown) => {
    if (typeof value === 'string') return value;
    if (Array.isArray(value) && value.every((entry) => typeof entry !== 'object')) return value.join(', ');
    return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

// One capped line: a newline in Store text would let it open its own markdown section in the card.
const formatFieldValue = (value: unknown) =>
    truncate(stringifyFieldValue(value).replace(/\s+/g, ' ').trim(), MAX_EXTRA_FIELD_VALUE_LENGTH, '…');

function formatDefaultMemoryLine({
    memoryMbytes,
    actorStartCostUsd,
}: NonNullable<ExtractedActorData['defaultMemory']>): string {
    const line = `- **Default memory:** ${memoryMbytes} MB.`;
    if (actorStartCostUsd === undefined) return line;
    return `${line} Starting a run at this memory costs $${actorStartCostUsd}.`;
}

/**
 * Formats Actor details into a markdown Actor card.
 * Used for Actor search text and the Actor details widget.
 * `defaultRunMemoryMbytes` comes from `getDefaultRunMemoryMbytes`; without it the card shows no run memory.
 */
export function formatActorToActorCard(
    actor: Actor | ActorStoreList,
    options: ActorCardOptions = DEFAULT_CARD_OPTIONS,
    defaultRunMemoryMbytes?: number,
): string {
    const data = extractActorData(actor, options, defaultRunMemoryMbytes);
    const userTier = options.userTier ?? 'FREE';
    // A known field in a shape the card does not know comes as an extra field; it replaces the card's fallback line.
    const extraFields = getExtraFields(actor) ?? {};

    const markdownLines = [
        `## [${data.title}](${data.actorUrl}) (\`${data.actorFullName}\`)`,
        `- **URL:** ${data.actorUrl}`,
    ];

    if (options.includeDescription && !('description' in extraFields)) {
        markdownLines.push(`- **Description:** ${data.description}`);
    }

    if (options.includePricing) {
        const pricingString = options.simplifyPricingForUserTier
            ? pricingInfoToSimplifiedString(data.pricingInfo, userTier)
            : pricingInfoToString(data.pricingInfo);
        // Console has no /pricing sub-page — link to the Actor detail page instead.
        const pricingUrl = options.linkContext ? data.actorUrl : `${data.actorUrl}/pricing`;
        markdownLines.push(`- **[Pricing](${pricingUrl}):** ${pricingString}`);
        if (data.defaultMemory) markdownLines.push(formatDefaultMemoryLine(data.defaultMemory));
    }

    if (data.stats) {
        markdownLines.push(
            `- **Stats:** ${data.stats.totalUsers.toLocaleString()} total users, ${data.stats.monthlyUsers.toLocaleString()} monthly users`,
        );
    }

    if (data.rating) {
        markdownLines.push(`- **Rating:** ${data.rating.average.toFixed(2)} out of 5`);
    }

    if (options.includeMetadata) {
        markdownLines.push(
            `- **Developed by:** [${data.developer.username}](${data.developer.url}) ${data.developer.isOfficialApify ? '(Apify)' : '(community)'}`,
        );
        if (!('categories' in extraFields)) {
            markdownLines.push(
                `- **Categories:** ${data.categories.length ? data.categories.join(', ') : 'Uncategorized'}`,
            );
        }
        if (data.modifiedAt) {
            markdownLines.push(`- **Last modified:** ${data.modifiedAt}`);
        }
        if (data.isDeprecated) {
            markdownLines.push('\n>This Actor is deprecated and may not be maintained anymore.');
        }
    }
    for (const [key, value] of Object.entries(extraFields)) {
        markdownLines.push(`- **${formatFieldLabel(key)}:** ${formatFieldValue(value)}`);
    }
    const inputSchema = getInputSchema(actor);
    if (inputSchema) {
        const line = inputFieldsToString(inputSchema);
        if (line) markdownLines.push(line);
    }
    return markdownLines.join('\n');
}

/**
 * Extracts structured Actor data for programmatic use.
 * Used in both default (text-only) and OpenAI (widget) modes as the structured content in MCP responses.
 */
export function formatActorToStructuredCard(
    actor: Actor | ActorStoreList,
    options: ActorCardOptions = DEFAULT_CARD_OPTIONS,
    defaultRunMemoryMbytes?: number,
): StructuredActorCard {
    const data = extractActorData(actor, options, defaultRunMemoryMbytes);
    const userTier = options.userTier ?? 'FREE';

    // Excluded pricing has no pricing info, which the converters would report as a free Actor.
    let pricing: StructuredActorCard['pricing'];
    if (options.includePricing) {
        pricing = options.simplifyPricingForUserTier
            ? pricingInfoToSimplifiedStructured(data.pricingInfo, userTier)
            : pricingInfoToStructured(data.pricingInfo, userTier);
    }
    const inputSchema = getInputSchema(actor);
    const inputFieldsTotalCount = inputSchema ? Object.keys(inputSchema.properties).length : 0;
    const isInputFieldsTruncated = inputFieldsTotalCount > MAX_INPUT_FIELDS_IN_ACTOR_CARD;
    const extraFields = getExtraFields(actor);

    return {
        title: data.title,
        url: data.actorUrl,
        id: actor.id,
        fullName: data.actorFullName,
        pictureUrl: data.pictureUrl,
        ...(options.includeMetadata && { developer: data.developer }),
        // The fallback text would contradict a description that came in a shape the card does not know.
        ...(options.includeDescription && {
            description: extraFields && 'description' in extraFields ? '' : data.description,
        }),
        ...(options.includeMetadata && { categories: data.categories }),
        ...(options.includePricing && { pricing }),
        ...(data.defaultMemory && {
            defaultMemoryMbytes: data.defaultMemory.memoryMbytes,
            actorStartCostAtDefaultMemoryUsd: data.defaultMemory.actorStartCostUsd,
        }),
        stats: data.stats,
        rating: data.rating,
        ...(options.includeMetadata && { modifiedAt: data.modifiedAt }),
        ...(options.includeMetadata && { isDeprecated: data.isDeprecated }),
        inputFields: inputSchema ? truncateInputSchema(inputSchema) : undefined,
        ...(isInputFieldsTruncated && {
            inputFieldsTruncated: true,
            inputFieldsTotalCount,
        }),
        ...(extraFields && { extraFields }),
    };
}

/**
 * Shared widget actor format type used by both search and details endpoints.
 */
export type WidgetActor = {
    id: string;
    name: string;
    username: string;
    url: string;
    fullName: string;
    title: string;
    description: string;
    pictureUrl: string;
    stats: {
        totalUsers: number;
        actorReviewRating: number;
        actorReviewCount: number;
    };
    currentPricingInfo: StructuredPricingInfo;
};

/**
 * Formats Actor for widget UI components.
 * Used only in OpenAI (widget) mode — search results and Actor details widgets.
 *
 * Always uses simplified tier-aware pricing so the widget's top-level
 * `pricePerUnit` / `events[0].priceUsd` (which is what the widget UI renders)
 * matches the tier-filtered prices shown in the LLM text and structured output.
 */
export function formatActorForWidget(actor: Actor | ActorStoreList, userTier: PricingTier): WidgetActor {
    const fullName = `${actor.username}/${actor.name}`;
    const extraFields = getExtraFields(actor);
    return {
        id: actor.id,
        name: actor.name,
        username: actor.username,
        fullName,
        title: actor.title || actor.name,
        // Same as the structured card: no fallback text next to a description in an unknown shape.
        description: extraFields && 'description' in extraFields ? '' : actor.description || 'No description available',
        pictureUrl: actor.pictureUrl || '',
        stats: {
            actorReviewRating:
                ('actorReviewRating' in actor && actor.actorReviewRating) || actor.stats?.actorReviewRating || 0,
            actorReviewCount:
                ('actorReviewCount' in actor && actor.actorReviewCount) || actor.stats?.actorReviewCount || 0,
            totalUsers: actor.stats?.totalUsers || 0,
        },
        url: `${APIFY_STORE_URL}/${fullName}`,
        currentPricingInfo: pricingInfoToSimplifiedStructured(getActorPricingInfo(actor), userTier),
    };
}
