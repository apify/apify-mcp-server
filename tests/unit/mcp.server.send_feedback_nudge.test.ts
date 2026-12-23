import { afterEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { actorExecutor } from '../../src/tools/actors/actor_executor.js';
import {
    SEND_FEEDBACK_INVALID_INPUT_NUDGE,
    SEND_FEEDBACK_NUDGE,
    sendFeedback,
} from '../../src/tools/dev/send_feedback.js';
import type { ToolEntry } from '../../src/types.js';
import { respondServerError, respondUserError, type ToolResponse } from '../../src/utils/mcp.js';
import { getRequestHandler, makeActorTool, makePaymentRequiredError, withServer } from './helpers/mcp_server.js';

const ACTOR_TOOL = makeActorTool({ name: 'apify--web-search', actorFullName: 'apify/web-search' });

/** Calls a tool in a session that serves `servedTools` and returns the texts that the client receives. */
async function callTool(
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

        return (response.content as { text: string }[]).map((contentBlock) => contentBlock.text);
    });
}

/** Replaces the Actor run, which would call the Apify API. */
function mockActorResponse(actorResponse: ToolResponse): void {
    vi.spyOn(actorExecutor, 'executeActorTool').mockResolvedValue(
        actorResponse as Awaited<ReturnType<typeof actorExecutor.executeActorTool>>,
    );
}

describe('send-feedback nudge on a failed tool call', () => {
    afterEach(() => vi.restoreAllMocks());

    it('follows the error when an Actor tool fails for an internal reason', async () => {
        mockActorResponse(respondServerError('The Actor run failed.'));

        const responseTexts = await callTool([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(responseTexts).toEqual(['The Actor run failed.', SEND_FEEDBACK_NUDGE]);
    });

    it('uses the invalid-input variant when an Actor tool rejects its input', async () => {
        mockActorResponse(respondUserError('Input is not valid.'));

        const responseTexts = await callTool([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(responseTexts).toEqual(['Input is not valid.', SEND_FEEDBACK_INVALID_INPUT_NUDGE]);
    });

    it('is left out when an Actor tool throws a payment error', async () => {
        vi.spyOn(actorExecutor, 'executeActorTool').mockRejectedValue(makePaymentRequiredError());

        const responseTexts = await callTool([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(responseTexts).toEqual(['Payment required']);
    });

    // The API sends this limit as a 402 too, but the Actor tool returns the failure instead of throwing it.
    it('is left out when an Actor tool hits the account memory limit', async () => {
        mockActorResponse(respondServerError('Memory limit exceeded.', { error: makePaymentRequiredError() }));

        const responseTexts = await callTool([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(responseTexts).toEqual(['Memory limit exceeded.']);
    });

    it('is left out when the session does not serve send-feedback', async () => {
        mockActorResponse(respondServerError('The Actor run failed.'));

        const responseTexts = await callTool([ACTOR_TOOL], ACTOR_TOOL.name);

        expect(responseTexts).toEqual(['The Actor run failed.']);
    });

    it('is left out when send-feedback itself rejects its arguments', async () => {
        const responseTexts = await callTool([sendFeedback], HELPER_TOOLS.FEEDBACK_SEND, { message: '' });

        // The validation error alone.
        expect(responseTexts).toHaveLength(1);
    });
});
