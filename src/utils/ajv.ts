import type { Options, ValidateFunction } from 'ajv';
import Ajv from 'ajv';

/**
 * Ajv with the server's validation policy. One instance per compile, never shared: Ajv caches every compiled
 * schema in a Map that is never evicted.
 */
export function createAjv(options: Options = {}): Ajv {
    const instance = new Ajv({ coerceTypes: 'array', strict: false, removeAdditional: true, ...options });

    // `pattern`/`patternProperties` compile a RegExp from untrusted Actor / proxied-MCP input schemas;
    // a catastrophic-backtracking pattern freezes the single-threaded event loop (ReDoS). `format` is
    // inert today (ajv-formats is not registered) but would arm the same vector if it ever were. This
    // layer only sanitizes LLM args — the Actor re-validates its real input on the run — so dropping
    // regex enforcement removes the DoS surface with no loss of protection. Consequence for `src/`
    // schemas: a `.regex()` on a Zod field is NOT enforced here. It still reaches `tools/list` and still
    // fires in a tool body's `parse()`, which the server reports as invalid arguments. `taskNameSchema`
    // (`tools/tasks/task_helpers.ts`) carries one.
    instance.removeKeyword('pattern');
    instance.removeKeyword('patternProperties');
    instance.removeKeyword('format');
    // `uniqueItems` compares every pair of items unless they are typed scalars, so its cost grows with the
    // square of the array. Dropped for the same reason; the platform or the proxied MCP server enforces it.
    instance.removeKeyword('uniqueItems');
    return instance;
}

/**
 * Removes the `$schema` property and drops fields with real `default` values from `required`.
 *
 * Per Apify's input-schema spec, "Default + Required doesn't make sense" — a field with a
 * default is effectively optional because the platform fills it in. Zod 4.x `toJSONSchema()`
 * has the same issue: it lists `.default()` fields as required and emits `$schema` that
 * breaks AJV compilation.
 *
 * Uses a value-check (`field.default !== undefined`), not key-presence (`'default' in field`):
 * `default: undefined` must mean "no default" regardless of producer. `filterSchemaProperties()`
 * no longer emits it (#675), but hand-built schemas and future call sites still can — apify-core's
 * equivalent (`getAjvValidator`, `input_schema.both.ts`) applies the same value-check rule.
 *
 * @see https://github.com/apify/apify-mcp-server/issues/637
 */
export function fixZodSchemaRequired(schema: Record<string, unknown>): Record<string, unknown> {
    const cleaned = { ...schema };
    delete cleaned.$schema;

    if (Array.isArray(cleaned.required) && typeof cleaned.properties === 'object' && cleaned.properties !== null) {
        const properties = cleaned.properties as Record<string, unknown>;
        cleaned.required = (cleaned.required as string[]).filter((fieldName) => {
            const fieldSchema = properties[fieldName];
            if (typeof fieldSchema !== 'object' || fieldSchema === null) return true;
            return (fieldSchema as { default?: unknown }).default === undefined;
        });
    }

    return cleaned;
}

/**
 * Compiles a JSON schema with AJV, automatically cleaning the $schema property
 * and fixing the required array.
 *
 * **Unknown properties are silently stripped where the schema sets `additionalProperties: false`**,
 * by the AJV `removeAdditional: true` option (set in `createAjv`); a schema that omits the keyword keeps
 * them. MCP / LLM clients regularly send extra top-level keys (client metadata, duplicated hints,
 * transport leftovers) that would otherwise fail validation against such a schema.
 */
export function compileSchema(schema: Record<string, unknown>): ValidateFunction {
    return createAjv().compile(fixZodSchemaRequired(schema));
}

/**
 * A copy of `input` taken before Ajv validates and coerces it in place, for `formatCoercedFields`. `undefined` when
 * the input is nested too deeply to copy: `structuredClone` throws a RangeError there, and a log line must not
 * fail a call.
 */
export function snapshotInput<T>(input: T): T | undefined {
    try {
        return structuredClone(input);
    } catch {
        return undefined;
    }
}

/**
 * The fields whose value Ajv's type coercion changed, as comma-joined `path:from>to` entries such as
 * `maxResults:string>number,startUrls[].url:number>string`. Field names and types only, never values. `before`
 * is the `snapshotInput` copy and `after` the same input once it passed validation. Only keys present in both are
 * compared, so a field Ajv removed is not listed. The platform validates Actor input without coercion, so it
 * rejects a call that passes here only because of it. Empty when nothing was coerced, there is no snapshot, or the
 * input is nested too deeply to walk: a copy can succeed at a depth the recursive comparison overflows.
 */
export function formatCoercedFields(before: unknown, after: unknown): string {
    try {
        return [...new Set(findCoercedFields(before, after, ''))].slice(0, 20).join(',').slice(0, 200);
    } catch {
        return '';
    }
}

/** The JSON type of `value`, named as AJV names types. */
export function getJsonTypeName(value: unknown): string {
    if (value === null) return 'null';
    return Array.isArray(value) ? 'array' : typeof value;
}

function findCoercedFields(before: unknown, after: unknown, path: string): string[] {
    if (before === undefined) return [];
    if (typeof before !== 'object' || before === null || typeof after !== 'object' || after === null) {
        return before === after ? [] : [`${path}:${getJsonTypeName(before)}>${getJsonTypeName(after)}`];
    }
    return Object.entries(after).flatMap(([key, value]) => {
        if (!Object.hasOwn(before, key)) return [];
        const childPath = Array.isArray(after) ? `${path}[]` : [path, key].filter(Boolean).join('.');
        return findCoercedFields((before as Record<string, unknown>)[key], value, childPath);
    });
}
