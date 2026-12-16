import fs from 'node:fs';
import path from 'node:path';

import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const SRC_DIR = path.join(REPO_ROOT, 'src');
// src/web is the widget UI bundle, rendered for the user and never sent to the model.
const EXCLUDED_DIR = path.join(SRC_DIR, 'web');

/**
 * Directory reviewers at Anthropic and OpenAI reject servers whose text offers or explains getting
 * past site defences (issue #2053). Backing off and retrying after a rate limit is allowed, so
 * "rate limit" and "retry" are not on the list. \b keeps identifiers such as `proxyConfiguration`,
 * `blockedDomains` and `HTTPS_PROXY` out of the match.
 */
const BANNED_TERM_PATTERN = new RegExp(
    '\\b(?:' +
        [
            'prox(?:y|ies)',
            'residential',
            'fingerprint(?:s|ing)?',
            'stealth',
            'captchas?',
            'camoufox',
            'bypass(?:es|ed|ing)?',
            'anti[- ]?bot',
            'anti-blocking',
            'bot protection',
            'waf',
            'cloudflare',
            'blocked',
            'evade',
            'evasion',
            'circumvent(?:s|ed|ing|ion)?',
            'unblock(?:s|ed|ing)?',
        ].join('|') +
        ')\\b',
    'gi',
);

function findBannedTerms(text: string): RegExpExecArray[] {
    return [...text.matchAll(BANNED_TERM_PATTERN)];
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

function scanSourceFile(filePath: string): string[] {
    const relativePath = path.relative(REPO_ROOT, filePath);
    const sourceFile = ts.createSourceFile(filePath, fs.readFileSync(filePath, 'utf8'), ts.ScriptTarget.Latest, true);
    const violations: string[] = [];

    const visit = (node: ts.Node): void => {
        // Module specifiers and logger arguments never reach the model.
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || isLoggerCall(node)) return;
        if (isStringPart(node)) {
            const matches = findBannedTerms(node.text);
            if (matches.length > 0) {
                const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart());
                const terms = [...new Set(matches.map((match) => match[0]))].join(', ');
                const start = Math.max(0, matches[0].index - 40);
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

describe('banned term matcher', () => {
    it('flags defence-related phrases', () => {
        expect(findBannedTerms('The site uses bot protection.').map((match) => match[0])).toEqual(['bot protection']);
        expect(findBannedTerms('Runs through Apify Proxy.').map((match) => match[0])).toEqual(['Proxy']);
    });

    it('ignores identifiers that contain a banned word', () => {
        expect(findBannedTerms('proxyConfiguration')).toEqual([]);
        expect(findBannedTerms('blockedDomains')).toEqual([]);
        expect(findBannedTerms('HTTPS_PROXY')).toEqual([]);
    });
});

describe('text served to the model', () => {
    it('contains no anti-bot, proxy or bypass wording', () => {
        const violations = listSourceFiles().flatMap(scanSourceFile);
        expect(violations).toEqual([]);
    });
});
