import type { ErrorObject } from 'ajv';
import { describe, expect, it } from 'vitest';

import { createAjv } from '../../src/utils/ajv.js';
import { createSchemaValidator } from '../../src/utils/schema_validator.js';

type SchemaObject = Record<string, unknown>;
type Schema = boolean | SchemaObject;

/** Deterministic random choices (mulberry32), so a failing case reproduces from its seed. */
function createRandom(seed: number) {
    let state = seed;
    const next = () => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
    const integer = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
    return {
        integer,
        chance: (probability: number) => next() < probability,
        pick: <T>(values: readonly T[]): T => values[integer(0, values.length - 1)],
    };
}

const PROPERTY_NAMES = [
    'url',
    'query',
    'maxItems',
    'startUrls',
    'type',
    '0',
    'constructor',
    '__proto__',
    'a/b',
    'a~b',
    '',
    'default',
];
/** Nested `$id`s (the last three equal a root `$id` once resolved), and refs to them or to escaped property names. */
const NESTED_IDS = [
    'item.json',
    'https://apify.com/other.json',
    '#item',
    'https://apify.com/b',
    'My%20Schema',
    'https://apify.com/input.json',
];
const NESTED_REFS = [...NESTED_IDS, 'item.json#/properties/url', '#/properties/a~1b', '#/properties/a%7E0b'];
/** About 90% of the 5,131 cases the seeded comparison compares today. */
const COMPARED_FLOOR = 4600;
const STRINGS = ['', 'abc', '42', '-3', '1.5', '0', '1e3', ' 7 ', 'true', 'false', 'null', '😀😀', 'https://apify.com'];
const NUMBERS = [0, 1, -1, 2, 3.5, -0.5, 10, 1e21, 0.1, 42];
const TYPES = ['string', 'number', 'integer', 'boolean', 'null', 'array', 'object'];
/** Values that need coercion, or that no coercion fixes, for each type. */
const COERCION_CANDIDATES: Record<string, unknown[]> = {
    integer: [7, '12', '1.5', 'abc', true, null, [3], ['4'], '', ' 4 '],
    number: [1.5, '2.5', 'abc', true, null, [1.5], ['2'], '', 'Infinity'],
    string: ['abc', 3, 1.5, true, null, ['s'], [3], []],
    boolean: [true, 'true', 'false', 0, 1, null, [true], ['false'], 'yes'],
    null: [null, '', 0, false, [null], 'null'],
    array: [[], 'single', 5, null, [1, 2], {}],
    object: [{}, 'text', [], null],
};

function createGenerator(seed: number) {
    const { integer, chance, pick } = createRandom(seed);

    const generateJson = (depth = 0): unknown => {
        switch (integer(0, depth > 2 ? 3 : 5)) {
            case 0:
                return pick(STRINGS);
            case 1:
                return pick(NUMBERS);
            case 2:
                return chance(0.5);
            case 3:
                return null;
            case 4:
                return Array.from({ length: integer(0, 3) }, () => generateJson(depth + 1));
            default:
                return Object.fromEntries(
                    Array.from({ length: integer(0, 3) }, () => [pick(PROPERTY_NAMES), generateJson(depth + 1)]),
                );
        }
    };

    /** A draft-07 schema over every keyword the server's Ajv evaluates. */
    const generateSchema = (refs: string[], depth = 0): Schema => {
        if (depth > 3 || chance(0.1)) return pick([true, false, {}, { type: pick(['string', 'integer']) }]);
        const schema: SchemaObject = {};
        if (chance(0.7)) schema.type = chance(0.75) ? pick(TYPES) : [...new Set([pick(TYPES), pick(TYPES)])];
        if (schema.type && schema.type !== 'null' && chance(0.12)) schema.nullable = true;
        const types = [schema.type].flat();
        const subschema = () => generateSchema(refs, depth + 1);
        if (chance(0.15)) schema.enum = Array.from({ length: integer(1, 4) }, () => generateJson(2));
        if (chance(0.05)) schema.const = generateJson(2);
        if (types.includes('number') || types.includes('integer') || chance(0.1)) {
            for (const keyword of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf']) {
                if (chance(0.2)) schema[keyword] = keyword === 'multipleOf' ? pick([1, 2, 0.5]) : integer(-5, 40);
            }
        }
        if (types.includes('string') || chance(0.1)) {
            if (chance(0.25)) schema.minLength = integer(0, 3);
            if (chance(0.25)) schema.maxLength = integer(1, 10);
        }
        if (types.includes('array') || chance(0.15)) {
            if (chance(0.7))
                schema.items = chance(0.8) ? subschema() : Array.from({ length: integer(1, 3) }, subschema);
            if (Array.isArray(schema.items) && chance(0.5)) schema.additionalItems = chance(0.5) ? false : subschema();
            if (chance(0.2)) schema.minItems = integer(0, 2);
            if (chance(0.2)) schema.maxItems = integer(1, 4);
            if (chance(0.1)) schema.contains = subschema();
        }
        if (types.includes('object') || chance(0.15)) {
            const properties = Array.from({ length: integer(1, 4) }, () => [pick(PROPERTY_NAMES), subschema()]);
            if (chance(0.8)) schema.properties = Object.fromEntries(properties);
            if (chance(0.4)) schema.required = properties.filter(() => chance(0.5)).map(([name]) => name);
            if (chance(0.35)) schema.additionalProperties = chance(0.6) ? false : subschema();
            if (chance(0.1)) schema.propertyNames = { maxLength: integer(1, 5) };
            if (chance(0.1)) schema.minProperties = integer(0, 2);
            if (chance(0.1)) schema.maxProperties = integer(1, 4);
            if (chance(0.1)) {
                schema.dependencies = { [pick(PROPERTY_NAMES)]: chance(0.5) ? [pick(PROPERTY_NAMES)] : subschema() };
            }
        }
        if (chance(0.12)) schema.anyOf = Array.from({ length: integer(1, 3) }, subschema);
        if (chance(0.1)) schema.oneOf = Array.from({ length: integer(1, 3) }, subschema);
        if (chance(0.08)) schema.allOf = Array.from({ length: integer(1, 2) }, subschema);
        if (chance(0.05)) schema.not = subschema();
        if (chance(0.06)) Object.assign(schema, { if: subschema(), then: subschema(), else: subschema() });
        if (refs.length && chance(0.15)) schema.$ref = pick(refs);
        if (depth > 0 && chance(0.05)) schema.$id = pick(NESTED_IDS);
        if (chance(0.1)) schema.default = generateJson(2);
        return schema;
    };

    const generateRootSchema = (): SchemaObject => {
        const names = Array.from({ length: integer(0, 3) }, (_, index) => `source${index}`);
        const keyword = pick(['definitions', '$defs']);
        const refs = [
            ...names.map((name) => `#/${keyword}/${name}`),
            ...(names.length && chance(0.2) ? ['#'] : []),
            ...(chance(0.3) ? NESTED_REFS : []),
        ];
        const root = generateSchema(refs);
        const schema = typeof root === 'object' ? root : { allOf: [root] };
        if (names.length) schema[keyword] = Object.fromEntries(names.map((name) => [name, generateSchema(refs, 1)]));
        // All but the first are rewritten by Ajv's URI resolver or carry a fragment.
        const rootIds = [
            'https://apify.com/schemas/input.json',
            'My Schema',
            'HTTPS://Apify.com/a/../b',
            'a/b/../c',
            'schemas/My Schema',
            'https://apify.com/input.json#main',
        ];
        if (chance(0.3)) schema.$id = pick(rootIds);
        return schema;
    };

    /** Input shaped like the schema, mixed with values that need coercion or fail. */
    const generateInput = (schema: Schema, depth = 0): unknown => {
        if (typeof schema !== 'object' || depth > 5 || chance(0.1)) return generateJson(depth);
        if (Array.isArray(schema.enum) && schema.enum.length && chance(0.5)) return structuredClone(pick(schema.enum));
        const types = [schema.type ?? pick(TYPES)].flat() as string[];
        const type = pick(types);
        if (chance(0.3)) return structuredClone(pick(COERCION_CANDIDATES[type] ?? [null]));
        if (type === 'object' && typeof schema.properties === 'object' && schema.properties) {
            const properties = Object.entries(schema.properties).filter(() => chance(0.7));
            const input = Object.fromEntries(
                properties.map(([name, value]) => [name, generateInput(value, depth + 1)]),
            );
            return chance(0.3) ? { ...input, [pick(PROPERTY_NAMES)]: generateJson(depth + 1) } : input;
        }
        if (type === 'array') {
            const items = Array.isArray(schema.items)
                ? schema.items
                : Array.from({ length: integer(0, 3) }, () => schema.items);
            return items.map((item) => generateInput(item as Schema, depth + 1));
        }
        return generateJson(depth);
    };

    return { generateRootSchema, generateInput };
}

const describeErrors = (errors: ErrorObject[] | null | undefined) =>
    JSON.stringify(
        (errors ?? []).map(({ instancePath, schemaPath, keyword, params, message, propertyName }) => ({
            instancePath,
            schemaPath,
            keyword,
            params,
            message,
            propertyName,
        })),
    );

describe('validating input as Ajv does', () => {
    it('matches Ajv on random schemas and inputs: validity, coerced and removed data, errors and served schema', () => {
        const differences: string[] = [];
        let comparedCount = 0;
        for (let seed = 1; seed <= 300; seed++) {
            const { generateRootSchema, generateInput } = createGenerator(seed);
            const schema = generateRootSchema();
            const ajvSchema = structuredClone(schema);
            const ourSchema = structuredClone(schema);
            let ajvValidate;
            try {
                ajvValidate = createAjv({ inlineRefs: false }).compile(ajvSchema);
            } catch {
                continue; // Ajv rejects the schema; the validator accepts it leniently.
            }
            const validate = createSchemaValidator(ourSchema);
            if (JSON.stringify(ajvSchema) !== JSON.stringify(ourSchema))
                differences.push(`seed ${seed}: served schema`);
            for (let inputIndex = 0; inputIndex < 20; inputIndex++) {
                const input = generateInput(schema);
                const ajvInput = structuredClone(input);
                const ourInput = structuredClone(input);
                let isAjvValid;
                try {
                    isAjvValid = ajvValidate(ajvInput);
                } catch {
                    continue; // Ajv throws on a `$ref` cycle and on data with its own `toString` key.
                }
                const isValid = validate(ourInput);
                if (validate.isSkipped) continue;
                const isSame =
                    isValid === isAjvValid &&
                    JSON.stringify(ourInput) === JSON.stringify(ajvInput) &&
                    describeErrors(validate.errors) === describeErrors(ajvValidate.errors);
                if (!isSame) differences.push(`seed ${seed}, input ${JSON.stringify(input)}`);
                comparedCount++;
            }
        }
        expect(differences).toEqual([]);
        // Guards against a change that makes Ajv reject, or the validator skip, most cases.
        expect(comparedCount).toBeGreaterThan(COMPARED_FLOOR);
    });

    it('validates a schema that Ajv does not compile', () => {
        const schema = {
            $schema: 'https://json-schema.org/draft/2020-12/schema',
            type: 'object',
            properties: { maxItems: { type: 'integer' } },
            required: ['maxItems'],
        };
        expect(() => createAjv().compile(structuredClone(schema))).toThrow();

        const validate = createSchemaValidator(schema);
        const input = { maxItems: '10' };
        expect(validate(input)).toBe(true);
        expect(input).toEqual({ maxItems: 10 });
        expect(validate({})).toBe(false);
    });

    it('keeps every property when the schema has patternProperties next to additionalProperties: false', () => {
        const validate = createSchemaValidator({
            type: 'object',
            properties: { url: { type: 'string' } },
            patternProperties: { '^x-': { type: 'string' } },
            additionalProperties: false,
        });
        const input = { url: 'https://apify.com', 'x-proxy': 'auto', maxItems: 10 };
        expect(validate(input)).toBe(true);
        expect(input).toEqual({ url: 'https://apify.com', 'x-proxy': 'auto', maxItems: 10 });
    });

    it('skips validation of a call that takes more than 200,000 steps', () => {
        const validate = createSchemaValidator({
            type: 'array',
            items: { anyOf: [{ const: 'apify' }, { const: 'crawlee' }] },
        });
        // Only the last item fails, after the step limit.
        expect(validate([...Array.from({ length: 50_000 }, () => 'crawlee'), 'puppeteer'])).toBe(true);
        expect(validate.isSkipped).toBe(true);
        expect(validate(['puppeteer'])).toBe(false);
        expect(validate.isSkipped).toBe(false);
    });

    it('counts the property names each visit walks toward the step limit', () => {
        const properties = Object.fromEntries(
            Array.from({ length: 10_000 }, (_, i) => [`field${i}`, { type: 'string' }]),
        );
        const validate = createSchemaValidator({ type: 'array', items: { type: 'object', properties } });
        expect(validate(Array.from({ length: 100 }, () => ({})))).toBe(true);
        expect(validate.isSkipped).toBe(true);
    });

    it('counts the items a const comparison walks toward the step limit', () => {
        const values = Array.from({ length: 50_000 }, () => 0);
        const validate = createSchemaValidator({ anyOf: Array.from({ length: 10 }, () => ({ const: { values } })) });
        // Each branch compares all 50,000 items before the last one differs.
        expect(validate({ values: [...values.slice(1), 1] })).toBe(true);
        expect(validate.isSkipped).toBe(true);
    });

    it('skips validation for a schema nested deeper than the stack allows', () => {
        let schema: Record<string, unknown> = { type: 'string' };
        for (let depth = 0; depth < 100_000; depth++) schema = { not: schema };
        const validate = createSchemaValidator(schema);
        expect(validate(5)).toBe(true);
        expect(validate.isSkipped).toBe(true);
    });

    it('skips validation for a schema whose refs make URI resolution read too many characters', () => {
        const names = Array.from({ length: 1000 }, (_, i) => `source${i}`);
        const validate = createSchemaValidator({
            $id: `https://apify.com/${'a'.repeat(120_000)}.json`,
            anyOf: names.map((name) => ({ $ref: `#/definitions/${name}` })),
            definitions: Object.fromEntries(names.map((name) => [name, { type: 'string' }])),
        });
        // Ajv fails `{}` against every string branch.
        expect(validate({})).toBe(true);
        expect(validate.isSkipped).toBe(true);
    });

    it("resolves '#' to the root when a nested $id names the root's URI", () => {
        const validate = createSchemaValidator({
            $id: 'https://apify.com/input.json#main',
            type: 'object',
            properties: { nested: { $id: 'https://apify.com/input.json', type: 'string' }, self: { $ref: '#' } },
        });
        expect(validate({ self: 'text' })).toBe(false);
    });

    it('validates a $ref with a malformed escape leniently, as an unresolvable reference', () => {
        const schema = {
            type: 'object',
            properties: { url: { type: 'string' }, query: { $ref: '#/definitions/%zz' } },
        };
        expect(() => createAjv().compile(structuredClone(schema))).toThrow();

        const validate = createSchemaValidator(schema);
        expect(validate({ url: 'https://apify.com', query: 1 })).toBe(true);
        expect(validate({ url: {} })).toBe(false);
    });

    it('skips validation of a $ref cycle that never reaches the data', () => {
        const validate = createSchemaValidator({
            definitions: { source: { $ref: '#/definitions/source' } },
            $ref: '#/definitions/source',
        });
        expect(validate({ url: 'https://apify.com' })).toBe(true);
        expect(validate.isSkipped).toBe(true);
    });
});
