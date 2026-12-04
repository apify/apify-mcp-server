/**
 * Contract sweeps over every static tool and the served instructions.
 *
 * Each block replaces a rule that used to live only in prose (TOOL_GUIDELINES.md, src/tools/AGENTS.md,
 * src/mcp/AGENTS.md, src/AGENTS.md), so breaking it fails CI instead of depending on someone reading it.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { MAX_TOOL_NAME_LENGTH } from '../../src/mcp/const.js';
import { CATEGORY_NAMES, getCategoryTools } from '../../src/tools/index.js';
import { ALL_WIDGET_TOOLS, UNCATEGORIZED_TOOLS } from '../../src/tools/registry.js';
import type { ToolEntry } from '../../src/types.js';
import { SERVER_MODES } from '../../src/types.js';
import { getServerInstructions } from '../../src/utils/server-instructions/index.js';
import { getToolPublicFieldOnly } from '../../src/utils/tools.js';
import { AUTO_INJECTED_TOOLS } from '../../src/utils/tools_loader.js';

/** Every static tool once: all categories in every mode, every widget, and the uncategorized tools. */
function allStaticTools(): ToolEntry[] {
    const byName = new Map<string, ToolEntry>();
    for (const mode of SERVER_MODES) {
        const categories = getCategoryTools(mode);
        for (const category of CATEGORY_NAMES) {
            for (const tool of categories[category]) byName.set(tool.name, tool);
        }
    }
    for (const tool of [...ALL_WIDGET_TOOLS, ...UNCATEGORIZED_TOOLS]) byName.set(tool.name, tool);
    return [...byName.values()];
}

const TOOLS = allStaticTools();
const TOOL_CASES = TOOLS.map((tool) => [tool.name, tool] as const);
const HELPER_TOOL_NAMES: string[] = Object.values(HELPER_TOOLS);

/** `name` as a whole tool name: `get-dataset` must not match inside `get-dataset-items`. */
function namesTool(text: string, name: string): boolean {
    return new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(text);
}

type JsonSchemaNode = { description?: unknown; properties?: Record<string, JsonSchemaNode>; items?: unknown };

/** Every `description` string inside a JSON Schema, with its property path. */
function schemaDescriptions(node: JsonSchemaNode, path = ''): { path: string; text: string }[] {
    const found: { path: string; text: string }[] = [];
    if (typeof node.description === 'string' && path) found.push({ path, text: node.description });
    for (const [key, child] of Object.entries(node.properties ?? {})) {
        found.push(...schemaDescriptions(child, path ? `${path}.${key}` : key));
    }
    if (node.items && typeof node.items === 'object') {
        found.push(...schemaDescriptions(node.items as JsonSchemaNode, `${path}[]`));
    }
    return found;
}

describe('every static tool declares title and safety hints', () => {
    it.each(TOOL_CASES)('%s has a title and boolean readOnly, destructive and openWorld hints', (_name, tool) => {
        expect(tool.annotations?.title ?? tool.title).toBeTruthy();
        for (const hint of ['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const) {
            expect(typeof tool.annotations?.[hint], hint).toBe('boolean');
        }
    });

    it.each(TOOL_CASES)('%s is not marked both read-only and destructive', (_name, tool) => {
        expect(tool.annotations?.readOnlyHint && tool.annotations?.destructiveHint).toBeFalsy();
    });
});

describe('no tool requires an input that has a default', () => {
    it.each(TOOL_CASES)('%s', (_name, tool) => {
        const schema = getToolPublicFieldOnly(tool).inputSchema as {
            required?: string[];
            properties?: Record<string, { default?: unknown }>;
        };
        const requiredWithDefault = (schema.required ?? []).filter(
            (key) => schema.properties?.[key] !== undefined && 'default' in schema.properties[key],
        );
        expect(requiredWithDefault).toEqual([]);
    });
});

describe('parameter descriptions never name a tool', () => {
    // Parameter text is not gated per session the way tool descriptions are, so it must not name a tool.
    it.each(TOOL_CASES)('%s', (_name, tool) => {
        const schema = getToolPublicFieldOnly(tool).inputSchema as JsonSchemaNode;
        const violations = schemaDescriptions(schema).flatMap(({ path, text }) =>
            HELPER_TOOL_NAMES.filter((name) => namesTool(text, name)).map((name) => `${path} names ${name}`),
        );
        expect(violations).toEqual([]);
    });
});

describe('storage tool descriptions follow the shared skeleton', () => {
    it.each(getCategoryTools().storage.map((tool) => [tool.name, tool] as const))('%s', (_name, tool) => {
        const description = getToolPublicFieldOnly(tool).description ?? '';
        expect(description).toMatch(/^USAGE:$/m);
        expect(description).toMatch(/^USAGE EXAMPLES:$/m);
        expect(description).toMatch(/^- user_input: /m);
    });
});

describe('tool names fit the MCP name cap', () => {
    it('keeps the cap at 64 characters (proxied Actor tool names are shortened to it)', () => {
        expect(MAX_TOOL_NAME_LENGTH).toBe(64);
    });

    it.each([...new Set([...HELPER_TOOL_NAMES, ...TOOLS.map((tool) => tool.name)])].map((name) => [name]))(
        '%s',
        (name) => {
            expect(name.length).toBeLessThanOrEqual(MAX_TOOL_NAME_LENGTH);
        },
    );
});

describe('auto-injected tools stay a fixed set', () => {
    it('injects exactly the run and storage readers after call-actor', () => {
        // Growing this list hands every call-actor session tools it never asked for. Change it deliberately.
        expect(AUTO_INJECTED_TOOLS.map((tool) => tool.name)).toEqual([
            HELPER_TOOLS.ACTOR_RUNS_GET,
            HELPER_TOOLS.DATASET_GET_ITEMS,
            HELPER_TOOLS.KEY_VALUE_STORE_RECORD_GET,
            HELPER_TOOLS.ACTOR_RUNS_ABORT,
        ]);
    });
});

describe('stdio entry point', () => {
    it('imports the Sentry instrumentation before any other module', () => {
        const source = readFileSync(new URL('../../src/stdio.ts', import.meta.url), 'utf8');
        expect(source.match(/^import .*$/m)?.[0]).toBe("import './instrument.js';");
    });
});

/**
 * Served text: what every client receives (server instructions and tool descriptions).
 * TOOL_GUIDELINES.md: no `?tools=` instructions, no Actor page links, no marketing claims.
 */
describe('served text stays free of setup instructions, page links and marketing claims', () => {
    const DENYLIST: { label: string; pattern: RegExp }[] = [
        { label: '?tools= setup instruction', pattern: /\?tools=/ },
        { label: 'Actor page link', pattern: /https?:\/\/(?:www\.)?apify\.com\/(?!store\b|docs\b)[\w.-]+\/[\w.-]+/ },
        {
            label: 'marketing superlative',
            pattern: /\b(?:world's (?:largest|best|leading)|best-in-class|industry-leading)\b/i,
        },
    ];
    // Known exception awaiting a product-copy decision; remove the entry when the line changes.
    const ALLOWED = ["Apify is the world's largest marketplace of tools for web scraping"];

    function findViolations(label: string, text: string): string[] {
        return text
            .split('\n')
            .filter((line) => !ALLOWED.some((allowed) => line.includes(allowed)))
            .flatMap((line) =>
                DENYLIST.filter(({ pattern }) => pattern.test(line)).map((d) => `${label}: ${d.label}: ${line.trim()}`),
            );
    }

    for (const mode of SERVER_MODES) {
        for (const clientParam of [undefined, 'claude', 'claude-code', 'chatgpt']) {
            it(`server instructions (${mode}, client ${clientParam ?? 'none'})`, () => {
                const text = getServerInstructions(mode, { hasTool: () => true, clientParam });
                expect(findViolations('instructions', text)).toEqual([]);
            });
        }
    }

    it.each(TOOL_CASES)('%s description and parameters', (name, tool) => {
        const { description, inputSchema } = getToolPublicFieldOnly(tool);
        const parameterText = schemaDescriptions(inputSchema as JsonSchemaNode)
            .map(({ text }) => text)
            .join('\n');
        expect(findViolations(name, `${description ?? ''}\n${parameterText}`)).toEqual([]);
    });
});

/**
 * `redactArgs` runs before AJV validation (types.ts, HelperTool.redactArgs): it must accept any argument shape,
 * must not mutate the arguments, and must build its copy as an allowlist so an undeclared key never reaches logs.
 */
describe('redactArgs accepts any shape, mutates nothing and drops undeclared keys', () => {
    const CANARY = 'canary-s3cret-value';
    const SHAPES: Record<string, unknown>[] = [
        {},
        { input: null },
        { input: 'text' },
        { input: [1, { nested: CANARY }] },
        { actor: 42, input: { a: { b: { c: 1 } } } },
        { path: undefined, body: 'x', headers: ['not', 'an', 'object'] },
    ];

    function deepFreeze<T>(value: T): T {
        if (value && typeof value === 'object') {
            Object.values(value).forEach(deepFreeze);
            Object.freeze(value);
        }
        return value;
    }

    const toolsWithRedaction = TOOLS.filter((tool) => 'redactArgs' in tool && typeof tool.redactArgs === 'function');

    it('covers at least one tool', () => {
        expect(toolsWithRedaction.length).toBeGreaterThan(0);
    });

    it.each(toolsWithRedaction.map((tool) => [tool.name, tool] as const))('%s', (_name, tool) => {
        const redact = (tool as { redactArgs: (args: Record<string, unknown>) => Record<string, unknown> }).redactArgs;
        for (const shape of SHAPES) {
            const args = deepFreeze(structuredClone(shape));
            expect(() => redact(args)).not.toThrow();
        }
        const redacted = redact(deepFreeze({ undeclaredSecretKey: CANARY }));
        expect(JSON.stringify(redacted)).not.toContain(CANARY);
    });
});
