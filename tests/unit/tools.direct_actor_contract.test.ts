import { ApifyApiError } from 'apify-client';
import type { AxiosResponse } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { prepareToolCall } from '../../src/mcp/tool_call_engine.js';
import { getNormalActorsAsTools } from '../../src/tools/actors/actor_tools_factory.js';
import { callActor } from '../../src/tools/actors/call_actor.js';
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

    it('sends input unchanged to the requested build', async () => {
        const start = vi
            .fn()
            .mockResolvedValue({ id: 'run-id', actId: 'wcc-id', status: 'RUNNING', startedAt: new Date() });
        // Valid for the `beta` build only: the default build requires `url` and knows no `urls`.
        const input = { urls: ['https://example.com'], maxPages: '5' };
        await (tool as HelperTool).call(
            stubToolCallContext(
                { actor: ACTOR_FULL_NAME, input: structuredClone(input), callOptions: { build: 'beta' }, ...options },
                mockApifyClient({ actor: () => ({ start }) }),
            ),
        );
        expect(start).toHaveBeenCalledWith(input, expect.objectContaining({ build: 'beta' }));
    });

    it('reports the unrestricted input schema when the platform rejects the input', async () => {
        const start = vi.fn().mockRejectedValue(
            new ApifyApiError(
                {
                    data: {
                        error: {
                            type: 'invalid-input',
                            message: 'Input is not valid: Field input.url is required',
                        },
                    },
                    status: 400,
                } as AxiosResponse,
                1,
            ),
        );
        const result = await (tool as HelperTool).call(
            stubToolCallContext(
                { actor: ACTOR_FULL_NAME, input: {}, ...options },
                mockApifyClient({ actor: () => ({ start }) }),
            ),
        );
        expect(result.isError).toBe(true);
        const text = JSON.stringify(result.content);
        expect(text).toContain('Field input.url is required');
        // `initialCookies` is denied to the direct tool; `pageFunction` is hidden in the Console, so no agent sees it.
        expect(text).toContain('initialCookies');
        expect(text).not.toContain('pageFunction');
    });
});

describe('direct tool call', () => {
    async function prepareDirectToolCall(args: Record<string, unknown>) {
        const [tool] = (await getNormalActorsAsTools([structuredClone(actorInfo)])).tools;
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

    it('rejects denied fields', async () => {
        for (const field of ['pageFunction', 'initialCookies']) {
            const result = await prepareDirectToolCall({ url: 'https://example.com', [field]: 'sensitive-value' });
            if (!('message' in result)) throw new Error('Denied input was not rejected');
            expect(result.message).toContain(`"${field}" is not accepted by this tool`);
            expect(result.message).not.toContain('sensitive-value');
            expect(result.message).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        }
    });

    it('sends input that does not match the schema unchanged', async () => {
        const args = { url: 5, respectRobotsTxtFile: 'yes', unknown: null };
        const result = await prepareDirectToolCall(structuredClone(args));
        if (!('toolArgs' in result)) throw new Error('Input was rejected before the platform saw it');
        expect(result.toolArgs).toEqual(args);
    });

    // `start.url` becomes `start-dot-url`; `a/b` and `Proxy config` get a hash.
    async function buildRenamedFieldsTool() {
        const info = structuredClone(actorInfo);
        const { input } = info.definition;
        if (!input) throw new Error('The fixture has an input schema');
        input.required = ['url', 'start.url', 'a/b'];
        Object.assign(input.properties, {
            'start.url': { type: 'string', title: 'Start', description: 'Start' },
            'Proxy config': { type: 'string', title: 'Proxy', description: 'Proxy' },
            'a/b': { type: 'string', title: 'Slash', description: 'Slash field' },
        });
        const [tool] = (await getNormalActorsAsTools([info])).tools;
        const servedNames = Object.keys(tool.inputSchema.properties ?? {});
        const call = async (args: Record<string, unknown>) =>
            prepareToolCall({
                tools: new Map([[tool.name, tool]]),
                apifyToken: 'test-token',
                name: tool.name,
                args: { url: 'https://example.com', ...args },
                meta: undefined,
                isTaskRequest: false,
                mcpSessionId: 'test-session',
                telemetryData: null,
                clientContext: undefined,
            });
        const [proxy] = servedNames.filter((name) => name.startsWith('Proxy_config-'));
        const [slash] = servedNames.filter((name) => name.startsWith('a_b-'));
        return { proxy, slash, call };
    }

    // Regression: renamed fields were decoded with a global '-dot-' replace and validated against the served names.
    it('passes renamed fields to the Actor under its own names', async () => {
        const { proxy, slash, call } = await buildRenamedFieldsTool();

        const result = await call({ 'start-dot-url': 'https://a.com', [proxy]: 'auto', [slash]: 'x' });

        if (!('toolArgs' in result)) throw new Error('Valid input was rejected');
        expect(result.toolArgs).toMatchObject({ 'start.url': 'https://a.com', 'Proxy config': 'auto', 'a/b': 'x' });
    });
});
