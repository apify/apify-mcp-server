import { createHash } from 'node:crypto';

import type { ValidateFunction } from 'ajv';

import log from '@apify/log';

import { ACTOR_ENUM_MAX_LENGTH, ACTOR_MAX_DESCRIPTION_LENGTH } from '../const.js';
import { SchemaTooLargeError } from '../errors.js';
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
import { getToolSchemaID } from './actor_tool_naming.js';

type ActorInputSchemaProperties = Record<string, SchemaProperties>;

// Real Apify Actor input schemas run up to ~140 KB post-transform; cap at 256 KB to bound AJV's
// synchronous codegen so a pathological untrusted schema can't freeze the event loop. Only the
// untrusted callers (actor_tools_factory, mcp/proxy) reach AJV through here; trusted compileSchema()
// is intentionally uncapped.
export const MAX_UNTRUSTED_SCHEMA_BYTES = 262_144;

// Ajv compile time does not follow schema size, so a schema over any of these limits is served without
// local validation; the platform or the proxied MCP server validates the input.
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

/**
 * Compiles an Actor or proxied-MCP input schema, one validator per schema content.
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
    // Validators are called synchronously, so the schema is compiled without Ajv's root `$async`.
    // Below the root Ajv ignores the keyword or fails the compile.
    const syncSchema = { ...schema };
    delete (syncSchema as { $async?: unknown }).$async;

    const serialized = JSON.stringify(syncSchema);
    const serializedBytes = Buffer.byteLength(serialized);
    // Ajv codegen is synchronous; an oversized untrusted schema would freeze the event loop.
    if (serializedBytes > MAX_UNTRUSTED_SCHEMA_BYTES) {
        throw new SchemaTooLargeError(MAX_UNTRUSTED_SCHEMA_BYTES);
    }

    const cacheKey = createHash('sha256').update(serialized).digest('base64');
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

const EDITOR_RULES: Record<
    string,
    {
        fieldType?: 'object' | 'array';
        addStructure?: (property: SchemaProperties) => SchemaProperties;
        itemType?: string;
    }
> = {
    proxy: { fieldType: 'object', addStructure: addProxyProperties },
    requestListSources: { fieldType: 'array', addStructure: addRequestListSourcesProperties, itemType: 'object' },
    pseudoUrls: { fieldType: 'array', addStructure: addPseudoUrlsProperties },
    globs: { fieldType: 'array', addStructure: addGlobsProperties, itemType: 'object' },
    keyValue: { fieldType: 'array', addStructure: addKeyValueProperties },
    resourcePicker: { fieldType: 'array', addStructure: addArrayResourcePickerProperties },
    stringList: { itemType: 'string' },
    json: { itemType: 'object' },
    select: { itemType: 'string' },
};

export function buildApifySpecificProperties(
    properties: Record<string, SchemaProperties>,
): Record<string, SchemaProperties> {
    const clonedProperties = { ...properties };

    for (const [propertyName, property] of Object.entries(clonedProperties)) {
        const rule = property.editor ? EDITOR_RULES[property.editor] : undefined;
        if (rule?.addStructure && property.type === rule.fieldType) {
            clonedProperties[propertyName] = rule.addStructure(property);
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

/**
 * Builds the Actor input schema an Actor tool validates its input against; `omitHiddenProperties()` derives what an
 * agent is shown from it.
 */
export function buildActorInputSchema(
    actorFullName: string,
    input: ActorInputSchema | undefined,
): { inputSchema: ActorInputSchema } {
    // `fixZodSchemaRequired()` drops `$schema` and makes a required property with a default optional, since the
    // platform fills it in. `schemaVersion` broke Gemini CLI, and AJV cannot resolve a `$ref`.
    const {
        schemaVersion: _schemaVersion,
        $ref: _ref,
        ...schema
    } = fixZodSchemaRequired(input ?? { type: 'object', properties: {}, required: [] }) as ActorInputSchema & {
        $ref?: string;
    };
    // A `__proto__` field can be neither validated (Ajv skips it) nor sent (Zod strips it from arguments), and a
    // client that merges schemas naively would take it as a prototype.
    if (schema.properties) {
        schema.properties = Object.fromEntries(
            Object.entries(transformActorInputSchemaProperties(schema)).filter(([name]) => name !== '__proto__'),
        );
    }
    if (Array.isArray(schema.required)) schema.required = schema.required.filter((name) => name !== '__proto__');
    return { inputSchema: { ...schema, $id: getToolSchemaID(actorFullName) } };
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
        (property.editor && EDITOR_RULES[property.editor]?.itemType) ||
        null
    );
}

/**
 * Adds prefill/default values to descriptions as examples, for clients that ignore JSON Schema
 * `examples`, and to `examples` unless the Actor declares its own. Never duplicates `enum` here — a kept enum already
 * carries its values in the schema; only `shortenProperties()`'s dropped-enum note needs to spell them out in text.
 */
export function moveExampleValuesToDescriptions(
    properties: Record<string, SchemaProperties>,
): Record<string, SchemaProperties> {
    for (const property of Object.values(properties)) {
        const value = property.prefill ?? property.default;
        if (value && !(Array.isArray(value) && value.length === 0)) {
            property.examples ??= Array.isArray(value) ? value : [value];
            property.description = `${property.description}\nExample values: ${JSON.stringify(value)}`;
            delete property.prefill;
            if (JSON.stringify(property.example) === JSON.stringify(value)) delete property.example;
        }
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

/**
 * Whether a value list is kept whole; a list over the limit is dropped, never cut, because a cut list falsely implies
 * exhaustiveness to the LLM and AJV.
 */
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
    // An `enum` that is not a list is left for AJV to reject.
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

/** Caps description length; drops (not truncates) oversized value lists, noting examples instead of a dropped enum. */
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

/**
 * Fixes dot notation in the property names of schema properties.
 *
 * Some providers, such as Anthropic, allow only the following characters in property names: `^[a-zA-Z0-9_-]{1,64}$`.
 *
 * @param properties - The schema properties to fix.
 * @returns {Record<string, SchemaProperties>} The schema properties with fixed names.
 */
export function encodeDotPropertyNames(properties: Record<string, SchemaProperties>): Record<string, SchemaProperties> {
    const encodedProperties: Record<string, SchemaProperties> = {};
    for (const [key, value] of Object.entries(properties)) {
        // Replace dots with '-dot-' to avoid issues with property names
        const fixedKey = key.replace(/\./g, '-dot-');
        encodedProperties[fixedKey] = value;
    }
    return encodedProperties;
}

/**
 * Restores original property names by replacing '-dot-' with '.'.
 *
 * This is necessary to decode the property names that were encoded to avoid issues with providers
 * that do not allow dots in property names.
 *
 * @param properties - The schema properties with encoded names.
 * @returns {Record<string, SchemaProperties>} The schema properties with restored names.
 */
export function decodeDotPropertyNames(properties: Record<string, unknown>): Record<string, unknown> {
    const decodedProperties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(properties)) {
        // Replace '-dot-' with '.' to restore original property names
        const decodedKey = key.replace(/-dot-/g, '.');
        decodedProperties[decodedKey] = value;
    }
    return decodedProperties;
}

/**
 * The tool still validates a hidden field against the full schema and passes it on. A required hidden field has lost
 * its marker in `removeAgentOmittedFields()`, so it stays: the run needs a value for it. Returns `schema` itself when
 * nothing is hidden, so sessions keep sharing the cached object.
 */
export function omitHiddenProperties<T extends { properties?: Record<string, unknown> }>(schema: T): T {
    const isOmitted = ([, property]: [string, unknown]) =>
        typeof property === 'object' && property !== null && 'editor' in property && property.editor === 'hidden';
    if (!schema.properties || !Object.entries(schema.properties).some(isOmitted)) return schema;
    return {
        ...schema,
        properties: Object.fromEntries(Object.entries(schema.properties).filter((entry) => !isOmitted(entry))),
    };
}

/**
 * Fields an agent gets nothing from: Console layout and widgets, deprecated Console-only regexes, and `$ref`/`$id`
 * in an input property, which cannot be resolved and would turn off local validation of the whole tool
 * (`findExceededCompileLimit()`).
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
 * Runs after every step that reads `editor`. `editor: 'hidden'` stays only where `omitHiddenProperties()` reads it: on
 * an optional top-level field.
 */
function removeAgentOmittedFields(property: unknown, isHiddenMarkerKept = false): void {
    if (typeof property !== 'object' || property === null || Array.isArray(property)) return;
    for (const field of AGENT_OMITTED_FIELDS) {
        const isHiddenMarker = field === 'editor' && 'editor' in property && property.editor === 'hidden';
        if (!(isHiddenMarker && isHiddenMarkerKept)) Reflect.deleteProperty(property, field);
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
    transformedProperties = moveExampleValuesToDescriptions(transformedProperties);
    for (const [name, property] of Object.entries(transformedProperties)) {
        removeAgentOmittedFields(property, !inputClone.required?.includes(name));
    }
    transformedProperties = encodeDotPropertyNames(transformedProperties);
    return transformedProperties;
}
