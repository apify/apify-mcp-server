import { describe, expect, it } from 'vitest';

import { SERVER_MODE } from '../../src/types.js';
import { CATEGORY_NAMES, getCategoryTools } from '../../src/tools/index.js';
import { ALL_WIDGET_TOOLS, UNCATEGORIZED_TOOLS } from '../../src/tools/registry.js';
import { getServerInstructions } from '../../src/utils/server-instructions/index.js';

const FORBIDDEN_PATTERNS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
    { label: 'proxy', pattern: /\bprox(?:y|ies)\b/i },
    { label: 'residential', pattern: /\bresidential\b/i },
    { label: 'fingerprint', pattern: /\bfingerprint(?:ing|s)?\b/i },
    { label: 'stealth', pattern: /\bstealth\b/i },
    { label: 'captcha', pattern: /\bcaptcha(?:s)?\b/i },
    { label: 'camoufox', pattern: /\bcamoufox\b/i },
    { label: 'bypass', pattern: /\bbypass(?:es|ed|ing)?\b/i },
    { label: 'anti-bot', pattern: /\banti[-\s]?bot\b/i },
    { label: 'bot protection', pattern: /\bbot\s+protection\b/i },
    { label: 'WAF', pattern: /\bwaf\b/i },
    { label: 'Cloudflare', pattern: /\bcloudflare\b/i },
    {
        label: 'blocked in retry context',
        pattern: /\b(?:blocked\b[^.\n]{0,80}\bretr(?:y|ies|ying)|retr(?:y|ies|ying)\b[^.\n]{0,80}\bblocked)\b/i,
    },
];

function findForbiddenServedText(text: string, source: string): string[] {
    const hits: string[] = [];
    for (const { label, pattern } of FORBIDDEN_PATTERNS) {
        if (pattern.test(text)) {
            hits.push(`${source}: matched forbidden term "${label}"`);
        }
    }
    return hits;
}

function collectSchemaStrings(node: unknown, path: string, out: Array<{ path: string; text: string }>): void {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
        node.forEach((item, idx) => collectSchemaStrings(item, `${path}[${idx}]`, out));
        return;
    }
    const record = node as Record<string, unknown>;
    for (const key of ['description', 'title']) {
        if (typeof record[key] === 'string') {
            out.push({ path: `${path}.${key}`, text: record[key] });
        }
    }
    if (record.properties && typeof record.properties === 'object') {
        for (const [prop, child] of Object.entries(record.properties as Record<string, unknown>)) {
            collectSchemaStrings(child, `${path}.properties.${prop}`, out);
        }
    }
    if (record.items) collectSchemaStrings(record.items, `${path}.items`, out);
    if (record.additionalProperties && typeof record.additionalProperties === 'object') {
        collectSchemaStrings(record.additionalProperties, `${path}.additionalProperties`, out);
    }
    for (const key of ['anyOf', 'oneOf', 'allOf']) {
        if (Array.isArray(record[key])) collectSchemaStrings(record[key], `${path}.${key}`, out);
    }
}

describe('served text policy (#2053)', () => {
    it('flags anti-bot, proxy, and bypass wording while allowing rate-limit backoff', () => {
        expect(findForbiddenServedText('Use residential proxies to bypass Cloudflare WAF.', 'sample')).toEqual([
            'sample: matched forbidden term "proxy"',
            'sample: matched forbidden term "residential"',
            'sample: matched forbidden term "bypass"',
            'sample: matched forbidden term "WAF"',
            'sample: matched forbidden term "Cloudflare"',
        ]);
        expect(findForbiddenServedText('If blocked by anti-bot protection, retry with stealth captcha solver.', 'sample'))
            .toContain('sample: matched forbidden term "blocked in retry context"');
        expect(findForbiddenServedText('Back off and retry after a rate limit (HTTP 429).', 'sample')).toEqual([]);
    });

    it('contains no forbidden anti-bot, proxy, or bypass wording in server instructions or tool metadata', () => {
        const problems: string[] = [];

        for (const mode of [SERVER_MODE.DEFAULT, SERVER_MODE.APPS] as const) {
            const instructions = getServerInstructions(mode, { hasTool: () => true });
            problems.push(...findForbiddenServedText(instructions, `serverInstructions(${mode})`));
        }

        const tools = [
            ...CATEGORY_NAMES.flatMap((name) => getCategoryTools('default')[name]),
            ...CATEGORY_NAMES.flatMap((name) => getCategoryTools('apps')[name]),
            ...ALL_WIDGET_TOOLS,
            ...UNCATEGORIZED_TOOLS,
        ];

        for (const tool of tools) {
            if (tool.description) {
                problems.push(...findForbiddenServedText(tool.description, `${tool.name}.description`));
            }
            const schemaStrings: Array<{ path: string; text: string }> = [];
            collectSchemaStrings(tool.inputSchema, `${tool.name}.inputSchema`, schemaStrings);
            collectSchemaStrings(tool.outputSchema, `${tool.name}.outputSchema`, schemaStrings);
            for (const entry of schemaStrings) {
                problems.push(...findForbiddenServedText(entry.text, entry.path));
            }
        }

        expect([...new Set(problems)]).toEqual([]);
    });
});
