import { createHash } from 'node:crypto';

import type { ValidateFunction } from 'ajv';

import log from '@apify/log';

import { ACTOR_ENUM_MAX_LENGTH, ACTOR_MAX_DESCRIPTION_LENGTH } from '../const.js';
import { SchemaTooLargeError } from '../errors.js';
import { MAX_TOOL_NAME_LENGTH } from '../mcp/const.js';
import type { ActorInputSchema, SchemaProperties } from '../types.js';
import { createAjv, fixZodSchemaRequired } from '../utils/ajv.js';
import {
    addGlobsProperties,
    addKeyValueProperties,
    addProxyProperties,
    addPseudoUrlsProperties,
    addRequestListSourcesProperties,
    addResourcePickerProperties as addArrayResourcePickerProperties,
} from '../utils/apify_properties.js';
import { LruCache } from '../utils/lru.js';
import { buildCappedName } from './actor_tool_naming.js';

type ActorInputSchemaProperties = Record<string, SchemaProperties>;

// Real Apify Actor input schemas run up to ~140 KB post-transform; cap at 256 KB so a pathological
// untrusted schema can't freeze the event loop: the work on it is synchronous, AJV codegen for a proxied
// MCP tool included. Trusted compileSchema() is intentionally uncapped.
export const MAX_UNTRUSTED_SCHEMA_BYTES = 262_144;

// Ajv compile time does not follow schema size, so a proxied MCP tool's schema over any of these limits is
// served without local validation; the MCP server validates the input.
export const MAX_VALIDATED_SCHEMA_BYTES = 65_536;
export const MAX_VALIDATED_SCHEMA_OBJECTS = 300;
export const MAX_VALIDATED_SCHEMA_DEPTH = 32;

// Only a definition is compiled once. Ajv compiles any other `$ref` target again inside the schema around
// it, and compiles a target once per spelling of its ref; `%` and `~` escapes spell one name many ways.
const DEFINITION_REF_PATTERN = /^#\/(?:definitions|\$defs)\/[^/%~]+$/;

type ExceededCompileLimit = 'bytes' | 'nested-objects' | 'depth' | '$ref' | '$id';
type CompiledSchema = {
    validate: ValidateFunction<unknown>;
    schema: object;
    exceededLimit: ExceededCompileLimit | null;
};

const UNTRUSTED_VALIDATOR_CACHE_MAX_SIZE = 1000;
const untrustedValidatorCache = new LruCache<CompiledSchema>(UNTRUSTED_VALIDATOR_CACHE_MAX_SIZE);

// Ajv does not compile what these keywords hold, so example data does not count toward the limits.
const DATA_KEYWORDS = new Set(['default', 'prefill', 'examples', 'enum', 'const']);
// These keywords hold schemas by name: a key inside them is a name, not a keyword.
const SCHEMA_MAP_KEYWORDS = new Set(['properties', 'patternProperties', 'definitions', '$defs', 'dependencies']);

/** Returns the limit that makes the schema too costly to compile, or null when Ajv may compile it. */
function findExceededCompileLimit(schema: object, serializedBytes: number): ExceededCompileLimit | null {
    if (serializedBytes > MAX_VALIDATED_SCHEMA_BYTES) return 'bytes';

    // The root is not a nested object.
    let nestedObjectCount = -1;
    const pending: [node: unknown, depth: number, isSchemaMap: boolean][] = [[schema, 0, false]];
    for (let entry = pending.pop(); entry; entry = pending.pop()) {
        const [node, depth, isSchemaMap] = entry;
        if (typeof node !== 'object' || node === null) continue;
        if (depth > MAX_VALIDATED_SCHEMA_DEPTH) return 'depth';
        if (Array.isArray(node)) {
            // A boolean in `anyOf`, `oneOf`, `allOf` or `items` is a schema, and costs like an object there.
            nestedObjectCount += node.filter((item) => typeof item === 'boolean').length;
            pending.push(...node.map((child): [unknown, number, boolean] => [child, depth + 1, false]));
        } else if (isSchemaMap) {
            nestedObjectCount++;
            pending.push(...Object.values(node).map((child): [unknown, number, boolean] => [child, depth + 1, false]));
        } else {
            const { $ref, $id, dependencies } = node as Record<string, unknown>;
            if (typeof $ref === 'string' && !DEFINITION_REF_PATTERN.test($ref)) return '$ref';
            // A nested `$id` can give a schema that is not a definition the name of one.
            if (depth > 0 && typeof $id === 'string') return '$id';
            nestedObjectCount++;
            // Ajv's code for a list of dependency names grows faster than the list.
            for (const names of Object.values(dependencies ?? {})) {
                if (Array.isArray(names)) nestedObjectCount += names.length;
            }
            for (const [keyword, child] of Object.entries(node)) {
                if (!DATA_KEYWORDS.has(keyword)) pending.push([child, depth + 1, SCHEMA_MAP_KEYWORDS.has(keyword)]);
            }
        }
        if (nestedObjectCount > MAX_VALIDATED_SCHEMA_OBJECTS) return 'nested-objects';
    }
    return null;
}

const actorSchemaCache = new LruCache<object>(UNTRUSTED_VALIDATOR_CACHE_MAX_SIZE);

// Validators are called synchronously, so a schema is used without Ajv's root `$async`.
// Below the root Ajv ignores the keyword or fails the compile.
function prepareUntrustedSchema<T extends object>(schema: T): { schema: T; serializedBytes: number; cacheKey: string } {
    const syncSchema = { ...schema };
    delete (syncSchema as { $async?: unknown }).$async;

    const serialized = JSON.stringify(syncSchema);
    const serializedBytes = Buffer.byteLength(serialized);
    if (serializedBytes > MAX_UNTRUSTED_SCHEMA_BYTES) {
        throw new SchemaTooLargeError(MAX_UNTRUSTED_SCHEMA_BYTES);
    }
    return { schema: syncSchema, serializedBytes, cacheKey: createHash('sha256').update(serialized).digest('base64') };
}

/** Returns one object per schema content, so sessions that load the same Actor share it. */
export function shareActorInputSchema<T extends object>(schema: T): T {
    const { schema: servedSchema, cacheKey } = prepareUntrustedSchema(schema);
    const cached = actorSchemaCache.get(cacheKey);
    // A hit holds a schema with the same content, so it is still a T.
    if (cached) return cached as T;
    actorSchemaCache.set(cacheKey, servedSchema);
    return servedSchema;
}

/**
 * Compiles a proxied-MCP input schema, one validator per schema content.
 * Returns the schema to serve: a copy without Ajv's root `$async`, which is what the validator is compiled from.
 * A schema that is costly to compile gets a validator that accepts every input and leaves it unchanged.
 *
 * Create a fresh Ajv instance per compilation to avoid unbounded memory growth.
 * Ajv internally caches every compiled schema in a Map that is never evicted.
 */
export function compileUntrustedSchema<T extends object>(
    schema: T,
    logContext: Record<string, unknown> = {},
): { validate: ValidateFunction<unknown>; schema: T } {
    const { schema: syncSchema, serializedBytes, cacheKey } = prepareUntrustedSchema(schema);
    let compiled = untrustedValidatorCache.get(cacheKey);
    if (!compiled) {
        const exceededLimit = findExceededCompileLimit(syncSchema, serializedBytes);
        // An inlined `$ref` is compiled again at every place that refers to it.
        const ajv = createAjv({ inlineRefs: false });
        compiled = { validate: ajv.compile(exceededLimit ? {} : syncSchema), schema: syncSchema, exceededLimit };
        untrustedValidatorCache.set(cacheKey, compiled);
    }
    if (compiled.exceededLimit) {
        log.info('Skipped input validation, schema is costly to compile', {
            ...logContext,
            exceededLimit: compiled.exceededLimit,
            schemaBytes: serializedBytes,
        });
    }
    // A hit holds a schema with the same content as `syncSchema`, so it is still a T.
    return compiled as CompiledSchema & { schema: T };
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
    select: 'string',
};

const JSON_TYPES_EXCEPT_ARRAY = ['object', 'string', 'number', 'boolean', 'null'].map((type) => ({ type }));

// VS Code Copilot rejects an array without `items`, also inside `anyOf`. Some model APIs reject a recursive `$ref`.
const ANY_JSON_ITEM = {
    anyOf: [...JSON_TYPES_EXCEPT_ARRAY, { type: 'array', items: { anyOf: JSON_TYPES_EXCEPT_ARRAY } }],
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
 * A `json` editor field whose type stays unknown gets items of any JSON type.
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
            } else if (property.editor === 'json') {
                // The editor accepts any JSON, so it does not tell the item type.
                property.items = {
                    ...ANY_JSON_ITEM,
                    ...property.items,
                    title: property.title ?? 'Item',
                    description: property.description ?? 'Item',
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
    // `schemaVersion` broke Gemini CLI, a client might not resolve `$ref`, and `fixZodSchemaRequired()` drops `$schema`.
    const {
        schemaVersion: _schemaVersion,
        $ref: _ref,
        ...schema
    } = fixZodSchemaRequired(input ?? { type: 'object', properties: {}, required: [] }) as ActorInputSchema & {
        $ref?: string;
    };
    // Zod strips a `__proto__` field from arguments, so it cannot be sent.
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

/** A list over the limit is dropped, never cut: a cut list would look exhaustive to the LLM. */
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
    // An `enum` that is not a list is served as is.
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
 * The tool still accepts a hidden field and passes it on. A required hidden field has no marker left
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

/** Console-only fields, and `$ref`/`$id` in a field, which a client might not resolve. */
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
    // Only local validation needed this. The platform rejects an unknown key; kept so the served schema stays the same.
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
