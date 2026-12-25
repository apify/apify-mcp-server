import { ApifyApiError } from 'apify-client';
import type { AxiosResponse } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED,
    FAILURE_CATEGORY,
    HELPER_TOOLS,
    RAG_WEB_BROWSER,
    TOOL_STATUS,
} from '../../src/const.js';
import { ActorLoadError } from '../../src/errors.js';
import {
    buildCallActorDescription,
    buildCallActorErrorResponse,
    callActorArgs,
    resolveAndValidateActor,
} from '../../src/tools/actors/call_actor.js';
import type { InternalToolArgs, ToolEntry } from '../../src/types.js';
import { TOOL_TYPE } from '../../src/types.js';
import { REDACTION_PLACEHOLDER } from '../../src/utils/access_key_token_mask.js';
import { ACTOR_RUN_LIMIT_MESSAGE } from '../../src/utils/apify_errors.js';
import { only, textOf, type TextToolResult } from './helpers/tool_context.js';

vi.mock('../../src/tools/actors/actor_tools_factory.js', async () => {
    const actual = await vi.importActual<Record<string, unknown>>('../../src/tools/actors/actor_tools_factory.js');
    return { ...actual, getActorsAsTools: vi.fn() };
});

const { getActorsAsTools } = await import('../../src/tools/actors/actor_tools_factory.js');

const USAGE_LIMIT_MESSAGE =
    "You've reached your monthly usage limit of $49.00, so Actor runs and other Apify services are blocked until your monthly usage cycle resets.";

describe('call_actor_common', () => {
    describe('buildCallActorDescription', () => {
        it('builds the description with public helper tools and waitSecs guidance', () => {
            const description = buildCallActorDescription();

            expect(description).toContain(`Use ${HELPER_TOOLS.ACTOR_GET_DETAILS} to get the Actor's input schema`);
            expect(description).toContain(`use ${HELPER_TOOLS.STORE_SEARCH} to resolve the correct Actor first`);
            expect(description).toContain('waitSecs');
            expect(description).toContain(HELPER_TOOLS.DATASET_GET_ITEMS);
            expect(description).not.toContain('always runs asynchronously');
        });

        it('prefers dedicated tools without promoting a web tool example', () => {
            const description = buildCallActorDescription();

            expect(description).toContain('Prefer the dedicated tool when the session has one');
            expect(description).not.toContain('apify--rag-web-browser');
            expect(description).not.toContain(RAG_WEB_BROWSER);
        });

        // The waitSecs: 0 path (buildStartRunSharedContent) returns id-only storages and never
        // reaches buildRunDataset, so the field-metadata promise must stay tied to waitSecs > 0.
        it('promises dataset field metadata only for a non-zero wait', () => {
            expect(buildCallActorDescription()).toContain('with waitSecs > 0 also reports dataset field metadata');
        });

        it('says an MCP server Actor with no input schema is not run here, naming call-actor-mcp-tool only when the session has it', () => {
            const withMcpTool = buildCallActorDescription();
            const withoutMcpTool = buildCallActorDescription(only(HELPER_TOOLS.ACTOR_GET_DETAILS));

            expect(withMcpTool).toContain(
                `An MCP server Actor with no input schema is not run here; ${HELPER_TOOLS.ACTOR_MCP_TOOL_CALL}`,
            );
            expect(withoutMcpTool).toContain('An MCP server Actor with no input schema is not run here.');
            expect(withoutMcpTool).not.toContain(HELPER_TOOLS.ACTOR_MCP_TOOL_CALL);
        });

        it('points Server Actor requests at send-server-actor-request only when the session has it', () => {
            const withSend = buildCallActorDescription(
                only(HELPER_TOOLS.ACTOR_SERVER_REQUEST, HELPER_TOOLS.ACTOR_GET_DETAILS),
            );
            const withoutSend = buildCallActorDescription(only(HELPER_TOOLS.ACTOR_GET_DETAILS));

            expect(withSend).toContain(`For one or a few results, ${HELPER_TOOLS.ACTOR_SERVER_REQUEST}`);
            expect(withSend).toContain(`${HELPER_TOOLS.ACTOR_GET_DETAILS} with output={ serverInterface: true }`);
            expect(withoutSend).not.toContain('For Server Actors');
            expect(withoutSend).not.toMatch(/\n{3}/);
        });

        // call-actor-widget is not auto-paired — gate strictly on its own presence, not on
        // ALL_TOOLS_PRESENT happening to include everything.
        it('omits the widget addendum when call-actor-widget is absent from the session', () => {
            const description = buildCallActorDescription(
                only(HELPER_TOOLS.ACTOR_GET_DETAILS, HELPER_TOOLS.STORE_SEARCH),
            );
            expect(description).not.toContain('WIDGET ALTERNATIVE');
            expect(description).not.toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
        });

        it('includes the widget addendum when call-actor-widget is present, and gates its own sub-bullet on search-actors AND its widget', () => {
            const withPair = buildCallActorDescription(
                only(HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.STORE_SEARCH_WIDGET),
            );
            expect(withPair).toContain('WIDGET ALTERNATIVE');
            expect(withPair).toContain(`call ${HELPER_TOOLS.ACTOR_CALL_WIDGET} instead`);
            expect(withPair).toContain(`use ${HELPER_TOOLS.STORE_SEARCH} (not ${HELPER_TOOLS.STORE_SEARCH_WIDGET}`);

            const withoutSearch = buildCallActorDescription(only(HELPER_TOOLS.ACTOR_CALL_WIDGET));
            expect(withoutSearch).toContain('WIDGET ALTERNATIVE');
            expect(withoutSearch).not.toContain(HELPER_TOOLS.STORE_SEARCH);

            // search-actors alone must not recommend its widget — the bug this gates.
            const searchOnlyNoWidget = buildCallActorDescription(
                only(HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.STORE_SEARCH),
            );
            expect(searchOnlyNoWidget).toContain('WIDGET ALTERNATIVE');
            expect(searchOnlyNoWidget).not.toContain(HELPER_TOOLS.STORE_SEARCH_WIDGET);
        });
    });

    describe('buildCallActorErrorResponse', () => {
        it('uses public helper tool names and preserves telemetry fields', () => {
            const error = Object.assign(new Error('Actor not found'), { statusCode: 404 });

            const response = buildCallActorErrorResponse({
                actorName: 'apify/rag-web-browser',
                error,
                actorId: 'actor-123',
                mcpSessionId: 'session-123',
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            expect(response.isError).toBe(true);
            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain(`search for available Actors using ${HELPER_TOOLS.STORE_SEARCH}`);
            expect(allText).toContain(`get Actor details using ${HELPER_TOOLS.ACTOR_GET_DETAILS}`);
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                    failureHttpStatus: 404,
                    failureDetail: 'Actor not found',
                    actorId: 'actor-123',
                }),
            );
        });

        it('returns approval URL for full-permission-actor-not-approved error', () => {
            const approvalUrl = 'https://console.apify.com/actors/abc123?approvePermissions=true';
            const error = new ApifyApiError(
                {
                    data: {
                        error: {
                            type: 'full-permission-actor-not-approved',
                            message:
                                'This Actor requires full access to your account. You must approve its permissions before running it.',
                            data: { approvalUrl },
                        },
                    },
                    status: 403,
                } as AxiosResponse,
                1,
            );

            const response = buildCallActorErrorResponse({
                actorName: 'apify/some-actor',
                error,
                actorId: 'actor-456',
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            expect(response.isError).toBe(true);
            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain('This Actor requires full access to your account');
            expect(allText).toContain(approvalUrl);
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.PERMISSION_APPROVAL_REQUIRED,
                    failureHttpStatus: 403,
                    actorId: 'actor-456',
                }),
            );
        });

        it('forwards the server-Actor-without-MCP error message verbatim as a user error', () => {
            const error = ActorLoadError.serverActorWithoutMcpNotSupported('apify/web-fetch');

            const response = buildCallActorErrorResponse({
                actorName: 'apify/web-fetch',
                error,
                actorId: 'actor-server-without-mcp',
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            expect(response.isError).toBe(true);
            expect((response.content ?? []).map(textOf).join('\n')).toBe(error.message);
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                    failureDetail: error.kind,
                    actorId: 'actor-server-without-mcp',
                }),
            );
        });

        // Only the server-Actor-without-MCP kind takes the user-error branch. LOAD_FAILED masks a backend fault,
        // so it must stay on the generic server-error path and keep its INTERNAL_ERROR telemetry.
        it('keeps a LOAD_FAILED Actor load failure on the generic server-error path', () => {
            const error = ActorLoadError.loadFailed('apify/rag-web-browser');

            const response = buildCallActorErrorResponse({
                actorName: 'apify/rag-web-browser',
                error,
                actorId: 'actor-load-failed',
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            expect(response.isError).toBe(true);
            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain(`Failed to call Actor 'apify/rag-web-browser': ${error.message}`);
            expect(allText).not.toBe(error.message);
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.FAILED,
                    failureCategory: FAILURE_CATEGORY.INTERNAL_ERROR,
                    failureDetail: error.message,
                    actorId: 'actor-load-failed',
                }),
            );
        });

        it('uses public search helper name for generic errors', () => {
            const response = buildCallActorErrorResponse({
                actorName: 'apify/rag-web-browser',
                error: new Error('boom'),
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain(`search for available Actors using ${HELPER_TOOLS.STORE_SEARCH}`);
            expect(allText).toContain(`get Actor details using ${HELPER_TOOLS.ACTOR_GET_DETAILS}`);
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.FAILED,
                    failureCategory: FAILURE_CATEGORY.INTERNAL_ERROR,
                    failureDetail: 'boom',
                }),
            );
        });

        it('omits the recovery hint entirely when neither tool is loaded in this session', () => {
            const response = buildCallActorErrorResponse({
                actorName: 'apify/rag-web-browser',
                error: new Error('boom'),
                loadedToolNames: [],
            });

            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).not.toContain(HELPER_TOOLS.STORE_SEARCH);
            expect(allText).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        });

        it('names only the loaded recovery tool when the session has a partial tool set', () => {
            const response = buildCallActorErrorResponse({
                actorName: 'apify/rag-web-browser',
                error: new Error('boom'),
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH],
            });

            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain(`search for available Actors using ${HELPER_TOOLS.STORE_SEARCH}`);
            expect(allText).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        });

        it('soft-fails an HTTP 402 memory-limit error without pointing to run abort', () => {
            const error = new ApifyApiError(
                {
                    data: {
                        error: {
                            type: 'actor-memory-limit-exceeded',
                            message:
                                'By launching this job you will exceed the memory limit of 8192MB for all your Actor runs and builds.',
                        },
                    },
                    status: 402,
                } as AxiosResponse,
                1,
            );

            const response = buildCallActorErrorResponse({
                actorName: 'compass/crawler-google-places',
                error,
                actorId: 'actor-789',
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            expect(response.isError).toBe(true);
            const allText = (response.content ?? []).map(textOf).join('\n');
            // Regression: must not nudge the LLM toward aborting unrelated runs to free capacity.
            expect(allText).not.toContain(HELPER_TOOLS.ACTOR_RUNS_ABORT);
            // 402 memory-limit derives SOFT_FAIL (4xx) with the memory-limit failureDetail.
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                    failureHttpStatus: 402,
                    failureDetail: APIFY_ERROR_TYPE_MEMORY_LIMIT_EXCEEDED,
                    actorId: 'actor-789',
                }),
            );
        });

        it('returns the concurrent-run-limit billing hint for concurrent-runs-limit-exceeded errors', () => {
            const error = new ApifyApiError(
                {
                    data: {
                        error: {
                            type: 'concurrent-runs-limit-exceeded',
                            message: 'By launching this job you will exceed your limit of 25 concurrent Actor runs.',
                        },
                    },
                    status: 402,
                } as AxiosResponse,
                1,
            );

            const response = buildCallActorErrorResponse({
                actorName: 'apify/instagram-scraper',
                error,
                actorId: 'actor-999',
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            expect(response.isError).toBe(true);
            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain(ACTOR_RUN_LIMIT_MESSAGE);
            // Run-limit derives SOFT_FAIL even though it arrives as 402/5xx (billing condition).
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                    failureDetail: 'concurrent-runs-limit-exceeded',
                    actorId: 'actor-999',
                }),
            );
        });

        it('passes a usage-limit block through as a USAGE_LIMIT soft fail, without the "verify the Actor name" hint', () => {
            const error = new ApifyApiError(
                {
                    data: {
                        error: { type: 'platform-feature-disabled', message: USAGE_LIMIT_MESSAGE },
                    },
                    status: 403,
                } as AxiosResponse,
                1,
            );

            const response = buildCallActorErrorResponse({
                actorName: 'apify/instagram-scraper',
                error,
                actorId: 'actor-999',
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain(USAGE_LIMIT_MESSAGE);
            expect(allText).not.toContain('verify the Actor name');
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.USAGE_LIMIT,
                    failureHttpStatus: 403,
                    failureDetail: 'platform-feature-disabled',
                    actorId: 'actor-999',
                }),
            );
        });

        it('passes a public-actor-disabled block through as an AUTH soft fail, without the "verify the Actor name" hint', () => {
            const message =
                'You cannot run this public Actor. Your current plan does not support running public Actors.';

            const response = buildCallActorErrorResponse({
                actorName: 'apify/instagram-scraper',
                error: new ApifyApiError(
                    { data: { error: { type: 'public-actor-disabled', message } }, status: 403 } as AxiosResponse,
                    1,
                ),
                actorId: 'actor-999',
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain(message);
            expect(allText).not.toContain('verify the Actor name');
            expect(allText).not.toContain(HELPER_TOOLS.STORE_SEARCH);
            // Category stays AUTH; only the text changes.
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.AUTH,
                }),
            );
        });

        it.each([
            ['a run-limit error', 'Cannot start new Actor runs (cannot-start-actor-runs).'],
            [
                'a usage-limit block',
                `Cannot start new Actor runs (cannot-start-actor-runs). Underlying error: ${USAGE_LIMIT_MESSAGE}`,
            ],
        ])('reports cannot-start-actor-runs as failureDetail for %s without a type', (_label, message) => {
            // The Standby controller's wrapper reaches us as a plain Error; only its message names the type.
            const error = new Error(message);

            const response = buildCallActorErrorResponse({
                actorName: 'apify/instagram-scraper',
                error,
                actorId: 'actor-999',
                loadedToolNames: [],
            });

            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({ failureDetail: 'cannot-start-actor-runs' }),
            );
        });

        it('echoes the input schema and platform message for a start() invalid-input error, not the generic fallback', () => {
            const error = new ApifyApiError(
                {
                    data: {
                        error: {
                            type: 'invalid-input',
                            message: 'Input is not valid: query: must be a non-empty string',
                        },
                    },
                    status: 400,
                } as AxiosResponse,
                1,
            );
            const inputSchema = { type: 'object', properties: { query: { type: 'string' } } } as const;

            const response = buildCallActorErrorResponse({
                actorName: 'apify/instagram-scraper',
                error,
                actorId: 'actor-321',
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
                inputSchema,
            });

            expect(response.isError).toBe(true);
            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain(JSON.stringify(inputSchema));
            expect(allText).toContain('query: must be a non-empty string');
            expect(allText).toContain('Please ensure the input is correct');
            // Must not point the agent at the wrong problem (Actor name / existence).
            expect(allText).not.toContain('verify the Actor name');
            expect(response.toolTelemetry).toEqual(
                expect.objectContaining({
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                    actorId: 'actor-321',
                }),
            );
        });

        it('still returns the platform message (without a schema) when no inputSchema was resolved', () => {
            const error = new ApifyApiError(
                {
                    data: { error: { type: 'invalid-input', message: 'Input is not valid: bad JSON' } },
                    status: 400,
                } as AxiosResponse,
                1,
            );

            const response = buildCallActorErrorResponse({
                actorName: 'apify/instagram-scraper',
                error,
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
            });

            const allText = (response.content ?? []).map(textOf).join('\n');
            expect(allText).toContain('Input is not valid: bad JSON');
            expect(allText).not.toContain('verify the Actor name');
        });
    });

    describe('callActorArgs.callOptions', () => {
        const baseArgs = { actor: 'apify/rag-web-browser', input: { query: 'hello' } };

        it.each([
            ['memory', { memory: 1024 }],
            ['timeout', { timeout: 60 }],
            ['build', { build: 'latest' }],
            ['maxItems', { maxItems: 3 }],
            ['maxTotalChargeUsd', { maxTotalChargeUsd: 1.5 }],
            ['memory + build', { memory: 1024, build: 'latest' }],
        ])('accepts %s', (_name, callOptions) => {
            const result = callActorArgs.safeParse({ ...baseArgs, callOptions });
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.callOptions).toEqual(callOptions);
            }
        });

        it('rejects negative maxItems', () => {
            const result = callActorArgs.safeParse({
                ...baseArgs,
                callOptions: { maxItems: -1 },
            });
            expect(result.success).toBe(false);
        });
    });

    describe('resolveAndValidateActor', () => {
        const INPUT_SCHEMA = { type: 'object', properties: { query: { type: 'string' } } };
        const stubToolArgs = {
            apifyClient: {},
            mcpSessionId: 'session-1',
            loadedToolNames: [],
        } as unknown as InternalToolArgs;

        beforeEach(() => {
            vi.mocked(getActorsAsTools).mockReset();
        });

        function mockActorTool(ajvValidate: ((input: unknown) => boolean) & { errors?: unknown }): void {
            const tool = {
                type: TOOL_TYPE.ACTOR,
                name: 'apify--rag-web-browser',
                actorId: 'actor-id-rag',
                actorFullName: 'apify/rag-web-browser',
                inputSchema: INPUT_SCHEMA,
                ajvValidate,
            } as unknown as ToolEntry;
            vi.mocked(getActorsAsTools).mockResolvedValue({ tools: [tool], errors: [] });
        }

        it('returns a SOFT_FAIL/404 not-found error when the Actor is missing', async () => {
            vi.mocked(getActorsAsTools).mockResolvedValue({ tools: [], errors: [] });

            const resolution = await resolveAndValidateActor({
                actorName: 'apify/missing',
                input: { query: 'x' },
                toolArgs: stubToolArgs,
            });

            expect('error' in resolution).toBe(true);
            const { error } = resolution as { error: TextToolResult & { toolTelemetry?: unknown } };
            expect(error.isError).toBe(true);
            expect(error.content[0].text).toContain("Actor 'apify/missing' was not found");
            expect(error.toolTelemetry).toEqual({
                toolStatus: TOOL_STATUS.SOFT_FAIL,
                failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                failureHttpStatus: 404,
                failureDetail: "Actor 'apify/missing' was not found",
            });
        });

        // The name is whatever the caller sent, so one that is not an Actor ID or name can be a pasted secret.
        it('redacts a name that is not an Actor ID or name in the not-found telemetry detail', async () => {
            vi.mocked(getActorsAsTools).mockResolvedValue({ tools: [], errors: [] });

            const resolution = await resolveAndValidateActor({
                actorName: '--header "Authorization: Bearer secret-value"',
                input: { query: 'x' },
                toolArgs: stubToolArgs,
            });

            const { error } = resolution as { error: TextToolResult & { toolTelemetry?: unknown } };
            expect(error.toolTelemetry).toEqual(
                expect.objectContaining({ failureDetail: `Actor '${REDACTION_PLACEHOLDER}' was not found` }),
            );
        });

        // Result text has no `hasTool`, so tools.mode_contract.test.ts cannot see it: it renders
        // descriptions only. `?tools=call-actor` is served no search-actors.
        it('names no recovery tool in the not-found message when the session was served none', async () => {
            vi.mocked(getActorsAsTools).mockResolvedValue({ tools: [], errors: [] });

            const resolution = await resolveAndValidateActor({
                actorName: 'apify/missing',
                input: { query: 'x' },
                toolArgs: stubToolArgs,
            });

            const { error } = resolution as { error: TextToolResult };
            const allText = (error.content ?? []).map(textOf).join('\n');
            expect(allText).toContain("Actor 'apify/missing' was not found");
            expect(allText).not.toContain(HELPER_TOOLS.STORE_SEARCH);
            expect(allText).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        });

        it('points at the search tool in the not-found message when the session was served it', async () => {
            vi.mocked(getActorsAsTools).mockResolvedValue({ tools: [], errors: [] });

            const resolution = await resolveAndValidateActor({
                actorName: 'apify/missing',
                input: { query: 'x' },
                toolArgs: {
                    ...stubToolArgs,
                    loadedToolNames: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS],
                },
            });

            const { error } = resolution as { error: TextToolResult };
            const allText = (error.content ?? []).map(textOf).join('\n');
            expect(allText).toContain(`search for available Actors using the tool: ${HELPER_TOOLS.STORE_SEARCH}`);
            // Served here, and still not offered: a detail lookup on an Actor that does not exist
            // fails the same way. Passing both names is what makes this assertion bite.
            expect(allText).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        });

        // Byte-identity guard for #937: the input-required error embeds the input schema in a
        // ```json fence built via wrapJsonText — the exact bytes of the former hand-rolled fence.
        it('embeds the input schema in an unchanged ```json fence for the input-required error', async () => {
            mockActorTool((() => true) as never);

            const resolution = await resolveAndValidateActor({
                actorName: 'apify/rag-web-browser',
                input: null as unknown as Record<string, unknown>,
                toolArgs: stubToolArgs,
            });

            const { error } = resolution as { error: TextToolResult & { toolTelemetry?: Record<string, unknown> } };
            expect(error.content[2].text).toBe(`\`\`\`json\n${JSON.stringify(INPUT_SCHEMA)}\n\`\`\``);
            expect(error.toolTelemetry).toEqual({
                toolStatus: TOOL_STATUS.SOFT_FAIL,
                failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                failureDetail: 'input is required',
                actorId: 'actor-id-rag',
            });
        });

        // Byte-identity guard for #937: the validation-failed error keeps the `Input schema:\n`
        // prefix before the wrapJsonText fence.
        it('embeds the input schema in an unchanged ```json fence for the validation-failed error', async () => {
            const ajvValidate = Object.assign(() => false, {
                errors: [{ message: 'must have required property query' }],
            });
            mockActorTool(ajvValidate as never);

            const resolution = await resolveAndValidateActor({
                actorName: 'apify/rag-web-browser',
                input: { wrong: 1 },
                toolArgs: stubToolArgs,
            });

            const { error } = resolution as { error: TextToolResult & { toolTelemetry?: Record<string, unknown> } };
            expect(error.content[1].text).toBe(`Input schema:\n\`\`\`json\n${JSON.stringify(INPUT_SCHEMA)}\n\`\`\``);
            expect(error.toolTelemetry).toMatchObject({
                toolStatus: TOOL_STATUS.SOFT_FAIL,
                failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                actorId: 'actor-id-rag',
            });
        });
    });
});
