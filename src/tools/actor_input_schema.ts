import { createHash } from 'node:crypto';

import { ACTOR_ENUM_MAX_LENGTH, ACTOR_MAX_DESCRIPTION_LENGTH } from '../const.js';
import { SchemaTooLargeError } from '../errors.js';
import { MAX_TOOL_NAME_LENGTH } from '../mcp/const.js';
import type { ActorInputSchema, SchemaProperties } from '../types.js';
import { fixZodSchemaRequired } from '../utils/ajv.js';
import {
    addGlobsProperties,
    addKeyValueProperties,
    addProxyProperties,
    addPseudoUrlsProperties,
    addRequestListSourcesProperties,
    addResourcePickerProperties as addArrayResourcePickerProperties,
} from '../utils/apify_properties.js';
import { LruCache } from '../utils/lru.js';
import { createSchemaValidator, type SchemaValidator } from '../utils/schema_validator.js';
import { buildCappedName } from './actor_tool_naming.js';

type ActorInputSchemaProperties = Record<string, SchemaProperties>;

// Real Apify Actor input schemas run up to ~140 KB post-transform; a larger untrusted schema is rejected, which keeps
// the work of building and caching validators bounded.
export const MAX_UNTRUSTED_SCHEMA_BYTES = 262_144;

type UntrustedSchemaValidator = { validate: SchemaValidator; schema: object };

const UNTRUSTED_VALIDATOR_CACHE_MAX_SIZE = 1000;
const untrustedValidatorCache = new LruCache<UntrustedSchemaValidator>(UNTRUSTED_VALIDATOR_CACHE_MAX_SIZE);

/**
 * Builds the validator of an Actor or proxied-MCP input schema, one validator per schema content.
 * Returns the schema to serve: a copy without the root `$async`, which is what the validator checks against.
 */
export function buildUntrustedSchemaValidator<T extends object>(schema: T): { validate: SchemaValidator; schema: T } {
    // Validation is synchronous, so the served schema does not claim to be async.
    const syncSchema = { ...schema };
    delete (syncSchema as { $async?: unknown }).$async;

    const serialized = JSON.stringify(syncSchema);
    if (Buffer.byteLength(serialized) > MAX_UNTRUSTED_SCHEMA_BYTES) {
        throw new SchemaTooLargeError(MAX_UNTRUSTED_SCHEMA_BYTES);
    }

    const cacheKey = createHash('sha256').update(serialized).digest('base64');
    let validator = untrustedValidatorCache.get(cacheKey);
    if (!validator) {
        validator = { validate: createSchemaValidator(syncSchema), schema: syncSchema };
        untrustedValidatorCache.set(cacheKey, validator);
    }
    // A hit holds a schema with the same content as `syncSchema`, so it is still a T.
    return validator as UntrustedSchemaValidator & { schema: T };
}

const STRUCTURE_BY_EDITOR: Record<
    string,
    { fieldType: 'object' | 'array'; add: (property: SchemaProperties) => SchemaProperties }
> = {
    proxy: { fieldType: 'object', add: addProxyProperties },
    requestListSources: { fieldType: 'array', add: addRequestListSourcesProperties },
    pseudoUrls: { fieldType: 'array', add: addPseudoUrlsProperties },
    globs: { fieldType: 'array', add: addGlobsProperties },
    keyValue: { fieldType: 'array', add: addKeyValueProperties },
    resourcePicker: { fieldType: 'array', add: addArrayResourcePickerProperties },
};

const ITEM_TYPE_BY_EDITOR: Record<string, string> = {
    requestListSources: 'object',
    globs: 'object',
    stringList: 'string',
    json: 'object',
    select: 'string',
};

export function buildApifySpecificProperties(
    properties: Record<string, SchemaProperties>,
): Record<string, SchemaProperties> {
    const clonedProperties = { ...properties };

    for (const [propertyName, property] of Object.entries(clonedProperties)) {
        const rule = property.editor ? STRUCTURE_BY_EDITOR[property.editor] : undefined;
        if (rule && property.type === rule.fieldType) {
            clonedProperties[propertyName] = rule.add(property);
        }
    }

    return clonedProperties;
}

/**
 * For array properties missing items.type, infers and sets the type using inferArrayItemType.
 * @param properties
 */
export function inferArrayItemsTypeIfMissing(properties: { [key: string]: SchemaProperties }): {
    [key: string]: SchemaProperties;
} {
    for (const [, property] of Object.entries(properties)) {
        if (property.type === 'array' && !property.items?.type) {
            const itemsType = inferArrayItemType(property);
            if (itemsType) {
                property.items = {
                    ...property.items,
                    title: property.title ?? 'Item',
                    description: property.description ?? 'Item',
                    type: itemsType,
                };
            }
        }
    }
    return properties;
}

/**
 * Marks input properties as required by adding a "REQUIRED" prefix to their descriptions.
 * Takes an ActorInput object and returns a modified Record of SchemaProperties.
 *
 * Prepending to the description (rather than relying on the schema's `required` array) maximizes
 * compatibility with libraries/agent frameworks that ignore or mishandle required fields.
 * @param {ActorInputSchema} input - Actor input object containing properties and required fields
 * @returns {Record<string, SchemaProperties>} - Modified properties with required fields marked
 */
export function markInputPropertiesAsRequired(input: ActorInputSchema): Record<string, SchemaProperties> {
    const { required = [], properties } = input;

    for (const property of Object.keys(properties)) {
        if (required.includes(property)) {
            properties[property] = {
                ...properties[property],
                description: `**REQUIRED** ${properties[property].description}`,
            };
        }
    }

    return properties;
}

export function buildActorInputSchema(input: ActorInputSchema | undefined): ActorInputSchema {
    // `schemaVersion` broke Gemini CLI, AJV cannot resolve `$ref`, and `fixZodSchemaRequired()` drops `$schema`.
    const {
        schemaVersion: _schemaVersion,
        $ref: _ref,
        ...schema
    } = fixZodSchemaRequired(input ?? { type: 'object', properties: {}, required: [] }) as ActorInputSchema & {
        $ref?: string;
    };
    // Ajv skips a `__proto__` field and Zod strips it from arguments, so it can be neither validated nor sent.
    if (schema.properties) {
        schema.properties = Object.fromEntries(
            Object.entries(transformActorInputSchemaProperties(schema)).filter(([name]) => name !== '__proto__'),
        );
    }
    if (Array.isArray(schema.required)) {
        schema.required = schema.required.filter((name) => name !== '__proto__');
        // Like the platform (`prepareInputSchemaForAjv` in apify-core), a required array without a default needs an
        // item; `required` no longer lists fields with a default.
        for (const name of schema.required) {
            const property = schema.properties?.[name];
            if (property?.type === 'array') property.minItems = Math.max(1, property.minItems ?? 0);
        }
    }
    return schema;
}

/**
 * Determines the type of items in an array schema property, since Actor input schemas usually
 * omit `items.type`.
 * Priority order: explicit type in items > prefill type > default value type > editor type.
 */
export function inferArrayItemType(property: SchemaProperties): string | null {
    return (
        property.items?.type ||
        (Array.isArray(property.prefill) && property.prefill.length > 0 && typeof property.prefill[0]) ||
        (Array.isArray(property.default) && property.default.length > 0 && typeof property.default[0]) ||
        (property.editor && ITEM_TYPE_BY_EDITOR[property.editor]) ||
        null
    );
}

/**
 * Copies example values into descriptions, for clients that ignore JSON Schema `examples`, and into `examples` when
 * the Actor declares none. `prefill` itself is not served.
 */
export function addExampleValuesToDescriptions(
    properties: Record<string, SchemaProperties>,
): Record<string, SchemaProperties> {
    for (const property of Object.values(properties)) {
        const value = property.prefill ?? property.default;
        if (value && !(Array.isArray(value) && value.length === 0)) {
            property.examples ??= Array.isArray(value) ? value : [value];
            property.description = `${property.description}\nExample values: ${JSON.stringify(value)}`;
            if (JSON.stringify(property.example) === JSON.stringify(value)) delete property.example;
        }
        delete property.prefill;
    }
    return properties;
}

const ENUM_DROPPED_NOTE_EXAMPLE_COUNT = 10;
const ENUM_DROPPED_NOTE_EXAMPLE_MAX_LENGTH = 60;

/** Note for a dropped enum, with complete examples that remain valid inputs. */
function buildEnumDroppedNote(rawValues: string[]): string {
    const examples = rawValues
        .filter((value) => value !== '' && value.length <= ENUM_DROPPED_NOTE_EXAMPLE_MAX_LENGTH)
        .slice(0, ENUM_DROPPED_NOTE_EXAMPLE_COUNT);
    const exampleText = examples.length > 0 ? ` Examples: ${examples.join(', ')}.` : '';
    return `\n\nThe complete list of accepted values is too long to include.${exampleText}`;
}

/** A list over the limit is dropped, never cut: a cut list would look exhaustive to the LLM and AJV. */
function isWithinEnumLimit(values: unknown): boolean {
    return (
        Array.isArray(values) &&
        values.reduce((sum: number, value) => sum + String(value).length, 0) <= ACTOR_ENUM_MAX_LENGTH
    );
}

/** Cut at the last complete sentence in the cap, or the last complete word if there is none. */
function shortenDescription(description: string): string {
    const truncated = description.slice(0, ACTOR_MAX_DESCRIPTION_LENGTH);
    const remainder = description.slice(ACTOR_MAX_DESCRIPTION_LENGTH);
    const sentenceEnd =
        [...truncated.matchAll(/[.!?](?=\s)/g)].at(-1)?.index ??
        (/[.!?]$/.test(truncated) && /^\s/.test(remainder) ? truncated.length - 1 : undefined);
    const shortened =
        sentenceEnd === undefined
            ? `${/^\s/.test(remainder) ? truncated.trimEnd() : truncated.replace(/\s+\S*$/, '')}…`
            : truncated.slice(0, sentenceEnd + 1);
    return `${shortened}\n\n[Description truncated]`;
}

/** `enumTitles` label `enum` or `enumSuggestedValues` values by position, so they go when no list is left. */
function applyEnumLimits(holder: SchemaProperties, descriptionHost: SchemaProperties): void {
    // An `enum` that is not a list is left as is; validation ignores it.
    if (Array.isArray(holder.enum) && !isWithinEnumLimit(holder.enum)) {
        descriptionHost.description += buildEnumDroppedNote(holder.enum);
        delete holder.enum;
    }
    if (holder.enumSuggestedValues && !isWithinEnumLimit(holder.enumSuggestedValues)) {
        delete holder.enumSuggestedValues;
    }
    if (holder.enumTitles && ((!holder.enum && !holder.enumSuggestedValues) || !isWithinEnumLimit(holder.enumTitles))) {
        delete holder.enumTitles;
    }
}

export function shortenProperties(properties: { [key: string]: SchemaProperties }): {
    [key: string]: SchemaProperties;
} {
    for (const property of Object.values(properties)) {
        if (property.description.length > ACTOR_MAX_DESCRIPTION_LENGTH) {
            property.description = shortenDescription(property.description);
        }
        applyEnumLimits(property, property);
        if (property.items) applyEnumLimits(property.items, property);
    }

    return properties;
}

/** Field names every provider accepts; Anthropic rejects a tool whose schema has another one. */
const SERVED_PROPERTY_NAME_PATTERN = new RegExp(`^[a-zA-Z0-9_-]{1,${MAX_TOOL_NAME_LENGTH}}$`);

export function encodeSchemaPropertyNames<T extends { properties?: Record<string, unknown>; required?: string[] }>(
    schema: T,
): { schema: T; actorPropertyNameByServedName?: Map<string, string> } {
    const names = Object.keys(schema.properties ?? {});
    const takenNames = new Set(names.filter((name) => SERVED_PROPERTY_NAME_PATTERN.test(name)));
    const servedNames = new Map<string, string>();
    for (const name of names) {
        if (SERVED_PROPERTY_NAME_PATTERN.test(name)) continue;
        let servedName = name.replace(/\./g, '-dot-');
        if (!SERVED_PROPERTY_NAME_PATTERN.test(servedName) || takenNames.has(servedName)) {
            servedName = buildCappedName(servedName.replace(/[^a-zA-Z0-9_-]/g, '_'), name);
        }
        takenNames.add(servedName);
        servedNames.set(name, servedName);
    }
    if (!schema.properties || servedNames.size === 0) return { schema };
    const serve = (name: string) => servedNames.get(name) ?? name;
    return {
        schema: {
            ...schema,
            properties: Object.fromEntries(
                Object.entries(schema.properties).map(([name, value]) => [serve(name), value]),
            ),
            ...(schema.required && { required: schema.required.map(serve) }),
        },
        actorPropertyNameByServedName: new Map([...servedNames].map(([name, servedName]) => [servedName, name])),
    };
}

export function decodePropertyNames(
    args: Record<string, unknown>,
    actorPropertyNameByServedName: Map<string, string>,
): Record<string, unknown> {
    return Object.fromEntries(
        Object.entries(args).map(([name, value]) => [actorPropertyNameByServedName.get(name) ?? name, value]),
    );
}

/**
 * The tool still validates a hidden field and passes it on. A required hidden field has no marker left
 * (`removeAgentOmittedFields()`), so it stays in `properties` and `required`. Returns `schema` itself when nothing is
 * hidden, so sessions keep sharing the cached object.
 */
export function omitHiddenProperties<T extends { properties?: Record<string, unknown> }>(schema: T): T {
    if (!schema.properties || !Object.values(schema.properties).some(isHiddenField)) return schema;
    return {
        ...schema,
        properties: Object.fromEntries(
            Object.entries(schema.properties).filter(([, property]) => !isHiddenField(property)),
        ),
    };
}

function isHiddenField(property: unknown): boolean {
    return typeof property === 'object' && property !== null && 'editor' in property && property.editor === 'hidden';
}

/**
 * Console-only fields, and `$ref`/`$id` in a field, which point at schemas that cannot be resolved.
 */
const AGENT_OMITTED_FIELDS = [
    'editor',
    'sectionCaption',
    'sectionDescription',
    'groupCaption',
    'groupDescription',
    'placeholderKey',
    'placeholderValue',
    'patternKey',
    'patternValue',
    'resourcePermissions',
    'mcpServers',
    '$ref',
    '$id',
] as const;

/**
 * Must run after every step that reads `editor`. Keeps `editor: 'hidden'` on an optional top-level field, for
 * `omitHiddenProperties()`.
 */
function removeAgentOmittedFields(property: unknown, isHiddenMarkerKept = false): void {
    if (typeof property !== 'object' || property === null || Array.isArray(property)) return;
    const keptField = isHiddenMarkerKept && isHiddenField(property) ? 'editor' : undefined;
    for (const field of AGENT_OMITTED_FIELDS) {
        if (field !== keptField) Reflect.deleteProperty(property, field);
    }
    // Ajv's `removeAdditional` would drop an unknown key here without an error; the platform rejects it instead.
    if ('additionalProperties' in property && property.additionalProperties === false) {
        Reflect.deleteProperty(property, 'additionalProperties');
    }
    if ('items' in property) removeAgentOmittedFields(property.items);
    if ('properties' in property && typeof property.properties === 'object' && property.properties !== null) {
        for (const nested of Object.values(property.properties)) removeAgentOmittedFields(nested);
    }
}

export function transformActorInputSchemaProperties(input: Readonly<ActorInputSchema>): ActorInputSchemaProperties {
    // Deep clone input to avoid mutating the original object
    const inputClone: ActorInputSchema = structuredClone(input);
    let transformedProperties = markInputPropertiesAsRequired(inputClone);
    transformedProperties = buildApifySpecificProperties(transformedProperties);
    transformedProperties = inferArrayItemsTypeIfMissing(transformedProperties);
    transformedProperties = shortenProperties(transformedProperties);
    transformedProperties = addExampleValuesToDescriptions(transformedProperties);
    for (const [name, property] of Object.entries(transformedProperties)) {
        removeAgentOmittedFields(property, !inputClone.required?.includes(name));
    }
    return transformedProperties;
}
