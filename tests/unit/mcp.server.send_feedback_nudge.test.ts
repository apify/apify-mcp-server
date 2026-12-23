import { ApifyClient } from 'apify-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED, HELPER_TOOLS } from '../../src/const.js';
import { actorExecutor } from '../../src/tools/actors/actor_executor.js';
import {
    SEND_FEEDBACK_INVALID_INPUT_NUDGE,
    SEND_FEEDBACK_NUDGE,
    sendFeedback,
} from '../../src/tools/dev/send_feedback.js';
import type { ToolEntry } from '../../src/types.js';
import { respondServerError, respondUserError, type ToolResponse } from '../../src/utils/mcp.js';
import { getRequestHandler, makeAccountLimitError, makeActorTool, withServer } from './helpers/mcp_server.js';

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

/** Replaces the Actor run, which would call the Apify API. */
function mockActorResponse(actorResponse: ToolResponse): void {
    vi.spyOn(actorExecutor, 'executeActorTool').mockResolvedValue(
        actorResponse as Awaited<ReturnType<typeof actorExecutor.executeActorTool>>,
    );
}

/** Makes the Apify API refuse to start the Actor run. */
function mockRefusedRunStart(error: Error): void {
    vi.spyOn(ApifyClient.prototype, 'actor').mockReturnValue({
        start: vi.fn().mockRejectedValue(error),
    } as unknown as ReturnType<ApifyClient['actor']>);
}

describe('send-feedback nudge on a failed tool call', () => {
    afterEach(() => vi.restoreAllMocks());

    it('appears once when an Actor tool fails for an internal reason', async () => {
        mockActorResponse(respondServerError('The Actor run failed.'));

        const nudges = await getFeedbackNudges([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(nudges).toEqual([SEND_FEEDBACK_NUDGE]);
    });

    it('uses the invalid-input variant when an Actor tool rejects its input', async () => {
        mockActorResponse(respondUserError('Input is not valid.'));

        const nudges = await getFeedbackNudges([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(nudges).toEqual([SEND_FEEDBACK_INVALID_INPUT_NUDGE]);
    });

    it('is left out when the account has not enough remaining usage for the run', async () => {
        mockRefusedRunStart(makeAccountLimitError('not-enough-usage-to-run-paid-actor', 'Not enough remaining usage.'));

        const nudges = await getFeedbackNudges([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(nudges).toEqual([]);
    });

    // Unlike the usage limit, the Actor tool returns this failure instead of throwing it.
    it('is left out when the run would exceed the account memory limit', async () => {
        mockRefusedRunStart(makeAccountLimitError(APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED, 'Memory limit exceeded.'));

        const nudges = await getFeedbackNudges([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(nudges).toEqual([]);
    });

    it('is left out when the session does not serve send-feedback', async () => {
        mockActorResponse(respondServerError('The Actor run failed.'));

        const nudges = await getFeedbackNudges([ACTOR_TOOL], ACTOR_TOOL.name);

        expect(nudges).toEqual([]);
    });

    it('is left out when send-feedback itself rejects its arguments', async () => {
        const nudges = await getFeedbackNudges([sendFeedback], HELPER_TOOLS.FEEDBACK_SEND, { message: '' });

        expect(nudges).toEqual([]);
    });
});
