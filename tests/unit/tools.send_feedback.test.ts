import { describe, expect, it } from 'vitest';

import { FAILURE_CATEGORY, HELPER_TOOLS } from '../../src/const.js';
import {
    appendSendFeedbackNudge,
    SEND_FEEDBACK_INVALID_INPUT_NUDGE,
    SEND_FEEDBACK_NUDGE,
    sendFeedback,
} from '../../src/tools/dev/send_feedback.js';
import { sendFeedbackToolOutputSchema } from '../../src/tools/structured_output_schemas.js';
import type { HelperTool } from '../../src/types.js';
import {
    expectSchemaConformingStructuredContent,
    mockApifyClient,
    stubToolCallContext,
    type TextToolResult,
} from './helpers/tool_context.js';

const errorResult = () => ({ content: [{ type: 'text', text: 'Actor not found.' }], isError: true });
const nudgeCount = (r: { content: { text: string }[] }) =>
    r.content.filter((c) => c.text === SEND_FEEDBACK_NUDGE).length;

describe('sendFeedback', () => {
    describe('call()', () => {
        const SUBMISSION = { message: 'The search-actors results were unclear.' };

        it('acknowledges a submission', async () => {
            const result = await (sendFeedback as HelperTool).call(stubToolCallContext(SUBMISSION, mockApifyClient()));
            const { content, isError, structuredContent } = result as TextToolResult;

            expect(isError).toBe(false);
            expect(JSON.parse(content[0].text)).toEqual(structuredContent);
            expect(content[1].text).toContain('Feedback sent');
        });

        it('returns structuredContent conforming to the declared outputSchema', async () => {
            const result = await (sendFeedback as HelperTool).call(stubToolCallContext(SUBMISSION, mockApifyClient()));

            expect((result as TextToolResult).structuredContent).toEqual({ reported: true });
            expect((sendFeedback as HelperTool).outputSchema).toBe(sendFeedbackToolOutputSchema);
            expectSchemaConformingStructuredContent(result, sendFeedbackToolOutputSchema);
        });
    });

    describe('description', () => {
        it('states what the tool is for without telling the agent when to call it', () => {
            const { description } = sendFeedback as HelperTool;
            expect(description).toContain("Apify's MCP server and its tools");
            expect(description).not.toContain('Call it when');
        });

        it('excludes other products and Actor reviews', () => {
            const { description } = sendFeedback as HelperTool;
            expect(description).toContain('not other MCP servers');
            expect(description).toContain("Do not use it to rate an Actor's data quality or price");
        });
    });

    describe('annotations', () => {
        it('is not read-only (submitting a report writes to the Apify team)', () => {
            expect((sendFeedback as HelperTool).annotations?.readOnlyHint).toBe(false);
        });
    });

    describe('input validation', () => {
        const validate = (sendFeedback as HelperTool).ajvValidate;
        const VALID_ARGS = { message: 'stuck' } as const;

        it('requires only message, so a call in the report-problem shape still passes', () => {
            expect(validate(VALID_ARGS)).toBe(true);
            expect(validate({ category: 'bug' })).toBe(false);
        });

        it('offers the categories bug, unclear_readme, unclear_input and suggest_improvement', () => {
            const { properties } = (sendFeedback as HelperTool).inputSchema as unknown as {
                properties: { category: { enum: string[] } };
            };
            expect(properties.category.enum).toEqual(['bug', 'unclear_readme', 'unclear_input', 'suggest_improvement']);
        });

        it('keeps the limits of the optional fields in the advertised schema', () => {
            const { properties } = (sendFeedback as HelperTool).inputSchema as unknown as {
                properties: Record<string, Record<string, unknown>>;
            };
            expect(properties.source.enum).toEqual(['user', 'model']);
            expect(properties.actorId.maxLength).toBe(200);
            expect(properties.actorRunId.maxLength).toBe(17);
            expect(properties.relatedTools).toMatchObject({ maxItems: 20, items: { maxLength: 100 } });
        });

        it('accepts a message at the 2000-character cap', () => {
            expect(validate({ ...VALID_ARGS, message: 'x'.repeat(2000) })).toBe(true);
        });

        it('rejects a message longer than 2000 characters', () => {
            expect(validate({ ...VALID_ARGS, message: 'x'.repeat(2001) })).toBe(false);
        });

        it('rejects an empty message', () => {
            expect(validate({ ...VALID_ARGS, message: '' })).toBe(false);
        });

        it.each([
            ['a category outside the list', { category: 'missing_capability' }],
            ['a source outside the list', { source: 'praise' }],
            ['a source sent as an array', { source: ['user'] }],
            ['an over-long actorId', { actorId: 'a'.repeat(201) }],
            ['an over-long actorRunId', { actorRunId: 'r'.repeat(18) }],
            ['relatedTools sent as a string', { relatedTools: 'call-actor' }],
            ['more than 20 related tools', { relatedTools: Array.from({ length: 21 }, () => 'call-actor') }],
        ])('accepts %s, because only a bad message rejects the call', (_name, optionalArgs) => {
            expect(validate({ ...VALID_ARGS, ...optionalArgs })).toBe(true);
        });

        it('accepts the optional actor, run, and related-tools fields', () => {
            expect(
                validate({
                    ...VALID_ARGS,
                    actorId: 'apify/rag-web-browser',
                    actorRunId: 'abc123',
                    relatedTools: ['call-actor', 'get-dataset-items'],
                }),
            ).toBe(true);
        });
    });

    describe('appendSendFeedbackNudge()', () => {
        it('appends one sentence that offers send-feedback without ordering a call', () => {
            const result = appendSendFeedbackNudge(errorResult(), {
                failingToolName: HELPER_TOOLS.ACTOR_CALL,
                available: true,
            });
            expect(result.content).toEqual([
                errorResult().content[0],
                {
                    type: 'text',
                    text: `If you cannot resolve this yourself, you can report it to the Apify team with ${HELPER_TOOLS.FEEDBACK_SEND} (describe what you were doing and this error).`,
                },
            ]);
        });

        it('does not append when the tool is unavailable', () => {
            const result = appendSendFeedbackNudge(errorResult(), {
                failingToolName: HELPER_TOOLS.ACTOR_CALL,
                available: false,
            });
            expect(nudgeCount(result)).toBe(0);
        });

        it('does not append when the failing tool is send-feedback itself', () => {
            const result = appendSendFeedbackNudge(errorResult(), {
                failingToolName: HELPER_TOOLS.FEEDBACK_SEND,
                available: true,
            });
            expect(nudgeCount(result)).toBe(0);
        });

        it('does not append to a successful result', () => {
            const success = { content: [{ type: 'text', text: 'done' }], isError: false };
            const result = appendSendFeedbackNudge(success, {
                failingToolName: HELPER_TOOLS.ACTOR_CALL,
                available: true,
            });
            expect(nudgeCount(result)).toBe(0);
        });

        it.each([
            ['PERMISSION_APPROVAL_REQUIRED', FAILURE_CATEGORY.PERMISSION_APPROVAL_REQUIRED],
            ['AUTH', FAILURE_CATEGORY.AUTH],
            ['USAGE_LIMIT', FAILURE_CATEGORY.USAGE_LIMIT],
        ])('does not append for the user-resolvable category %s', (_label, failureCategory) => {
            const result = appendSendFeedbackNudge(errorResult(), {
                failingToolName: HELPER_TOOLS.ACTOR_CALL,
                available: true,
                failureCategory,
            });
            expect(nudgeCount(result)).toBe(0);
        });

        it('appends the bug-or-friction sentence for an INVALID_INPUT failure, such as not found or invalid input', () => {
            const result = appendSendFeedbackNudge(errorResult(), {
                failingToolName: HELPER_TOOLS.ACTOR_CALL,
                available: true,
                failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
            });
            expect(result.content).toEqual([
                errorResult().content[0],
                {
                    type: 'text',
                    text: `If this error looks like a bug, or was unclear or took several attempts to get past, you can report it to the Apify team with ${HELPER_TOOLS.FEEDBACK_SEND} (describe what you were doing and what went wrong).`,
                },
            ]);
        });

        it('does not append any nudge for a 402 payment response, though 402 is classified INVALID_INPUT', () => {
            const result = appendSendFeedbackNudge(errorResult(), {
                failingToolName: HELPER_TOOLS.ACTOR_CALL,
                available: true,
                failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                failureHttpStatus: 402,
            });
            expect(result.content.filter((c) => c.text === SEND_FEEDBACK_INVALID_INPUT_NUDGE)).toHaveLength(0);
            expect(nudgeCount(result)).toBe(0);
            expect(result.content).toHaveLength(1);
        });

        it('appends for a genuine INTERNAL_ERROR failure', () => {
            const result = appendSendFeedbackNudge(errorResult(), {
                failingToolName: HELPER_TOOLS.ACTOR_CALL,
                available: true,
                failureCategory: FAILURE_CATEGORY.INTERNAL_ERROR,
            });
            expect(nudgeCount(result)).toBe(1);
        });

        it('appends when the failure category is undefined (unclassified)', () => {
            const result = appendSendFeedbackNudge(errorResult(), {
                failingToolName: HELPER_TOOLS.ACTOR_CALL,
                available: true,
                failureCategory: undefined,
            });
            expect(nudgeCount(result)).toBe(1);
        });

        it('does not mutate the input result', () => {
            const input = errorResult();
            const before = input.content.length;
            const result = appendSendFeedbackNudge(input, {
                failingToolName: HELPER_TOOLS.ACTOR_CALL,
                available: true,
            });
            expect(input.content.length).toBe(before);
            expect(result.content.length).toBe(before + 1);
            expect(result.content).not.toBe(input.content);
        });
    });
});
