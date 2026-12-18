import fs from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const SRC_DIR = path.join(REPO_ROOT, 'src');
// src/web is the widget UI. Its text is shown to the user, and its dev fixtures hold Actor-authored
// descriptions (out of scope). It sends the model only generated run-status lines (ActorRun.tsx),
// which this test does not check.
const EXCLUDED_DIR = path.join(SRC_DIR, 'web');

/**
 * Directory reviewers flag server text that offers or explains getting past site defences
 * (issue #2053). Backing off and retrying after a rate limit is allowed, so "rate limit" and "retry"
 * are not on the list. \b keeps camelCase and snake_case identifiers such as `proxyConfiguration`,
 * `blockedDomains` and `HTTPS_PROXY` out of the match. Each literal is checked alone, so a term
 * split across concatenated literals (`'anti-' + 'bot'`) is not caught.
 */
const BANNED_TERM_PATTERN = new RegExp(
    '\\b(?:' +
        [
            'prox(?:y|ies|ied|ying)',
            'residential',
            'fingerprint(?:s|ing|ed)?',
            'stealth',
            '(?:re|h)?captchas?',
            'camoufox',
            'bypass\\w*',
            'anti[-\\s]*bots?',
            'anti[-\\s]*blocking',
            'bot[-\\s]+protections?',
            'wafs?',
            'cloudflare',
            'blocked',
            'evad(?:e|es|ed|ing)',
            'evasions?',
            'circumvent\\w*',
            'unblock\\w*',
        ].join('|') +
        ')\\b',
    'gi',
);

function findBannedTerms(text: string): string[] {
    return [...text.matchAll(BANNED_TERM_PATTERN)].map((match) => match[0]);
}

function isLoggerCall(node: ts.Node): boolean {
    return ts.isCallExpression(node) && node.expression.getText().startsWith('log.');
}

function isStringPart(node: ts.Node): node is ts.StringLiteral | ts.TemplateLiteralLikeNode {
    return (
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateHead(node) ||
        ts.isTemplateMiddle(node) ||
        ts.isTemplateTail(node)
    );
}

function scanSource(relativePath: string, sourceText: string): string[] {
    const sourceFile = ts.createSourceFile(relativePath, sourceText, ts.ScriptTarget.Latest, true);
    const violations: string[] = [];

    const visit = (node: ts.Node): void => {
        // Module specifiers and logger arguments never reach the model.
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || isLoggerCall(node)) return;
        if (isStringPart(node)) {
            const matches = [...node.text.matchAll(BANNED_TERM_PATTERN)];
            if (matches.length > 0) {
                const firstIndex = matches[0].index;
                // +1 skips the opening quote, backtick or `}`. Exact unless the text has escape sequences.
                const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart() + 1 + firstIndex);
                const terms = [...new Set(matches.map((match) => match[0]))].join(', ');
                const start = Math.max(0, firstIndex - 40);
                const excerpt = node.text.slice(start, start + 120).replace(/\s+/g, ' ');
                violations.push(`${relativePath}:${line + 1} [${terms}] ${excerpt}`);
            }
        }
        ts.forEachChild(node, visit);
    };
    visit(sourceFile);
    return violations;
}

function listSourceFiles(dir = SRC_DIR): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const entryPath = path.join(dir, entry.name);
        if (entry.isDirectory()) return entryPath === EXCLUDED_DIR ? [] : listSourceFiles(entryPath);
        return entry.name.endsWith('.ts') ? [entryPath] : [];
    });
}

describe('matching banned terms', () => {
    it('flags defence-related phrases', () => {
        expect(findBannedTerms('The site uses bot protection.')).toEqual(['bot protection']);
        expect(findBannedTerms('Runs through Apify Proxy.')).toEqual(['Proxy']);
    });

    it('flags word forms and product names', () => {
        expect(findBannedTerms('Works like an unblocker.')).toEqual(['unblocker']);
        expect(findBannedTerms('Sites behind WAFs or reCAPTCHA.')).toEqual(['WAFs', 'reCAPTCHA']);
    });

    it('flags a phrase split across a line break', () => {
        expect(findBannedTerms('The site has bot\n        protection.')).toEqual(['bot\n        protection']);
    });

    it('flags hyphenated and plural phrase forms', () => {
        expect(findBannedTerms('Handles bot-protection and bot protections.')).toEqual([
            'bot-protection',
            'bot protections',
        ]);
    });

    it('ignores identifiers that contain a banned word', () => {
        expect(findBannedTerms('proxyConfiguration')).toEqual([]);
        expect(findBannedTerms('blockedDomains')).toEqual([]);
        expect(findBannedTerms('HTTPS_PROXY')).toEqual([]);
    });
});

describe('scanning served string literals', () => {
    it('reports a string literal at the line of the match', () => {
        const source = 'const description = `First line.\nSecond line.\nUses a proxy.`;\n';
        expect(scanSource('src/tool.ts', source)).toEqual([
            'src/tool.ts:3 [proxy] First line. Second line. Uses a proxy.',
        ]);
    });

    it('reports the head, middle and tail parts of a template', () => {
        const source = 'const description = `Uses a proxy with ${a} to get past a WAF, then ${b} solves a CAPTCHA.`;\n';
        expect(scanSource('src/tool.ts', source)).toEqual([
            'src/tool.ts:1 [proxy] Uses a proxy with ',
            'src/tool.ts:1 [WAF]  to get past a WAF, then ',
            'src/tool.ts:1 [CAPTCHA]  solves a CAPTCHA.',
        ]);
    });

    it('ignores import and export specifiers', () => {
        const source = "import { createProxy } from './proxy.js';\nexport { createProxy } from './proxy.js';\n";
        expect(scanSource('src/tool.ts', source)).toEqual([]);
    });

    it('ignores log.* arguments but not other calls', () => {
        expect(scanSource('src/tool.ts', "log.info('proxy');\n")).toEqual([]);
        expect(scanSource('src/tool.ts', "logger.info('proxy');\n")).toEqual(['src/tool.ts:1 [proxy] proxy']);
        expect(scanSource('src/tool.ts', "catalog.describe('proxy');\n")).toEqual(['src/tool.ts:1 [proxy] proxy']);
    });
});

describe('choosing which source files to scan', () => {
    it('includes served files and skips src/web', () => {
        const files = listSourceFiles();
        expect(files).toContain(path.join(SRC_DIR, 'tools/actors/call_actor.ts'));
        expect(files.filter((filePath) => filePath.startsWith(`${EXCLUDED_DIR}${path.sep}`))).toEqual([]);
    });
});

describe('text served to the model', () => {
    it('contains no anti-bot, proxy or bypass wording', () => {
        const violations = listSourceFiles().flatMap((filePath) =>
            scanSource(path.relative(REPO_ROOT, filePath), fs.readFileSync(filePath, 'utf8')),
        );
        expect(violations).toEqual([]);
    });
});
