import { defineConfig } from '@apify/oxlint-config';

// Import boundaries. An override replaces a rule's options for its files, so each block lists every
// group that applies there. Rationale: AGENTS.md (public/internal split) and src/mcp/AGENTS.md (facade/adapters).
const PRIVATE_INFRA = {
    group: ['@apify-packages/*', 'mongodb', 'mongoose', 'ioredis', 'redis'],
    message: 'The public package must not depend on private Apify libraries or the hosted backend.',
};
const WIDGET_SOURCES = {
    group: ['**/web/src/**'],
    message: 'Server code does not import widget sources; src/web is a separate package.',
};
const PROTOCOL_ADAPTERS = {
    group: ['**/legacy_server.js', '**/stateless_server.js'],
    message: 'Only the facade (mcp/server.ts) and the entry points may import a protocol adapter.',
};
const FACADE = {
    group: ['./server.js', '**/mcp/server.js'],
    message: 'Adapters and shared modules reach the facade through their host interface, never the class.',
};
const V1_PROTOCOL_TYPES = [
    {
        name: '@modelcontextprotocol/sdk/types.js',
        importNames: ['McpError'],
        message: 'Throw the domain errors in mcp/errors.ts; the adapters map them.',
    },
    {
        name: '@modelcontextprotocol/sdk/shared/protocol.js',
        importNames: ['RequestHandlerExtra'],
        message: 'Shared modules take plain values.',
    },
];

export default defineConfig({
    ignorePatterns: [
        '**/dist',
        '**/.venv',
        '.claude/worktrees/**',
        'evals/*.ts',
        'evals/*.md',
        'evals/*.json',
        'src/web/**',
    ],
    overrides: [
        {
            files: ['**/*.spec.*', '**/*.test.*', '**/test/**', '**/tests/**', '**/integration_tests/**'],
            rules: {
                'vitest/no-conditional-expect': 'off',
                'jest/no-conditional-expect': 'off',
            },
        },
        {
            // Case.run() executes inside a real it() via registerCases (register.ts) — oxlint
            // can't trace that indirection, so expect() calls in Case.run bodies read as
            // standalone. register.ts itself disables vitest/expect-expect per runIt() call.
            files: ['tests/test_kit/**'],
            rules: {
                'vitest/no-standalone-expect': 'off',
            },
        },
        {
            // Test style (tests/UNIT_TESTING_GUIDE.md): plain-verb titles without "should", controlled time, no `any`.
            // oxlint ignores valid-title's mustNotMatch (1.65), so disallowedWords carries the rule.
            files: ['tests/**'],
            rules: {
                'vitest/valid-title': ['error', { disallowedWords: ['should'] }],
                'vitest/no-restricted-matchers': [
                    'error',
                    { toBeCloseTo: 'Control time with vi.setSystemTime instead of bracketing it.' },
                ],
                'typescript/no-explicit-any': 'error',
            },
        },
        {
            // CONTRIBUTING.md style rules the code already follows; zero violations when enabled.
            files: ['src/**/*.ts', 'tests/**/*.ts', 'scripts/**/*.ts'],
            rules: {
                'eslint/no-else-return': 'error',
                'eslint/no-param-reassign': 'error',
            },
        },
        {
            files: ['src/**/*.ts'],
            rules: {
                'no-restricted-imports': ['error', { patterns: [PRIVATE_INFRA, WIDGET_SOURCES, PROTOCOL_ADAPTERS] }],
            },
        },
        {
            files: ['src/mcp/server.ts', 'src/index.ts', 'src/dev_server.ts'],
            rules: { 'no-restricted-imports': ['error', { patterns: [PRIVATE_INFRA, WIDGET_SOURCES] }] },
        },
        {
            files: ['src/mcp/legacy_server.ts', 'src/mcp/stateless_server.ts'],
            rules: { 'no-restricted-imports': ['error', { patterns: [PRIVATE_INFRA, WIDGET_SOURCES, FACADE] }] },
        },
        {
            files: ['src/mcp/tool_call_engine.ts', 'src/mcp/tool_dispatch.ts'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    { paths: V1_PROTOCOL_TYPES, patterns: [PRIVATE_INFRA, WIDGET_SOURCES, PROTOCOL_ADAPTERS, FACADE] },
                ],
            },
        },
        {
            files: ['src/resources/**/*.ts'],
            rules: {
                'no-restricted-imports': [
                    'error',
                    { paths: [V1_PROTOCOL_TYPES[0]], patterns: [PRIVATE_INFRA, WIDGET_SOURCES, PROTOCOL_ADAPTERS] },
                ],
            },
        },
    ],
    options: {
        typeAware: true,
    },
});
