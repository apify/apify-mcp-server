import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios';
import { afterEach, describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import { ApifyClient, getApifyAPIBaseUrl } from '../../src/apify_client.js';
import { HELPER_TOOLS } from '../../src/const.js';
import { callActor } from '../../src/tools/actors/call_actor.js';
import { callActorMcpTool } from '../../src/tools/actors/call_actor_mcp_tool.js';
import { sendServerActorRequest } from '../../src/tools/actors/send_server_actor_request.js';
import {
    actorCallOutputSchema,
    actorRunOutputSchema,
    serverActorRequestOutputSchema,
} from '../../src/tools/structured_output_schemas.js';
import { callActorTask } from '../../src/tools/tasks/call_actor_task.js';
import { callActorWidget } from '../../src/tools/widgets/call_actor_widget.js';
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
const NOTICE_ANSWER = { status: 200, body: { data: { notice: NOTICE } } };

/**
 * A usage check whose API answers with `answer`, fails with it, or never answers (`'hang'`, until the request is
 * aborted). The client is real, so its interceptors serialize the body and parse the JSON answer; only the transport
 * is fake. The tool serves the run output schema unless `overrides` say otherwise.
 */
function makeCheck(
    answer: { status: number; body: unknown } | Error | 'hang',
    overrides: Partial<UsageCheck> = {},
    clientOptions: Partial<ConstructorParameters<typeof ApifyClient>[0]> = {},
) {
    const apifyClient = new ApifyClient({ token: 'test-token', maxRetries: 0, ...clientOptions });
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        if (answer === 'hang') {
            return new Promise((_resolve, reject) => {
                (config.signal as AbortSignal).addEventListener('abort', () => reject(new Error('canceled')));
            });
        }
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
        signal: new AbortController().signal,
        outputProperties: actorCallOutputSchema.properties,
        ...overrides,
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

    it.each(
        [callActor, callActorTask, callActorWidget, callActorMcpTool, sendServerActorRequest].map((tool) => [
            tool.name,
            tool,
        ]),
    )('asks after %s, whose structured output can carry the notice', (_name, tool) => {
        const check = prepareUsageCheck({ ...base, tool });

        expect(check).not.toBeNull();
        // Without an output schema, as call-actor-mcp-tool, any structured output can carry it.
        expect(!check?.outputProperties || 'usageNotice' in check.outputProperties).toBe(true);
    });

    it.each([
        ['an Actor tool', TOOL_TYPE.ACTOR],
        ['an Actor server tool', TOOL_TYPE.ACTOR_SERVER],
        ['an Actor-MCP tool', TOOL_TYPE.ACTOR_MCP],
    ])('asks after %s', (_label, type) => {
        expect(prepareUsageCheck({ ...base, tool: { ...makeActorTool(), type } as ToolEntry })).not.toBeNull();
    });

    it('skips a tool that uses no Actor run', () => {
        const { tool } = makeArgsRecorderTool(HELPER_TOOLS.DATASET_GET_ITEMS);

        expect(prepareUsageCheck({ ...base, tool })).toBeNull();
    });

    it('skips a call without a token', () => {
        expect(prepareUsageCheck({ ...base, tool: makeActorTool(), apifyToken: undefined })).toBeNull();
    });
});

describe('usage notice on a tool result', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('appends the notice the API returns as the last item and to the run output', async () => {
        const { check, adapter } = makeCheck(NOTICE_ANSWER);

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

    it('asks the API origin the server was given', async () => {
        const apiBaseUrl = 'http://api.internal.example:3333';
        const platformUrls = {
            apiBaseUrl,
            apiPublicBaseUrl: 'https://api.example.test',
            consoleBaseUrl: 'https://console.example.test',
        };
        const { check, adapter } = makeCheck(NOTICE_ANSWER, {}, { platformUrls });

        await appendUsageNotice(TOOL_RESULT, check);

        expect(adapter.mock.calls[0][0].url).toBe(`${apiBaseUrl}/unstable/users/me/usage-notice`);
    });

    it('points nextStep at the notice when the output has no nextStep of its own', async () => {
        const { check } = makeCheck(NOTICE_ANSWER, { outputProperties: serverActorRequestOutputSchema.properties });
        const serverResponse = { ...TOOL_RESULT, structuredContent: { status: 200, summary: 'HTTP 200 OK' } };

        const result = await appendUsageNotice(serverResponse, check);

        expect(result.structuredContent).toMatchObject({
            usageNotice: NOTICE,
            nextStep: expect.stringContaining('usageNotice'),
        });
    });

    it('adds only usageNotice to the structured output of a tool that serves no output schema', async () => {
        const { check } = makeCheck(NOTICE_ANSWER, { outputProperties: undefined });
        const remoteResult = { ...TOOL_RESULT, structuredContent: { answer: 42 } };

        const result = await appendUsageNotice(remoteResult, check);

        expect(result.content).toEqual([...TOOL_RESULT.content, { type: 'text', text: NOTICE }]);
        expect(result.structuredContent).toEqual({ answer: 42, usageNotice: NOTICE });
    });

    it('leaves the structured output alone when its schema has no usageNotice field', async () => {
        const { check } = makeCheck(NOTICE_ANSWER, { outputProperties: actorRunOutputSchema.properties });

        const result = await appendUsageNotice(TOOL_RESULT, check);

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
        const { check, adapter } = makeCheck(NOTICE_ANSWER, { signal: controller.signal });

        expect(await appendUsageNotice(TOOL_RESULT, check)).toBe(TOOL_RESULT);
        expect(adapter).not.toHaveBeenCalled();
    });

    it('cancels the request when the call is cancelled while it waits for the notice', async () => {
        const softFail = vi.spyOn(log, 'softFail').mockImplementation(() => log);
        const controller = new AbortController();
        const { check, adapter } = makeCheck('hang', { signal: controller.signal });

        const pending = appendUsageNotice(TOOL_RESULT, check);
        await vi.waitFor(() => expect(adapter).toHaveBeenCalled());
        controller.abort();
        expect((adapter.mock.calls[0][0].signal as AbortSignal).aborted).toBe(true);

        expect(await pending).toBe(TOOL_RESULT);
        expect(softFail).not.toHaveBeenCalled();
    });
});
