import type { InternalAxiosRequestConfig } from 'axios';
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
const TOOL_RESULT = { content: [{ type: 'text', text: 'Run finished.' }], structuredContent: { runId: 'run-1' } };

/** A usage check whose API answers with `request`. */
function makeCheck(request: () => Promise<unknown>, signal = new AbortController().signal): UsageCheck {
    return {
        mcpClientName: 'claude-code',
        apifyClient: mockApifyClient({ httpClient: { axios: { request: vi.fn(request) } } }),
        toolName: 'apify--instagram-scraper',
        signal,
    };
}

function requestOf(check: UsageCheck) {
    return (check.apifyClient.httpClient.axios.request as ReturnType<typeof vi.fn>).mock;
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
        ['an Actor tool', makeActorTool()],
        ['call-actor', makeArgsRecorderTool(HELPER_TOOLS.ACTOR_CALL).tool],
    ])('asks after %s', (_label, tool) => {
        expect(prepareUsageCheck({ ...base, tool })).not.toBeNull();
    });

    it.each([
        ['an internal tool that runs no Actor', makeArgsRecorderTool(HELPER_TOOLS.DATASET_GET_ITEMS).tool],
        ['send-server-actor-request', makeArgsRecorderTool(HELPER_TOOLS.ACTOR_SERVER_REQUEST).tool],
        ['an Actor server tool', { ...makeActorTool(), type: TOOL_TYPE.ACTOR_SERVER } as ToolEntry],
    ])('skips %s', (_label, tool) => {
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

    it('appends the notice the API returns as the last item', async () => {
        // The real client, so its interceptors serialize the body and parse the JSON answer; only the transport is fake.
        const apifyClient = new ApifyClient({ token: 'test-token', maxRetries: 0 });
        const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => ({
            config,
            status: 200,
            statusText: 'OK',
            headers: { 'content-type': 'application/json; charset=utf-8' },
            data: Buffer.from(JSON.stringify({ data: { notice: NOTICE } })),
        }));
        apifyClient.httpClient.axios.defaults.adapter = adapter;
        const check = { ...makeCheck(async () => undefined), apifyClient };

        const result = await appendUsageNotice(TOOL_RESULT, check);

        expect(result.content).toEqual([...TOOL_RESULT.content, { type: 'text', text: NOTICE }]);
        expect(result.structuredContent).toBe(TOOL_RESULT.structuredContent);
        const [config] = adapter.mock.calls[0];
        expect(config).toMatchObject({ url: `${getApifyAPIBaseUrl()}/unstable/users/me/usage-notice`, method: 'post' });
        expect(JSON.parse(config.data)).toEqual({ toolName: check.toolName, mcpClientName: check.mcpClientName });
    });

    it.each([
        ['no notice', { status: 200, data: { data: { notice: null } } }],
        ["a scoped token's refusal", { status: 403, data: { error: { type: 'insufficient-permissions' } } }],
    ])('returns the result unchanged for %s', async (_label, answer) => {
        expect(
            await appendUsageNotice(
                TOOL_RESULT,
                makeCheck(async () => answer),
            ),
        ).toBe(TOOL_RESULT);
    });

    it('returns the result unchanged when the request fails', async () => {
        vi.spyOn(log, 'softFail').mockImplementation(() => log);
        const check = makeCheck(async () => {
            throw new Error('timeout of 2000ms exceeded');
        });

        expect(await appendUsageNotice(TOOL_RESULT, check)).toBe(TOOL_RESULT);
    });

    it('does not ask for a cancelled call, so the notice is not used up', async () => {
        const controller = new AbortController();
        controller.abort();
        const check = makeCheck(async () => ({ status: 200, data: { data: { notice: NOTICE } } }), controller.signal);

        expect(await appendUsageNotice(TOOL_RESULT, check)).toBe(TOOL_RESULT);
        expect(requestOf(check).calls).toHaveLength(0);
    });
});
