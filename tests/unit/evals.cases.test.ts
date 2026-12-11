import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { readCaseFiles } from '../../evals/runner/case_files.js';
import { defaults, HELPER_TOOLS, RAG_WEB_BROWSER } from '../../src/const.js';
import { actorNameToToolName } from '../../src/tools/actor_tool_naming.js';
import { CATEGORY_NAME_SET } from '../../src/tools/index.js';

const CASES_DIR = path.resolve(import.meta.dirname, '../../evals/cases');
const TIERS = fs
    .readdirSync(CASES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map(({ name }) => name);

/** Helper tools no pr case expects yet. Remove a name here when its first case lands. */
const HELPER_TOOLS_WITHOUT_CASES: string[] = [
    HELPER_TOOLS.ACTOR_BUILD,
    HELPER_TOOLS.ACTOR_BUILD_GET,
    HELPER_TOOLS.ACTOR_BUILD_LOG,
    HELPER_TOOLS.ACTOR_BUILD_LIST_GET,
    HELPER_TOOLS.ACTOR_CREATE,
    HELPER_TOOLS.ACTOR_CALL_WIDGET,
    HELPER_TOOLS.ACTOR_MCP_TOOL_CALL,
    HELPER_TOOLS.ACTOR_MCP_TOOL_LIST,
    HELPER_TOOLS.ACTOR_DELETE,
    HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET,
    HELPER_TOOLS.ACTOR_LIST_GET,
    HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET,
    HELPER_TOOLS.ACTOR_VERSION_CREATE,
    HELPER_TOOLS.ACTOR_VERSION_DELETE,
    HELPER_TOOLS.ACTOR_VERSION_GET,
    HELPER_TOOLS.ACTOR_VERSION_UPDATE,
    HELPER_TOOLS.STORE_SEARCH_WIDGET,
    HELPER_TOOLS.API_SEARCH,
    HELPER_TOOLS.API_DETAILS,
    HELPER_TOOLS.API_READ,
    HELPER_TOOLS.API_WRITE,
    HELPER_TOOLS.PROBLEM_REPORT,
];

// readCaseFiles() validates every case and rejects an id repeated within a tier.
const casesByTier = Object.fromEntries(TIERS.map((tier) => [tier, readCaseFiles(path.join(CASES_DIR, tier))]));

describe('the eval case files', () => {
    it.each(TIERS)('keep every %s case in the file named after the second segment of its id', (tier) => {
        for (const fileName of fs.readdirSync(path.join(CASES_DIR, tier))) {
            const cases = JSON.parse(fs.readFileSync(path.join(CASES_DIR, tier, fileName), 'utf8')) as { id: string }[];
            for (const { id } of cases) {
                expect(id.split('/').slice(0, 2).join('/'), id).toBe(`${tier}/${path.basename(fileName, '.json')}`);
            }
        }
    });

    // A renamed or removed tool would otherwise leave a case that can never pass. The server
    // drops a retired `tools` selector without an error, so the case would run without its tools.
    it('reference only tools and categories that exist', () => {
        const cases = Object.values(casesByTier).flat();
        const selectors = cases.flatMap((testCase) => testCase.tools ?? []);
        // A selector with a slash names an Actor (`apify/rag-web-browser`), which the server serves as an Actor tool.
        const actorSelectors = selectors.filter((name) => name.includes('/'));
        const toolNames = new Set<string>([
            ...Object.values(HELPER_TOOLS),
            // RAG_WEB_BROWSER is not a default tool any more, but cases still accept it next to the default web tools.
            ...[RAG_WEB_BROWSER, ...defaults.actors, ...actorSelectors].map(actorNameToToolName),
        ]);
        const toolReferences = cases.flatMap((testCase) => [
            ...(testCase.expectedTools ?? []),
            ...(testCase.expectedErrors ?? []),
            ...(testCase.failTools ?? []),
        ]);
        expect(toolReferences.filter((name) => !toolNames.has(name))).toEqual([]);
        expect(
            selectors.filter((name) => !toolNames.has(name) && !CATEGORY_NAME_SET.has(name) && !name.includes('/')),
        ).toEqual([]);
    });

    it('cover every helper tool, except the listed ones', () => {
        const expectedTools = new Set(casesByTier.pr.flatMap((testCase) => testCase.expectedTools ?? []));
        const withoutCases = Object.values(HELPER_TOOLS).filter((name) => !expectedTools.has(name));
        expect(withoutCases.sort()).toEqual([...HELPER_TOOLS_WITHOUT_CASES].sort());
    });
});
