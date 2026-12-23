import { afterEach, describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import {
    ACTOR_ENUM_MAX_LENGTH,
    ACTOR_MAX_DESCRIPTION_LENGTH,
    RESOURCE_ID_OR_NAME_MAX_LENGTH,
} from '../../src/const.js';
import { SchemaTooLargeError } from '../../src/errors.js';
import {
    buildActorInputSchema,
    buildApifySpecificProperties,
    decodePropertyNames,
    encodeSchemaPropertyNames,
    compileUntrustedSchema,
    formatInlineActorText,
    inferArrayItemsTypeIfMissing,
    inferArrayItemType,
    MAX_UNTRUSTED_SCHEMA_BYTES,
    MAX_VALIDATED_SCHEMA_BYTES,
    MAX_VALIDATED_SCHEMA_DEPTH,
    MAX_VALIDATED_SCHEMA_OBJECTS,
    markInputPropertiesAsRequired,
    omitHiddenProperties,
    shortenProperties,
    transformActorInputSchemaProperties,
} from '../../src/tools/actor_input_schema.js';
import { callActor } from '../../src/tools/actors/call_actor.js';
import { callActorMcpTool } from '../../src/tools/actors/call_actor_mcp_tool.js';
import { fetchActorDetails } from '../../src/tools/actors/fetch_actor_details.js';
import { fetchActorMcpToolList } from '../../src/tools/actors/fetch_actor_mcp_tool_list.js';
import { sendServerActorRequest } from '../../src/tools/actors/send_server_actor_request.js';
import type { ActorInputSchema, SchemaProperties, ToolBase, ToolEntry } from '../../src/types.js';
import { TOOL_TYPE } from '../../src/types.js';
import {
    extractActorInterface,
    extractActorName,
    getToolFullName,
    getToolPublicFieldOnly,
} from '../../src/utils/tools.js';

describe('compileUntrustedSchema', () => {
    it('applies the server validation policy: strips unknown properties and ignores `pattern`', () => {
        const { validate } = compileUntrustedSchema({
            type: 'object',
            properties: { url: { type: 'string', pattern: '^(a+)+$' } },
            additionalProperties: false,
        });
        const input = { url: 'https://example.com', extra: 1 };
        expect(validate(input)).toBe(true);
        expect(input).toEqual({ url: 'https://example.com' });
    });

    it('compiles a synchronous validator for a schema that sets `$async`', () => {
        const { validate, schema } = compileUntrustedSchema({
            $async: true,
            type: 'object',
            properties: { url: { type: 'string' } },
            required: ['url'],
        });
        expect(validate({})).toBe(false);
        expect(schema).not.toHaveProperty('$async');
    });

    it('does not compile a schema that sets `$async` below the root', () => {
        // Only the root keyword is left out, and Ajv rejects an async schema inside a synchronous one.
        expect(() =>
            compileUntrustedSchema({
                $async: true,
                type: 'object',
                properties: { url: { $async: true, type: 'string' } },
            }),
        ).toThrow();
    });

    it('caches validator for identical schemas', () => {
        const schema = () => ({ type: 'object', properties: { url: { type: 'string' } }, required: ['url'] });
        const first = compileUntrustedSchema(schema());
        expect(compileUntrustedSchema(schema())).toBe(first);
        expect(compileUntrustedSchema({ ...schema(), required: [] })).not.toBe(first);
    });

    it('generates identical validator source for equivalent rules on separate cache misses', () => {
        const schema = { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] };
        const { validate: first } = compileUntrustedSchema({ ...schema, description: 'First Actor input' });
        const { validate: second } = compileUntrustedSchema({ ...schema, description: 'Second Actor input' });

        expect(second).not.toBe(first);
        // V8 retains distinct generated source; a reused Ajv changes its scope names on every compile.
        expect(second.toString()).toBe(first.toString());
    });

    it.each(['definitions', '$defs'])('validates through a $ref to #/%s and does not inline it', (keyword) => {
        const { validate } = compileUntrustedSchema({
            type: 'object',
            properties: { startUrls: { type: 'array', items: { $ref: `#/${keyword}/requestSource` } } },
            [keyword]: {
                requestSource: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] },
            },
        });

        expect(validate({ startUrls: [{ url: 'https://apify.com' }] })).toBe(true);
        expect(validate({ startUrls: [{ method: 'GET' }] })).toBe(false);
        // An inlined reference reports the path from the root: `#/properties/startUrls/items/$ref/required`.
        expect(validate.errors?.[0].schemaPath).toBe('#/required');
    });

    it('throws SchemaTooLargeError on an oversized schema before AJV codegen runs (DoS guard)', () => {
        const properties: Record<string, unknown> = {};
        for (let i = 0; i < 16000; i++) properties[`p${i}`] = { type: 'string' };
        const huge = { type: 'object', properties };
        expect(JSON.stringify(huge).length).toBeGreaterThan(MAX_UNTRUSTED_SCHEMA_BYTES);
        expect(() => compileUntrustedSchema(huge)).toThrow(SchemaTooLargeError);
    });
});

describe('compileUntrustedSchema skips validation of a schema that is costly to compile', () => {
    afterEach(() => vi.restoreAllMocks());

    const buildSchemaWithProperties = (count: number) => ({
        type: 'object',
        properties: Object.fromEntries(Array.from({ length: count }, (_, i) => [`field${i}`, { type: 'string' }])),
        required: ['field0'],
    });

    it.each([
        {
            limit: 'bytes',
            schema: {
                type: 'object',
                properties: {
                    startUrls: { type: 'string', description: 'a'.repeat(MAX_VALIDATED_SCHEMA_BYTES) },
                },
                required: ['startUrls'],
            },
        },
        { limit: 'nested-objects', schema: buildSchemaWithProperties(MAX_VALIDATED_SCHEMA_OBJECTS) },
        {
            limit: 'depth',
            schema: {
                type: 'object',
                properties: {
                    startUrls: Array.from({ length: MAX_VALIDATED_SCHEMA_DEPTH }).reduce<object>(
                        (items) => ({ type: 'array', items }),
                        { type: 'string' },
                    ),
                },
                required: ['startUrls'],
            },
        },
    ])('accepts any input unchanged and logs the limit when the schema exceeds $limit', ({ limit, schema }) => {
        const info = vi.spyOn(log, 'info').mockImplementation(() => undefined);
        const { validate } = compileUntrustedSchema(schema, { actorName: 'apify/rag-web-browser' });
        // Lacks the required property, so a compiled validator rejects it.
        const input = { maxResults: '3' };

        expect(validate(input)).toBe(true);
        expect(input).toEqual({ maxResults: '3' });
        expect(info).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ exceededLimit: limit, actorName: 'apify/rag-web-browser' }),
        );
    });

    // A percent-encoded name is another spelling of the same ref, and Ajv compiles the definition once per spelling.
    it.each(['#/definitions/requestSources/items', '#/definitions/request%53ources'])(
        'accepts any input and logs the limit when the $ref is %s',
        (ref) => {
            const info = vi.spyOn(log, 'info').mockImplementation(() => undefined);
            const { validate } = compileUntrustedSchema({
                type: 'object',
                properties: { startUrls: { $ref: ref } },
                required: ['startUrls'],
                definitions: { requestSources: { type: 'array', items: { type: 'object' } } },
            });

            expect(validate({ maxResults: '3' })).toBe(true);
            expect(info).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ exceededLimit: '$ref' }));
        },
    );

    it('accepts any input and logs the limit when a nested schema has an $id', () => {
        const info = vi.spyOn(log, 'info').mockImplementation(() => undefined);
        // Ajv resolves `#/definitions/requestSource` to the schema with that `$id`, which is not a definition.
        const { validate } = compileUntrustedSchema({
            $id: 'https://apify.com/schemas/input',
            type: 'object',
            properties: {
                startUrls: { $id: '#/definitions/requestSource', type: 'object' },
                excludeUrls: { $ref: '#/definitions/requestSource' },
            },
            required: ['startUrls'],
        });

        expect(validate({ maxResults: '3' })).toBe(true);
        expect(info).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ exceededLimit: '$id' }));
    });

    it('counts the names in dependencies toward the nested-object limit', () => {
        const info = vi.spyOn(log, 'info').mockImplementation(() => undefined);
        const { validate } = compileUntrustedSchema({
            type: 'object',
            dependencies: {
                startUrls: Array.from({ length: MAX_VALIDATED_SCHEMA_OBJECTS }, (_, i) => `field${i}`),
            },
            required: ['startUrls'],
        });

        expect(validate({ maxResults: '3' })).toBe(true);
        expect(info).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ exceededLimit: 'nested-objects' }),
        );
    });

    it('counts boolean subschemas in an array toward the nested-object limit', () => {
        const info = vi.spyOn(log, 'info').mockImplementation(() => undefined);
        const { validate } = compileUntrustedSchema({
            type: 'object',
            properties: { startUrls: { anyOf: Array.from({ length: MAX_VALIDATED_SCHEMA_OBJECTS }, () => false) } },
            required: ['startUrls'],
        });

        expect(validate({ maxResults: '3' })).toBe(true);
        expect(info).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ exceededLimit: 'nested-objects' }),
        );
    });

    it('validates a schema at the nested-object limit', () => {
        const info = vi.spyOn(log, 'info').mockImplementation(() => undefined);
        // `properties` itself is one nested object.
        const { validate } = compileUntrustedSchema(buildSchemaWithProperties(MAX_VALIDATED_SCHEMA_OBJECTS - 1));

        expect(validate({ maxResults: '3' })).toBe(false);
        expect(info).not.toHaveBeenCalled();
    });

    it('validates a schema at the depth limit', () => {
        // `properties` and `startUrls` are two levels; each `items` adds one.
        const startUrls = Array.from({ length: MAX_VALIDATED_SCHEMA_DEPTH - 2 }).reduce<object>(
            (items) => ({ type: 'array', items }),
            { type: 'string' },
        );
        const { validate } = compileUntrustedSchema({
            type: 'object',
            properties: { startUrls },
            required: ['startUrls'],
        });

        expect(validate({ maxResults: '3' })).toBe(false);
    });

    it('does not count example data, or read a $ref or $id in it', () => {
        const info = vi.spyOn(log, 'info').mockImplementation(() => undefined);
        const sources = Array.from({ length: MAX_VALIDATED_SCHEMA_OBJECTS }, () => ({ $ref: 'a', $id: 'b' }));
        const { validate } = compileUntrustedSchema({
            type: 'object',
            properties: {
                startUrls: { type: 'array', default: sources, prefill: sources, examples: sources },
                mode: { enum: sources, const: sources[0] },
            },
            required: ['startUrls'],
        });

        expect(validate({ maxResults: '3' })).toBe(false);
        expect(info).not.toHaveBeenCalled();
    });

    it('counts the schema of a property named like a data keyword', () => {
        const info = vi.spyOn(log, 'info').mockImplementation(() => undefined);
        const { validate } = compileUntrustedSchema({
            type: 'object',
            properties: { default: { anyOf: Array.from({ length: MAX_VALIDATED_SCHEMA_OBJECTS }, () => false) } },
            required: ['startUrls'],
        });

        expect(validate({ maxResults: '3' })).toBe(true);
        expect(info).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ exceededLimit: 'nested-objects' }),
        );
    });

    it('logs the skip again when the schema is served from the cache', () => {
        const info = vi.spyOn(log, 'info').mockImplementation(() => undefined);
        const schema = buildSchemaWithProperties(MAX_VALIDATED_SCHEMA_OBJECTS + 1);
        compileUntrustedSchema(schema);
        compileUntrustedSchema(schema);

        expect(info).toHaveBeenCalledTimes(2);
    });
});

describe('buildApifySpecificProperties', () => {
    it('adds resource picker structure to array items with editor resourcePicker', () => {
        const properties: Record<string, SchemaProperties> = {
            resources: {
                type: 'array',
                title: 'Resources',
                description: 'Array of resources',
                editor: 'resourcePicker',
            },
            otherProp: {
                type: 'string',
                title: 'Other property',
                description: 'Some other property',
            },
        };

        const result = buildApifySpecificProperties(properties);

        // Check that resourcePicker array has proper item structure (string type)

        expect(result.resources.items).toBeDefined();
        expect(result.resources.items?.type).toBe('string');
        expect(result.resources.items?.title).toBeDefined();
        expect(result.resources.items?.description).toBeDefined();

        expect(result.otherProp).toEqual(properties.otherProp);
    });
    it('adds key and value structure to array items with editor keyValue', () => {
        const properties: Record<string, SchemaProperties> = {
            keyValuePairs: {
                type: 'array',
                title: 'Key-Value Pairs',
                description: 'Array of key-value pairs',
                editor: 'keyValue',
            },
            otherProp: {
                type: 'string',
                title: 'Other property',
                description: 'Some other property',
            },
        };

        const result = buildApifySpecificProperties(properties);

        // Check that keyValue array has proper item structure
        expect(result.keyValuePairs.items).toBeDefined();
        expect(result.keyValuePairs.items?.type).toBe('object');
        expect(result.keyValuePairs.items?.properties?.key).toBeDefined();
        expect(result.keyValuePairs.items?.properties?.key.type).toBe('string');
        expect(result.keyValuePairs.items?.properties?.value).toBeDefined();
        expect(result.keyValuePairs.items?.properties?.value.type).toBe('string');

        expect(result.otherProp).toEqual(properties.otherProp);
    });
    it('adds globs structure to array items with editor globs', () => {
        const properties: Record<string, SchemaProperties> = {
            globs: {
                type: 'array',
                title: 'Globs',
                description: 'Globs array',
                editor: 'globs',
            },
            otherProp: {
                type: 'string',
                title: 'Other property',
                description: 'Some other property',
            },
        };

        const result = buildApifySpecificProperties(properties);

        // Check that globs array has proper item structure
        expect(result.globs.items).toBeDefined();
        expect(result.globs.items?.type).toBe('object');
        expect(result.globs.items?.properties?.glob).toBeDefined();
        expect(result.globs.items?.properties?.glob.type).toBe('string');
        expect(result.globs.items?.properties?.method).toBeDefined();
        expect(result.globs.items?.properties?.method.type).toBe('string');
        expect(result.globs.items?.properties?.payload).toBeDefined();
        expect(result.globs.items?.properties?.payload.type).toBe('string');
        expect(result.globs.items?.properties?.userData).toBeDefined();
        expect(result.globs.items?.properties?.userData.type).toBe('object');
        expect(result.globs.items?.properties?.headers).toBeDefined();
        expect(result.globs.items?.properties?.headers.type).toBe('object');

        expect(result.otherProp).toEqual(properties.otherProp);
    });
    it('adds pseudoUrls structure to array items with items.editor pseudoUrls', () => {
        const properties: Record<string, SchemaProperties> = {
            pseudoUrls: {
                type: 'array',
                title: 'PseudoUrls',
                description: 'PseudoUrls array',
                editor: 'pseudoUrls',
            },
            otherProp: {
                type: 'string',
                title: 'Other property',
                description: 'Some other property',
            },
        };

        const result = buildApifySpecificProperties(properties);

        // Check that pseudoUrls array has proper item structure
        expect(result.pseudoUrls.items).toBeDefined();
        expect(result.pseudoUrls.items?.type).toBe('object');
        expect(result.pseudoUrls.items?.properties?.purl).toBeDefined();
        expect(result.pseudoUrls.items?.properties?.purl.type).toBe('string');
        expect(result.pseudoUrls.items?.properties?.method).toBeDefined();
        expect(result.pseudoUrls.items?.properties?.method.type).toBe('string');
        expect(result.pseudoUrls.items?.properties?.payload).toBeDefined();
        expect(result.pseudoUrls.items?.properties?.payload.type).toBe('string');
        expect(result.pseudoUrls.items?.properties?.userData).toBeDefined();
        expect(result.pseudoUrls.items?.properties?.userData.type).toBe('object');
        expect(result.pseudoUrls.items?.properties?.headers).toBeDefined();
        expect(result.pseudoUrls.items?.properties?.headers.type).toBe('object');

        expect(result.otherProp).toEqual(properties.otherProp);
    });
    it('adds useApifyProxy, apifyProxyGroups, and proxyUrls properties to proxy objects', () => {
        const properties: Record<string, SchemaProperties> = {
            proxy: {
                type: 'object',
                editor: 'proxy',
                title: 'Proxy configuration',
                description: 'Proxy settings',
                properties: {},
            },
            otherProp: {
                type: 'string',
                title: 'Other property',
                description: 'Some other property',
            },
        };

        const result = buildApifySpecificProperties(properties);

        // Check that proxy object has useApifyProxy property
        expect(result.proxy.properties).toBeDefined();
        expect(result.proxy.properties?.useApifyProxy).toBeDefined();
        expect(result.proxy.properties?.useApifyProxy.type).toBe('boolean');
        expect(result.proxy.properties?.useApifyProxy.default).toBe(true);
        expect(result.proxy.required).toContain('useApifyProxy');

        // Check that proxy object has apifyProxyGroups property
        expect(result.proxy.properties?.apifyProxyGroups).toBeDefined();
        expect(result.proxy.properties?.apifyProxyGroups.type).toBe('array');
        expect(result.proxy.properties?.apifyProxyGroups.items).toBeDefined();
        expect(result.proxy.properties?.apifyProxyGroups.items?.enum).toEqual(['RESIDENTIAL', 'DATACENTER']);

        // Check that proxy object has proxyUrls property
        expect(result.proxy.properties?.proxyUrls).toBeDefined();
        expect(result.proxy.properties?.proxyUrls.type).toBe('array');
        expect(result.proxy.properties?.proxyUrls.items).toBeDefined();
        expect(result.proxy.properties?.proxyUrls.items?.type).toBe('string');

        expect(result.otherProp).toEqual(properties.otherProp);
    });

    it('adds URL structure to requestListSources array items', () => {
        const properties: Record<string, SchemaProperties> = {
            sources: {
                type: 'array',
                editor: 'requestListSources',
                title: 'Request list sources',
                description: 'Sources to scrape',
            },
            otherProp: {
                type: 'string',
                title: 'Other property',
                description: 'Some other property',
            },
        };

        const result = buildApifySpecificProperties(properties);

        // Check that requestListSources array has proper item structure
        expect(result.sources.items).toBeDefined();
        expect(result.sources.items?.type).toBe('object');
        expect(result.sources.items?.properties?.url).toBeDefined();
        expect(result.sources.items?.properties?.url.type).toBe('string');

        expect(result.otherProp).toEqual(properties.otherProp);
    });

    it("does not modify properties that don't match special cases", () => {
        const properties: Record<string, SchemaProperties> = {
            regularObject: {
                type: 'object',
                title: 'Regular object',
                description: 'A regular object without special editor',
                properties: {
                    subProp: {
                        type: 'string',
                        title: 'Sub property',
                        description: 'Sub property description',
                    },
                },
            },
            regularArray: {
                type: 'array',
                title: 'Regular array',
                description: 'A regular array without special editor',
                items: {
                    type: 'string',
                    title: 'Item',
                    description: 'Item description',
                },
            },
        };

        const result = buildApifySpecificProperties(properties);

        // Check that regular properties remain unchanged
        expect(result).toEqual(properties);
    });

    it('handles empty properties object', () => {
        const properties: Record<string, SchemaProperties> = {};
        const result = buildApifySpecificProperties(properties);
        expect(result).toEqual({});
    });
});

describe('markInputPropertiesAsRequired', () => {
    it('adds REQUIRED prefix to required properties', () => {
        const input: ActorInputSchema = {
            title: 'Test Schema',
            type: 'object',
            required: ['requiredProp1', 'requiredProp2'],
            properties: {
                requiredProp1: {
                    type: 'string',
                    title: 'Required Property 1',
                    description: 'This is required',
                },
                requiredProp2: {
                    type: 'number',
                    title: 'Required Property 2',
                    description: 'This is also required',
                },
                optionalProp: {
                    type: 'boolean',
                    title: 'Optional Property',
                    description: 'This is optional',
                },
            },
        };

        const result = markInputPropertiesAsRequired(input);

        // Check that required properties have REQUIRED prefix
        expect(result.requiredProp1.description).toContain('**REQUIRED**');
        expect(result.requiredProp2.description).toContain('**REQUIRED**');

        // Check that optional properties remain unchanged
        expect(result.optionalProp.description).toBe('This is optional');
    });

    it('handles input without required fields', () => {
        const input: ActorInputSchema = {
            title: 'Test Schema',
            type: 'object',
            properties: {
                prop1: {
                    type: 'string',
                    title: 'Property 1',
                    description: 'Description 1',
                },
                prop2: {
                    type: 'number',
                    title: 'Property 2',
                    description: 'Description 2',
                },
            },
        };

        const result = markInputPropertiesAsRequired(input);

        // Check that no properties were modified
        expect(result).toEqual(input.properties);
    });

    it('handles empty required array', () => {
        const input: ActorInputSchema = {
            title: 'Test Schema',
            type: 'object',
            required: [],
            properties: {
                prop1: {
                    type: 'string',
                    title: 'Property 1',
                    description: 'Description 1',
                },
            },
        };

        const result = markInputPropertiesAsRequired(input);

        // Check that no properties were modified
        expect(result).toEqual(input.properties);
    });
});

describe('Actor text printed inline', () => {
    it.each([
        ['line feeds', 'First line.\n\n  Second line.\r\nThird line.'],
        ['line separators', 'First line.\u2028Second line.\u2029Third line.'],
        ['next-line characters', 'First line.\u0085Second line.\u0085 \u0085Third line.'],
    ])('joins lines split by %s with single spaces', (_, text) => {
        expect(formatInlineActorText(text)).toBe('First line. Second line. Third line.');
    });

    it('keeps a one-line text within the cap unchanged', () => {
        const text = 'Scrapes  product pages\tfrom e-shops.';

        expect(formatInlineActorText(text)).toBe(text);
    });

    it('cuts a text over the cap at the last complete sentence and ends it with an ellipsis', () => {
        const text = `Complete sentence. ${'x'.repeat(ACTOR_MAX_DESCRIPTION_LENGTH)}`;

        expect(formatInlineActorText(text)).toBe('Complete sentence.…');
    });

    it('does not end a cut text with half of a character', () => {
        const text = `${'x'.repeat(ACTOR_MAX_DESCRIPTION_LENGTH - 1)}😀 more`;

        expect(formatInlineActorText(text)).toBe(`${'x'.repeat(ACTOR_MAX_DESCRIPTION_LENGTH - 1)}…`);
    });
});

// Linear time takes a few milliseconds here; the bound only catches time that grows faster than the length.
describe('Actor text printed inline runs in linear time', () => {
    it.each([
        ['space run', `${' '.repeat(100_000)}x`],
        ['tab run', `${'\t'.repeat(100_000)}x`],
    ])('formats a 100,000-character %s within a second', (_, text) => {
        const startedAt = performance.now();
        formatInlineActorText(text);

        expect(performance.now() - startedAt).toBeLessThan(1000);
    });
});

describe('shortenProperties', () => {
    it('truncates long descriptions', () => {
        const longDescription = 'a'.repeat(ACTOR_MAX_DESCRIPTION_LENGTH + 100);
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description: longDescription,
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1.description.endsWith('…\n\n[Description truncated]')).toBe(true);
    });

    it('keeps the last complete sentence before a partial URL', () => {
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description: `Complete sentence. ${'https://example.com/path?query=value'.repeat(20)}`,
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1.description).toBe('Complete sentence.\n\n[Description truncated]');
    });

    it('keeps a complete last word when the overflow is the next word', () => {
        const description = `${'x'.repeat(494)} hello more`;
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description,
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1.description).toContain('hello');
        expect(result.prop1.description).not.toContain('more');
        expect(result.prop1.description.endsWith('…\n\n[Description truncated]')).toBe(true);
    });

    it('keeps a sentence that ends at the exact cap', () => {
        const description = `${'x'.repeat(ACTOR_MAX_DESCRIPTION_LENGTH - 1)}. more text that exceeds the cap`;
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description,
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1.description).toBe(
            `${'x'.repeat(ACTOR_MAX_DESCRIPTION_LENGTH - 1)}.\n\n[Description truncated]`,
        );
    });

    it('does not modify descriptions that are within limits', () => {
        const description = 'This is a normal description';
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description,
            },
        };

        const result = shortenProperties(properties);

        // Check that description was not modified
        expect(result.prop1.description).toBe(description);
    });

    it('keeps the enum in full, blanks included, with no note, when every value fits under the cap', () => {
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description: 'Property with enum',
                enum: ['a', '', 'b', 'c'],
                enumTitles: ['A', 'None', 'B', 'C'],
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1.enum).toEqual(['a', '', 'b', 'c']);
        expect(result.prop1.enumTitles).toEqual(['A', 'None', 'B', 'C']);
        expect(result.prop1.description).toBe('Property with enum');
    });

    it('drops enumTitles together with an enum that does not fit, including on items', () => {
        const values = Array.from({ length: 300 }, (_, i) => `value-${i}`);
        const titles = values.map((value) => `Title of ${value}`);
        const properties: Record<string, SchemaProperties> = {
            single: { type: 'string', title: 'Single', description: 'Single', enum: values, enumTitles: titles },
            multi: {
                type: 'array',
                title: 'Multi',
                description: 'Multi',
                items: { type: 'string', title: 'Item', description: 'Item', enum: values, enumTitles: titles },
            },
        };

        const result = shortenProperties(properties);

        expect(result.single).not.toHaveProperty('enum');
        expect(result.single).not.toHaveProperty('enumTitles');
        expect(result.multi.items).not.toHaveProperty('enum');
        expect(result.multi.items).not.toHaveProperty('enumTitles');
    });

    it('drops only the enumTitles when the enum fits but its titles do not', () => {
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description: 'Property 1',
                enum: ['us', 'de'],
                enumTitles: ['a'.repeat(ACTOR_ENUM_MAX_LENGTH), 'Germany'],
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1.enum).toEqual(['us', 'de']);
        expect(result.prop1).not.toHaveProperty('enumTitles');
    });

    it('drops enumSuggestedValues over the cap without a note', () => {
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description: 'Property 1',
                enumSuggestedValues: Array.from({ length: 300 }, (_, i) => `suggestion-${i}`),
                enumTitles: Array.from({ length: 300 }, (_, i) => `S${i}`),
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1).not.toHaveProperty('enumSuggestedValues');
        expect(result.prop1).not.toHaveProperty('enumTitles');
        expect(result.prop1.description).toBe('Property 1');
    });

    it('drops the enum entirely (not partially) when the values don\u2019t fit the cap as a whole, noting a few examples', () => {
        // Create an enum with many values to exceed the character limit
        const value = 'enum-value-';
        const description =
            'You can limit the places that are scraped based on the Category filter; you can choose as many categories ' +
            'for one flat fee for the whole field. ⚠️ Using categories can sometimes lead to false negatives, as many ' +
            "places do not properly categorize themselves, and there are over <a href='https://api.apify.com/v2/" +
            "key-value-stores/epxZwNRgmnzzBpNJd/records/categories'> 4,000</a> available categories which Google Maps " +
            'has. Using categories might filter out places that you’d like to scrape. To avoid this problem, use categories carefully.';
        const enumValues = Array.from(
            { length: Math.ceil(ACTOR_ENUM_MAX_LENGTH / value.length) + 1 },
            (_, i) => `${value}${i}`,
        );
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description,
                enum: enumValues,
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1).not.toHaveProperty('enum');
        expect(result.prop1.description).toContain(
            `scrape.\n\n[Description truncated]\n\nThe complete list of accepted values is too long to include. Examples: ${enumValues[0]}`,
        );
        expect(result.prop1.description).toContain(`Examples: ${enumValues.slice(0, 10).join(', ')}.`);
        expect(result.prop1.description).not.toContain(enumValues[10]);
        expect(result.prop1.description).not.toContain('To avoid');
    });

    it('only shows complete accepted values as examples when dropping an enum', () => {
        const longValue = 'a'.repeat(61);
        const enumValues = Array.from({ length: 40 }, (_, i) => `${longValue}${i}`);
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description: 'Property with enum',
                enum: enumValues,
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1).not.toHaveProperty('enum');
        expect(result.prop1.description).toContain('The complete list of accepted values is too long to include.');
        expect(result.prop1.description).not.toContain('Examples:');
    });

    it('keeps items.enum in full, with no note, when every value fits under the cap', () => {
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'array',
                title: 'Property 1',
                description: 'Property with items.enum',
                items: {
                    type: 'string',
                    title: 'Item',
                    description: 'Item description',
                    enum: ['a', 'b', 'c'],
                },
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1.items?.enum).toEqual(['a', 'b', 'c']);
        expect(result.prop1.description).toBe('Property with items.enum');
    });

    it('drops items.enum entirely (not partially) when the values don\u2019t fit the cap as a whole, noting a few examples', () => {
        // Create an enum with many values to exceed the character limit
        const value = 'enum-value-';
        const enumValues = Array.from(
            { length: Math.ceil(ACTOR_ENUM_MAX_LENGTH / value.length) + 1 },
            (_, i) => `${value}${i}`,
        );
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'array',
                title: 'Property 1',
                description: 'Property with items.enum',
                items: {
                    type: 'string',
                    title: 'Item',
                    description: 'Item description',
                    enum: enumValues,
                },
            },
        };

        const result = shortenProperties(properties);

        expect(result.prop1.items).not.toHaveProperty('enum');
        expect(result.prop1.description).toContain('The complete list of accepted values is too long to include.');
        expect(result.prop1.description).toContain(enumValues[0]);
    });

    it('handles properties without enum or items.enum', () => {
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description: 'Regular property',
            },
            prop2: {
                type: 'array',
                title: 'Property 2',
                description: 'Array property',
                items: {
                    type: 'string',
                    title: 'Item',
                    description: 'Item description',
                },
            },
        };

        const result = shortenProperties(properties);

        // Check that properties were not modified
        expect(result).toEqual(properties);
    });

    it('handles empty enum arrays', () => {
        const properties: Record<string, SchemaProperties> = {
            prop1: {
                type: 'string',
                title: 'Property 1',
                description: 'Property with empty enum',
                enum: [],
            },
            prop2: {
                type: 'array',
                title: 'Property 2',
                description: 'Array with empty items.enum',
                items: {
                    type: 'string',
                    title: 'Item',
                    description: 'Item description',
                    enum: [],
                },
            },
        };

        const result = shortenProperties(properties);

        // Check that properties were not modified
        expect(result).toEqual(properties);
    });
});

describe('encodeSchemaPropertyNames', () => {
    const longName = 'information-communication-technology-product-management-development';
    const schema = {
        type: 'object',
        required: ['foo.bar', 'baz', longName],
        properties: {
            'foo.bar': { type: 'string', title: 'Foo Bar', description: 'desc' },
            baz: { type: 'number', title: 'Baz', description: 'desc2' },
            'Proxy config': { type: 'object', title: 'Proxy', description: 'desc3' },
            'filter:twimg': { type: 'boolean', title: 'Filter', description: 'desc4' },
            [longName]: { type: 'boolean', title: 'Long', description: 'desc5' },
        },
    };

    it('serves every field name as [a-zA-Z0-9_-]{1,64}, renaming required alike', () => {
        const { schema: served } = encodeSchemaPropertyNames(schema);
        const names = Object.keys(served.properties);
        expect(names[0]).toBe('foo-dot-bar');
        expect(names[1]).toBe('baz');
        for (const name of names) expect(name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
        expect(names).toHaveLength(5);
        expect(served.required).toEqual(['foo-dot-bar', 'baz', names[4]]);
        expect(schema.properties).toHaveProperty('foo.bar');
    });

    it('maps each served name back to the Actor field name', () => {
        const { schema: served, actorPropertyNameByServedName } = encodeSchemaPropertyNames(schema);
        const args = Object.fromEntries(Object.keys(served.properties).map((name, index) => [name, index]));
        expect(decodePropertyNames(args, actorPropertyNameByServedName ?? new Map())).toEqual({
            'foo.bar': 0,
            baz: 1,
            'Proxy config': 2,
            'filter:twimg': 3,
            [longName]: 4,
        });
    });

    it('keeps names apart that would be served alike, including a renamed name another field already has', () => {
        const actorNames = ['a b', 'a:b', 'a-dot-b', 'a.b'];
        const { schema: served, actorPropertyNameByServedName } = encodeSchemaPropertyNames({
            type: 'object',
            properties: Object.fromEntries(actorNames.map((name) => [name, { type: 'string' }])),
        });
        const servedNames = Object.keys(served.properties);

        expect(servedNames).toHaveLength(4);
        expect(servedNames).toContain('a-dot-b');
        const args = Object.fromEntries(servedNames.map((name) => [name, true]));
        expect(Object.keys(decodePropertyNames(args, actorPropertyNameByServedName ?? new Map()))).toEqual(
            expect.arrayContaining(actorNames),
        );
    });

    it('returns no map when every name is already accepted', () => {
        const plain = { type: 'object', properties: { foo: { type: 'string', title: 'Foo', description: 'desc' } } };
        expect(encodeSchemaPropertyNames(plain).actorPropertyNameByServedName).toBeUndefined();
    });
});

// ----------------------
// Tests for transformActorInputSchemaProperties
// ----------------------
describe('transformActorInputSchemaProperties', () => {
    it('correctly transforms a schema with all Apify-specific types and features', () => {
        const input: ActorInputSchema = {
            title: 'Complex Schema',
            type: 'object',
            required: [
                'resourcePicker',
                'keyValue',
                'globs',
                'pseudoUrls',
                'proxy',
                'requestListSources',
                'simpleString',
                'enumString',
                'arrayOfStrings',
                'dotted.name',
            ],
            properties: {
                resourcePicker: {
                    type: 'array',
                    title: 'Resource Picker',
                    description: 'Pick a resource',
                    editor: 'resourcePicker',
                },
                keyValue: {
                    type: 'array',
                    title: 'Key Value',
                    description: 'Key value pairs',
                    editor: 'keyValue',
                },
                globs: {
                    type: 'array',
                    title: 'Globs',
                    description: 'Globs array',
                    editor: 'globs',
                },
                pseudoUrls: {
                    type: 'array',
                    title: 'PseudoUrls',
                    description: 'PseudoUrls array',
                    editor: 'pseudoUrls',
                },
                proxy: {
                    type: 'object',
                    title: 'Proxy',
                    description: 'Proxy config',
                    editor: 'proxy',
                    properties: {},
                },
                requestListSources: {
                    type: 'array',
                    title: 'Request List Sources',
                    description: 'Sources',
                    editor: 'requestListSources',
                },
                simpleString: {
                    type: 'string',
                    title: 'Simple String',
                    description: 'A simple string',
                },
                enumString: {
                    type: 'string',
                    title: 'Enum String',
                    description: 'A string with enum',
                    enum: ['A', 'B', 'C'],
                    default: 'A',
                },
                arrayOfStrings: {
                    type: 'array',
                    title: 'Array of Strings',
                    description: 'An array of strings',
                    prefill: ['foo', 'bar'],
                },
                'dotted.name': {
                    type: 'number',
                    title: 'Dotted Name',
                    description: 'A property with a dot in its name',
                },
            },
        };

        const result = transformActorInputSchemaProperties(input);

        // Resource Picker
        expect(result.resourcePicker).toBeDefined();
        expect(result.resourcePicker.items).toBeDefined();
        expect(result.resourcePicker.items?.type).toBe('string');
        expect(result.resourcePicker.description).toContain('**REQUIRED**');

        // Key Value
        expect(result.keyValue).toBeDefined();
        expect(result.keyValue.items).toBeDefined();
        expect(result.keyValue.items?.type).toBe('object');
        expect(result.keyValue.items?.properties?.key).toBeDefined();
        expect(result.keyValue.items?.properties?.value).toBeDefined();
        expect(result.keyValue.description).toContain('**REQUIRED**');

        // Globs
        expect(result.globs).toBeDefined();
        expect(result.globs.items).toBeDefined();
        expect(result.globs.items?.properties?.glob).toBeDefined();
        expect(result.globs.items?.properties?.userData).toBeDefined();
        expect(result.globs.description).toContain('**REQUIRED**');

        // PseudoUrls
        expect(result.pseudoUrls).toBeDefined();
        expect(result.pseudoUrls.items).toBeDefined();
        expect(result.pseudoUrls.items?.properties?.purl).toBeDefined();
        expect(result.pseudoUrls.items?.properties?.method).toBeDefined();
        expect(result.pseudoUrls.description).toContain('**REQUIRED**');

        // Proxy
        expect(result.proxy).toBeDefined();
        expect(result.proxy.properties?.useApifyProxy).toBeDefined();
        expect(result.proxy.properties?.apifyProxyGroups).toBeDefined();
        expect(result.proxy.properties?.proxyUrls).toBeDefined();
        expect(result.proxy.required).toContain('useApifyProxy');
        expect(result.proxy.description).toContain('**REQUIRED**');

        // Request List Sources
        expect(result.requestListSources).toBeDefined();
        expect(result.requestListSources.items).toBeDefined();
        expect(result.requestListSources.items?.properties?.url).toBeDefined();
        expect(result.requestListSources.description).toContain('**REQUIRED**');

        // Simple String
        expect(result.simpleString).toBeDefined();
        expect(result.simpleString.type).toBe('string');
        expect(result.simpleString.description).toContain('**REQUIRED**');

        // Enum String — kept in full (fits the cap); no "Possible values" duplication with `enum`.
        expect(result.enumString).toBeDefined();
        expect(result.enumString.enum).toEqual(['A', 'B', 'C']);
        expect(result.enumString.description).not.toContain('Possible values:');
        expect(result.enumString.description).toContain('Example values:');
        expect(result.enumString.description).toContain('**REQUIRED**');

        // Array of Strings
        expect(result.arrayOfStrings).toBeDefined();
        expect(result.arrayOfStrings.items).toBeDefined();
        expect(result.arrayOfStrings.items?.type).toBe('string');
        expect(result.arrayOfStrings.description).toContain('**REQUIRED**');
    });
    it('applies all transformations in the correct order', () => {
        const input = {
            title: 'Test',
            type: 'object',
            required: ['foo.bar', 'enumProp'],
            properties: {
                'foo.bar': {
                    type: 'string',
                    title: 'Foo Bar',
                    description: 'desc',
                },
                proxy: {
                    type: 'object',
                    editor: 'proxy',
                    title: 'Proxy',
                    description: 'Proxy desc',
                    properties: {},
                },
                sources: {
                    type: 'array',
                    editor: 'requestListSources',
                    title: 'Sources',
                    description: 'Sources desc',
                },
                enumProp: {
                    type: 'string',
                    title: 'Enum',
                    description: 'Enum desc',
                    enum: Array.from({ length: 30 }, (_, i) => `val${i}`),
                },
                longDesc: {
                    type: 'string',
                    title: 'Long',
                    description: 'a'.repeat(ACTOR_MAX_DESCRIPTION_LENGTH + 10),
                },
            },
        };
        const result = transformActorInputSchemaProperties(input);
        // 1. markInputPropertiesAsRequired: required fields get **REQUIRED** in description
        expect(result['foo.bar'].description).toContain('**REQUIRED**');
        expect(result.enumProp.description).toContain('**REQUIRED**');
        // 2. buildNestedProperties: proxy gets useApifyProxy, sources gets url
        expect(result.proxy.properties).toBeDefined();
        expect(result.proxy.properties?.useApifyProxy).toBeDefined();
        expect(result.sources.items).toBeDefined();
        expect(result.sources.items?.properties?.url).toBeDefined();
        // 3. Upstream keys pass through, except the Console-only ones: 'foo.bar' only declares title/description/type.
        expect(Object.keys(result['foo.bar']).sort()).toEqual(['description', 'title', 'type']);
        // 4. shortenProperties: longDesc is truncated and the fitting enum stays whole.
        expect(result.longDesc.description.endsWith('…\n\n[Description truncated]')).toBe(true);
        expect(result.enumProp.enum).toEqual(input.properties.enumProp.enum);
        // 5. Enum fits the cap (30 short values) — kept in full, no "Possible values" duplication.
        expect(result.enumProp.description).not.toMatch(/Possible values:/);
    });

    it('handles input with no required, no enums, no dots', () => {
        const input = {
            title: 'Simple',
            type: 'object',
            properties: {
                simple: {
                    type: 'string',
                    title: 'Simple',
                    description: 'desc',
                },
            },
        };
        const result = transformActorInputSchemaProperties(input);
        expect(result.simple.description).toBe('desc');
        expect(result.simple.enum).toBeUndefined();
        expect(result.simple).toBeDefined();
    });

    it('does not mutate the input object', () => {
        const input = {
            title: 'Immut',
            type: 'object',
            required: ['foo'],
            properties: {
                foo: { type: 'string', title: 'Foo', description: 'desc' },
            },
        };
        const inputCopy = JSON.parse(JSON.stringify(input));
        transformActorInputSchemaProperties(input);
        expect(input).toEqual(inputCopy);
    });

    it('builds array items property correctly for stringList editor with place IDs', () => {
        const input: ActorInputSchema = {
            type: 'object',
            schemaVersion: 1,
            properties: {
                placeIds: {
                    title: '🗃 Place IDs',
                    type: 'array',
                    description: 'List of place IDs.',
                    editor: 'stringList',
                },
            },
        };

        const result = transformActorInputSchemaProperties(input);

        // Verify that array items type was correctly inferred and set
        expect(result.placeIds.type).toBe('array');
        expect(result.placeIds.items).toBeDefined();
        expect(result.placeIds.items?.type).toBe('string');
        expect(result.placeIds.items?.title).toBe('🗃 Place IDs');
        expect(result.placeIds.items?.description).toBe(input.properties.placeIds.description);

        // Verify that the property name was encoded (dots replaced with -dot-)
        expect(result.placeIds).toBeDefined();

        // Verify that other transformations were applied
        expect(result.placeIds.title).toBe('🗃 Place IDs');
        expect(result.placeIds.description).toBe(input.properties.placeIds.description);
    });
});

describe('inferArrayItemType', () => {
    it('infers array item type from editor', () => {
        const property = {
            type: 'array',
            editor: 'stringList',
            title: '',
            description: '',
            enum: [],
            default: '',
            prefill: '',
        };
        expect(inferArrayItemType(property)).toBe('string');
    });

    it('infers string type for stringList editor with place IDs input', () => {
        const property: SchemaProperties = {
            title: 'Place IDs',
            type: 'array',
            description: 'List of place IDs.',
            editor: 'stringList',
        };

        expect(inferArrayItemType(property)).toBe('string');
    });

    it.each(['requestListSources', 'globs'])('infers object items for the %s editor', (editor) => {
        expect(inferArrayItemType({ title: 'T', type: 'array', description: 'D', editor })).toBe('object');
    });
});

describe('inferArrayItemsTypeIfMissing', () => {
    it('infers and sets items type for array property with stringList editor', () => {
        const properties: { [key: string]: SchemaProperties } = {
            placeIds: {
                title: '🗃 Place IDs',
                type: 'array',
                description: 'List of place IDs.',
                editor: 'stringList',
            },
        };

        const result = inferArrayItemsTypeIfMissing(properties);

        expect(result.placeIds.items).toBeDefined();
        expect(result.placeIds.items?.type).toBe('string');
        expect(result.placeIds.items?.title).toBe('🗃 Place IDs');
        expect(result.placeIds.items?.description).toBe(properties.placeIds.description);
    });

    it('does not modify array properties that already have items.type defined', () => {
        const properties: { [key: string]: SchemaProperties } = {
            existingArray: {
                title: 'Existing Array',
                type: 'array',
                description: 'Array with existing items type',
                items: {
                    type: 'number',
                    title: 'Number Item',
                    description: 'A number item',
                },
            },
        };

        const result = inferArrayItemsTypeIfMissing(properties);

        expect(result.existingArray.items?.type).toBe('number');
        expect(result.existingArray.items?.title).toBe('Number Item');
        expect(result.existingArray.items?.description).toBe('A number item');
    });
});

describe('getToolFullName', () => {
    it('returns actorFullName for actor tools', () => {
        const tool = {
            type: TOOL_TYPE.ACTOR,
            name: 'actor-web-scraper-by-apify',
            actorFullName: 'apify/web-scraper',
        } as unknown as ToolEntry;
        expect(getToolFullName(tool)).toBe('apify/web-scraper');
    });

    it('returns name for internal tools', () => {
        const tool = { type: TOOL_TYPE.INTERNAL, name: 'store-search' } as unknown as ToolEntry;
        expect(getToolFullName(tool)).toBe('store-search');
    });

    it('returns name for actor-mcp tools', () => {
        const tool = {
            type: TOOL_TYPE.ACTOR_MCP,
            name: 'mcp-tool-search',
            actorId: 'apify/example-mcp-server',
        } as unknown as ToolEntry;
        expect(getToolFullName(tool)).toBe('mcp-tool-search');
    });
});

describe('extractActorName', () => {
    it('returns actorFullName for actor tools', () => {
        const tool = { type: TOOL_TYPE.ACTOR, actorFullName: 'apify/web-scraper' } as unknown as ToolEntry;
        expect(extractActorName(tool)).toBe('apify/web-scraper');
    });

    it('returns actorFullName for actor-mcp tools', () => {
        const tool = {
            type: TOOL_TYPE.ACTOR_MCP,
            actorId: 'Iei3c51WbI7eKwgSg',
            actorFullName: 'apify/example-mcp-server',
        } as unknown as ToolEntry;
        expect(extractActorName(tool)).toBe('apify/example-mcp-server');
    });

    it('parses actor name from call-actor args', () => {
        const tool = { type: TOOL_TYPE.INTERNAL, name: 'call-actor' } as unknown as ToolEntry;
        expect(extractActorName(tool, { actor: 'apify/web-scraper' })).toBe('apify/web-scraper');
    });

    it('strips :toolName suffix from call-actor args', () => {
        const tool = { type: TOOL_TYPE.INTERNAL, name: 'call-actor' } as unknown as ToolEntry;
        expect(extractActorName(tool, { actor: 'apify/example-mcp-server:add' })).toBe('apify/example-mcp-server');
    });

    // call-actor runs the name after the same clean-up, so telemetry records the Actor that ran.
    it('returns the cleaned-up name for a quoted actor arg', () => {
        const tool = { type: TOOL_TYPE.INTERNAL, name: 'call-actor' } as unknown as ToolEntry;
        expect(extractActorName(tool, { actor: '"apify / web-scraper"' })).toBe('apify/web-scraper');
    });

    // The args are read before validation.
    it('returns undefined for an actor arg longer than the argument limit', () => {
        const tool = { type: TOOL_TYPE.INTERNAL, name: 'call-actor' } as unknown as ToolEntry;
        expect(extractActorName(tool, { actor: 'a'.repeat(RESOURCE_ID_OR_NAME_MAX_LENGTH + 1) })).toBeUndefined();
    });

    // A client config pasted as the Actor name reaches telemetry and the logs unless it is dropped here.
    it('returns undefined for an actor arg that is not an Actor ID or name', () => {
        const tool = { type: TOOL_TYPE.INTERNAL, name: 'call-actor' } as unknown as ToolEntry;
        expect(extractActorName(tool, { actor: '--header "Authorization: Bearer secret-value"' })).toBeUndefined();
    });

    it('returns undefined for internal tools without actor arg', () => {
        const tool = { type: TOOL_TYPE.INTERNAL, name: 'store-search' } as unknown as ToolEntry;
        expect(extractActorName(tool)).toBeUndefined();
    });
});

describe('the Actor interface a tool call goes through', () => {
    it.each([
        ['an Actor run tool', { type: TOOL_TYPE.ACTOR } as unknown as ToolEntry, {}, 'input'],
        ['a proxied MCP tool', { type: TOOL_TYPE.ACTOR_MCP } as unknown as ToolEntry, {}, 'mcp'],
        ["a Server Actor's own tool", { type: TOOL_TYPE.ACTOR_SERVER } as unknown as ToolEntry, {}, 'server'],
        ['call-actor with an Actor', callActor, { actor: 'apify/rag-web-browser' }, 'input'],
        ['call-actor with an MCP tool of an Actor', callActor, { actor: 'apify/example-mcp-server:add' }, 'mcp'],
        ['send-server-actor-request', sendServerActorRequest, { actor: 'apify/web-fetch' }, 'server'],
        ['call-actor-mcp-tool', callActorMcpTool, { actor: 'apify/example-mcp-server' }, 'mcp'],
        ['fetch-actor-mcp-tool-list', fetchActorMcpToolList, { actor: 'apify/example-mcp-server' }, 'mcp'],
        ['a tool that calls no Actor', fetchActorDetails, { actor: 'apify/web-fetch' }, undefined],
    ] as const)('is read for %s', (_label, tool, args, expected) => {
        expect(extractActorInterface(tool, args)).toBe(expected);
    });
});

describe('buildActorInputSchema + getToolPublicFieldOnly pipeline', () => {
    // Regression: #637 — end-to-end check that required fields survive the full pipeline.
    it('keeps `query` in required across the full tools/list pipeline for a rag-web-browser-shaped schema', () => {
        const upstream: ActorInputSchema = {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    title: 'Search term or URL',
                    description: 'Enter Google Search keywords or a URL.',
                    prefill: 'web browser for RAG pipelines',
                },
                maxResults: {
                    type: 'integer',
                    title: 'Maximum results',
                    description: 'Max organic results to return.',
                    default: 3,
                },
            },
            required: ['query'],
        };

        const inputSchema = buildActorInputSchema(upstream);

        const tool = {
            name: 'apify--rag-web-browser',
            description: 'RAG web browser',
            inputSchema,
        } as ToolBase;

        const pub = getToolPublicFieldOnly(tool);
        const schema = pub.inputSchema as {
            required?: string[];
            properties?: Record<string, { description?: string; prefill?: unknown }>;
        };

        expect(schema.required).toEqual(['query']);
        expect(schema.properties?.query?.description).toMatch(/^\*\*REQUIRED\*\*/);
        expect(schema.properties?.maxResults?.description).not.toMatch(/^\*\*REQUIRED\*\*/);
        expect(schema.properties?.query).not.toHaveProperty('prefill');
        expect(schema.properties?.query).toMatchObject({ examples: ['web browser for RAG pipelines'] });
    });

    // Regression: top-level constraints were stripped, so the agent never saw them and AJV never enforced them.
    it("keeps the Actor's input constraints in the tool schema and enforces them", () => {
        // `SchemaProperties` does not list the constraint keywords; the transform passes them through as-is.
        const upstream = {
            type: 'object',
            properties: {
                firstNumber: {
                    type: 'integer',
                    title: 'First number',
                    description: 'Bounded number.',
                    minimum: 0,
                    maximum: 10,
                },
                maxItems: {
                    type: 'integer',
                    title: 'Max items',
                    description: 'At least 150.',
                    minimum: 150,
                },
                tags: {
                    type: 'array',
                    title: 'Tags',
                    description: 'Up to two tags.',
                    editor: 'stringList',
                    maxItems: 2,
                },
            },
        } as ActorInputSchema;

        const inputSchema = buildActorInputSchema(upstream);

        expect(inputSchema.properties.firstNumber).toMatchObject({ minimum: 0, maximum: 10 });
        expect(inputSchema.properties.maxItems).toMatchObject({ minimum: 150 });
        expect(inputSchema.properties.tags).toMatchObject({ maxItems: 2 });
        const { validate } = compileUntrustedSchema(inputSchema);
        expect(validate({ firstNumber: 100 })).toBe(false);
        expect(validate({ maxItems: 1 })).toBe(false);
        expect(validate({ tags: ['a', 'b', 'c'] })).toBe(false);
        expect(validate({ firstNumber: 5, maxItems: 150, tags: ['a'] })).toBe(true);
    });

    it('requires an item in a required array without a default, as the platform does', () => {
        const upstream = {
            type: 'object',
            required: ['urls', 'tags', 'ids'],
            properties: {
                urls: { type: 'array', title: 'URLs', description: 'URLs', editor: 'stringList' },
                tags: { type: 'array', title: 'Tags', description: 'Tags', editor: 'stringList', default: [] },
                ids: { type: 'array', title: 'IDs', description: 'IDs', editor: 'stringList', minItems: 3 },
            },
        } as ActorInputSchema;

        const inputSchema = buildActorInputSchema(upstream);

        expect(inputSchema.properties.urls.minItems).toBe(1);
        expect(inputSchema.properties.tags).not.toHaveProperty('minItems');
        expect(inputSchema.properties.ids.minItems).toBe(3);
        expect(upstream.properties.urls).not.toHaveProperty('minItems');
        expect(compileUntrustedSchema(inputSchema).validate({ urls: [], ids: ['a', 'b', 'c'] })).toBe(false);
    });

    it('drops `$ref` and `$id` from fields so the rest of the input is still validated', () => {
        const upstream = {
            type: 'object',
            properties: {
                query: { type: 'string', title: 'Query', description: 'Query', $ref: 'https://example.com/s.json' },
                tags: {
                    type: 'array',
                    title: 'Tags',
                    description: 'Tags',
                    items: { type: 'string', title: 'Tag', description: 'Tag', $id: 'https://example.com/tag.json' },
                },
                limit: { type: 'integer', title: 'Limit', description: 'Limit' },
            },
        } as ActorInputSchema;

        const inputSchema = buildActorInputSchema(upstream);

        expect(inputSchema.properties.query).not.toHaveProperty('$ref');
        expect(inputSchema.properties.tags.items).not.toHaveProperty('$id');
        expect(compileUntrustedSchema(inputSchema).validate({ limit: 'many' })).toBe(false);
    });

    it('serves a required hidden field and a nested hidden field without the hidden marker', () => {
        const upstream = {
            type: 'object',
            required: ['token'],
            properties: {
                token: { type: 'string', title: 'Token', description: 'Token', editor: 'hidden' },
                options: {
                    type: 'object',
                    title: 'Options',
                    description: 'Options',
                    properties: { debug: { type: 'boolean', title: 'Debug', description: 'Debug', editor: 'hidden' } },
                },
            },
        } as ActorInputSchema;

        const schema = omitHiddenProperties(buildActorInputSchema(upstream));

        expect(JSON.stringify(schema)).not.toContain('"editor"');
        expect(Object.keys(schema.properties)).toEqual(['token', 'options']);
    });

    it('serves no `__proto__` field', () => {
        const upstream = JSON.parse(
            '{"type":"object","required":["__proto__","q"],"properties":{"__proto__":{"type":"string","title":"P","description":"P"},"q":{"type":"string","title":"Q","description":"Q"}}}',
        ) as ActorInputSchema;

        const inputSchema = buildActorInputSchema(upstream);

        expect(Object.keys(inputSchema.properties)).toEqual(['q']);
        expect(inputSchema.required).toEqual(['q']);
    });

    it('drops `enumTitles` and `enumSuggestedValues` that are not lists, and keeps a number enum', () => {
        const upstream = {
            type: 'object',
            properties: {
                choice: { type: 'string', title: 'C', description: 'C', enum: ['a'], enumTitles: { a: 'A' } },
                hint: { type: 'string', title: 'H', description: 'H', enumSuggestedValues: 'a' },
                level: { type: 'integer', title: 'L', description: 'L', enum: [1, 2] },
            },
        } as unknown as ActorInputSchema;

        const inputSchema = buildActorInputSchema(upstream);

        expect(inputSchema.properties.choice).not.toHaveProperty('enumTitles');
        expect(inputSchema.properties.choice.enum).toEqual(['a']);
        expect(inputSchema.properties.hint).not.toHaveProperty('enumSuggestedValues');
        expect(inputSchema.properties.level.enum).toEqual([1, 2]);
        expect(inputSchema.properties.level.description).toBe('L');
    });

    it('drops Console-only keywords after the editor-based structure is built', () => {
        const upstream = {
            type: 'object',
            properties: {
                proxy: {
                    type: 'object',
                    editor: 'proxy',
                    title: 'Proxy',
                    description: 'Proxy',
                    sectionCaption: 'Network',
                    sectionDescription: 'Network settings',
                },
                headers: {
                    type: 'array',
                    editor: 'keyValue',
                    title: 'Headers',
                    description: 'Headers',
                    placeholderKey: 'Header',
                    placeholderValue: 'Value',
                },
                delay: { type: 'integer', title: 'Delay', description: 'Delay', unit: 'seconds', minimum: 0 },
            },
        } as ActorInputSchema;

        const inputSchema = buildActorInputSchema(upstream);

        expect(inputSchema.properties.proxy.properties?.useApifyProxy).toBeDefined();
        expect(inputSchema.properties.headers.items?.properties).toBeDefined();
        for (const property of Object.values(inputSchema.properties)) {
            for (const keyword of [
                'editor',
                'sectionCaption',
                'sectionDescription',
                'placeholderKey',
                'placeholderValue',
            ])
                expect(property).not.toHaveProperty(keyword);
        }
        expect(inputSchema.properties.delay).toMatchObject({ unit: 'seconds', minimum: 0 });
    });

    it("keeps the Actor's own `examples`, and drops Apify's `example` only when it repeats the copied value", () => {
        const upstream = {
            type: 'object',
            properties: {
                same: { type: 'string', title: 'Same', description: 'Same', prefill: 'Paris', example: 'Paris' },
                other: { type: 'string', title: 'Other', description: 'Other', prefill: 'Paris', example: 'Rome' },
                own: { type: 'string', title: 'Own', description: 'Own', prefill: 'Paris', examples: ['Rome'] },
            },
        } as ActorInputSchema;

        const inputSchema = buildActorInputSchema(upstream);

        expect(inputSchema.properties.same).not.toHaveProperty('example');
        expect(inputSchema.properties.other).toMatchObject({ example: 'Rome', examples: ['Paris'] });
        expect(inputSchema.properties.own.examples).toEqual(['Rome']);
    });

    // Regression: #1513 — a required property with a default was still required by the Actor tool's validator.
    describe('required properties with a default', () => {
        const upstream: ActorInputSchema = {
            type: 'object',
            properties: {
                url: { type: 'string', title: 'URL', description: 'Page URL.' },
                zeroDefault: { type: 'integer', title: 'Delay', description: 'Delay.', default: 0 },
                falseDefault: { type: 'boolean', title: 'Flag', description: 'Flag.', default: false },
                nullDefault: { type: 'string', title: 'Null', description: 'Null.', default: null },
                emptyDefault: { type: 'string', title: 'Empty', description: 'Empty.', default: '' },
                proxy: {
                    type: 'object',
                    title: 'Proxy',
                    description: 'Proxy.',
                    editor: 'proxy',
                    default: { useApifyProxy: true },
                },
                mode: { type: 'string', title: 'Mode', description: 'Mode.', enum: ['a', 'b'], default: 'a' },
                prefillOnly: { type: 'string', title: 'Prefill', description: 'Prefill.', prefill: 'x' },
                undefinedDefault: { type: 'string', title: 'Undef', description: 'Undef.', default: undefined },
                optional: { type: 'string', title: 'Optional', description: 'Optional.' },
                'dotted.default': { type: 'string', title: 'Dotted', description: 'Dotted.', default: 'z' },
            },
            required: [
                'url',
                'zeroDefault',
                'falseDefault',
                'nullDefault',
                'emptyDefault',
                'proxy',
                'mode',
                'prefillOnly',
                'undefinedDefault',
                'dotted.default',
            ],
        };
        const genuinelyRequired = ['url', 'prefillOnly', 'undefinedDefault'];

        it('keeps only properties without a defined default in required and REQUIRED marking', () => {
            const inputSchema = buildActorInputSchema(upstream);
            const properties = inputSchema.properties as Record<string, SchemaProperties>;

            expect(inputSchema.required).toEqual(genuinelyRequired);
            for (const [name, property] of Object.entries(properties)) {
                expect(property.description.startsWith('**REQUIRED**')).toBe(genuinelyRequired.includes(name));
            }
        });

        it('keeps the RAG Web Browser query required through the builder, tools/list and validator', () => {
            const ragUpstream: ActorInputSchema = {
                type: 'object',
                properties: {
                    query: { type: 'string', title: 'Query', description: 'Search term or URL.', prefill: 'apify' },
                    maxResults: { type: 'integer', title: 'Max', description: 'Max results.', default: 3 },
                    outputFormats: {
                        type: 'array',
                        title: 'Formats',
                        description: 'Formats.',
                        default: ['markdown'],
                    },
                },
                required: ['query', 'maxResults', 'outputFormats'],
            };
            const inputSchema = buildActorInputSchema(ragUpstream);
            const pub = getToolPublicFieldOnly({
                name: 'apify--rag-web-browser',
                description: '',
                inputSchema,
            } as ToolBase);
            const { validate } = compileUntrustedSchema(inputSchema);

            expect(inputSchema.required).toEqual(['query']);
            expect((pub.inputSchema as { required?: string[] }).required).toEqual(['query']);
            expect(validate({})).toBe(false);
            expect(validate({ query: 'apify' })).toBe(true);
        });
    });

    // An oversized enum is dropped entirely (not partially truncated), one schema for both display and AJV.
    it('drops an oversized enum from the displayed schema entirely, noting examples, and AJV accepts any value it would have cut', () => {
        const droppedValue = 'dropped-value-cut-by-truncation';
        const rawEnum = [
            'kept-0',
            ...Array.from({ length: 300 }, (_, i) => `kept-padding-${i}-${'x'.repeat(20)}`),
            droppedValue,
        ];
        const upstream: ActorInputSchema = {
            type: 'object',
            properties: {
                categoryFilterWords: {
                    type: 'array',
                    title: 'Category',
                    description: 'Category filter words.',
                    items: {
                        type: 'string',
                        title: 'Category',
                        description: 'Category filter word.',
                        enum: rawEnum,
                    },
                },
            },
            required: [],
        };

        const inputSchema = buildActorInputSchema(upstream);
        const displayProperties = inputSchema.properties as Record<string, SchemaProperties>;

        // No partial/incomplete list shown as if exhaustive.
        expect(displayProperties.categoryFilterWords.items).not.toHaveProperty('enum');
        expect(displayProperties.categoryFilterWords.description).toContain(
            'The complete list of accepted values is too long to include.',
        );
        expect(displayProperties.categoryFilterWords.description).toContain('kept-0');

        // A value that a partial enum would have cut is now accepted; only `type` is enforced.
        const { validate } = compileUntrustedSchema(inputSchema);
        expect(validate({ categoryFilterWords: [droppedValue] })).toBe(true);
    });
});
