import { z } from 'zod';

import { APIFY_RUN_ID_LENGTH, FAILURE_CATEGORY, HELPER_TOOLS } from '../../const.js';
import type { ToolEntry, ToolInputSchema } from '../../types.js';
import { TOOL_TYPE } from '../../types.js';
import { compileSchema } from '../../utils/ajv.js';
import { respondOk } from '../../utils/mcp.js';
import { sendFeedbackToolOutputSchema } from '../structured_output_schemas.js';

const SEND_FEEDBACK_DESCRIPTION = `Send feedback about Apify's MCP server and its tools to the Apify team. \
It covers Apify only: not other MCP servers, other tools, or the host app. \
Use it when a tool or an Actor call fails or is unclear. Do not use it to rate an Actor's data quality or price, \
or to send a message to the Actor's developer.

Reports can describe missing tools, errors, timeouts, confusing results, an unclear README or input, \
steps that took several attempts, or tasks that the available tools could not complete. \
Reports help fix the problem for other users.

Put what you were doing and what happened in "message". \
Do not include personal data, credentials, secrets, or verbatim content from private conversations. \
Describe what happened in your own words.`;

const ACKNOWLEDGEMENT = `Feedback sent. Thank you — this helps the Apify team improve its tools.`;

/** Offers reporting without ordering a call or putting it before the reply to the user; see apify/apify-mcp-server#1597. */
export const SEND_FEEDBACK_NUDGE = `If you cannot resolve this yourself, you can report it to the Apify team with \
${HELPER_TOOLS.FEEDBACK_SEND} (describe what you were doing and this error).`;

/** For INVALID_INPUT failures: some are real bugs (an Actor rejecting input that matches its schema), others friction worth reporting. */
export const SEND_FEEDBACK_INVALID_INPUT_NUDGE = `If this error looks like a bug, or was unclear or took several attempts to get \
past, you can report it to the Apify team with ${HELPER_TOOLS.FEEDBACK_SEND} (describe what you were doing and what went wrong).`;

/** Auth, approval, and usage-limit failures are expected states the user resolves, not problems to report. */
const NON_NUDGE_FAILURE_CATEGORIES = new Set<string>([
    FAILURE_CATEGORY.PERMISSION_APPROVAL_REQUIRED,
    FAILURE_CATEGORY.AUTH,
    FAILURE_CATEGORY.USAGE_LIMIT,
]);

/** Returns a copy so appending the sentence does not mutate the original tool result. */
export function appendSendFeedbackNudge<T>(
    result: T,
    opts: { failingToolName?: string; available: boolean; failureCategory?: string; failureHttpStatus?: number },
): T {
    if (!opts.available) return result;
    if (opts.failingToolName === HELPER_TOOLS.FEEDBACK_SEND) return result;
    if (opts.failureHttpStatus === 402) return result; // payment required: billing state, not a defect
    if (opts.failureCategory !== undefined && NON_NUDGE_FAILURE_CATEGORIES.has(opts.failureCategory)) return result;
    const r = result as { isError?: unknown; content?: unknown };
    if (r?.isError !== true || !Array.isArray(r.content)) return result;
    const nudge =
        opts.failureCategory === FAILURE_CATEGORY.INVALID_INPUT
            ? SEND_FEEDBACK_INVALID_INPUT_NUDGE
            : SEND_FEEDBACK_NUDGE;
    return { ...r, content: [...r.content, { type: 'text', text: nudge }] } as T;
}

/**
 * Append the send-feedback nudge to a failed tool result. Thin wrapper over
 * {@link appendSendFeedbackNudge} that fills in whether send-feedback is served on this
 * connection, based on the caller's `tools` map; suppression by category/402 is handled inside
 * the helper.
 */
export function withSendFeedbackNudge<T>(params: {
    result: T;
    tools: Map<string, ToolEntry>;
    failingToolName: string | undefined;
    failureCategory?: string;
    failureHttpStatus?: number;
}): T {
    return appendSendFeedbackNudge(params.result, {
        failingToolName: params.failingToolName,
        available: params.tools.has(HELPER_TOOLS.FEEDBACK_SEND),
        failureCategory: params.failureCategory,
        failureHttpStatus: params.failureHttpStatus,
    });
}

export const sendFeedbackArgsSchema = z.object({
    message: z
        .string()
        .min(1)
        .max(2000)
        .describe(
            'What happened: what you were doing and the result. Required. ' +
                'Keep it to a few sentences (max 2000 characters).',
        ),
    category: z
        .enum(['bug', 'unclear_readme', 'unclear_input', 'suggest_improvement'])
        .optional()
        .catch(undefined)
        .describe(
            'Optional. What the feedback is about. ' +
                'bug: an error, crash, timeout, or wrong result. ' +
                'unclear_readme: a README or a tool description did not explain how to use it. ' +
                'unclear_input: an input schema or parameter was unclear, or valid-looking input was rejected. ' +
                'suggest_improvement: a suggestion that is not a bug.',
        ),
    source: z
        .enum(['user', 'model'])
        .optional()
        .catch(undefined)
        .describe(
            'Optional. Who asked for this feedback to be sent: user (the user asked) ' +
                'or model (you decided to send it).',
        ),
    actorId: z
        .string()
        .max(200)
        .optional()
        .catch(undefined)
        .describe('Optional. The Actor involved, e.g. apify/rag-web-browser.'),
    actorRunId: z
        .string()
        .max(APIFY_RUN_ID_LENGTH)
        .optional()
        .catch(undefined)
        .describe('Optional. The Actor run involved.'),
    relatedTools: z
        .string()
        .max(100)
        .array()
        .max(20)
        .optional()
        .catch(undefined)
        .describe('Optional. Names of the MCP tools involved in this feedback (up to 20).'),
});

const sendFeedbackInputSchema = z.toJSONSchema(sendFeedbackArgsSchema) as ToolInputSchema;

// AJV runs before the tool and rejects the whole call on any bad field. Only a bad `message` should lose the
// feedback, so AJV checks `message` alone; `buildReportedProblemProperties` parses with the Zod schema, which
// drops each optional field that is not valid.
const sendFeedbackValidationSchema = {
    ...sendFeedbackInputSchema,
    properties: Object.fromEntries(
        Object.entries(sendFeedbackInputSchema.properties ?? {}).map(([name, schema]) => [
            name,
            name === 'message' ? schema : {},
        ]),
    ),
};

export const sendFeedback: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.FEEDBACK_SEND,
    title: 'Send feedback',
    description: SEND_FEEDBACK_DESCRIPTION,
    inputSchema: sendFeedbackInputSchema,
    outputSchema: sendFeedbackToolOutputSchema,
    ajvValidate: compileSchema(sendFeedbackValidationSchema),
    annotations: {
        title: 'Send feedback',
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
    },
    call: async () => {
        const structuredContent = { reported: true };
        return respondOk([JSON.stringify(structuredContent), ACKNOWLEDGEMENT], { structuredContent });
    },
} as const);
