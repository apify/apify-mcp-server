import { ApifyApiError, ApifyClient } from 'apify-client';
import type { AxiosResponse } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED, HELPER_TOOLS, HTTP_PAYMENT_REQUIRED } from '../../src/const.js';
import { actorExecutor } from '../../src/tools/actors/actor_executor.js';
import {
    SEND_FEEDBACK_INVALID_INPUT_NUDGE,
    SEND_FEEDBACK_NUDGE,
    sendFeedback,
} from '../../src/tools/dev/send_feedback.js';
import type { ToolEntry } from '../../src/types.js';
import { buildMemoryLimitText } from '../../src/utils/apify_errors.js';
import { respondServerError, respondUserError, type ToolResponse } from '../../src/utils/mcp.js';
import { getRequestHandler, makeActorTool, withServer } from './helpers/mcp_server.js';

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

/** Makes the Apify API refuse the run start with HTTP 402, as it does over an account limit. */
function mockRefusedRunStart(type: string, message: string): void {
    const error = new ApifyApiError(
        { data: { error: { type, message } }, status: HTTP_PAYMENT_REQUIRED } as AxiosResponse,
        1,
    );
    vi.spyOn(ApifyClient.prototype, 'actor').mockReturnValue({
        start: vi.fn().mockRejectedValue(error),
    } as unknown as ReturnType<ApifyClient['actor']>);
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

    it('is left out when the account has not enough remaining usage for the run', async () => {
        mockRefusedRunStart('not-enough-usage-to-run-paid-actor', 'Not enough remaining usage.');

        const responseTexts = await callTool([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(responseTexts).toEqual(['Not enough remaining usage.']);
    });

    // Unlike the usage limit, the Actor tool returns this failure instead of throwing it.
    it('is left out when the run would exceed the account memory limit', async () => {
        mockRefusedRunStart(APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED, 'Memory limit exceeded.');

        const responseTexts = await callTool([ACTOR_TOOL, sendFeedback], ACTOR_TOOL.name);

        expect(responseTexts).toEqual([expect.stringContaining('Memory limit exceeded.'), buildMemoryLimitText()]);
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
