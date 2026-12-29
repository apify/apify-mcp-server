import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    APIFY_ERROR_TYPE_INVALID_INPUT,
    APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED,
    HELPER_TOOLS,
    HTTP_PAYMENT_REQUIRED,
} from '../../src/const.js';
import {
    SEND_FEEDBACK_INVALID_INPUT_NUDGE,
    SEND_FEEDBACK_NUDGE,
    sendFeedback,
} from '../../src/tools/dev/send_feedback.js';
import type { ToolEntry } from '../../src/types.js';
import { getRequestHandler, makeActorTool, withServer } from './helpers/mcp_server.js';
import { mockRefusedRunStart } from './helpers/tool_context.js';

const ACTOR_TOOL = makeActorTool({ name: 'apify--web-search', actorFullName: 'apify/web-search' });

async function getFeedbackNudges(
    servedTools: ToolEntry[],
    toolName: string,
    toolArguments: Record<string, unknown> = {},
): Promise<string[]> {
    return await withServer(async (server) => {
        server.upsertTools(servedTools);
        const callToolHandler = getRequestHandler(server, 'tools/call');

        const response = await callToolHandler(
            {
                method: 'tools/call',
                params: { name: toolName, arguments: toolArguments, _meta: { mcpSessionId: 'session-1' } },
            },
            { signal: new AbortController().signal, sendNotification: vi.fn() },
        );

        expect(response.isError).toBe(true);
        return (response.content as { text: string }[])
            .map((block) => block.text)
            .filter((text) => text === SEND_FEEDBACK_NUDGE || text === SEND_FEEDBACK_INVALID_INPUT_NUDGE);
    });
}

describe('send-feedback nudge on a failed tool call', () => {
    afterEach(() => vi.restoreAllMocks());

    it('appears once when an Actor tool fails for an internal reason', async () => {
        mockRefusedRunStart(500, 'internal-error', 'The Actor run failed.');

        const nudges = await getFeedbackNudges([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(nudges).toEqual([SEND_FEEDBACK_NUDGE]);
    });

    it('uses the invalid-input variant when an Actor tool rejects its input', async () => {
        mockRefusedRunStart(400, APIFY_ERROR_TYPE_INVALID_INPUT, 'Input is not valid.');

        const nudges = await getFeedbackNudges([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(nudges).toEqual([SEND_FEEDBACK_INVALID_INPUT_NUDGE]);
    });

    it('is left out when the account has not enough remaining usage for the run', async () => {
        mockRefusedRunStart(HTTP_PAYMENT_REQUIRED, 'not-enough-usage-to-run-paid-actor', 'Not enough remaining usage.');

        const nudges = await getFeedbackNudges([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(nudges).toEqual([]);
    });

    // Unlike the usage limit, the Actor tool returns this failure instead of throwing it.
    it('is left out when the run would exceed the account memory limit', async () => {
        mockRefusedRunStart(HTTP_PAYMENT_REQUIRED, APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED, 'Memory limit exceeded.');

        const nudges = await getFeedbackNudges([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(nudges).toEqual([]);
    });

    it('is left out when the session does not serve send-feedback', async () => {
        mockRefusedRunStart(500, 'internal-error', 'The Actor run failed.');

        const nudges = await getFeedbackNudges([ACTOR_TOOL], ACTOR_TOOL.name);

        expect(nudges).toEqual([]);
    });

    it('is left out when send-feedback itself rejects its arguments', async () => {
        const nudges = await getFeedbackNudges([sendFeedback], HELPER_TOOLS.FEEDBACK_SEND, { message: '' });

        expect(nudges).toEqual([]);
    });
});
