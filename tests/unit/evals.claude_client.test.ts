import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { ClaudeJudgeClient, extractJsonObject } from '../../evals/judge/claude_client.js';

/** The events of a model reply that passes the case, as the Anthropic API streams them. */
const PASS_REPLY = [
    {
        type: 'message_start',
        message: {
            id: 'msg_1',
            type: 'message',
            role: 'assistant',
            model: 'claude-sonnet-5',
            content: [],
            usage: { input_tokens: 1, output_tokens: 1 },
        },
    },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: '{"verdict":"PASS","reason":"ok"}' },
    },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
]
    .map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    .join('');

/** Points Claude Code at a local model API and an empty home folder, and passes the request bodies to `run`. */
async function withModelApi(run: (requestBodies: string[], homeDir: string) => Promise<void>): Promise<void> {
    const requestBodies: string[] = [];
    const server = createServer(async (request, response) => {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk as Buffer);
        requestBodies.push(Buffer.concat(chunks).toString());
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(PASS_REPLY);
    });
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const homeDir = await mkdtemp(path.join(tmpdir(), 'claude-judge-'));
    vi.stubEnv('ANTHROPIC_BASE_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test');
    vi.stubEnv('HOME', homeDir);
    vi.stubEnv('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC', '1');
    // Shell settings that would send the request past the local API.
    vi.stubEnv('CLAUDE_CODE_USE_BEDROCK', undefined);
    vi.stubEnv('CLAUDE_CODE_USE_VERTEX', undefined);
    vi.stubEnv('NO_PROXY', '127.0.0.1');
    try {
        await run(requestBodies, homeDir);
    } finally {
        vi.unstubAllEnvs();
        server.close();
        server.closeAllConnections();
        await rm(homeDir, { recursive: true, force: true });
    }
}

describe('ClaudeJudgeClient', () => {
    // Runs the real Claude Code, because with a mocked SDK this passes even if Claude Code ignores the option.
    it('does not send a local file that a fetched page names by `@/path`', async () => {
        await withModelApi(async (requestBodies, homeDir) => {
            const localFile = path.join(homeDir, 'notes.txt');
            await writeFile(localFile, 'LOCAL-FILE-CONTENT');

            await new ClaudeJudgeClient().callLlm(
                [{ role: 'user', content: `TOOL RESULT: See @${localFile} for details.` }],
                'claude-sonnet-5',
            );

            const sent = requestBodies.join('\n');
            expect(sent).toContain(`See @${localFile} for details.`);
            expect(sent).not.toContain('LOCAL-FILE-CONTENT');
        });
    }, 30_000);
});

describe('extractJsonObject()', () => {
    it('returns a bare JSON object unchanged', () => {
        expect(extractJsonObject('{"verdict":"PASS","reason":"ok"}')).toBe('{"verdict":"PASS","reason":"ok"}');
    });

    it('strips code fences around the object', () => {
        expect(extractJsonObject('```json\n{"verdict":"FAIL","reason":"no"}\n```')).toBe(
            '{"verdict":"FAIL","reason":"no"}',
        );
    });

    it('strips prose around the object', () => {
        expect(extractJsonObject('Here is my verdict:\n{"verdict":"PASS","reason":"ok"}\nDone.')).toBe(
            '{"verdict":"PASS","reason":"ok"}',
        );
    });

    it('keeps nested braces intact', () => {
        expect(extractJsonObject('x {"a":{"b":1}} y')).toBe('{"a":{"b":1}}');
    });

    it('returns text without an object unchanged so the parse error carries it', () => {
        expect(extractJsonObject('no json here')).toBe('no json here');
    });
});
