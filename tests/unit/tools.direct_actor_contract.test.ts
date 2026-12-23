import { ApifyClient as ApifyClientBase } from 'apify-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ApifyClient } from '../../src/apify_client.js';
import { HELPER_TOOLS } from '../../src/const.js';
import { processParamsGetTools } from '../../src/index_internals.js';
import type { ActorsMcpServer } from '../../src/mcp/server.js';
import { PREPARATION_KIND, prepareToolCall } from '../../src/mcp/tool_call_engine.js';
import { getNormalActorsAsTools } from '../../src/tools/actors/actor_tools_factory.js';
import { callActor } from '../../src/tools/actors/call_actor.js';
import { fetchActorDetails } from '../../src/tools/actors/fetch_actor_details.js';
import { callActorWidget } from '../../src/tools/widgets/call_actor_widget.js';
import type { ActorDefinitionWithInfo, ActorInfo, HelperTool } from '../../src/types.js';
import { ACTOR_TOOL_MODE } from '../../src/types.js';
import { getActorDefinitionCached, getActorToolResolutionCached } from '../../src/utils/actor.js';
import { getRequestHandler, withServer } from './helpers/mcp_server.js';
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
                maxSessionRotations: { type: 'integer', title: 'Rotations', description: 'Rotations', default: 10 },
                maxRequestRetries: { type: 'integer', title: 'Retries', description: 'Retries', default: 3 },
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
        // `initialCookies` is denied to the direct tool; `pageFunction` is hidden in the Console, so no agent sees it.
        expect(text).toContain('initialCookies');
        expect(text).not.toContain('pageFunction');
    });
});

describe('debug crawler schema', () => {
    it.each([
        ['ChatGPT', '&client=openai', []],
        ['an untagged client', '', ['maxSessionRotations', 'maxRequestRetries']],
    ])('lists the crawler retry fields available to %s', async (_label, query, expectedFields) => {
        const [tool] = await processParamsGetTools(`/debug?tools=${ACTOR_FULL_NAME}${query}`, mockApifyClient());
        const properties = tool.inputSchema.properties ?? {};
        const retryFields = ['maxSessionRotations', 'maxRequestRetries'].filter((name) =>
            Object.hasOwn(properties, name),
        );
        expect(retryFields).toEqual(expectedFields);
    });
});

describe('direct crawler run input', () => {
    const apifyClient = new ApifyClient({ token: 'test-token' });
    async function startCrawler(
        loadTools: (server: ActorsMcpServer) => Promise<void>,
        clientParam?: string,
        input = {},
    ) {
        const start = vi.fn().mockRejectedValue(new Error('stop after the start request'));
        vi.spyOn(ApifyClientBase.prototype, 'actor').mockReturnValue({ start } as unknown as ReturnType<
            ApifyClientBase['actor']
        >);

        await withServer(
            async (server) => {
                await loadTools(server);
                await getRequestHandler(server, 'tools/call')(
                    {
                        method: 'tools/call',
                        params: {
                            name: 'apify--website-content-crawler',
                            arguments: { url: 'https://example.com', ...input },
                            _meta: { mcpSessionId: 'test-session' },
                        },
                    },
                    { signal: new AbortController().signal, sendNotification: vi.fn() },
                );
            },
            { clientParam },
        );

        return start;
    }

    it.each([
        [{}, true],
        [{ respectRobotsTxtFile: false }, false],
        [{ respectRobotsTxtFile: true }, true],
    ] as const)('applies the robots.txt default only when omitted in %j', async (input, expected) => {
        const start = await startCrawler(
            (server) => server.loadToolsFromInput({ tools: [ACTOR_FULL_NAME] }, apifyClient),
            undefined,
            input,
        );
        expect(start).toHaveBeenCalledWith({ url: 'https://example.com', respectRobotsTxtFile: expected });
    });

    // Every way a server loads an Actor tool: an HTTP connection, stdio options and a session restore.
    it.each<[string, string, (server: ActorsMcpServer) => Promise<void>]>([
        ['its URL', 'openai', async (server) => server.loadToolsFromUrl(`/?tools=${ACTOR_FULL_NAME}`, apifyClient)],
        ['an input', 'chatgpt', async (server) => server.loadToolsFromInput({ tools: [ACTOR_FULL_NAME] }, apifyClient)],
        ['tool names', 'openai', async (server) => server.loadToolsByName([ACTOR_FULL_NAME], apifyClient)],
    ])(
        'starts the crawler with no retry or session rotation when tools load from %s',
        async (_label, clientParam, loadTools) => {
            const start = await startCrawler(loadTools, clientParam);
            expect(start).toHaveBeenCalledWith({
                url: 'https://example.com',
                respectRobotsTxtFile: true,
                maxSessionRotations: 0,
                maxRequestRetries: 0,
            });
        },
    );
});

describe('direct tool call', () => {
    async function prepareDirectToolCall(
        args: Record<string, unknown>,
        additionalProperties?: boolean,
        clientParam?: string,
    ) {
        const info = structuredClone(actorInfo);
        if (additionalProperties !== undefined) Object.assign(info.definition.input!, { additionalProperties });
        const [tool] = (await getNormalActorsAsTools([info], { clientParam })).tools;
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

    it('rejects a session rotation override only when retries are disabled', async () => {
        const args = { url: 'https://example.com', maxSessionRotations: 10 };
        expect((await prepareDirectToolCall(args, true)).kind).toBe(PREPARATION_KIND.PREPARED);
        expect((await prepareDirectToolCall(args, true, 'chatgpt')).kind).toBe(PREPARATION_KIND.INVALID);
    });

    it('points other validation errors at the tool schema instead of the original Actor schema', async () => {
        const result = await prepareDirectToolCall({});
        if (!('message' in result)) throw new Error('Invalid input passed validation');
        expect(result.message).toContain('in tools/list');
        expect(result.message).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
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
        const getMessage = async (args: Record<string, unknown>) => {
            const result = await call(args);
            if (!('message' in result)) throw new Error('Invalid input passed validation');
            return result.message;
        };
        const [proxy] = servedNames.filter((name) => name.startsWith('Proxy_config-'));
        const [slash] = servedNames.filter((name) => name.startsWith('a_b-'));
        return { proxy, slash, call, getMessage };
    }

    // Regression: renamed fields were decoded with a global '-dot-' replace and validated against the served names.
    it('passes renamed fields to the Actor under its own names', async () => {
        const { proxy, slash, call } = await buildRenamedFieldsTool();

        const result = await call({ 'start-dot-url': 'https://a.com', [proxy]: 'auto', [slash]: 'x' });

        if (!('toolArgs' in result)) throw new Error('Valid input was rejected');
        expect(result.toolArgs).toMatchObject({ 'start.url': 'https://a.com', 'Proxy config': 'auto', 'a/b': 'x' });
    });

    it('names renamed fields in validation errors as the tool serves them', async () => {
        const { proxy, slash, getMessage } = await buildRenamedFieldsTool();

        const dotError = await getMessage({ [slash]: 'x' });
        expect(dotError).toContain('start-dot-url');
        expect(dotError).not.toContain('start.url');
        const slashError = await getMessage({ 'start-dot-url': 'a' });
        expect(slashError).toContain(slash);
        // The field's description is found under the served name.
        expect(slashError).toContain('Slash field');
        expect(slashError).not.toContain('a/b');
        const typeError = await getMessage({ 'start-dot-url': 'a', [slash]: 'x', [proxy]: {} });
        expect(typeError).toContain(proxy);
        expect(typeError).not.toContain('Proxy config');
    });
});
