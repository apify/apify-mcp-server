import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import { ApifyClient, getApifyAPIBaseUrl } from '../../src/apify_client.js';
import { HELPER_TOOLS } from '../../src/const.js';
import type { ToolEntry } from '../../src/types.js';
import { TOOL_TYPE } from '../../src/types.js';
import {
    appendUsageNotice,
    getUsageNoticeOptions,
    prepareUsageCheck,
    type UsageCheck,
} from '../../src/utils/usage_notice.js';
import { makeActorTool, makeArgsRecorderTool } from './helpers/mcp_server.js';
import { mockApifyClient } from './helpers/tool_context.js';

const NOTICE =
    '**Apify account notice:** This account has used $4.10 of the $5.00 monthly usage included in the Free plan.';
const RUN_OUTPUT = { runId: 'run-1', nextStep: 'Use get-dataset-items with datasetId=ds-1 to fetch items.' };
const TOOL_RESULT = { content: [{ type: 'text', text: 'Run finished.' }], structuredContent: RUN_OUTPUT };

/**
 * A usage check whose API answers with `answer`, or fails with it. The client is real, so its interceptors serialize
 * the body and parse the JSON answer; only the transport is fake.
 */
function makeCheck(answer: { status: number; body: unknown } | Error, signal = new AbortController().signal) {
    const apifyClient = new ApifyClient({ token: 'test-token', maxRetries: 0 });
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        if (answer instanceof Error) throw answer;
        return {
            config,
            status: answer.status,
            statusText: '',
            headers: { 'content-type': 'application/json; charset=utf-8' },
            data: Buffer.from(JSON.stringify(answer.body)),
        };
    });
    apifyClient.httpClient.axios.defaults.adapter = adapter;
    const check: UsageCheck = {
        mcpClientName: 'claude-code',
        apifyClient,
        toolName: 'apify--instagram-scraper',
        signal,
        hasUsageNoticeField: true,
    };
    return { check, adapter };
}

describe('when the server asks for the usage notice', () => {
    it('asks with telemetry on', () => {
        expect(getUsageNoticeOptions({ telemetryEnabled: true }, undefined)).toEqual({ mcpClientName: '' });
    });

    it('does not ask with telemetry off, as the API sends an analytics event for every notice it returns', () => {
        expect(getUsageNoticeOptions({ telemetryEnabled: false }, undefined)).toBeUndefined();
    });
});

describe('which tool calls ask for the usage notice', () => {
    const base = {
        options: { mcpClientName: 'claude-code' },
        apifyToken: 'token',
        apifyClient: mockApifyClient(),
        signal: new AbortController().signal,
    };

    it.each([
        ['an Actor tool', makeActorTool(), true],
        ['call-actor', makeArgsRecorderTool(HELPER_TOOLS.ACTOR_CALL).tool, true],
        ['an Actor server tool', { ...makeActorTool(), type: TOOL_TYPE.ACTOR_SERVER } as ToolEntry, true],
        ['send-server-actor-request', makeArgsRecorderTool(HELPER_TOOLS.ACTOR_SERVER_REQUEST).tool, true],
        ['call-actor-task', makeArgsRecorderTool(HELPER_TOOLS.ACTOR_TASK_CALL).tool, true],
        // Its structured output follows the remote MCP server's schema.
        ['an Actor-MCP tool', { ...makeActorTool(), type: TOOL_TYPE.ACTOR_MCP } as ToolEntry, false],
    ])('asks after %s, with the notice in its structured output: %s', (_label, tool, hasUsageNoticeField) => {
        expect(prepareUsageCheck({ ...base, tool })).toMatchObject({ hasUsageNoticeField });
    });

    it('skips a tool that uses no Actor run', () => {
        const { tool } = makeArgsRecorderTool(HELPER_TOOLS.DATASET_GET_ITEMS);

        expect(prepareUsageCheck({ ...base, tool })).toBeNull();
    });

    it('skips a call without a token', () => {
        expect(prepareUsageCheck({ ...base, tool: makeActorTool(), apifyToken: undefined })).toBeNull();
    });

    it('skips every call with telemetry off', () => {
        expect(prepareUsageCheck({ ...base, tool: makeActorTool(), options: undefined })).toBeNull();
    });
});

describe('usage notice on a tool result', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('appends the notice the API returns as the last item and to the run output', async () => {
        const { check, adapter } = makeCheck({ status: 200, body: { data: { notice: NOTICE } } });

        const result = await appendUsageNotice(TOOL_RESULT, check);

        expect(result.content).toEqual([...TOOL_RESULT.content, { type: 'text', text: NOTICE }]);
        // Some clients show the model only the structured output, and agents follow its nextStep.
        expect(result.structuredContent).toMatchObject({ runId: RUN_OUTPUT.runId, usageNotice: NOTICE });
        const { nextStep } = result.structuredContent as { nextStep: string };
        expect(nextStep).toContain('usageNotice');
        expect(nextStep).toContain(RUN_OUTPUT.nextStep);
        const [config] = adapter.mock.calls[0];
        expect(config).toMatchObject({ url: `${getApifyAPIBaseUrl()}/unstable/users/me/usage-notice`, method: 'post' });
        expect(JSON.parse(config.data)).toEqual({ toolName: check.toolName, mcpClientName: check.mcpClientName });
    });

    it('points nextStep at the notice when the output has no nextStep of its own', async () => {
        const { check } = makeCheck({ status: 200, body: { data: { notice: NOTICE } } });
        const serverResponse = { ...TOOL_RESULT, structuredContent: { status: 200, summary: 'HTTP 200 OK' } };

        const result = await appendUsageNotice(serverResponse, check);

        expect(result.structuredContent).toMatchObject({
            usageNotice: NOTICE,
            nextStep: expect.stringContaining('usageNotice'),
        });
    });

    it('leaves the structured output of a tool without a usageNotice field alone', async () => {
        const { check } = makeCheck({ status: 200, body: { data: { notice: NOTICE } } });

        const result = await appendUsageNotice(TOOL_RESULT, { ...check, hasUsageNoticeField: false });

        expect(result.content).toEqual([...TOOL_RESULT.content, { type: 'text', text: NOTICE }]);
        expect(result.structuredContent).toBe(TOOL_RESULT.structuredContent);
    });

    it('returns the result unchanged when the API has no notice', async () => {
        const { check } = makeCheck({ status: 200, body: { data: { notice: null } } });

        expect(await appendUsageNotice(TOOL_RESULT, check)).toBe(TOOL_RESULT);
    });

    it('returns the result unchanged for an error answer, such as the 404 before the endpoint is deployed', async () => {
        const { check } = makeCheck({ status: 404, body: { error: { type: 'page-not-found' } } });

        expect(await appendUsageNotice(TOOL_RESULT, check)).toBe(TOOL_RESULT);
    });

    it('returns the result unchanged when the request fails', async () => {
        vi.spyOn(log, 'softFail').mockImplementation(() => log);
        const { check } = makeCheck(new Error('timeout of 2000ms exceeded'));

        expect(await appendUsageNotice(TOOL_RESULT, check)).toBe(TOOL_RESULT);
    });

    it('does not ask for a cancelled call, so the notice is not used up', async () => {
        const controller = new AbortController();
        controller.abort();
        const { check, adapter } = makeCheck({ status: 200, body: { data: { notice: NOTICE } } }, controller.signal);

        expect(await appendUsageNotice(TOOL_RESULT, check)).toBe(TOOL_RESULT);
        expect(adapter).not.toHaveBeenCalled();
    });
});
