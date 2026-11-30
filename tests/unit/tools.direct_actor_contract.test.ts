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

const STARTED_RUN = {
    id: 'run-id',
    actId: 'wcc-id',
    status: 'RUNNING',
    startedAt: new Date(),
    defaultDatasetId: 'dataset-id',
    defaultKeyValueStoreId: 'store-id',
};

/** Nested deeper than structuredClone can copy (it throws a RangeError), though JSON carries it. */
function buildDeepValue(depth = 4000): Record<string, unknown> {
    const root: Record<string, unknown> = {};
    let node = root;
    for (let level = 0; level < depth; level++) {
        node.child = {};
        node = node.child as Record<string, unknown>;
    }
    return root;
}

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
        expect(result.toolTelemetry?.validationInputChange).toBeUndefined();
    });

    it('records how a passing check changed the input and starts the run with the checked input', async () => {
        const start = vi.fn().mockResolvedValue(STARTED_RUN);
        const result = await (tool as HelperTool).call(
            stubToolCallContext(
                {
                    actor: ACTOR_FULL_NAME,
                    input: { url: 'https://example.com', respectRobotsTxtFile: 'true', crawlerType: 'cheerio' },
                    ...options,
                },
                mockApifyClient({ actor: () => ({ start }) }),
            ),
        );
        expect(result.toolTelemetry?.validationInputChange).toBe('coerced_and_removed');
        expect(start.mock.calls[0]?.[0]).toEqual({ url: 'https://example.com', respectRobotsTxtFile: true });
    });

    it('keeps the input change when the platform rejects the run', async () => {
        const start = vi.fn().mockRejectedValue(
            Object.assign(new Error('Input is not valid: Field input.url must be a valid URL'), {
                statusCode: 400,
            }),
        );
        const result = await (tool as HelperTool).call(
            stubToolCallContext(
                { actor: ACTOR_FULL_NAME, input: { url: 'example', respectRobotsTxtFile: 'true' }, ...options },
                mockApifyClient({ actor: () => ({ start }) }),
            ),
        );
        expect(result.isError).toBe(true);
        expect(result.toolTelemetry).toMatchObject({
            failureHttpStatus: 400,
            failureDetail: expect.stringContaining('Input is not valid'),
            validationInputChange: 'coerced',
        });
    });

    // AJV drops `crawlerType` before `respectRobotsTxtFile` fails; that partial change is not a passing check's.
    it('records no input change when the check fails after AJV changed part of the input', async () => {
        const result = await (tool as HelperTool).call(
            stubToolCallContext(
                {
                    actor: ACTOR_FULL_NAME,
                    input: { url: 'https://example.com', crawlerType: 'cheerio', respectRobotsTxtFile: 'yes' },
                    ...options,
                },
                mockApifyClient({ actor: () => ({ start: vi.fn() }) }),
            ),
        );
        expect(result.isError).toBe(true);
        expect(result.toolTelemetry?.validationInputChange).toBeUndefined();
    });

    it('starts the run when the input is too deeply nested to copy for telemetry', async () => {
        const start = vi.fn().mockResolvedValue(STARTED_RUN);
        const input = { url: 'https://example.com', initialCookies: [buildDeepValue()] };
        const result = await (tool as HelperTool).call(
            stubToolCallContext(
                { actor: ACTOR_FULL_NAME, input, ...options },
                mockApifyClient({ actor: () => ({ start }) }),
            ),
        );
        expect(result.isError).not.toBe(true);
        expect(start).toHaveBeenCalledOnce();
        expect(result.toolTelemetry?.validationInputChange).toBeUndefined();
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

    it('records how a passing check changed the Actor input', async () => {
        const result = await prepareDirectToolCall({ url: 'https://example.com', respectRobotsTxtFile: 'true' });
        if (!('tool' in result)) throw new Error('Valid input failed validation');
        expect(result.validationInputChange).toBe('coerced');
    });

    it('passes validation when the input is too deeply nested to copy for telemetry', async () => {
        const result = await prepareDirectToolCall({ url: 'https://example.com', extra: buildDeepValue() }, true);
        if (!('tool' in result)) throw new Error('Valid input failed validation');
        expect(result.validationInputChange).toBeUndefined();
    });

    it('ignores a change to the MCP-only waitSecs', async () => {
        const result = await prepareDirectToolCall({ url: 'https://example.com', waitSecs: '30' });
        if (!('tool' in result)) throw new Error('Valid input failed validation');
        expect(result.toolArgs.waitSecs).toBe(30);
        expect(result.validationInputChange).toBeUndefined();
    });

    it("ignores a change to call-actor's own arguments", async () => {
        const result = await prepareToolCall({
            tools: new Map([[HELPER_TOOLS.ACTOR_CALL, callActor]]),
            apifyToken: 'test-token',
            name: HELPER_TOOLS.ACTOR_CALL,
            args: { actor: ACTOR_FULL_NAME, input: { url: 'https://example.com' }, callOptions: { memory: '1024' } },
            meta: undefined,
            isTaskRequest: false,
            mcpSessionId: 'test-session',
            telemetryData: null,
            clientContext: undefined,
        });
        if (!('tool' in result)) throw new Error('Valid input failed validation');
        expect(result.toolArgs.callOptions).toEqual({ memory: 1024 });
        expect(result.validationInputChange).toBeUndefined();
    });

    it('points other validation errors at the tool schema instead of the original Actor schema', async () => {
        const result = await prepareDirectToolCall({});
        if (!('message' in result)) throw new Error('Invalid input passed validation');
        expect(result.message).toContain('in tools/list');
        expect(result.message).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });
});
