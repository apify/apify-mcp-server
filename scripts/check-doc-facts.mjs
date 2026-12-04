#!/usr/bin/env node
// CI gate for facts stated in agent-facing docs (AGENTS.md tree, spec docs, .claude skills and agents):
//   1. a backticked path (`src/tools/registry.ts`, `tools_loader.ts`) exists: relative to the doc,
//      to the repo root, or as a file name somewhere in the tree
//   2. a backticked code identifier (`getOwnServerRemedy`, `HELPER_TOOLS.ACTOR_CALL`, `redactArgs`)
//      occurs in the code (src, tests, scripts, evals, .github, package.json)
// Plain words, globs, placeholders (`<name>`, `{x}`), URLs, commands with spaces and code blocks are
// skipped. A token that is meant to name something absent goes in ALLOWED with the reason.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

const root = process.cwd();
const SKIP_DIRS = new Set(['node_modules', 'dist', 'coverage', '.git', '.shepherd', 'worktrees']);
const SPEC_DOCS = ['TOOL_GUIDELINES.md', 'tests/UNIT_TESTING_GUIDE.md', 'src/web/DESIGN_SYSTEM_AGENT_INSTRUCTIONS.md'];
const CODE_ROOTS = ['src', 'tests', 'scripts', 'evals', '.github', 'package.json', 'oxlint.config.ts', '.mcp.json'];
// Design-system token names in src/web docs come from this package's type declarations.
const PACKAGE_TYPE_ROOTS = ['src/web/node_modules/@apify/ui-library/dist'];
// Top-level directories a repo path may start with; other `a/b` tokens are Actor names, MCP methods or MIME types.
const REPO_DIRS = ['src/', 'tests/', 'scripts/', 'evals/', '.github/', '.claude/', 'docs/', 'res/', 'notebooks/'];
const CODE_EXT = /\.(?:[cm]?[jt]sx?|json|ya?ml|sh|py)$/;
const PATH_EXT = /\.(?:[cm]?[jt]sx?|json|ya?ml|md|sh|py|css)$/;
/** Tokens that look like code but name something outside this repo, with the reason. */
const ALLOWED = new Map([
    ['EnterPlanMode', 'Claude Code built-in tool'],
    ['ExitPlanMode', 'Claude Code built-in tool'],
    ['ListResources', 'MCP method shorthand; the SDK schema is ListResourcesRequestSchema'],
    ['ListResourceTemplates', 'MCP method shorthand; the SDK schema is ListResourceTemplatesRequestSchema'],
    ['LANGFUSE_HOST', 'read by the external langfuse CLI, not by this repo'],
]);
const packageExports = new Set(Object.keys(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).exports ?? {}));

function walk(dir, keep, out = []) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), keep, out);
        } else if (entry.isFile() && keep(entry.name, dir)) {
            out.push(join(dir, entry.name));
        }
    }
    return out;
}

const allFiles = walk(root, () => true);
const fileNames = new Set(allFiles.map((file) => basename(file)));
const docs = [
    ...allFiles.filter((file) => basename(file) === 'AGENTS.md'),
    ...SPEC_DOCS.map((doc) => join(root, doc)).filter((doc) => existsSync(doc)),
    ...allFiles.filter((file) => relative(root, file).startsWith('.claude/') && file.endsWith('.md')),
];

const identifiers = new Set();
for (const codeRoot of [...CODE_ROOTS, ...PACKAGE_TYPE_ROOTS]) {
    const path = join(root, codeRoot);
    if (!existsSync(path)) continue;
    const files = path.endsWith('.json') || path.endsWith('.ts') ? [path] : walk(path, (name) => CODE_EXT.test(name));
    for (const file of files) {
        for (const [word] of readFileSync(file, 'utf8').matchAll(/[A-Za-z_$][\w$]*/g)) identifiers.add(word);
    }
}

/** A code identifier: has an uppercase letter after the first char, or an underscore (not a plain word). */
function isCodeIdentifier(segment) {
    return /^[A-Za-z_$][\w$]*$/.test(segment) && /[A-Z_]/.test(segment.slice(1)) && segment.length >= 4;
}

function checkToken(token, doc) {
    if (ALLOWED.has(token) || /[\s*<>{}…$]|\.\.\.|:\/\//.test(token)) return null;
    if (packageExports.has(token) || packageExports.has(`./${token}`)) return null; // published subpaths
    const relativeTo = token.startsWith('../') || token.startsWith('./') ? dirname(doc) : root;
    const isRepoPath = REPO_DIRS.some((dir) => token.startsWith(dir)) || PATH_EXT.test(token.replace(/[#:].*$/, ''));
    if (token.includes('/') || PATH_EXT.test(token)) {
        if (!isRepoPath || token.startsWith('@') || token.startsWith('dist/')) return null; // packages, build output
        const path = token.replace(/[#:].*$/, '').replace(/\/$/, '');
        const target = resolve(relativeTo, path);
        if (!target.startsWith(root)) return null; // sibling repositories
        const source = path.replace(/\.js$/, '.ts'); // docs name the emitted .js of a .ts source
        const found =
            existsSync(target) ||
            existsSync(resolve(root, path)) ||
            fileNames.has(basename(path)) ||
            fileNames.has(basename(source));
        return found ? null : `missing path \`${token}\``;
    }
    const segments = token.replace(/\(\)$/, '').split('.');
    if (!segments.every((segment) => /^[A-Za-z_$][\w$]*$/.test(segment))) return null;
    const missing = segments.filter(isCodeIdentifier).filter((segment) => !identifiers.has(segment));
    return missing.length > 0 ? `unknown identifier \`${token}\`` : null;
}

const failures = [];
for (const doc of docs) {
    const body = readFileSync(doc, 'utf8').replace(/```[\s\S]*?```/g, '');
    for (const [, token] of body.matchAll(/`([^`\n]+)`/g)) {
        const problem = checkToken(token.trim(), doc);
        if (problem) failures.push(`${relative(root, doc)}: ${problem}`);
    }
}

if (failures.length > 0) {
    process.stderr.write(`Doc fact check failed (${failures.length}):\n  ${[...new Set(failures)].join('\n  ')}\n`);
    process.exit(1);
}
process.stdout.write(`Doc fact check passed (${docs.length} docs).\n`);
