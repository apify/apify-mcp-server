/** Reads eval cases from JSON files, as an alternative to a hosted Langfuse dataset. */

import fs from 'node:fs';
import path from 'node:path';

import type { ExperimentItem } from '@langfuse/client';

import type { McpAgentTestCase } from '../langfuse/dataset.js';
import { toMcpAgentTestCase } from '../langfuse/dataset.js';

/**
 * Every case in the `*.json` files of `dir`, sorted by id. Each file is a JSON array of cases
 * in the flat shape `toMcpAgentTestCase()` writes, and each case is validated as the dataset
 * item it stands for.
 *
 * The experiment item carries the case id as `input.caseId`, not as `id`: the Langfuse
 * client reads `id` as the id of a hosted dataset item and tries to link the run to it.
 * Without an `id`, the client keys the item by a hash of its input, so the case id there
 * keeps two cases with the same query apart.
 */
export function readCaseFiles(dir: string): (McpAgentTestCase & { item: ExperimentItem })[] {
    const cases = fs
        .readdirSync(dir)
        .filter((fileName) => fileName.endsWith('.json'))
        .flatMap((fileName) => {
            const filePath = path.join(dir, fileName);
            try {
                const entries = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>[];
                return entries.map(({ id, query, reference, ...metadata }) => {
                    const item = { input: { query }, expectedOutput: reference, metadata };
                    for (const field of ['source', 'gate']) {
                        if (metadata[field] === undefined) throw new Error(`case "${String(id)}" has no "${field}"`);
                    }
                    // Production-derived cases stay private in Langfuse (apify/apify-mcp-server#1491).
                    if (metadata.source === 'production') {
                        throw new Error(
                            `case "${String(id)}" has source "production", which only a hosted dataset may hold`,
                        );
                    }
                    return {
                        ...toMcpAgentTestCase({ id, ...item }),
                        item: { ...item, input: { query, caseId: id } },
                    };
                });
            } catch (error) {
                throw new Error(`Case file "${filePath}": ${error instanceof Error ? error.message : String(error)}`, {
                    cause: error,
                });
            }
        })
        .sort((a, b) => a.id.localeCompare(b.id));

    // The run summary is keyed by id, so a repeated id would hide one of the two cases.
    const repeatedId = cases.find((testCase, index) => testCase.id === cases[index + 1]?.id)?.id;
    if (repeatedId !== undefined) throw new Error(`Case id "${repeatedId}" appears more than once in "${dir}"`);

    return cases;
}

/** Gives an item built by `readCaseFiles()` its `id` back. A hosted dataset item passes through. */
export function restoreCaseId(item: unknown): unknown {
    const { caseId, ...input } = (item as { input?: Record<string, unknown> }).input ?? {};
    return caseId === undefined ? item : { ...(item as object), id: caseId, input };
}
