/**
 * Validates Actor and proxied-MCP tool input against its JSON schema the way `createAjv({ inlineRefs: false })` does
 * (Ajv 8, draft-07, `coerceTypes: 'array'`, `removeAdditional: true`, `strict: false`, without `pattern`,
 * `patternProperties`, `format` and `uniqueItems`): the same validity, in-place coercion and removal, `errors`, and
 * `nullable` change to the served schema, Ajv quirks included. It interprets the schema instead of compiling it.
 *
 * It differs from Ajv only where Ajv fails: a schema Ajv does not compile (an invalid keyword value, an unresolvable
 * `$ref`, a 2020-12 `$schema`) is validated leniently; data with its own `toString` or `valueOf` key is compared
 * instead of throwing; `additionalProperties` next to `patternProperties` keeps every key, as `patternProperties` is
 * not evaluated. A call that takes more than `maxSteps` steps, or more stack than is left, skips validation.
 */

type Location = { instancePath: string; schemaPath: string; keyword: string };
export type ValidationError = Location & { params: Record<string, unknown>; message: string; propertyName?: string };
/** `budgetExceeded`: the last call ran out of steps or stack; it reports valid and leaves the rest unchecked. */
export type SchemaValidator = { (data: unknown): boolean; errors: ValidationError[] | null; budgetExceeded: boolean };

type Obj = Record<string, unknown>;
type Target = { schema: unknown; base: string };
/** The current data, shared like Ajv's `data` variable within one data level, and where coercion writes it back. */
type Cell = { v: unknown; parent?: object; key?: string | number };
/** One Ajv function (the root or a `$ref` target): its errors, whether it returned, and unassigned `valid` flags. */
type Frame = { errors: ValidationError[]; done: boolean; stale: Map<string, boolean> };
type Run = { steps: number; maxSteps: number; resolve: (base: string, ref: string) => Target | undefined };
/** `name` is the property name `propertyNames` checks, which Ajv reports on every error inside it. */
type Mode = { composite?: boolean; name?: string };
type Ctx = Mode & { run: Run; frame: Frame; cell: Cell; path: string; sp: string; base: string };
/**
 * A keyword handler returns true, `SKIP`, false once it has recorded its errors, or a failure to record: the error's
 * `params`, `message`, and whether it is pushed even outside a composite context.
 */
type Keyword = (c: Ctx, value: never, data: never, sp: string, s: Obj) => boolean | typeof SKIP | [Obj, string, true?];

export const DEFAULT_MAX_STEPS = 200_000;
/** Ajv's unassigned `valid` flag of `propertyNames` or a tuple `items` skips the rest of the keyword group. */
const SKIP = 'skip-group';
/** A `$ref` target's function starts outside the caller's composite and `propertyNames` contexts. */
const FRESH = { composite: false, name: undefined };
const DATA_KEYWORDS = /^(enum|const|default|examples)$/;
/** Keyword groups in Ajv's evaluation order; a typed group runs only on data of its type. */
const GROUPS = Object.entries({
    '': '$ref const enum not anyOf oneOf allOf if',
    number: 'maximum minimum exclusiveMaximum exclusiveMinimum multipleOf',
    string: 'maxLength minLength',
    array: 'maxItems minItems additionalItems items contains',
    object: 'maxProperties minProperties required propertyNames additionalProperties dependencies properties',
}).map(([type, keywords]) => [type, keywords.split(' ')] as const);
/** Keywords that give a schema rules for Ajv; a schema without any is always valid. */
const RULES = new Set(['$comment', 'id', 'type', 'nullable', 'then', 'else', ...GROUPS.flatMap(([, k]) => k)]);
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSchema = (value: unknown) => typeof value === 'boolean' || isObject(value);

/** What Ajv accepts as each keyword's value; a keyword with any other value is ignored. */
function valueCheck(keyword: string): (value: unknown) => boolean {
    if (/^(max|min|exclusive|multipleOf)/.test(keyword)) return (value) => typeof value === 'number';
    if (/^(enum|anyOf|oneOf|allOf|required)$/.test(keyword)) return Array.isArray;
    if (keyword === 'properties' || keyword === 'dependencies') return isObject;
    if (keyword === '$ref') return (value) => typeof value === 'string';
    return (v) => (keyword === 'const' ? v !== undefined : isSchema(v) || (keyword === 'items' && Array.isArray(v)));
}
const FITS = Object.fromEntries(GROUPS.flatMap(([, keywords]) => keywords).map((k) => [k, valueCheck(k)]));

export function createSchemaValidator(schema: unknown, { maxSteps = DEFAULT_MAX_STEPS } = {}): SchemaValidator {
    const { base, resolve } = createResolver(schema);
    addNullToNullableTypeLists(schema, base, resolve, new Set());
    const validator = ((data: unknown): boolean => {
        const frame: Frame = { errors: [], done: false, stale: new Map() };
        const run = { steps: 0, maxSteps, resolve };
        try {
            const valid = validate({ ...FRESH, run, frame, cell: { v: data }, path: '', sp: '#', base }, schema);
            return Object.assign(validator, { errors: valid ? null : frame.errors, budgetExceeded: false }) && valid;
        } catch (error) {
            // The step budget, or a stack overflow, which Ajv hits as well.
            if (!(error instanceof RangeError)) throw error;
            return Object.assign(validator, { errors: null, budgetExceeded: true }) && true;
        }
    }) as SchemaValidator;
    return Object.assign(validator, { errors: null, budgetExceeded: false });
}

export const alwaysValid = (schema: unknown): boolean =>
    typeof schema === 'boolean' ? schema : !isObject(schema) || !Object.keys(schema).some((k) => RULES.has(k));

// --- the interpreter ---

/** Records an error the way Ajv does: pushed in a composite context, otherwise it ends the current function. */
function fail(c: Ctx, keyword: string, params: Obj, message: string, extra = false): false {
    const error: ValidationError = { instancePath: c.path, schemaPath: `${c.sp}/${keyword}`, keyword, params, message };
    if (c.name !== undefined) error.propertyName = c.name;
    (c.composite || extra ? c.frame.errors : (c.frame.errors = [])).push(error);
    return (c.frame.done ||= !c.composite) && false;
}

const typeError = (c: Ctx, schema: Obj) => fail(c, 'type', { type: schema.type }, `must be ${schema.type}`);
/** Drops the errors added since the error count was `count`; handlers take that count when they start. */
const reset = (c: Ctx, count: number): true => ((c.frame.errors.length = count), true);
/** Stores a `valid` flag that Ajv may read again later, unassigned, and passes it on. */
const remember = (c: Ctx, sp: string, valid: boolean) => (c.frame.stale.set(sp, valid), valid);
const stale = (c: Ctx, sp: string) => c.frame.stale.get(sp) === true;
const sub = (c: Ctx, schema: unknown, change: Partial<Ctx>) => validate({ ...c, ...change }, schema);
const escape = (key: string | number) => (typeof key === 'number' ? key : key.replace(/~/g, '~0').replace(/\//g, '~1'));
/** A name as Ajv writes it in `schemaPath`. */
const fragment = (name: string) => encodeURIComponent(escape(name));
const child = (c: Ctx, holder: object, key: string | number, schema: unknown, sp: string) =>
    sub(c, schema, { cell: { v: (holder as Obj)[key], parent: holder, key }, path: `${c.path}/${escape(key)}`, sp });

/** Keyword handlers get the keyword's value, the current data and the keyword's schema path; `count = …` defaults
 * record the error count when the handler starts. */
const KEYWORDS: Record<string, Keyword> = {
    $ref(c, ref: string) {
        const found = c.run.resolve(c.base, ref);
        // Ajv inlines a boolean target; any other target is its own function with its own `data` and errors, whose
        // coercion reaches the parent object but not the caller's `data`.
        if (typeof found?.schema !== 'object') return !found || sub(c, found.schema, { sp: ref, base: found.base });
        const frame: Frame = { errors: [], done: false, stale: new Map() };
        // The target's own function reports schema paths from its root.
        const at = { ...FRESH, sp: '#', base: found.base, frame, cell: { ...c.cell } };
        return sub(c, found.schema, at) || (c.frame.errors.push(...frame.errors), false);
    },
    const: (_c, value: unknown, data: unknown) =>
        deepEqual(data, value) || [{ allowedValue: value }, 'must be equal to constant'],
    enum: (_c, list: unknown[], data: unknown) =>
        !list.length || enumHas(list, data) || [{ allowedValues: list }, 'must be equal to one of the allowed values'],
    not: (c, value: unknown, _data, sp, _schema, count = c.frame.errors.length) =>
        alwaysValid(value) || sub(c, value, { sp, composite: true }) ? [{}, 'must NOT be valid'] : reset(c, count),
    anyOf(c, list: unknown[], _data, sp, _schema, count = c.frame.errors.length) {
        const pass = (branch: unknown, i: number) => sub(c, branch, { sp: `${sp}/${i}`, composite: true });
        return list.some(alwaysValid) || list.some(pass) ? reset(c, count) : [{}, 'must match a schema in anyOf', true];
    },
    oneOf(c, branches: unknown[], _data, sp, _schema, count = c.frame.errors.length) {
        const pass = (b: unknown, i: number) => alwaysValid(b) || sub(c, b, { sp: `${sp}/${i}`, composite: true });
        const passing: number[] = [];
        for (let i = 0; i < branches.length && passing.length < 2; i++) if (pass(branches[i], i)) passing.push(i);
        if (passing.length === 1) return reset(c, count);
        return [{ passingSchemas: passing.length ? passing : null }, 'must match exactly one schema in oneOf', true];
    },
    allOf: (c, branches: unknown[], _data, sp) =>
        branches.every((b, i) => alwaysValid(b) || sub(c, b, { sp: `${sp}/${i}` })),
    if(c, condition: unknown, _data, sp, schema, count = c.frame.errors.length) {
        const has = (clause: string) => !alwaysValid(schema[clause]);
        if (!has('then') && !has('else')) return true;
        const clause = sub(c, condition, { sp, composite: true }) ? 'then' : 'else';
        if (reset(c, count) && (!has(clause) || sub(c, schema[clause], { sp: `${c.sp}/${clause}` }))) return true;
        return !c.frame.done && [{ failingKeyword: clause }, `must match "${clause}" schema`, true];
    },
    multipleOf: (_c, n: number, data: number) =>
        data / n === parseInt(String(data / n)) || [{ multipleOf: n }, `must be multiple of ${n}`],
    additionalItems(c, value: unknown, data: unknown[], sp, { items }) {
        if (!Array.isArray(items) || alwaysValid(value) || data.length <= items.length) return true;
        if (value === false) return [{ limit: items.length }, `must NOT have more than ${items.length} items`];
        return data.every((_item, i) => i < items.length || child(c, data, i, value, sp));
    },
    items(c, value: unknown, data: unknown[], sp) {
        if (!Array.isArray(value)) return alwaysValid(value) || data.every((_, i) => child(c, data, i, value, sp));
        // Ajv leaves the tuple's flag unassigned when the data ends before the first position it checks.
        const positions = [...value.keys()].filter((i) => !alwaysValid(value[i]));
        if (data.length <= positions[0]) return stale(c, sp) || SKIP;
        const check = (i: number) => remember(c, sp, child(c, data, i, value[i], `${sp}/${i}`));
        return positions.every((i) => i >= data.length || check(i));
    },
    contains(c, value: unknown, data: unknown[], sp, _schema, count = c.frame.errors.length) {
        const some = () => data.some((_item, i) => child({ ...c, composite: true }, data, i, value, sp));
        const valid = alwaysValid(value) ? data.length > 0 : data.length ? remember(c, sp, some()) : stale(c, sp);
        return valid ? reset(c, count) : [{ minContains: 1 }, 'must contain at least 1 valid item(s)'];
    },
    required(_c, names: string[], data: Obj) {
        // Ajv skips an empty name in lists shorter than 200, which it checks with generated property access.
        const missing = names.find((n) => data[n] === undefined && (n !== '' || names.length >= 200));
        return missing === undefined || [{ missingProperty: missing }, `must have required property '${missing}'`];
    },
    propertyNames(c, s: unknown, data: Obj, sp) {
        if (alwaysValid(s)) return true;
        const names = Object.keys(data);
        const name = names.find((n) => !remember(c, sp, sub(c, s, { sp, composite: true, name: n, cell: { v: n } })));
        if (name === undefined) return names.length > 0 || stale(c, sp) || SKIP;
        return [{ propertyName: name }, 'property name must be valid', true];
    },
    additionalProperties(c, value: unknown, data: Obj, sp, { patternProperties: patterns, properties }) {
        const hasPatterns = isObject(patterns) && Object.keys(patterns).some((p) => p !== '__proto__');
        if (alwaysValid(value) || hasPatterns) return true;
        const own = isObject(properties) ? properties : {};
        const extra = Object.keys(data).filter((n) => n === '__proto__' || !Object.hasOwn(own, n));
        return extra.every((n) => (value === false ? delete data[n] : child(c, data, n, value, sp)));
    },
    dependencies(c, deps: Obj, data: Obj, sp) {
        const names = Object.keys(deps).filter((name) => name !== '__proto__');
        for (const property of names.filter((name) => Array.isArray(deps[name]) && data[name] !== undefined)) {
            const list = deps[property] as string[];
            const missing = list.find((name) => name !== '' && data[name] === undefined);
            if (missing === undefined) continue;
            const params = { property, missingProperty: missing, depsCount: list.length, deps: list.join(', ') };
            const what = `${list.length === 1 ? 'property' : 'properties'} ${params.deps}`;
            return [params, `must have ${what} when property ${property} is present`];
        }
        const schemas = names.filter((name) => !Array.isArray(deps[name]) && !alwaysValid(deps[name]));
        return schemas.every((n) => data[n] === undefined || sub(c, deps[n], { sp: `${sp}/${fragment(n)}` }));
    },
    properties(c, props: Obj, data: Obj, sp) {
        const names = Object.keys(props).filter((name) => name !== '__proto__' && !alwaysValid(props[name]));
        return names.every((n) => data[n] === undefined || child(c, data, n, props[n], `${sp}/${fragment(n)}`));
    },
};

const BOUNDS: Record<string, string> = { max: '<=', min: '>=', exclusiveMax: '<', exclusiveMin: '>' };
for (const keyword of GROUPS.flatMap(([, keywords]) => keywords)) {
    const [bound, unit] = keyword.split(/imum|(Length|Items|Properties)/);
    const [op, noun] = [BOUNDS[bound], unit === 'Length' ? 'characters' : unit?.toLowerCase()];
    if (!op) continue;
    KEYWORDS[keyword] = (_c, limit: number, d: unknown) => {
        const n = isObject(d) ? Object.keys(d).length : typeof d === 'number' ? d : [...(d as [])].length;
        if (op === '<=' ? n <= limit : op === '>=' ? n >= limit : op === '<' ? n < limit : n > limit) return true;
        if (!unit) return [{ comparison: op, limit }, `must be ${op} ${limit}`];
        return [{ limit }, `must NOT have ${bound === 'max' ? 'more' : 'fewer'} than ${limit} ${noun}`];
    };
}

function validate(c: Ctx, schema: unknown): boolean {
    if (++c.run.steps > c.run.maxSteps) throw new RangeError('out of steps');
    if (schema === false) return fail(c, 'false schema', {}, 'boolean schema is false');
    if (!isObject(schema) || alwaysValid(schema)) return true;
    if (typeof schema.$id === 'string' && c.sp !== '#') c = { ...c, base: baseOf(c.base, schema.$id) };
    const types = schemaTypes(schema);
    const coerceTo = types.filter((t) => t !== 'object');
    const objectRules = GROUPS[4][1].some((k) => schema[k] !== undefined);
    const checkTypes = types.length > 0 && (coerceTo.length > 0 || types.length > 1 || !objectRules);
    const wrong = checkTypes && matchesTypes(types, c.cell.v, false);
    const coerced = wrong && coerceTo.length ? coerce(types, coerceTo, c.cell) : undefined;
    const typeFailed = wrong && coerced === undefined;
    // A type error ends a non-composite validation; in a composite one Ajv still runs the untyped keywords.
    if (typeFailed && (typeError(c, schema) || c.frame.done)) return false;
    if (coerced !== undefined) c.cell.v = c.cell.parent ? ((c.cell.parent as Obj)[c.cell.key!] = coerced) : coerced;
    for (const [type, keywords] of typeFailed ? GROUPS.slice(0, 1) : GROUPS) {
        if (!keywords.some((k) => schema[k] !== undefined)) continue;
        const wrongType = type !== '' && !isType(type, c.cell.v);
        if (wrongType && types.length === 1 && types[0] === type && !checkTypes) return typeError(c, schema);
        for (const k of wrongType ? [] : keywords) {
            if (!FITS[k](schema[k])) continue;
            const result = KEYWORDS[k](c, schema[k] as never, c.cell.v as never, `${c.sp}/${k}`, schema);
            if (result === SKIP) break;
            if (result !== true) return result && fail(c, k, ...result);
        }
    }
    return !typeFailed;
}

// --- types and coercion (Ajv's dataType.ts) ---

function schemaTypes({ type, nullable }: Obj): string[] {
    const types = Array.isArray(type) ? [...type] : type ? [type] : [];
    if (!types.every((t) => 'string number integer boolean null object array'.split(' ').includes(t))) return [];
    return nullable === true && types.length && !types.includes('null') ? [...types, 'null'] : types;
}

function kindOf(data: unknown): string {
    return data === null ? 'null' : Array.isArray(data) ? 'array' : typeof data;
}

function isType(type: string, data: unknown): boolean {
    if (type === 'integer') return typeof data === 'number' && !(data % 1) && !isNaN(data);
    return kindOf(data) === type;
}

/** Ajv's `checkDataTypes`: `correct` false asks whether data is of none of the types, with Ajv's shortcuts. */
function matchesTypes(types: string[], data: unknown, correct: boolean): boolean {
    const both = types.includes('array') && types.includes('object');
    const skip = (t: string) =>
        (both && /^(null|array|object)$/.test(t)) || (t === 'integer' && types.includes('number'));
    const objects = !both || (types.includes('null') ? typeof data !== 'object' : !data || typeof data !== 'object');
    return objects && types.every((t) => skip(t) || isType(t, data) === correct);
}

/** Ajv's `coerceData`, including its unwrapping of a one-item array into `data` even when nothing follows. */
function coerce(types: string[], coerceTo: string[], cell: Cell): unknown {
    if (Array.isArray(cell.v) && cell.v.length === 1 && matchesTypes(types, (cell.v = cell.v[0]), true)) return cell.v;
    const data = cell.v;
    const kind = kindOf(data);
    const scalar = /^(null|string|number|boolean)$/.test(kind);
    const numeric = /^(boolean|null)$/.test(kind) || (kind === 'string' && data !== '' && data == +(data as string));
    for (const type of coerceTo) {
        if (type === 'string' && scalar && kind !== 'string') return data === null ? '' : `${data}`;
        if (numeric && (type === 'number' || (type === 'integer' && !((data as number) % 1)))) return +(data as number);
        if (type === 'boolean' && (data === 'false' || data === 0 || data === null)) return false;
        if (type === 'boolean' && (data === 'true' || data === 1)) return true;
        if (type === 'null' && (data === '' || data === 0 || data === false)) return null;
        if (type === 'array' && scalar) return [data];
    }
    return undefined;
}

/** fast-deep-equal on JSON values, as Ajv's `const` and `enum` use it. */
function deepEqual(a: unknown, b: unknown): boolean {
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return a === b || (a !== a && b !== b);
    if (a.constructor !== b.constructor) return false;
    if (Array.isArray(a)) return a.length === (b as []).length && a.every((x, i) => deepEqual(x, (b as [])[i]));
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((k) => Object.hasOwn(b, k) && deepEqual((a as Obj)[k], (b as Obj)[k]));
}

const enumIndexes = new WeakMap<unknown[], Set<unknown>>();
/** Ajv compares `enum` values one by one; a set of the primitive values answers the same in constant time. */
function enumHas(values: unknown[], data: unknown): boolean {
    if (typeof data === 'object' && data !== null) return values.some((value) => deepEqual(data, value));
    const primitives = enumIndexes.get(values) ?? enumIndexes.set(values, new Set(values)).get(values)!;
    return primitives.has(data) && !Number.isNaN(data);
}

// --- $ref resolution (draft-07: $id, plain-name fragments, JSON pointers) ---

const resolveId = (base: string, id: string, from = base || 'urn:root:/') =>
    (URL.canParse(id, from) ? new URL(id, from).href.replace(/^urn:root:\//, '') : id).replace(/#\/?$/, '');

/** The base URI inside a schema with this `$id`. */
function baseOf(base: string, id: string): string {
    return resolveId(base, id).split('#')[0];
}

function createResolver(root: unknown): { base: string; resolve: Run['resolve'] } {
    const base = isObject(root) && typeof root.$id === 'string' ? resolveId('', root.$id) : '';
    const resources = new Map<string, Target>([[base, { schema: root, base }]]);
    const collect = (schema: unknown, at: string, isRoot = false): void => {
        if (!isObject(schema)) return Array.isArray(schema) ? schema.forEach((item) => collect(item, at)) : undefined;
        const id = !isRoot && typeof schema.$id === 'string' ? resolveId(at, schema.$id) : undefined;
        if (id !== undefined && !resources.has(id)) resources.set(id, { schema, base: id.split('#')[0] });
        for (const key in schema) if (!DATA_KEYWORDS.test(key)) collect(schema[key], id?.split('#')[0] ?? at);
    };
    collect(root, base, true);
    const resolve = (at: string, ref: string): Target | undefined => {
        const uri = resolveId(at, ref);
        if (resources.has(uri)) return resources.get(uri);
        const [resourceUri, fragment = ''] = uri.split(/#(.*)/s);
        const resource = fragment === '' || fragment[0] === '/' ? resources.get(resourceUri) : undefined;
        let { schema, base: targetBase } = resource ?? { schema: undefined, base: '' };
        for (const raw of fragment.split('/').slice(1)) {
            const part = decodeURIComponent(raw).replace(/~1/g, '/').replace(/~0/g, '~');
            if (typeof schema !== 'object' || schema === null || !Object.hasOwn(schema, part)) return undefined;
            schema = (schema as Obj)[part];
            if (isObject(schema) && typeof schema.$id === 'string') targetBase = baseOf(targetBase, schema.$id);
        }
        return isSchema(schema) ? { schema, base: targetBase } : undefined;
    };
    return { base, resolve };
}

/**
 * Ajv's `getSchemaTypes` pushes "null" into the `type` list of a `nullable: true` schema it compiles, which the served
 * tool schema shows. Mutates the same subschemas Ajv compiles, in one linear pass.
 */
function addNullToNullableTypeLists(schema: unknown, base: string, resolve: Run['resolve'], seen: Set<object>): void {
    if (!isObject(schema) || seen.has(schema) || alwaysValid(schema)) return;
    seen.add(schema);
    if (typeof schema.$id === 'string' && seen.size > 1) base = baseOf(base, schema.$id);
    if (Array.isArray(schema.type) && schemaTypes(schema).length > schema.type.length) schema.type.push('null');
    const target = typeof schema.$ref === 'string' ? resolve(base, schema.$ref) : undefined;
    if (target) addNullToNullableTypeLists(target.schema, target.base, resolve, seen);
    const subschemas = [schema.not, schema.additionalProperties, schema.contains, schema.propertyNames, schema.items];
    // Ajv compiles `if` only next to a `then` or `else` with rules, and no `anyOf` that has an always-valid branch.
    const conditional = schema.if !== undefined && !(alwaysValid(schema.then) && alwaysValid(schema.else));
    if (conditional) subschemas.push(schema.if, schema.then, schema.else);
    if (Array.isArray(schema.items)) subschemas.push(...schema.items, schema.additionalItems);
    if (Array.isArray(schema.anyOf) && !schema.anyOf.some(alwaysValid)) subschemas.push(...schema.anyOf);
    for (const branches of [schema.oneOf, schema.allOf]) if (Array.isArray(branches)) subschemas.push(...branches);
    for (const map of [schema.properties, schema.dependencies]) {
        if (isObject(map)) for (const key of Object.keys(map)) if (key !== '__proto__') subschemas.push(map[key]);
    }
    for (const sub of subschemas) addNullToNullableTypeLists(sub, base, resolve, seen);
}
