import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseMcpAgentItem } from '../../evals/langfuse/dataset.js';
import { readCaseFiles, restoreCaseId } from '../../evals/runner/case_files.js';

const toolCallCase = {
    id: 'pr/search-actors/find-scraper',
    category: 'search-actors',
    kind: 'tool-call',
    query: 'Find an Actor that scrapes Google Maps',
    expectedTools: ['search-actors'],
    source: 'synthetic',
    gate: 'tracked',
};

const agentCase = {
    id: 'merge/storage/read-dataset',
    category: 'get',
    kind: 'agent',
    query: 'Show me the items of my dataset eval-storage-products',
    reference: 'PASS if the agent lists the three items.',
    source: 'bug',
    sourceNote: 'https://github.com/apify/apify-mcp-server/issues/1628',
    gate: 'blocking',
};

const tempDirs: string[] = [];

function makeCaseDir(files: Record<string, unknown>): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-cases-'));
    tempDirs.push(dir);
    for (const [fileName, content] of Object.entries(files)) {
        fs.writeFileSync(path.join(dir, fileName), typeof content === 'string' ? content : JSON.stringify(content));
    }
    return dir;
}

afterEach(() => {
    for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('reading a case directory', () => {
    it('returns the cases of every JSON file, sorted by id', () => {
        const dir = makeCaseDir({
            'search-actors.json': [toolCallCase],
            'storage.json': [agentCase],
            'notes.md': '# not a case file',
        });

        expect(readCaseFiles(dir).map(({ item, ...testCase }) => testCase)).toEqual([agentCase, toolCallCase]);
    });

    // With an `id`, the Langfuse client would try to link the run to a hosted dataset item.
    it('builds an experiment item without an id, which the task can still validate', () => {
        const [{ item }] = readCaseFiles(makeCaseDir({ 'storage.json': [agentCase] }));

        expect(item).not.toHaveProperty('id');
        expect(parseMcpAgentItem(restoreCaseId(item))).toEqual({
            id: agentCase.id,
            input: { query: agentCase.query },
            expectedOutput: agentCase.reference,
            metadata: {
                category: 'get',
                kind: 'agent',
                source: 'bug',
                sourceNote: agentCase.sourceNote,
                gate: 'blocking',
            },
        });
    });

    // Langfuse keys an experiment item by a hash of its input, so equal inputs share one item in the UI.
    it('gives two cases with the same query different experiment item inputs', () => {
        const blocked = { ...toolCallCase, id: 'pr/search-actors/blocked' };
        const items = readCaseFiles(makeCaseDir({ 'search-actors.json': [toolCallCase, blocked] })).map(
            ({ item }) => item.input,
        );

        expect(items[0]).not.toEqual(items[1]);
    });

    it('rejects a case the item validator rejects, naming the file', () => {
        const dir = makeCaseDir({ 'search-actors.json': [{ ...toolCallCase, expectedTools: [] }] });
        expect(() => readCaseFiles(dir)).toThrow(/search-actors\.json.*expectedTools/s);
    });

    it('rejects a case without a gate, which only hosted items may omit', () => {
        const { gate: _omitted, ...incomplete } = toolCallCase;
        const dir = makeCaseDir({ 'search-actors.json': [incomplete] });
        expect(() => readCaseFiles(dir)).toThrow(/find-scraper.*gate/s);
    });

    // apify/apify-mcp-server#1491: production-derived cases stay private in Langfuse.
    it('rejects a production case, which only a hosted dataset may hold', () => {
        const dir = makeCaseDir({ 'search-actors.json': [{ ...toolCallCase, source: 'production' }] });
        expect(() => readCaseFiles(dir)).toThrow(/find-scraper.*production/s);
    });

    it('rejects an id that appears twice, also across files', () => {
        const dir = makeCaseDir({ 'a.json': [toolCallCase], 'b.json': [toolCallCase] });
        expect(() => readCaseFiles(dir)).toThrow(/pr\/search-actors\/find-scraper.*more than once/s);
    });
});

describe('restoring the id of an experiment item', () => {
    it('leaves a hosted dataset item as it is', () => {
        const hosted = { id: 'a', input: { query: 'q' }, metadata: { category: 'search', kind: 'agent' } };
        expect(restoreCaseId(hosted)).toBe(hosted);
    });
});
