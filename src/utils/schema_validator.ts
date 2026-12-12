/**
 * Validates Actor and proxied-MCP tool input against its JSON schema the way `createAjv({ inlineRefs: false })` does
 * (Ajv 8, draft-07, `coerceTypes: 'array'`, `removeAdditional: true`, `strict: false`, without `pattern`,
 * `patternProperties`, `format` and `uniqueItems`): the same validity, in-place coercion and removal, `errors`, and
 * `nullable` change to the served schema, Ajv quirks included. It interprets the schema instead of compiling it.
 *
 * It differs from Ajv only where Ajv fails: a schema Ajv does not compile (an invalid keyword value, an unresolvable
 * `$ref`, a 2020-12 `$schema`) is validated leniently; data with its own `toString` or `valueOf` key is compared
 * instead of throwing; `additionalProperties` next to `patternProperties` keeps every key, as `patternProperties` is
 * not evaluated. A call that takes more than `MAX_STEPS` steps, or more stack than is left, skips validation.
 */
import { getJsonTypeName } from './ajv.js';

type Location = { instancePath: string; schemaPath: string; keyword: string };
export type ValidationError = Location & { params: Record<string, unknown>; message: string; propertyName?: string };
/** `isSkipped`: the last call ran out of steps or stack; it reports valid and leaves the rest unchecked. */
export type SchemaValidator = { (data: unknown): boolean; errors: ValidationError[] | null; isSkipped: boolean };

type JsonObject = Record<string, unknown>;
type Target = { schema: unknown; baseUri: string };
type Resolve = (baseUri: string, ref: string) => Target | undefined;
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
    run: { steps: number; resolve: Resolve };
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
/** Subschema visits one call may take; a call over the limit skips validation. */
const MAX_STEPS = 200_000;
/** Ajv's unassigned `valid` flag of `propertyNames` or a tuple `items` skips the rest of the keyword group. */
const SKIP_GROUP = 'skip-group';
/** A `$ref` target's function starts outside the caller's composite and `propertyNames` contexts. */
const FUNCTION_ENTRY = { isComposite: false, propertyName: undefined };
const DATA_KEYWORDS = /^(enum|const|default|examples)$/;
/** Keyword groups in Ajv's evaluation order; a typed group runs only on data of its type. */
const KEYWORD_GROUPS = Object.entries({
    '': '$ref const enum not anyOf oneOf allOf if',
    number: 'maximum minimum exclusiveMaximum exclusiveMinimum multipleOf',
    string: 'maxLength minLength',
    array: 'maxItems minItems additionalItems items contains',
    object: 'maxProperties minProperties required propertyNames additionalProperties dependencies properties',
}).map(([type, keywords]) => [type, keywords.split(' ')] as const);
const ALL_KEYWORDS = KEYWORD_GROUPS.flatMap(([, keywords]) => keywords);
const OBJECT_KEYWORDS = KEYWORD_GROUPS[4][1];
/** Keywords that give a schema rules for Ajv; a schema without any is always valid. */
const RULE_KEYWORDS = new Set(['$comment', 'id', 'type', 'nullable', 'then', 'else', ...ALL_KEYWORDS]);
const isObject = (value: unknown): value is JsonObject =>
    typeof value === 'object' && value !== null && !Array.isArray(value);
const isSchema = (value: unknown) => typeof value === 'boolean' || isObject(value);

/** What Ajv accepts as each keyword's value; a keyword with any other value is ignored. */
function getKeywordValueCheck(keyword: string): (value: unknown) => boolean {
    if (/^(max|min|exclusive|multipleOf)/.test(keyword)) return (value) => typeof value === 'number';
    if (/^(enum|anyOf|oneOf|allOf|required)$/.test(keyword)) return Array.isArray;
    if (keyword === 'properties' || keyword === 'dependencies') return isObject;
    if (keyword === '$ref') return (value) => typeof value === 'string';
    if (keyword === 'const') return (value) => value !== undefined;
    return (value) => isSchema(value) || (keyword === 'items' && Array.isArray(value));
}
const KEYWORD_VALUE_CHECKS = Object.fromEntries(
    ALL_KEYWORDS.map((keyword) => [keyword, getKeywordValueCheck(keyword)]),
);

export function createSchemaValidator(schema: unknown): SchemaValidator {
    const { baseUri, resolve } = createResolver(schema);
    addNullToNullableTypeLists(schema, baseUri, resolve);
    const validator = ((data: unknown): boolean => {
        const frame: Frame = { errors: [], isDone: false, validFlags: new Map() };
        const run = { steps: 0, resolve };
        validator.errors = null;
        validator.isSkipped = false;
        try {
            const isValid = validate(
                { ...FUNCTION_ENTRY, run, frame, data: { value: data }, instancePath: '', schemaPath: '#', baseUri },
                schema,
            );
            if (!isValid) validator.errors = frame.errors;
            return isValid;
        } catch (error) {
            // The step limit, or a stack overflow, which Ajv hits as well.
            if (!(error instanceof RangeError)) throw error;
            validator.isSkipped = true;
            return true;
        }
    }) as SchemaValidator;
    return Object.assign(validator, { errors: null, isSkipped: false });
}

function isAlwaysValid(schema: unknown): boolean {
    if (typeof schema === 'boolean') return schema;
    return !isObject(schema) || !Object.keys(schema).some((keyword) => RULE_KEYWORDS.has(keyword));
}

// --- the interpreter ---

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

/** Stores a `valid` flag that Ajv may read again later, unassigned, and passes it on. */
function storeValidFlag(context: ValidationContext, schemaPath: string, isValid: boolean): boolean {
    context.frame.validFlags.set(schemaPath, isValid);
    return isValid;
}

function isStoredFlagValid(context: ValidationContext, schemaPath: string): boolean {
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
    const instancePath = `${context.instancePath}/${escapePointerToken(key)}`;
    return validateSubschema(context, schema, { data: { value: parent[key], parent, key }, instancePath, schemaPath });
}

const KEYWORDS: Record<string, Keyword> = {
    $ref({ context, value: ref }: KeywordCall<string>) {
        const target = context.run.resolve(context.baseUri, ref);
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
        if (!isValid) context.frame.errors.push(...frame.errors);
        return isValid;
    },
    const: ({ value, data }: KeywordCall) =>
        deepEqual(data, value) || { params: { allowedValue: value }, message: 'must be equal to constant' },
    enum({ value: values, data }: KeywordCall<unknown[]>) {
        if (!values.length || isInEnum(values, data)) return true;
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
        const isValidDependency = (name: string) =>
            validateSubschema(context, dependencies[name], { schemaPath: getPropertySchemaPath(schemaPath, name) });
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

const BOUND_OPERATORS: Record<string, string> = { max: '<=', min: '>=', exclusiveMax: '<', exclusiveMin: '>' };
for (const keyword of ALL_KEYWORDS) {
    // `maximum` splits into `max`; `maxLength` into `max` and the unit `Length`.
    const [bound, unit] = keyword.split(/imum|(Length|Items|Properties)/);
    const operator = BOUND_OPERATORS[bound];
    if (!operator) continue;
    const noun = unit === 'Length' ? 'characters' : unit?.toLowerCase();
    KEYWORDS[keyword] = ({ value: limit, data }: KeywordCall<number>) => {
        const size = getBoundedSize(data);
        const isWithin = { '<=': size <= limit, '>=': size >= limit, '<': size < limit, '>': size > limit }[operator];
        if (isWithin) return true;
        if (!unit) return { params: { comparison: operator, limit }, message: `must be ${operator} ${limit}` };
        const message = `must NOT have ${bound === 'max' ? 'more' : 'fewer'} than ${limit} ${noun}`;
        return { params: { limit }, message };
    };
}

function validate(context: ValidationContext, schema: unknown): boolean {
    if (++context.run.steps > MAX_STEPS) throw new RangeError('Validation step limit reached');
    if (schema === false) return addError(context, 'false schema', { params: {}, message: 'boolean schema is false' });
    if (!isObject(schema) || isAlwaysValid(schema)) return true;
    if (typeof schema.$id === 'string' && context.schemaPath !== '#') {
        context = { ...context, baseUri: getBaseUri(context.baseUri, schema.$id) };
    }
    const { data } = context;
    const types = getSchemaTypes(schema);
    const coerceTo = types.filter((type) => type !== 'object');
    const hasObjectKeywords = OBJECT_KEYWORDS.some((keyword) => schema[keyword] !== undefined);
    const shouldCheckTypes = types.length > 0 && (coerceTo.length > 0 || types.length > 1 || !hasObjectKeywords);
    const isWrongType = shouldCheckTypes && checkDataTypes(types, data.value, false);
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

// --- types and coercion (Ajv's dataType.ts) ---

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

/** fast-deep-equal on JSON values, as Ajv's `const` and `enum` use it. */
function deepEqual(left: unknown, right: unknown): boolean {
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') {
        return left === right || (Number.isNaN(left) && Number.isNaN(right));
    }
    if (left.constructor !== right.constructor) return false;
    if (Array.isArray(left)) {
        return (
            Array.isArray(right) && left.length === right.length && left.every((item, i) => deepEqual(item, right[i]))
        );
    }
    const keys = Object.keys(left);
    if (keys.length !== Object.keys(right).length) return false;
    return keys.every(
        (key) => Object.hasOwn(right, key) && deepEqual((left as JsonObject)[key], (right as JsonObject)[key]),
    );
}

const enumValueSets = new WeakMap<unknown[], Set<unknown>>();
/** Ajv compares `enum` values one by one; a set of the primitive values answers the same in constant time. */
function isInEnum(values: unknown[], data: unknown): boolean {
    if (typeof data === 'object' && data !== null) return values.some((value) => deepEqual(data, value));
    let primitives = enumValueSets.get(values);
    if (!primitives) {
        primitives = new Set(values);
        enumValueSets.set(values, primitives);
    }
    return primitives.has(data) && !Number.isNaN(data);
}

// --- $ref resolution (draft-07: $id, plain-name fragments, JSON pointers) ---

/** Resolves `id` against `baseUri` as Ajv does; a schema without a base URI resolves against a placeholder. */
function resolveUri(baseUri: string, id: string): string {
    const from = baseUri || 'urn:root:/';
    const uri = URL.canParse(id, from) ? new URL(id, from).href.replace(/^urn:root:\//, '') : id;
    return uri.replace(/#\/?$/, '');
}

/** The base URI inside a schema with this `$id`. */
function getBaseUri(baseUri: string, id: string): string {
    return resolveUri(baseUri, id).split('#')[0];
}

function createResolver(root: unknown): { baseUri: string; resolve: Resolve } {
    const rootUri = isObject(root) && typeof root.$id === 'string' ? resolveUri('', root.$id) : '';
    const resources = new Map<string, Target>([[rootUri, { schema: root, baseUri: rootUri }]]);
    const collect = (schema: unknown, baseUri: string, isRoot = false): void => {
        if (Array.isArray(schema)) {
            for (const item of schema) collect(item, baseUri);
            return;
        }
        if (!isObject(schema)) return;
        const id = !isRoot && typeof schema.$id === 'string' ? resolveUri(baseUri, schema.$id) : undefined;
        if (id !== undefined && !resources.has(id)) resources.set(id, { schema, baseUri: id.split('#')[0] });
        for (const key in schema) if (!DATA_KEYWORDS.test(key)) collect(schema[key], id?.split('#')[0] ?? baseUri);
    };
    collect(root, rootUri, true);
    const resolve = (baseUri: string, ref: string): Target | undefined => {
        const uri = resolveUri(baseUri, ref);
        if (resources.has(uri)) return resources.get(uri);
        const [resourceUri, fragment = ''] = uri.split(/#(.*)/s);
        const resource = fragment === '' || fragment[0] === '/' ? resources.get(resourceUri) : undefined;
        let schema = resource?.schema;
        let targetUri = resource?.baseUri ?? '';
        for (const token of fragment.split('/').slice(1)) {
            const part = decodeURIComponent(token).replace(/~1/g, '/').replace(/~0/g, '~');
            if (typeof schema !== 'object' || schema === null || !Object.hasOwn(schema, part)) return undefined;
            schema = (schema as JsonObject)[part];
            if (isObject(schema) && typeof schema.$id === 'string') targetUri = getBaseUri(targetUri, schema.$id);
        }
        return isSchema(schema) ? { schema, baseUri: targetUri } : undefined;
    };
    return { baseUri: rootUri, resolve };
}

/**
 * Ajv's `getSchemaTypes` pushes "null" into the `type` list of a `nullable: true` schema it compiles, which the served
 * tool schema shows. Mutates the same subschemas Ajv compiles, in one linear pass.
 */
function addNullToNullableTypeLists(root: unknown, rootUri: string, resolve: Resolve): void {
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
        // Ajv compiles `if` only next to a `then` or `else` with rules, and no `anyOf` that has an always-valid branch.
        if (schema.if !== undefined && !(isAlwaysValid(schema.then) && isAlwaysValid(schema.else))) {
            subschemas.push(schema.if, schema.then, schema.else);
        }
        if (Array.isArray(schema.items)) subschemas.push(...schema.items, schema.additionalItems);
        if (Array.isArray(schema.anyOf) && !schema.anyOf.some(isAlwaysValid)) subschemas.push(...schema.anyOf);
        for (const branches of [schema.oneOf, schema.allOf]) if (Array.isArray(branches)) subschemas.push(...branches);
        for (const map of [schema.properties, schema.dependencies]) {
            if (isObject(map)) for (const key of Object.keys(map)) if (key !== '__proto__') subschemas.push(map[key]);
        }
        for (const subschema of subschemas) visit(subschema, schemaUri);
    };
    visit(root, rootUri);
}
