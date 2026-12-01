import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import { HELPER_TOOLS } from '../../src/const.js';
import { prepareToolCall } from '../../src/mcp/tool_call_engine.js';
import { getNormalActorsAsTools } from '../../src/tools/actors/actor_tools_factory.js';
import { callActor, resolveAndValidateActor } from '../../src/tools/actors/call_actor.js';
import { fetchActorDetails } from '../../src/tools/actors/fetch_actor_details.js';
import { callActorWidget } from '../../src/tools/widgets/call_actor_widget.js';
import type { ActorDefinitionWithInfo, ActorInfo, HelperTool } from '../../src/types.js';
import { ACTOR_TOOL_MODE } from '../../src/types.js';
import { getActorDefinitionCached, getActorToolResolutionCached } from '../../src/utils/actor.js';
import { mockApifyClient, stubToolCallContext } from './helpers/tool_context.js';

vi.mock('../../src/utils/actor.js', () => ({
    getActorDefinitionCached: vi.fn(),
    getActorToolResolutionCached: vi.fn(),
}));

const ACTOR_FULL_NAME = 'apify/website-content-crawler';
const actorInfo: ActorInfo = {
    webServerMcpPath: null,
    actor: {
        id: 'wcc-id',
        username: 'apify',
        name: 'website-content-crawler',
        actorPermissionLevel: 'LIMITED_PERMISSIONS',
    } as ActorInfo['actor'],
    definition: {
        id: 'wcc-id',
        actorFullName: ACTOR_FULL_NAME,
        buildTag: 'latest',
        readme: '',
        description: 'Crawler',
        defaultRunOptions: { memoryMbytes: 1024, timeoutSecs: 300, build: 'latest' },
        hasWebServerSchema: false,
        input: {
            type: 'object',
            required: ['url'],
            properties: {
                url: { type: 'string', title: 'URL', description: 'URL' },
                respectRobotsTxtFile: { type: 'boolean', title: 'Robots', description: 'Robots', default: false },
                pageFunction: { type: 'string', title: 'Code', description: 'Code', editor: 'hidden', default: '' },
                initialCookies: {
                    type: 'array',
                    title: 'Cookies',
                    description: 'Cookies',
                    editor: 'json',
                    isSecret: true,
                },
            },
        },
    },
};

Object.assign(actorInfo.definition.input!, { additionalProperties: false });

beforeEach(() => {
    vi.mocked(getActorDefinitionCached).mockResolvedValue({
        definition: actorInfo.definition,
        info: actorInfo.actor,
    } as ActorDefinitionWithInfo);
    vi.mocked(getActorToolResolutionCached).mockResolvedValue({
        toolMode: ACTOR_TOOL_MODE.RUN,
        actorFullName: ACTOR_FULL_NAME,
        interfaces: { input: true, mcp: false, server: false },
    });
});

afterEach(() => {
    vi.restoreAllMocks();
});

// The log line is the only outcome of a coerced input, and its message is the key the log query counts by.
const COERCED_INPUT_LOG = [
    'Actor input coerced by validation',
    expect.objectContaining({ actorName: ACTOR_FULL_NAME }),
] as const;

describe('call-actor input that passes validation', () => {
    async function validateInput(input: Record<string, unknown>) {
        const info = vi.spyOn(log, 'info');
        const resolution = await resolveAndValidateActor({
            actorName: ACTOR_FULL_NAME,
            input,
            toolArgs: stubToolCallContext({}, mockApifyClient({})),
        });
        expect(resolution).toHaveProperty('actor');
        return info;
    }

    it('is logged when a value was coerced', async () => {
        const info = await validateInput({ url: 'https://example.com', respectRobotsTxtFile: 'true' });
        expect(info).toHaveBeenCalledWith(...COERCED_INPUT_LOG);
    });

    it('is not logged when no value was coerced', async () => {
        const info = await validateInput({ url: 'https://example.com', respectRobotsTxtFile: true });
        expect(info).not.toHaveBeenCalledWith(...COERCED_INPUT_LOG);
    });
});

describe.each([
    ['call-actor', callActor, { waitSecs: 0 }],
    ['call-actor-widget', callActorWidget, {}],
])('%s original Actor contract', (_name, tool, options) => {
    it.each([ACTOR_FULL_NAME, 'wcc-id'])('keeps original inputs and omitted defaults for %s', async (actor) => {
        // Constructing a direct tool first must not contaminate cached definitions or generic validation.
        await getNormalActorsAsTools([actorInfo]);
        const start = vi.fn().mockResolvedValue({
            id: 'run-id',
            actId: 'wcc-id',
            status: 'RUNNING',
            startedAt: new Date(),
            defaultDatasetId: 'dataset-id',
            defaultKeyValueStoreId: 'store-id',
        });
        const input = { url: 'https://example.com', pageFunction: 'async () => {}', initialCookies: [] };
        const result = await (tool as HelperTool).call(
            stubToolCallContext({ actor, input, ...options }, mockApifyClient({ actor: () => ({ start }) })),
        );
        expect(result.isError).not.toBe(true);
        expect(start.mock.calls[0]?.[0]).toEqual(input);
        expect(start.mock.calls[0]?.[0]).not.toHaveProperty('respectRobotsTxtFile');
        expect(start.mock.calls[0]?.[0]).toHaveProperty('pageFunction');
        expect(start.mock.calls[0]?.[0]).toHaveProperty('initialCookies');
    });

    it('reports the unrestricted input schema for invalid input', async () => {
        const start = vi.fn();
        const result = await (tool as HelperTool).call(
            stubToolCallContext(
                { actor: ACTOR_FULL_NAME, input: {}, ...options },
                mockApifyClient({ actor: () => ({ start }) }),
            ),
        );
        expect(result.isError).toBe(true);
        expect(start).not.toHaveBeenCalled();
        const text = JSON.stringify(result.content);
        expect(text).toContain('pageFunction');
        expect(text).toContain('initialCookies');
    });
});

describe('direct tool call', () => {
    async function prepareDirectToolCall(args: Record<string, unknown>, additionalProperties?: boolean) {
        const info = structuredClone(actorInfo);
        if (additionalProperties !== undefined) Object.assign(info.definition.input!, { additionalProperties });
        const [tool] = await getNormalActorsAsTools([info]);
        return prepareToolCall({
            tools: new Map([
                [tool.name, tool],
                [HELPER_TOOLS.ACTOR_GET_DETAILS, fetchActorDetails],
            ]),
            apifyToken: 'test-token',
            name: tool.name,
            args,
            meta: undefined,
            isTaskRequest: false,
            mcpSessionId: 'test-session',
            telemetryData: null,
            clientContext: undefined,
        });
    }

    // AJV keeps an undeclared field, or strips it under additionalProperties: false; both must still refuse.
    it.each([true, false, undefined])(
        'rejects denied fields before validation with additionalProperties %s',
        async (additionalProperties) => {
            for (const field of ['pageFunction', 'initialCookies']) {
                const result = await prepareDirectToolCall(
                    { url: 'https://example.com', [field]: 'sensitive-value' },
                    additionalProperties,
                );
                if (!('message' in result)) throw new Error('Denied input passed validation');
                expect(result.message).toContain(`"${field}" is not accepted by this tool`);
                expect(result.message).not.toContain('sensitive-value');
                expect(result.message).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
            }
        },
    );

    it('logs Actor input that passed validation with a coerced value', async () => {
        const info = vi.spyOn(log, 'info');
        const result = await prepareDirectToolCall({ url: 'https://example.com', respectRobotsTxtFile: 'true' });
        expect(result).toHaveProperty('tool');
        expect(info).toHaveBeenCalledWith(...COERCED_INPUT_LOG);
    });

    // `waitSecs` never reaches the platform, so the platform cannot reject it.
    it('does not log a call where only waitSecs was coerced', async () => {
        const info = vi.spyOn(log, 'info');
        const result = await prepareDirectToolCall({ url: 'https://example.com', waitSecs: '30' });
        expect(result).toHaveProperty('toolArgs.waitSecs', 30);
        expect(info).not.toHaveBeenCalledWith(...COERCED_INPUT_LOG);
    });

    it('points other validation errors at the tool schema instead of the original Actor schema', async () => {
        const result = await prepareDirectToolCall({});
        if (!('message' in result)) throw new Error('Invalid input passed validation');
        expect(result.message).toContain('in tools/list');
        expect(result.message).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });
});
