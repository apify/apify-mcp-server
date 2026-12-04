/**
 * Server code names tools through `HELPER_TOOLS` (src/const.ts), never as string literals, so a
 * rename is one edit and a typo fails type-check. The integration suite (tests/integration,
 * tests/test_kit) is exempt on purpose: it hardcodes names so a rename fails it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';

const SRC = new URL('../../src/', import.meta.url).pathname;
const EXEMPT = new Set(['const.ts']);
/** Literals that equal a tool name without referring to the tool. */
const ALLOWED: Record<string, string[]> = {
    // MCP resource name of the widget bundle; its sibling 'actor-run-widget' is no tool name.
    'resources/widgets.ts': ['search-actors-widget'],
};
const TOOL_NAMES = new Set<string>(Object.values(HELPER_TOOLS));

function sourceFiles(): string[] {
    return readdirSync(SRC, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
        .filter((file) => !file.startsWith('web/') && !EXEMPT.has(file));
}

describe('server source names tools through HELPER_TOOLS', () => {
    it('has no string literal equal to a tool name outside src/const.ts', () => {
        const violations: string[] = [];
        for (const file of sourceFiles()) {
            const lines = readFileSync(join(SRC, file), 'utf8').split('\n');
            lines.forEach((line, index) => {
                if (/^\s*(?:\/\*|\*|\/\/)/.test(line)) return; // comments may name tools
                const code = line.replace(/\/\*.*?\*\//g, '');
                for (const [, , literal] of code.matchAll(/(['"`])([a-z][a-z0-9-]*)\1/g)) {
                    if (TOOL_NAMES.has(literal) && !ALLOWED[file]?.includes(literal))
                        violations.push(`${relative(SRC, join(SRC, file))}:${index + 1}: '${literal}'`);
                }
            });
        }
        expect(violations).toEqual([]);
    });
});
