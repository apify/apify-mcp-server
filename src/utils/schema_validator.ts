/**
 * Validates Actor and proxied-MCP tool input against its JSON schema the way `createAjv({ inlineRefs: false })` does
 * (Ajv 8, draft-07, `coerceTypes: 'array'`, `removeAdditional: true`, `strict: false`, without `pattern`,
 * `patternProperties`, `format` and `uniqueItems`): the same validity, in-place coercion and removal, `errors`, and
 * `nullable` change to the served schema, Ajv quirks included. It interprets the schema instead of compiling it.
 *
 * It differs from Ajv only where Ajv fails: a schema Ajv does not compile (an invalid keyword value, an unresolvable
 * `$ref`, a 2020-12 `$schema`) is validated leniently; data with its own `toString` or `valueOf` key is compared
 * instead of throwing; `additionalProperties` next to `patternProperties` keeps every key, as `patternProperties` is
 * not evaluated. A call over `MAX_STEPS` or `MAX_RESOLVED_URI_CHARACTERS`, or over the stack that is left, stops and
 * skips validation; what it coerced or removed until then stays.
 */
import { createRequire } from 'node:module';

import type AjvUri from 'ajv/dist/runtime/uri.js';

import { getJsonTypeName } from './ajv.js';

type ValidationError = {
    instancePath: string;
    schemaPath: string;
    keyword: string;
    params: Record<string, unknown>;
    message: string;
    propertyName?: string;
};
/** `isSkipped`: the last call ran over a limit or the stack; it reports valid and leaves the rest unchecked. */
export type SchemaValidator = { (data: unknown): boolean; errors: ValidationError[] | null; isSkipped: boolean };

type JsonObject = Record<string, unknown>;
type RefTarget = { schema: unknown; baseUri: string };
type Resolver = {
    /** The base URI of the root schema. */
    baseUri: string;
    resolve: (baseUri: string, ref: string) => RefTarget | undefined;
    /** The base URI inside a schema with this `$id`. */
    getBaseUri: (baseUri: string, id: string) => string;
};
/** The current data, shared like Ajv's `data` variable within one data level, and where coercion writes it back. */
type DataCell = { value: unknown; parent?: JsonObject; key?: string | number };
/** One Ajv function (the root or a `$ref` target): its errors, whether it returned, and unassigned `valid` flags. */
type Frame = { errors: ValidationError[]; isDone: boolean; validFlags: Map<string, boolean> };
/**
 * `isComposite` is Ajv's composite context (inside `anyOf`, `oneOf`, `not`, `if`, `contains`, `propertyNames`), where
 * errors are collected; `propertyName` is the name `propertyNames` checks, which Ajv reports on every error inside it.
 */
type ValidationContext = {
    isComposite?: boolean;
    propertyName?: string;
    run: { steps: number; resolver: Resolver };
    frame: Frame;
    data: DataCell;
    instancePath: string;
    schemaPath: string;
    baseUri: string;
};
/** `errorCount` is the error count when the keyword starts; a passing composite keyword drops the errors after it. */
type KeywordCall<Value = unknown, Data = unknown> = {
    context: ValidationContext;
    value: Value;
    data: Data;
    schemaPath: string;
    schema: JsonObject;
    errorCount: number;
};
/** `isAppended`: the error is appended even outside a composite context, as Ajv's `cxt.error(true)` does. */
type KeywordFailure = { params: JsonObject; message: string; isAppended?: boolean };
/** A keyword returns true, `SKIP_GROUP`, false once it has recorded its errors, or a failure to record. */
type Keyword = (call: KeywordCall<never, never>) => boolean | typeof SKIP_GROUP | KeywordFailure;
type ChildParams = { key: string | number; schema: unknown; schemaPath: string };

/**
 * The work one call may do. A schema visit takes one step plus the length of the lists it walks (see
 * `getListLength`); walking the data takes a step per object key or per 100 characters of a string.
 */
const MAX_STEPS = 200_000;
/**
 * Characters Ajv's URI resolver may read or write for one validator: it reads the whole base URI on each `$ref` and
 * `$id`, so a long `$id` with many references is costly. Over the limit, building or calling the validator skips
 * validation.
 */
const MAX_RESOLVED_URI_CHARACTERS = 2_000_000;
/** Ajv's unassigned `valid` flag of `propertyNames` or a tuple `items` skips the rest of the keyword group. */
const SKIP_GROUP = 'skip-group';
/** A `$ref` target's function starts outside the caller's composite and `propertyNames` contexts. */
const FUNCTION_ENTRY = { isComposite: false, propertyName: undefined };
/** Bound keywords: Ajv's comparison and, for a size, what the message counts. */
const BOUNDS: Record<string, { operator: '<=' | '>=' | '<' | '>'; unit?: string }> = {
    maximum: { operator: '<=' },
    minimum: { operator: '>=' },
    exclusiveMaximum: { operator: '<' },
    exclusiveMinimum: { operator: '>' },
    maxLength: { operator: '<=', unit: 'characters' },
    minLength: { operator: '>=', unit: 'characters' },
    maxItems: { operator: '<=', unit: 'items' },
    minItems: { operator: '>=', unit: 'items' },
    maxProperties: { operator: '<=', unit: 'properties' },
    minProperties: { operator: '>=', unit: 'properties' },
};
const OBJECT_KEYWORDS = [
    'maxProperties',
    'minProperties',
    'required',
    'propertyNames',
    'additionalProperties',
    'dependencies',
    'properties',
];
/** Keyword groups in Ajv's evaluation order; a typed group runs only on data of its type. */
const KEYWORD_GROUPS: [type: string, keywords: string[]][] = [
    ['', ['$ref', 'const', 'enum', 'not', 'anyOf', 'oneOf', 'allOf', 'if']],
    ['number', ['maximum', 'minimum', 'exclusiveMaximum', 'exclusiveMinimum', 'multipleOf']],
    ['string', ['maxLength', 'minLength']],
    ['array', ['maxItems', 'minItems', 'additionalItems', 'items', 'contains']],
    ['object', OBJECT_KEYWORDS],
];
const ALL_KEYWORDS = KEYWORD_GROUPS.flatMap(([, keywords]) => keywords);
/** Keywords that give a schema rules for Ajv; a schema without any is always valid. */
const RULE_KEYWORDS = new Set(['$comment', 'id', 'type', 'nullable', 'then', 'else', ...ALL_KEYWORDS]);
/** Keywords whose whole list a visit walks: the items of an array, or the names of a map. */
const LIST_KEYWORDS = ['type', 'required', 'anyOf', 'oneOf', 'allOf', 'items'];
const MAP_KEYWORDS = ['properties', 'patternProperties', 'dependencies'];
/**
 * The keyword lists of json-schema-traverse, which Ajv uses to find each `$id`:
 * https://github.com/epoberezkin/json-schema-traverse/blob/master/index.js. Its `in` lookups are kept.
 */
const TRAVERSE = {
    arrays: { items: true, allOf: true, anyOf: true, oneOf: true },
    maps: { $defs: true, definitions: true, properties: true, patternProperties: true, dependencies: true },
    skipped: {
        default: true,
        enum: true,
        const: true,
        required: true,
        maximum: true,
        minimum: true,
        exclusiveMaximum: true,
        exclusiveMinimum: true,
        multipleOf: true,
        maxLength: true,
        minLength: true,
        pattern: true,
        format: true,
        maxItems: true,
        minItems: true,
        uniqueItems: true,
        maxProperties: true,
        minProperties: true,
    },
};
const isObject = (value: unknown): value is JsonObject =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const isSchema = (value: unknown) => typeof value === 'boolean' || isObject(value);
/** Ajv's `PREVENT_SCOPE_CHANGE`: a `$ref` pointer through these keys does not apply the `$id` it reaches. */
const SCOPE_KEEPING_KEYWORDS = new Set(['properties', 'patternProperties', 'enum', 'dependencies', 'definitions']);

/** The negation of Ajv's `schemaHasRulesButRef`: the schema has no rule besides `$ref`. */
function isOnlyRef(schema: JsonObject): boolean {
    return !Object.keys(schema).some((keyword) => keyword !== '$ref' && RULE_KEYWORDS.has(keyword));
}

/** What Ajv accepts as a keyword's value; a keyword with any other value is ignored. */
function getKeywordValueCheck(keyword: string): (value: unknown) => boolean {
    if (Object.hasOwn(BOUNDS, keyword) || keyword === 'multipleOf') return (value) => typeof value === 'number';
    if (['enum', 'anyOf', 'oneOf', 'allOf', 'required'].includes(keyword)) return Array.isArray;
    if (keyword === 'properties' || keyword === 'dependencies') return isObject;
    if (keyword === '$ref') return (value) => typeof value === 'string';
    if (keyword === 'const') return (value) => value !== undefined;
    return (value) => isSchema(value) || (keyword === 'items' && Array.isArray(value));
}
const KEYWORD_VALUE_CHECKS = Object.fromEntries(
    ALL_KEYWORDS.map((keyword) => [keyword, getKeywordValueCheck(keyword)]),
);

export function createSchemaValidator(schema: unknown): SchemaValidator {
    let resolver: Resolver;
    try {
        resolver = createResolver(schema);
        addNullToNullableTypeLists(schema, resolver);
    } catch (error) {
        // A schema nested deeper than the stack allows, or over the URI resolution limit: every call skips.
        if (!(error instanceof RangeError)) throw error;
        return Object.assign(() => true, { errors: null, isSkipped: true });
    }
    const validator = ((data: unknown): boolean => {
        const frame: Frame = { errors: [], isDone: false, validFlags: new Map() };
        const run = { steps: 0, resolver };
        validator.errors = null;
        validator.isSkipped = false;
        try {
            const { baseUri } = resolver;
            const isValid = validate(
                { ...FUNCTION_ENTRY, run, frame, data: { value: data }, instancePath: '', schemaPath: '#', baseUri },
                schema,
            );
            if (!isValid) validator.errors = frame.errors;
            return isValid;
        } catch (error) {
            // A limit, or a stack overflow, which Ajv hits as well.
            if (!(error instanceof RangeError)) throw error;
            validator.isSkipped = true;
            return true;
        }
    }) as SchemaValidator;
    return Object.assign(validator, { errors: null, isSkipped: false });
}

const listLengths = new WeakMap<JsonObject, number>();
/**
 * The length of the lists one visit of the schema walks, dependency lists included, or -1 when Ajv treats the schema
 * as always valid. Kept per visited schema, so a visit looks it up in constant time.
 */
function getListLength(schema: JsonObject): number {
    let length = listLengths.get(schema);
    if (length === undefined) {
        length = Object.keys(schema).some((keyword) => RULE_KEYWORDS.has(keyword)) ? countListItems(schema) : -1;
        listLengths.set(schema, length);
    }
    return length;
}

function countListItems(schema: JsonObject): number {
    let count = 0;
    for (const keyword of LIST_KEYWORDS) {
        const list = schema[keyword];
        if (Array.isArray(list)) count += list.length;
    }
    for (const keyword of MAP_KEYWORDS) {
        const map = schema[keyword];
        if (!isObject(map)) continue;
        for (const value of Object.values(map)) count += 1 + (Array.isArray(value) ? value.length : 0);
    }
    return count;
}

function isAlwaysValid(schema: unknown): boolean {
    if (typeof schema === 'boolean') return schema;
    if (!isObject(schema)) return true;
    const knownLength = listLengths.get(schema);
    if (knownLength !== undefined) return knownLength < 0;
    const keywords = Object.keys(schema);
    // Up to 8 keys are scanned on every check; a schema with more is kept, so checking it again takes constant time.
    if (keywords.length > 8) return getListLength(schema) < 0;
    return !keywords.some((keyword) => RULE_KEYWORDS.has(keyword));
}

// --- the interpreter ---

/** Counts work toward `MAX_STEPS`; a call over it stops and skips validation. */
function takeSteps(context: ValidationContext, steps: number): void {
    context.run.steps += steps;
    if (context.run.steps > MAX_STEPS) throw new RangeError('Validation step limit reached');
}

/** Steps to walk the data once: one per key of an object or item of an array, one per full 100 characters. */
function getDataWalkSteps(data: unknown): number {
    if (typeof data === 'string') return Math.floor(data.length / 100);
    if (Array.isArray(data)) return data.length;
    return isObject(data) ? Object.keys(data).length : 0;
}

/** Records an error the way Ajv does: appended in a composite context, otherwise it replaces the errors and ends the
 * current function. */
function addError(context: ValidationContext, keyword: string, { params, message, isAppended }: KeywordFailure): false {
    const { instancePath, schemaPath, propertyName, isComposite, frame } = context;
    const error: ValidationError = { instancePath, schemaPath: `${schemaPath}/${keyword}`, keyword, params, message };
    if (propertyName !== undefined) error.propertyName = propertyName;
    if (!isComposite && !isAppended) frame.errors = [];
    frame.errors.push(error);
    if (!isComposite) frame.isDone = true;
    return false;
}

function addTypeError(context: ValidationContext, schema: JsonObject): false {
    return addError(context, 'type', { params: { type: schema.type }, message: `must be ${schema.type}` });
}

/** Drops the errors added after `errorCount`, as Ajv does when a composite keyword passes, and passes the keyword. */
function dropErrorsSince(context: ValidationContext, errorCount: number): true {
    context.frame.errors.length = errorCount;
    return true;
}

/** Stores a `valid` flag that Ajv may read again later, unassigned, and passes it on. A lookup reads the whole path. */
function storeValidFlag(context: ValidationContext, schemaPath: string, isValid: boolean): boolean {
    takeSteps(context, getDataWalkSteps(schemaPath));
    context.frame.validFlags.set(schemaPath, isValid);
    return isValid;
}

function isStoredFlagValid(context: ValidationContext, schemaPath: string): boolean {
    takeSteps(context, getDataWalkSteps(schemaPath));
    return context.frame.validFlags.get(schemaPath) === true;
}

function validateSubschema(context: ValidationContext, schema: unknown, change: Partial<ValidationContext>): boolean {
    return validate({ ...context, ...change }, schema);
}

/** A JSON Pointer reference token, as Ajv writes a key in `instancePath`. */
function escapePointerToken(key: string | number): string | number {
    return typeof key === 'number' ? key : key.replace(/~/g, '~0').replace(/\//g, '~1');
}

/** The `schemaPath` of a property's subschema, with the name written as Ajv writes it. */
function getPropertySchemaPath(schemaPath: string, name: string): string {
    return `${schemaPath}/${encodeURIComponent(escapePointerToken(name))}`;
}

/** Validates a property or an item of the current data, which gets its own data cell. */
function validateChild(context: ValidationContext, { key, schema, schemaPath }: ChildParams): boolean {
    // An array item is read and written by its index the same way as a property.
    const parent = context.data.value as JsonObject;
    // Escaping a key walks it.
    if (typeof key === 'string') takeSteps(context, getDataWalkSteps(key));
    const instancePath = `${context.instancePath}/${escapePointerToken(key)}`;
    return validateSubschema(context, schema, { data: { value: parent[key], parent, key }, instancePath, schemaPath });
}

const KEYWORDS: Record<string, Keyword> = {
    $ref({ context, value: ref }: KeywordCall<string>) {
        const target = context.run.resolver.resolve(context.baseUri, ref);
        if (!target) return true;
        // Ajv inlines a boolean target; any other target is its own function with its own `data` and errors, whose
        // coercion reaches the parent object but not the caller's `data`.
        if (typeof target.schema !== 'object') {
            return validateSubschema(context, target.schema, { schemaPath: ref, baseUri: target.baseUri });
        }
        const frame: Frame = { errors: [], isDone: false, validFlags: new Map() };
        // The target's own function reports schema paths from its root.
        const targetContext = {
            ...FUNCTION_ENTRY,
            schemaPath: '#',
            baseUri: target.baseUri,
            frame,
            data: { ...context.data },
        };
        const isValid = validateSubschema(context, target.schema, targetContext);
        if (isValid) return true;
        takeSteps(context, frame.errors.length);
        context.frame.errors.push(...frame.errors);
        return false;
    },
    const: ({ context, value, data }: KeywordCall) =>
        deepEqual(context, data, value) || { params: { allowedValue: value }, message: 'must be equal to constant' },
    enum({ context, value: values, data }: KeywordCall<unknown[]>) {
        // Object data is compared with every value; other data is looked up in a set.
        const isComparedWithEach = typeof data === 'object' && data !== null;
        takeSteps(context, isComparedWithEach ? values.length : getDataWalkSteps(data));
        if (!values.length || isInEnum(context, values, data)) return true;
        return { params: { allowedValues: values }, message: 'must be equal to one of the allowed values' };
    },
    not({ context, value, schemaPath, errorCount }: KeywordCall) {
        if (isAlwaysValid(value) || validateSubschema(context, value, { schemaPath, isComposite: true })) {
            return { params: {}, message: 'must NOT be valid' };
        }
        return dropErrorsSince(context, errorCount);
    },
    anyOf({ context, value: branches, schemaPath, errorCount }: KeywordCall<unknown[]>) {
        const isPassing = (branch: unknown, i: number) =>
            validateSubschema(context, branch, { schemaPath: `${schemaPath}/${i}`, isComposite: true });
        if (branches.some(isAlwaysValid) || branches.some(isPassing)) return dropErrorsSince(context, errorCount);
        return { params: {}, message: 'must match a schema in anyOf', isAppended: true };
    },
    oneOf({ context, value: branches, schemaPath, errorCount }: KeywordCall<unknown[]>) {
        const isPassing = (branch: unknown, i: number) =>
            isAlwaysValid(branch) ||
            validateSubschema(context, branch, { schemaPath: `${schemaPath}/${i}`, isComposite: true });
        const passing: number[] = [];
        for (let i = 0; i < branches.length && passing.length < 2; i++) if (isPassing(branches[i], i)) passing.push(i);
        if (passing.length === 1) return dropErrorsSince(context, errorCount);
        const params = { passingSchemas: passing.length ? passing : null };
        return { params, message: 'must match exactly one schema in oneOf', isAppended: true };
    },
    allOf: ({ context, value: branches, schemaPath }: KeywordCall<unknown[]>) =>
        branches.every(
            (branch, i) =>
                isAlwaysValid(branch) || validateSubschema(context, branch, { schemaPath: `${schemaPath}/${i}` }),
        ),
    if({ context, value: condition, schemaPath, schema, errorCount }: KeywordCall) {
        const hasRules = (clause: string) => !isAlwaysValid(schema[clause]);
        if (!hasRules('then') && !hasRules('else')) return true;
        const clause = validateSubschema(context, condition, { schemaPath, isComposite: true }) ? 'then' : 'else';
        dropErrorsSince(context, errorCount);
        const clauseSchemaPath = `${context.schemaPath}/${clause}`;
        const isClauseValid =
            !hasRules(clause) || validateSubschema(context, schema[clause], { schemaPath: clauseSchemaPath });
        if (isClauseValid) return true;
        if (context.frame.isDone) return false;
        return { params: { failingKeyword: clause }, message: `must match "${clause}" schema`, isAppended: true };
    },
    multipleOf({ value: divisor, data }: KeywordCall<number, number>) {
        // Ajv's own check, so that the same floating-point results pass.
        if (data / divisor === parseInt(String(data / divisor))) return true;
        return { params: { multipleOf: divisor }, message: `must be multiple of ${divisor}` };
    },
    additionalItems({ context, value, data, schemaPath, schema: { items } }: KeywordCall<unknown, unknown[]>) {
        if (!Array.isArray(items) || isAlwaysValid(value) || data.length <= items.length) return true;
        if (value === false) {
            return { params: { limit: items.length }, message: `must NOT have more than ${items.length} items` };
        }
        return data.every(
            (_item, i) => i < items.length || validateChild(context, { key: i, schema: value, schemaPath }),
        );
    },
    items({ context, value, data, schemaPath }: KeywordCall<unknown, unknown[]>) {
        if (!Array.isArray(value)) {
            if (isAlwaysValid(value)) return true;
            return data.every((_item, i) => validateChild(context, { key: i, schema: value, schemaPath }));
        }
        // Ajv leaves the tuple's flag unassigned when the data ends before the first position it checks.
        const positions = [...value.keys()].filter((i) => !isAlwaysValid(value[i]));
        if (data.length <= positions[0]) return isStoredFlagValid(context, schemaPath) || SKIP_GROUP;
        const isValidAt = (i: number) =>
            validateChild(context, { key: i, schema: value[i], schemaPath: `${schemaPath}/${i}` });
        return positions.every((i) => i >= data.length || storeValidFlag(context, schemaPath, isValidAt(i)));
    },
    contains({ context, value, data, schemaPath, errorCount }: KeywordCall<unknown, unknown[]>) {
        const hasValidItem = () =>
            data.some((_item, i) =>
                validateChild({ ...context, isComposite: true }, { key: i, schema: value, schemaPath }),
            );
        const isValid = isAlwaysValid(value)
            ? data.length > 0
            : data.length > 0
              ? storeValidFlag(context, schemaPath, hasValidItem())
              : isStoredFlagValid(context, schemaPath);
        if (isValid) return dropErrorsSince(context, errorCount);
        return { params: { minContains: 1 }, message: 'must contain at least 1 valid item(s)' };
    },
    required({ value: names, data }: KeywordCall<string[], JsonObject>) {
        // Ajv skips an empty name in lists shorter than 200, which it checks with generated property access.
        const missing = names.find((name) => data[name] === undefined && (name !== '' || names.length >= 200));
        if (missing === undefined) return true;
        return { params: { missingProperty: missing }, message: `must have required property '${missing}'` };
    },
    propertyNames({ context, value, data, schemaPath }: KeywordCall<unknown, JsonObject>) {
        if (isAlwaysValid(value)) return true;
        takeSteps(context, getDataWalkSteps(data));
        const names = Object.keys(data);
        const isValidName = (name: string) => {
            const nameContext = { schemaPath, isComposite: true, propertyName: name, data: { value: name } };
            return storeValidFlag(context, schemaPath, validateSubschema(context, value, nameContext));
        };
        const invalidName = names.find((name) => !isValidName(name));
        if (invalidName === undefined) return names.length > 0 || isStoredFlagValid(context, schemaPath) || SKIP_GROUP;
        return { params: { propertyName: invalidName }, message: 'property name must be valid', isAppended: true };
    },
    additionalProperties({ context, value, data, schemaPath, schema }: KeywordCall<unknown, JsonObject>) {
        const { patternProperties, properties } = schema;
        const hasPatterns =
            isObject(patternProperties) && Object.keys(patternProperties).some((pattern) => pattern !== '__proto__');
        if (isAlwaysValid(value) || hasPatterns) return true;
        takeSteps(context, getDataWalkSteps(data));
        const knownProperties = isObject(properties) ? properties : {};
        const extraNames = Object.keys(data).filter(
            (name) => name === '__proto__' || !Object.hasOwn(knownProperties, name),
        );
        if (value === false) {
            // `removeAdditional: true` removes the extra properties from the input.
            for (const name of extraNames) delete data[name];
            return true;
        }
        return extraNames.every((name) => validateChild(context, { key: name, schema: value, schemaPath }));
    },
    dependencies({ context, value: dependencies, data, schemaPath }: KeywordCall<JsonObject, JsonObject>) {
        const names = Object.keys(dependencies).filter((name) => name !== '__proto__');
        for (const property of names) {
            const list = dependencies[property];
            if (!Array.isArray(list) || data[property] === undefined) continue;
            const missing = list.find((name) => name !== '' && data[name] === undefined);
            if (missing === undefined) continue;
            const params = { property, missingProperty: missing, depsCount: list.length, deps: list.join(', ') };
            const noun = list.length === 1 ? 'property' : 'properties';
            return { params, message: `must have ${noun} ${params.deps} when property ${property} is present` };
        }
        const schemaNames = names.filter(
            (name) => !Array.isArray(dependencies[name]) && !isAlwaysValid(dependencies[name]),
        );
        const isValidDependency = (name: string) => {
            takeSteps(context, getDataWalkSteps(name));
            const dependencySchemaPath = getPropertySchemaPath(schemaPath, name);
            return validateSubschema(context, dependencies[name], { schemaPath: dependencySchemaPath });
        };
        return schemaNames.every((name) => data[name] === undefined || isValidDependency(name));
    },
    properties({ context, value: schemas, data, schemaPath }: KeywordCall<JsonObject, JsonObject>) {
        const names = Object.keys(schemas).filter((name) => name !== '__proto__' && !isAlwaysValid(schemas[name]));
        const isValidProperty = (name: string) =>
            validateChild(context, {
                key: name,
                schema: schemas[name],
                schemaPath: getPropertySchemaPath(schemaPath, name),
            });
        return names.every((name) => data[name] === undefined || isValidProperty(name));
    },
};

/** The size a bound keyword compares: the number itself, characters (code points), items or properties. */
function getBoundedSize(data: unknown): number {
    if (typeof data === 'string') return [...data].length;
    if (Array.isArray(data)) return data.length;
    return isObject(data) ? Object.keys(data).length : Number(data);
}

function isWithinBound(size: number, operator: string, limit: number): boolean {
    switch (operator) {
        case '<=':
            return size <= limit;
        case '>=':
            return size >= limit;
        case '<':
            return size < limit;
        default:
            return size > limit;
    }
}

for (const [keyword, { operator, unit }] of Object.entries(BOUNDS)) {
    KEYWORDS[keyword] = ({ context, value: limit, data }: KeywordCall<number>) => {
        // An array's length is known without walking it.
        if (!Array.isArray(data)) takeSteps(context, getDataWalkSteps(data));
        if (isWithinBound(getBoundedSize(data), operator, limit)) return true;
        if (!unit) return { params: { comparison: operator, limit }, message: `must be ${operator} ${limit}` };
        const message = `must NOT have ${operator === '<=' ? 'more' : 'fewer'} than ${limit} ${unit}`;
        return { params: { limit }, message };
    };
}

function validate(context: ValidationContext, schema: unknown): boolean {
    takeSteps(context, 1);
    if (schema === false) return addError(context, 'false schema', { params: {}, message: 'boolean schema is false' });
    if (!isObject(schema)) return true;
    const listLength = getListLength(schema);
    if (listLength < 0) return true;
    takeSteps(context, listLength);
    if (typeof schema.$id === 'string' && context.schemaPath !== '#') {
        context = { ...context, baseUri: context.run.resolver.getBaseUri(context.baseUri, schema.$id) };
    }
    const { data } = context;
    const types = getSchemaTypes(schema);
    const coerceTo = types.filter((type) => type !== 'object');
    // As in Ajv's `coerceAndCheckDataType`, a lone `object` type next to object keywords is checked by the object
    // keyword group below instead.
    const hasObjectKeywords = OBJECT_KEYWORDS.some((keyword) => schema[keyword] !== undefined);
    const shouldCheckTypes = types.length > 0 && (coerceTo.length > 0 || types.length > 1 || !hasObjectKeywords);
    const isWrongType = shouldCheckTypes && checkDataTypes(types, data.value, false);
    if (isWrongType && coerceTo.length) takeSteps(context, getDataWalkSteps(data.value));
    const coerced = isWrongType && coerceTo.length ? coerceData(types, coerceTo, data) : undefined;
    const hasTypeError = isWrongType && coerced === undefined;
    if (hasTypeError) {
        addTypeError(context, schema);
        // A type error ends a non-composite validation; in a composite one Ajv still runs the untyped keywords.
        if (context.frame.isDone) return false;
    }
    if (coerced !== undefined) {
        data.value = coerced;
        if (data.parent && data.key !== undefined) data.parent[data.key] = coerced;
    }
    for (const [type, keywords] of hasTypeError ? KEYWORD_GROUPS.slice(0, 1) : KEYWORD_GROUPS) {
        if (!keywords.some((keyword) => schema[keyword] !== undefined)) continue;
        const isOtherType = type !== '' && !isOfType(type, data.value);
        // The deferred check of a lone `object` type.
        if (isOtherType && types.length === 1 && types[0] === type && !shouldCheckTypes) {
            return addTypeError(context, schema);
        }
        if (isOtherType) continue;
        for (const keyword of keywords) {
            if (!KEYWORD_VALUE_CHECKS[keyword](schema[keyword])) continue;
            const call = {
                context,
                value: schema[keyword],
                data: data.value,
                schemaPath: `${context.schemaPath}/${keyword}`,
                schema,
                errorCount: context.frame.errors.length,
            };
            // Each keyword declares the value and data types its value check and keyword group guarantee.
            const result = KEYWORDS[keyword](call as KeywordCall<never, never>);
            if (result === SKIP_GROUP) break;
            if (result === false) return false;
            if (result !== true) return addError(context, keyword, result);
        }
    }
    return !hasTypeError;
}

// --- types and coercion, after https://github.com/ajv-validator/ajv/blob/master/lib/compile/validate/dataType.ts ---

function getSchemaTypes({ type, nullable }: JsonObject): string[] {
    const types = Array.isArray(type) ? [...type] : type ? [type] : [];
    const jsonTypes = ['string', 'number', 'integer', 'boolean', 'null', 'object', 'array'];
    if (!types.every((typeName) => jsonTypes.includes(typeName))) return [];
    return nullable === true && types.length && !types.includes('null') ? [...types, 'null'] : types;
}

function isOfType(type: string, data: unknown): boolean {
    if (type === 'integer') return typeof data === 'number' && !(data % 1) && !isNaN(data);
    return getJsonTypeName(data) === type;
}

/**
 * Ajv's `checkDataTypes`, with its shortcuts: whether every type check returns `expected`, so `false` asks whether the
 * data is of none of the types.
 */
function checkDataTypes(types: string[], data: unknown, expected: boolean): boolean {
    const hasArrayAndObject = types.includes('array') && types.includes('object');
    const isShortcut = (type: string) =>
        (hasArrayAndObject && /^(null|array|object)$/.test(type)) || (type === 'integer' && types.includes('number'));
    if (hasArrayAndObject) {
        const isObjectLike = types.includes('null') ? typeof data === 'object' : !!data && typeof data === 'object';
        if (isObjectLike) return false;
    }
    return types.every((type) => isShortcut(type) || isOfType(type, data) === expected);
}

/** Ajv's `coerceData`, including its unwrapping of a one-item array into `data` even when nothing follows. */
function coerceData(types: string[], coerceTo: string[], cell: DataCell): unknown {
    if (Array.isArray(cell.value) && cell.value.length === 1) {
        cell.value = cell.value[0];
        if (checkDataTypes(types, cell.value, true)) return cell.value;
    }
    const data = cell.value;
    const kind = getJsonTypeName(data);
    const isScalar = /^(null|string|number|boolean)$/.test(kind);
    // Ajv's own check for a string that holds a number.
    const isNumeric = /^(boolean|null)$/.test(kind) || (kind === 'string' && data !== '' && data == Number(data));
    for (const type of coerceTo) {
        if (type === 'string' && isScalar && kind !== 'string') return data === null ? '' : `${data}`;
        if (isNumeric && (type === 'number' || (type === 'integer' && !(Number(data) % 1)))) return Number(data);
        if (type === 'boolean' && (data === 'false' || data === 0 || data === null)) return false;
        if (type === 'boolean' && (data === 'true' || data === 1)) return true;
        if (type === 'null' && (data === '' || data === 0 || data === false)) return null;
        if (type === 'array' && isScalar) return [data];
    }
    return undefined;
}

/**
 * https://github.com/epoberezkin/fast-deep-equal/blob/master/src/index.jst on JSON values, as Ajv uses it, counting
 * the keys, items and characters it compares toward the step limit.
 */
function deepEqual(context: ValidationContext, left: unknown, right: unknown): boolean {
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
        takeSteps(context, getDataWalkSteps(typeof left === 'string' ? left : undefined));
        return left === right || (Number.isNaN(left) && Number.isNaN(right));
    }
    if (left.constructor !== right.constructor) return false;
    if (Array.isArray(left)) {
        if (!Array.isArray(right) || left.length !== right.length) return false;
        takeSteps(context, left.length);
        return left.every((item, i) => deepEqual(context, item, right[i]));
    }
    const keys = Object.keys(left);
    const rightKeyCount = Object.keys(right).length;
    takeSteps(context, keys.length + rightKeyCount);
    if (keys.length !== rightKeyCount) return false;
    return keys.every(
        (key) => Object.hasOwn(right, key) && deepEqual(context, (left as JsonObject)[key], (right as JsonObject)[key]),
    );
}

const enumValueSets = new WeakMap<unknown[], Set<unknown>>();
/** Ajv compares `enum` values one by one; a set of the primitive values answers the same in constant time. */
function isInEnum(context: ValidationContext, values: unknown[], data: unknown): boolean {
    if (typeof data === 'object' && data !== null) return values.some((value) => deepEqual(context, data, value));
    let primitives = enumValueSets.get(values);
    if (!primitives) {
        primitives = new Set(values);
        enumValueSets.set(values, primitives);
    }
    return primitives.has(data) && !Number.isNaN(data);
}

// --- $ref resolution (draft-07: $id, plain-name fragments, JSON pointers) ---

// Ajv resolves `$id` and `$ref` with this module (fast-uri), and its standalone code loads it the same way. The module
// is CommonJS with only a `default` export, which an ESM default import does not unwrap.
const ajvUri: typeof AjvUri = createRequire(import.meta.url)('ajv/dist/runtime/uri').default;

/** Ajv's `normalizeId`: drops a trailing `#` or `#/`. */
const normalizeId = (id: string) => id.replace(/#\/?$/, '');

/** Resolves a URI reference with Ajv's resolver, or returns undefined where it throws and Ajv fails to compile. */
function resolveReference(baseUri: string, reference: string): string | undefined {
    try {
        return ajvUri.resolve(baseUri, reference);
    } catch (error) {
        // A stack overflow belongs to the call, which then skips validation; it does not make the `$ref` unresolvable.
        if (error instanceof RangeError) throw error;
        return undefined;
    }
}

/** A JSON Pointer token of a `$ref`, or undefined for a malformed `%` escape, which Ajv does not compile. */
function decodePointerToken(token: string): string | undefined {
    try {
        return decodeURIComponent(token).replace(/~1/g, '/').replace(/~0/g, '~');
    } catch (error) {
        if (error instanceof URIError) return undefined;
        throw error;
    }
}

/** Remembers a function of two strings, as Ajv resolves each `$ref` and `$id` once, when it compiles. */
function memoize<Result>(
    compute: (first: string, second: string) => Result,
): (first: string, second: string) => Result {
    // Created on first use, as most schemas have no `$ref` or nested `$id`.
    let results: Map<string, Map<string, Result>> | undefined;
    return (first, second) => {
        results ??= new Map();
        let bySecond = results.get(first);
        if (!bySecond) {
            bySecond = new Map();
            results.set(first, bySecond);
        }
        // `has` is checked first, as a result may itself be undefined.
        if (bySecond.has(second)) return bySecond.get(second) as Result;
        const result = compute(first, second);
        bySecond.set(second, result);
        return result;
    };
}

function createResolver(root: unknown): Resolver {
    let resolvableCharacters = MAX_RESOLVED_URI_CHARACTERS;
    const resolveWithinLimit = (baseUri: string, reference: string) => {
        resolvableCharacters -= baseUri.length + reference.length;
        if (resolvableCharacters < 0) throw new RangeError('URI resolution limit reached');
        // The resolver percent-encodes, so its result can be several times longer than what it read.
        const uri = resolveReference(baseUri, reference);
        resolvableCharacters -= uri?.length ?? 0;
        if (resolvableCharacters < 0) throw new RangeError('URI resolution limit reached');
        return uri;
    };
    // As Ajv's `resolveUrl`, which sets the base URI inside a schema with an `$id`.
    const getBaseUri = memoize((baseUri, id) => resolveWithinLimit(baseUri, normalizeId(id))?.split('#')[0] ?? baseUri);
    const rootUri = isObject(root) && typeof root.$id === 'string' ? normalizeId(root.$id) : '';
    const resources = new Map<string, RefTarget>([[rootUri, { schema: root, baseUri: rootUri }]]);
    // Where a chain of `$ref`-only targets ends, by the URI of each link, so that building follows every link once.
    let chainEnds: Map<string, RefTarget> | undefined;
    // As Ajv's `getSchemaRefs`, which resolves an `$id` only against a base URI that is not empty.
    const getSchemaId = (baseUri: string, id: string) => {
        const resolved = baseUri ? resolveWithinLimit(baseUri, id) : id;
        return resolved === undefined ? undefined : normalizeId(resolved);
    };
    // The root's own `$id` is the base URI already; as in Ajv's `getSchemaRefs`, it is not resolved again.
    const collect = (schema: unknown, baseUri: string): void => {
        if (!isObject(schema)) return;
        const id = schema !== root && typeof schema.$id === 'string' ? getSchemaId(baseUri, schema.$id) : undefined;
        if (id !== undefined && !resources.has(id)) resources.set(id, { schema, baseUri: id.split('#')[0] });
        const innerBaseUri = id?.split('#')[0] ?? baseUri;
        for (const [key, value] of Object.entries(schema)) {
            if (Array.isArray(value)) {
                if (key in TRAVERSE.arrays) for (const item of value) collect(item, innerBaseUri);
                continue;
            }
            if (key in TRAVERSE.maps) {
                if (isObject(value)) for (const subschema of Object.values(value)) collect(subschema, innerBaseUri);
                continue;
            }
            if (!(key in TRAVERSE.skipped)) collect(value, innerBaseUri);
        }
    };
    collect(root, rootUri);
    // Ajv's `resolveSchema` reads a pointer into the root's normalized URI from the root, and its `$ref` keyword calls
    // the root for `#`, even where a nested `$id` names the same URI; only a whole-URI `$ref` reaches that schema.
    const rootTarget = { schema: root, baseUri: rootUri };
    const rootResourceUri = normalizeId(resolveWithinLimit(rootUri, '#') ?? rootUri);
    if (!resources.has(rootResourceUri)) resources.set(rootResourceUri, rootTarget);
    const resolve = (baseUri: string, ref: string, followedUris = new Set<string>()): RefTarget | undefined => {
        if ((ref === '#' || ref === '#/') && baseUri === rootUri) return rootTarget;
        const uri = resolveWithinLimit(baseUri, normalizeId(ref));
        if (uri === undefined) return undefined;
        if (resources.has(uri)) return resources.get(uri);
        const [resourceUri, fragment = ''] = uri.split(/#(.*)/s);
        const resource = resourceUri === rootResourceUri ? rootTarget : resources.get(resourceUri);
        let schema = fragment === '' || fragment[0] === '/' ? resource?.schema : undefined;
        let targetUri = resource?.baseUri ?? '';
        for (const token of fragment.split('/').slice(1)) {
            const part = decodePointerToken(token);
            if (part === undefined || typeof schema !== 'object' || schema === null || !Object.hasOwn(schema, part)) {
                return undefined;
            }
            schema = (schema as JsonObject)[part];
            const id = isObject(schema) && !SCOPE_KEEPING_KEYWORDS.has(token) ? schema.$id : undefined;
            if (typeof id === 'string') targetUri = getBaseUri(targetUri, id);
        }
        if (!isSchema(schema)) return undefined;
        // Ajv's `getJsonPointer` resolves a target that holds only a `$ref` to that `$ref`'s target; it does not
        // compile a cycle of them.
        if (isObject(schema) && typeof schema.$ref === 'string' && isOnlyRef(schema)) {
            if (followedUris.has(uri)) return undefined;
            chainEnds ??= new Map();
            let chainEnd = chainEnds.get(uri);
            if (!chainEnd) {
                chainEnd = resolve(targetUri, schema.$ref, followedUris.add(uri)) ?? { schema, baseUri: targetUri };
                chainEnds.set(uri, chainEnd);
            }
            return chainEnd;
        }
        return { schema, baseUri: targetUri };
    };
    return { baseUri: rootUri, resolve: memoize(resolve), getBaseUri };
}

/**
 * Ajv's `getSchemaTypes` pushes "null" into the `type` list of a `nullable: true` schema it compiles, which the served
 * tool schema shows. Mutates the same subschemas Ajv compiles, in one linear pass.
 */
function addNullToNullableTypeLists(root: unknown, { baseUri: rootUri, resolve, getBaseUri }: Resolver): void {
    const seen = new Set<object>();
    const visit = (schema: unknown, baseUri: string): void => {
        if (!isObject(schema) || seen.has(schema) || isAlwaysValid(schema)) return;
        seen.add(schema);
        const schemaUri = typeof schema.$id === 'string' && schema !== root ? getBaseUri(baseUri, schema.$id) : baseUri;
        if (Array.isArray(schema.type) && getSchemaTypes(schema).length > schema.type.length) schema.type.push('null');
        const target = typeof schema.$ref === 'string' ? resolve(schemaUri, schema.$ref) : undefined;
        if (target) visit(target.schema, target.baseUri);
        const subschemas = [
            schema.not,
            schema.additionalProperties,
            schema.contains,
            schema.propertyNames,
            schema.items,
        ];
        // Ajv compiles `if` only next to a `then` or `else` with rules.
        if (schema.if !== undefined && !(isAlwaysValid(schema.then) && isAlwaysValid(schema.else))) {
            subschemas.push(schema.if, schema.then, schema.else);
        }
        if (Array.isArray(schema.items)) subschemas.push(...schema.items, schema.additionalItems);
        // Ajv does not compile an `anyOf` that has an always-valid branch.
        if (Array.isArray(schema.anyOf) && !schema.anyOf.some(isAlwaysValid)) subschemas.push(...schema.anyOf);
        for (const branches of [schema.oneOf, schema.allOf]) if (Array.isArray(branches)) subschemas.push(...branches);
        for (const map of [schema.properties, schema.dependencies]) {
            if (isObject(map)) for (const key of Object.keys(map)) if (key !== '__proto__') subschemas.push(map[key]);
        }
        for (const subschema of subschemas) visit(subschema, schemaUri);
    };
    visit(root, rootUri);
}
