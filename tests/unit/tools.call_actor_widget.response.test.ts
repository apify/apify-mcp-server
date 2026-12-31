import { ApifyApiError } from 'apify-client';
import type { AxiosResponse } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FAILURE_CATEGORY, HELPER_TOOLS, TOOL_STATUS } from '../../src/const.js';
import { WIDGET_URIS } from '../../src/resources/widgets.js';
import { callActor } from '../../src/tools/actors/call_actor.js';
import { callActorWidget } from '../../src/tools/widgets/call_actor_widget.js';
import type { HelperTool, ToolEntry } from '../../src/types.js';
import { ACTOR_TOOL_MODE, TOOL_TYPE } from '../../src/types.js';
import { getActorToolResolutionCached } from '../../src/utils/actor.js';
import { mockApifyClient, stubToolCallContext, textOf, type TextToolResult } from './helpers/tool_context.js';

/**
 * Apps / UI mode: call-actor-widget starts the run and renders an interactive UI element
 * (widget) that tracks progress. Carries widget `_meta` on both the tool definition and
 * the response.
 */
vi.mock('../../src/utils/actor.js', () => ({
    getActorToolResolutionCached: vi.fn(),
}));

vi.mock('../../src/tools/actors/actor_tools_factory.js', async () => {
    const actual = await vi.importActual<Record<string, unknown>>('../../src/tools/actors/actor_tools_factory.js');
    return {
        ...actual,
        getActorsAsTools: vi.fn(),
    };
});

const { getActorsAsTools } = await import('../../src/tools/actors/actor_tools_factory.js');

const MOCK_ACTOR_TOOL: ToolEntry = {
    type: TOOL_TYPE.ACTOR,
    name: 'apify--rag-web-browser',
    actorId: 'actor-id-rag',
    actorFullName: 'apify/rag-web-browser',
    description: 'RAG web browser',
    inputSchema: { type: 'object', properties: {}, additionalProperties: true } as never,
    ajvValidate: (() => true) as never,
} as unknown as ToolEntry;

const MOCK_RUN = {
    id: 'run-widget-1',
    actId: 'actor-id-rag',
    status: 'RUNNING',
    startedAt: new Date('2026-04-20T12:00:00.000Z'),
    defaultDatasetId: 'dataset-id-1',
    defaultKeyValueStoreId: 'kv-id-1',
};

function stubApifyClient(startSpy: (input: unknown, opts: unknown) => Promise<typeof MOCK_RUN>) {
    return mockApifyClient({
        actor: (_name: string) => ({
            start: startSpy,
        }),
    });
}

describe('call-actor-widget response', () => {
    beforeEach(() => {
        vi.mocked(getActorToolResolutionCached).mockReset();
        vi.mocked(getActorToolResolutionCached).mockResolvedValue({
            toolMode: ACTOR_TOOL_MODE.RUN,
            actorFullName: 'apify/rag-web-browser',
            interfaces: { input: true, mcp: false, server: false },
        });
        vi.mocked(getActorsAsTools).mockReset();
        vi.mocked(getActorsAsTools).mockResolvedValue({ tools: [MOCK_ACTOR_TOOL], errors: [] });
    });

    // This tool always starts the run and returns — it never waits, so it must not copy
    // call-actor's waitSecs > 0 field-metadata promise (asserted in tools.call_actor_common.test.ts).
    it('does not promise field metadata for silent background starts', () => {
        expect(callActorWidget.description).not.toMatch(/also reports dataset\s+field metadata/);
    });

    it('starts the run and returns runId + widget _meta on the response', async () => {
        const startSpy = vi.fn().mockResolvedValue(MOCK_RUN);
        const apifyClient = stubApifyClient(startSpy);

        const result = await (callActorWidget as HelperTool).call(
            stubToolCallContext({ actor: 'apify/rag-web-browser', input: { query: 'test' } }, apifyClient),
        );

        const { structuredContent, content, _meta } = result as {
            structuredContent: {
                runId: string;
                actorId: string;
                actorName: string;
                status: string;
                startedAt: string;
                storages: { datasets?: { default: { id: string } }; keyValueStores?: { default: { id: string } } };
                summary: string;
                nextStep: string;
            };
            content: { type: string; text: string }[];
            _meta?: {
                ui?: { resourceUri?: string; visibility?: readonly string[] };
                'openai/widgetDescription'?: string;
            };
        };

        expect(startSpy).toHaveBeenCalledWith({ query: 'test' }, undefined);

        expect(structuredContent.runId).toBe('run-widget-1');
        expect(structuredContent.actorId).toBe('actor-id-rag');
        expect(structuredContent.actorName).toBe('apify/rag-web-browser');
        expect(structuredContent.status).toBe('RUNNING');
        expect(structuredContent.startedAt).toBe('2026-04-20T12:00:00.000Z');
        expect(structuredContent.storages.datasets?.default.id).toBe('dataset-id-1');
        expect(structuredContent.storages.keyValueStores?.default.id).toBe('kv-id-1');
        expect(structuredContent.summary).toContain('RUNNING');
        // Widget nextStep must not instruct LLM to poll — widget self-updates.
        expect(structuredContent.nextStep).toContain('Widget is rendering live progress');
        expect(structuredContent.nextStep).not.toContain('actor-runs-get');

        // content[0] mirrors structuredContent as JSON (MCP spec backwards-compat); content[1] is
        // the LLM-readable narrative with identifiers interpolated.
        expect(content).toHaveLength(2);
        expect(JSON.parse(content[0].text)).toEqual(structuredContent);
        expect(content[1].text).toContain('RUNNING');
        // Widget: no poll hint in the LLM-visible narrative either.
        expect(content[1].text).not.toContain('actor-runs-get');

        expect(_meta?.ui).toEqual({ resourceUri: WIDGET_URIS.ACTOR_RUN, visibility: ['model', 'app'] });
        expect(_meta?.['openai/widgetDescription']).toContain('apify/rag-web-browser');
    });

    it('carries widget _meta on the tool definition', () => {
        const tool = callActorWidget as HelperTool;
        // MCP Apps puts `csp` and `prefersBorder` on the UI resource only, so the tool carries neither.
        expect(tool._meta?.ui).toEqual({ resourceUri: WIDGET_URIS.ACTOR_RUN, visibility: ['model', 'app'] });
    });

    it('declares a strict input schema that silently strips stray keys like async/previewOutput', () => {
        const tool = callActorWidget as HelperTool;

        const schema = tool.inputSchema as {
            additionalProperties?: boolean;
            properties?: Record<string, unknown>;
            required?: string[];
        };
        expect(schema.additionalProperties).toBe(false);
        expect(Object.keys(schema.properties ?? {}).sort()).toEqual(['actor', 'callOptions', 'input']);
        expect(schema.required?.sort()).toEqual(['actor', 'input']);

        // Runtime: AJV is configured with `removeAdditional: true`, so stray root keys are
        // silently stripped — callers can't smuggle async/previewOutput into the widget tool.
        const input: Record<string, unknown> = {
            actor: 'apify/rag-web-browser',
            input: { query: 'test' },
            async: true,
            previewOutput: true,
        };
        const ok = tool.ajvValidate(input);
        expect(ok).toBe(true);
        expect('async' in input).toBe(false);
        expect('previewOutput' in input).toBe(false);
    });

    it('accepts a minimal actor+input payload', () => {
        const tool = callActorWidget as HelperTool;
        const ok = tool.ajvValidate({ actor: 'apify/rag-web-browser', input: { query: 'test' } });
        expect(ok).toBe(true);
    });

    describe('a run start rejected because the build does not exist', () => {
        async function callWithRejectedBuild(
            tool: ToolEntry,
            { type, message, build }: { type: string; message: string; build?: string },
        ) {
            const error = new ApifyApiError({ data: { error: { type, message } }, status: 403 } as AxiosResponse, 1);
            const args = {
                actor: 'apify/rag-web-browser',
                input: { query: 'test' },
                ...(build !== undefined && { callOptions: { build } }),
            };
            const result = (await (tool as HelperTool).call(
                stubToolCallContext(args, stubApifyClient(vi.fn().mockRejectedValue(error))),
            )) as TextToolResult & { toolTelemetry?: Record<string, unknown> };
            return { result, text: result.content.map(textOf).join('\n') };
        }

        it.each([
            {
                tool: callActor,
                build: 'no-such-tag',
                type: 'unknown-build-tag',
                message: 'Build with tag "no-such-tag" was not found. Has the Actor been built already?',
            },
            {
                tool: callActorWidget,
                build: '99.99.99999',
                type: 'build-not-found',
                message: 'Build with number "99.99.99999" was not found.',
            },
        ])(
            '$tool.name blames callOptions.build for $type, not the Actor or its input',
            async ({ tool, ...rejection }) => {
                const { result, text } = await callWithRejectedBuild(tool, rejection);

                expect(result.isError).toBe(true);
                expect(text).toContain(rejection.message);
                expect(text).toContain('callOptions.build');
                expect(text).not.toContain('verify the Actor name');
                expect(text).not.toContain(HELPER_TOOLS.STORE_SEARCH);
                // The API answers 403, which would otherwise count as an AUTH failure.
                expect(result.toolTelemetry).toMatchObject({
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                    failureHttpStatus: 403,
                    actorId: 'actor-id-rag',
                });
            },
        );

        it('does not blame callOptions.build when the caller set no build', async () => {
            const { text } = await callWithRejectedBuild(callActor, {
                type: 'unknown-build-tag',
                message: 'Build with tag "latest" was not found. Has the Actor been built already?',
            });

            expect(text).toContain('Build with tag "latest" was not found');
            expect(text).not.toContain('callOptions.build');
        });
    });
});
