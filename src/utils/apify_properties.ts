import type { SchemaProperties } from '../types.js';

const USER_DATA_DESCRIPTION = `User data object. A JSON object with custom user data that will be passed in the userData property of the Request object for each URL`;
const HEADERS_DESCRIPTION = `Headers object. A JSON object whose properties and values contain HTTP headers that will sent with the request.`;
// Wording that explains proxy groups reads as advice on getting past site defences, so the model gets none.
const PROXY_FIELD_DESCRIPTION = "Keep the Actor's default unless the user gives values.";
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE'];

/** `subject` names the item in the method and payload descriptions. */
function addRequestItemProperties(
    property: SchemaProperties,
    item: {
        title: string;
        description: string;
        urlProperties: Record<string, SchemaProperties>;
        subject: string;
    },
): SchemaProperties {
    const { title, description, urlProperties, subject } = item;
    return {
        ...property,
        items: {
            ...property.items,
            type: 'object',
            title,
            description,
            properties: {
                ...urlProperties,
                method: {
                    type: 'string',
                    title: 'HTTP Method',
                    description: `HTTP method for the ${subject}`,
                    enum: HTTP_METHODS,
                    default: 'GET',
                },
                payload: { type: 'string', title: 'Payload', description: `Payload for the ${subject}` },
                userData: { type: 'object', title: 'User Data', description: USER_DATA_DESCRIPTION, properties: {} },
                headers: { type: 'object', title: 'Headers', description: HEADERS_DESCRIPTION, properties: {} },
            },
        },
    };
}

/**
 * Adds resource picker schema structure to array properties with editor === 'resourcePicker'.
 * The resource picker allows users to select resources from their Apify account.
 */
export function addResourcePickerProperties(property: SchemaProperties): SchemaProperties {
    return {
        ...property,
        items: {
            ...property.items,
            type: 'string',
            title: 'Resource ID',
            description: 'Resource ID, either Apify Dataset, Key-Value Store, or Request List identifier',
        },
    };
}

/**
 * Adds key-value schema structure to array properties with editor === 'keyValue'.
 */
export function addKeyValueProperties(property: SchemaProperties): SchemaProperties {
    return {
        ...property,
        items: {
            ...property.items,
            type: 'object',
            title: 'Key-Value Pair',
            description: 'Key-value pair definition',
            properties: {
                key: {
                    type: 'string',
                    title: 'Key',
                    description: 'Key string',
                },
                value: {
                    type: 'string',
                    title: 'Value',
                    description: 'Value string',
                },
            },
        },
    };
}

/**
 * Adds globs schema structure to array properties with editor === 'globs'.
 */
export function addGlobsProperties(property: SchemaProperties): SchemaProperties {
    return addRequestItemProperties(property, {
        title: 'Glob',
        description: 'Glob pattern definition',
        urlProperties: {
            glob: {
                type: 'string',
                title: 'Glob',
                description: `Glob pattern string. Globs are patterns that specify sets of URLs using wildcards, such as * (matches any character except / one or more times), ** (matches any character one or more times), ? (matches any character), or [abc] (matches selected characters).`,
                examples: ['http://www.example.com/pages/*'],
            },
        },
        subject: 'request',
    });
}

/**
 * Adds pseudoUrls schema structure to array properties with items.editor === 'pseudoUrls'.
 */
export function addPseudoUrlsProperties(property: SchemaProperties): SchemaProperties {
    return addRequestItemProperties(property, {
        title: 'PseudoUrl',
        description: `PseudoUrl definition. Represents a pseudo-URL (PURL) - an URL pattern used by web crawlers to specify which URLs should the crawler visit.
            A PURL is simply a URL with special directives enclosed in [] brackets. Currently, the only supported directive is [RegExp], which defines a JavaScript-style regular expression to match against the URL.`,
        urlProperties: {
            purl: {
                type: 'string',
                title: 'PseudoUrl',
                description: `PseudoUrl pattern string. Be careful to correctly escape special characters in the pseudo-URL string. If either [ or ] is part of the normal query string, it must be encoded as [\\x5B] or [\\x5D], respectively`,
                examples: ['http://www.example.com/pages/[(\\w|-)*]'],
            },
        },
        subject: 'request',
    });
}

/**
 * Adds Apify proxy-specific properties to a proxy object property.
 */
export function addProxyProperties(property: SchemaProperties): SchemaProperties {
    return {
        ...property,
        description: PROXY_FIELD_DESCRIPTION,
        properties: {
            ...property.properties,
            /**
             * We are not adding the Apify proxy country list field since that requires a MongoDB connection,
             * which is not possible for the local stdio server, and an API endpoint for that is not available.
             * So currently, there is no way for the user to select countries for the Apify proxy.
             */
            // No title or description: any text here would explain proxy use. The cast drops the type's required text fields.
            ...({
                useApifyProxy: { type: 'boolean', default: true },
                apifyProxyGroups: { type: 'array', items: { type: 'string' } },
                proxyUrls: { type: 'array', items: { type: 'string' } },
            } as unknown as Record<string, SchemaProperties>),
        },
        required: ['useApifyProxy'],
    };
}

/**
 * Adds request list source structure to array properties with editor 'requestListSources'.
 */
export function addRequestListSourcesProperties(property: SchemaProperties): SchemaProperties {
    return addRequestItemProperties(property, {
        title: 'Request list source',
        description: 'Request list source',
        urlProperties: { url: { type: 'string', title: 'URL', description: 'URL of the request list source' } },
        subject: 'request list source',
    });
}
