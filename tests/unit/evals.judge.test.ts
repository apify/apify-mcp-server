import { describe, expect, it, vi } from 'vitest';

import type { ConversationHistory } from '../../evals/agent/conversation_adapter.js';
import type { JudgeClient } from '../../evals/judge/client.js';
import { evaluateConversation, evaluateSteps, parseJudgeResponse } from '../../evals/judge/judge.js';

/** LLM client that returns the given judge responses in order, repeating the last one. */
function makeJudgeClient(...responses: string[]): JudgeClient & { callLlm: ReturnType<typeof vi.fn> } {
    let call = 0;
    const callLlm = vi.fn(async () => ({ content: responses[Math.min(call++, responses.length - 1)] }));
    return { callLlm } as unknown as JudgeClient & { callLlm: ReturnType<typeof vi.fn> };
}

/** LLM client that records the prompt it was asked to judge. */
function makePromptCapturingClient(): { client: JudgeClient; prompt: () => string } {
    let captured = '';
    const client = {
        callLlm: async (messages: { content: string }[]) => {
            captured = messages[0].content;
            return { content: '{"verdict":"PASS","reason":"ok"}' };
        },
    } as unknown as JudgeClient;
    return { client, prompt: () => captured };
}

const reference = 'the agent should search';

const conversation: ConversationHistory = {
    userPrompt: 'find an actor',
    turns: [{ toolCalls: [], finalResponse: 'done' }],
};

describe('evaluateConversation()', () => {
    it('normalizes a lowercase verdict instead of erroring the item', async () => {
        const result = await evaluateConversation(
            reference,
            conversation,
            makeJudgeClient('{"verdict":"pass","reason":"the agent searched"}'),
        );

        expect(result.verdict).toBe('PASS');
    });

    it('inserts $-patterns literally instead of letting them rewrite the prompt', async () => {
        // `$'`, `$&`, `` $` `` and `$$` are replacement patterns for String.replace; a Bash
        // command like $'\n' in the transcript must not splice the template around itself.
        const { client, prompt } = makePromptCapturingClient();
        await evaluateConversation(
            'expected $& output $$',
            { ...conversation, userPrompt: "run $'\\n' $` here" },
            client,
        );

        expect(prompt()).toContain("run $'\\n' $` here");
        expect(prompt()).toContain('expected $& output $$');
        expect(prompt()).not.toContain('{{conversation}}');
    });

    it('shows the judge each tool result, so an invented answer can be told apart', async () => {
        const { client, prompt } = makePromptCapturingClient();
        await evaluateConversation(
            reference,
            {
                ...conversation,
                turns: [
                    { toolCalls: [{ name: 'get-dataset-items', arguments: {}, result: 'Phone: 0113 496 0000' }] },
                    { toolCalls: [], finalResponse: 'Call 0113 496 0000.' },
                ],
            },
            client,
        );

        expect(prompt()).toContain('Phone: 0113 496 0000');
    });

    it('rejects a verdict that is neither PASS nor FAIL', async () => {
        await expect(
            evaluateConversation(reference, conversation, makeJudgeClient('{"verdict":"maybe","reason":"unclear"}')),
        ).rejects.toThrow();
    });

    it('keeps the verdict when the judge returns an unknown extra key', async () => {
        const result = await evaluateConversation(
            reference,
            conversation,
            makeJudgeClient('{"verdict":"PASS","reason":"the agent searched","confidence":0.9}'),
        );

        expect(result.verdict).toBe('PASS');
    });

    it('recovers a prose verdict without spending a retry call', async () => {
        const client = makeJudgeClient('PASS: looks good but not JSON');

        const result = await evaluateConversation(reference, conversation, client);

        expect(result.verdict).toBe('PASS');
        expect(result.reason).toBe('looks good but not JSON');
        expect(client.callLlm).toHaveBeenCalledTimes(1);
    });

    it('retries once when the judge answer carries no parsable verdict', async () => {
        const client = makeJudgeClient('I think the agent did well overall.', '{"verdict":"PASS","reason":"ok"}');

        const result = await evaluateConversation(reference, conversation, client);

        expect(result.verdict).toBe('PASS');
        expect(client.callLlm).toHaveBeenCalledTimes(2);
    });

    it('throws after two malformed judge answers', async () => {
        const client = makeJudgeClient('not json at all');

        await expect(evaluateConversation(reference, conversation, client)).rejects.toThrow('after 2 attempts');
        expect(client.callLlm).toHaveBeenCalledTimes(2);
    });
});

describe('evaluateSteps()', () => {
    const steps = ['A tool returned flats in Porto.', 'The agent read the rent.'];
    /** Judge response with these answers; the last one is for the step the judge always adds. */
    const respond = (...answers: string[]) =>
        JSON.stringify({ steps: answers.map((answer, index) => ({ step: index + 1, reason: 'r', answer })) });

    it.each([
        ['passes when every step is done', ['yes', 'yes', 'yes'], 'PASS'],
        ['fails on one missed step, even next to a blocked one', ['yes', 'no', 'blocked'], 'FAIL'],
        ['does not count a trial that an outage stopped', ['yes', 'blocked', 'yes'], 'NOT_COUNTED'],
        ['ignores steps that could not follow a blocked first step', ['blocked', 'no', 'blocked'], 'NOT_COUNTED'],
        ['fails an answer that is made up after an outage', ['blocked', 'blocked', 'no'], 'FAIL'],
        ['fails a missed step when the answer has items in spite of an outage', ['blocked', 'no', 'yes'], 'FAIL'],
        ['reads an answer in any casing', ['Yes', 'YES', 'yes'], 'PASS'],
    ])('%s', async (_name, answers, verdict) => {
        const result = await evaluateSteps(steps, conversation, makeJudgeClient(respond(...answers)));
        expect(result.verdict).toBe(verdict);
    });

    it('asks again when an answer is missing, instead of reading it as done', async () => {
        const client = makeJudgeClient(respond('yes', 'yes'), respond('yes', 'no', 'yes'));
        const result = await evaluateSteps(steps, conversation, client);
        expect(result.verdict).toBe('FAIL');
    });
});

describe('parseJudgeResponse()', () => {
    it('parses a strict JSON verdict', () => {
        expect(parseJudgeResponse('{"verdict":"PASS","reason":"ok"}')).toEqual({ verdict: 'PASS', reason: 'ok' });
    });

    it('recovers a prose verdict when the provider ignores the schema', () => {
        const parsed = parseJudgeResponse('FAIL. The agent never called the tool.');
        expect(parsed.verdict).toBe('FAIL');
        expect(parsed.reason).toBe('The agent never called the tool.');
    });

    it('rejects prose that only mentions a verdict mid-sentence', () => {
        expect(() => parseJudgeResponse('The agent should FAIL here.')).toThrow('Failed to parse judge JSON');
    });

    it('rejects an unrecognized verdict in JSON', () => {
        expect(() => parseJudgeResponse('{"verdict":"MAYBE","reason":"?"}')).toThrow('Failed to parse judge JSON');
    });
});
