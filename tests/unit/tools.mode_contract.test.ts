/**
 * Contract tests for tool-mode separation.
 *
 * These tests verify the invariants that must hold across modes:
 * - Each mode produces the expected set of tools per category
 * - Mode-variant tools share identical inputSchema (same args accepted)
 * - Tool definitions are frozen (immutable)
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
    ALLOWED_TASK_TOOL_EXECUTION_MODES,
    HELPER_TOOLS,
    type HelperToolName,
    RAG_WEB_BROWSER,
    WEB_FETCH,
    WEB_SEARCH,
} from '../../src/const.js';
import { getNormalActorsAsTools } from '../../src/tools/actors/actor_tools_factory.js';
import { fetchActorDetails } from '../../src/tools/actors/fetch_actor_details.js';
import { searchActorsBaseArgsSchema } from '../../src/tools/actors/search_actors.js';
import { searchApifyDocs } from '../../src/tools/docs/search_apify_docs.js';
import { CATEGORY_NAMES, getCategoryTools } from '../../src/tools/index.js';
import { ALL_WIDGET_TOOLS, UNCATEGORIZED_TOOLS, WIDGET_BY_BASE_TOOL } from '../../src/tools/registry.js';
import type { ActorInfo, Input, ToolBase, ToolEntry } from '../../src/types.js';
import { SERVER_MODES, SERVER_MODE } from '../../src/types.js';
import { fixZodSchemaRequired } from '../../src/utils/ajv.js';
import { getToolPublicFieldOnly } from '../../src/utils/tools.js';
import { getToolsForServerMode } from '../../src/utils/tools_loader.js';

/** Fabricated Actor definition — enough for `getNormalActorsAsTools` to build a real tool entry, no network. */
function buildFixtureActorInfo(actorFullName: string): ActorInfo {
    return {
        webServerMcpPath: null,
        definition: {
            id: 'test-actor-id',
            actorFullName,
            readme: '',
            description: 'Test actor for description-gating coverage.',
            defaultRunOptions: { memoryMbytes: 1024, timeoutSecs: 300, build: 'latest' },
            hasWebServerSchema: false,
            input: {
                type: 'object',
                title: 'Test Input',
                description: 'Test input schema',
                properties: {},
                schemaVersion: 1,
            },
        },
        actor: { id: 'test-actor-id', name: 'test-actor', username: 'apify' } as ActorInfo['actor'],
    };
}

// Real getNormalActorsAsTools output, not a hand-written stand-in — exercises the gated description.
const [actorToolStub] = (await getNormalActorsAsTools([buildFixtureActorInfo('apify/test-actor')])).tools;
// Real dedicated Actor tools that other descriptions refer to.
const [ragToolStub, webFetchToolStub, webSearchToolStub] = (
    await getNormalActorsAsTools([
        buildFixtureActorInfo(RAG_WEB_BROWSER),
        buildFixtureActorInfo(WEB_FETCH),
        buildFixtureActorInfo(WEB_SEARCH),
    ])
).tools;

/** Helper to extract tool names from a category. */
function toolNames(tools: ToolEntry[]): string[] {
    return tools.map((t) => t.name);
}

describe('getCategoryTools mode contract (tool-mode separation)', () => {
    const defaultCategories = getCategoryTools('default');
    const appsCategories = getCategoryTools('apps');

    describe('per-mode tool lists', () => {
        it('has correct tools in actors category (both modes)', () => {
            const expected = [
                HELPER_TOOLS.STORE_SEARCH,
                HELPER_TOOLS.ACTOR_GET_DETAILS,
                HELPER_TOOLS.ACTOR_CALL,
                HELPER_TOOLS.ACTOR_MCP_TOOL_LIST,
                HELPER_TOOLS.ACTOR_MCP_TOOL_CALL,
                HELPER_TOOLS.ACTOR_SERVER_REQUEST,
            ];
            expect(toolNames(defaultCategories.actors)).toEqual(expected);
            expect(toolNames(appsCategories.actors)).toEqual(expected);
        });

        it('has correct tools in docs category (both modes)', () => {
            const expected = [HELPER_TOOLS.DOCS_SEARCH, HELPER_TOOLS.DOCS_FETCH];
            expect(toolNames(defaultCategories.docs)).toEqual(expected);
            expect(toolNames(appsCategories.docs)).toEqual(expected);
        });

        it('has correct tools in runs category (both modes)', () => {
            const expected = [
                HELPER_TOOLS.ACTOR_RUNS_GET,
                HELPER_TOOLS.ACTOR_RUN_LIST_GET,
                HELPER_TOOLS.ACTOR_RUNS_LOG,
                HELPER_TOOLS.ACTOR_RUNS_ABORT,
            ];
            expect(toolNames(defaultCategories.runs)).toEqual(expected);
            expect(toolNames(appsCategories.runs)).toEqual(expected);
        });

        it('has correct tools in storage category (both modes)', () => {
            const expected = [
                HELPER_TOOLS.DATASET_GET,
                HELPER_TOOLS.DATASET_GET_ITEMS,
                HELPER_TOOLS.DATASET_SCHEMA_GET,
                HELPER_TOOLS.KEY_VALUE_STORE_GET,
                HELPER_TOOLS.KEY_VALUE_STORE_KEYS_GET,
                HELPER_TOOLS.KEY_VALUE_STORE_RECORD_GET,
                HELPER_TOOLS.DATASET_LIST_GET,
                HELPER_TOOLS.KEY_VALUE_STORE_LIST_GET,
            ];
            expect(toolNames(defaultCategories.storage)).toEqual(expected);
            expect(toolNames(appsCategories.storage)).toEqual(expected);
        });

        it('has correct tools in tasks category (both modes)', () => {
            const expected = [
                HELPER_TOOLS.ACTOR_TASK_CREATE,
                HELPER_TOOLS.ACTOR_TASK_GET,
                HELPER_TOOLS.ACTOR_TASK_UPDATE,
                HELPER_TOOLS.ACTOR_TASK_CALL,
                HELPER_TOOLS.ACTOR_TASK_PUBLISH,
                HELPER_TOOLS.ACTOR_TASK_UNPUBLISH,
            ];
            expect(toolNames(defaultCategories.tasks)).toEqual(expected);
            expect(toolNames(appsCategories.tasks)).toEqual(expected);
        });

        it('has correct tools in schedules category (both modes)', () => {
            const expected = [
                HELPER_TOOLS.SCHEDULE_CREATE,
                HELPER_TOOLS.SCHEDULE_GET,
                HELPER_TOOLS.SCHEDULE_UPDATE,
                HELPER_TOOLS.SCHEDULE_DELETE,
            ];
            expect(toolNames(defaultCategories.schedules)).toEqual(expected);
            expect(toolNames(appsCategories.schedules)).toEqual(expected);
        });

        it('has correct tools in builds category (both modes)', () => {
            const expected = [
                HELPER_TOOLS.ACTOR_BUILD_GET,
                HELPER_TOOLS.ACTOR_BUILD_LOG,
                HELPER_TOOLS.ACTOR_BUILD_LIST_GET,
                HELPER_TOOLS.ACTOR_BUILD,
            ];
            expect(toolNames(defaultCategories.builds)).toEqual(expected);
            expect(toolNames(appsCategories.builds)).toEqual(expected);
        });

        it('has correct tools in versions category (both modes)', () => {
            const expected = [
                HELPER_TOOLS.ACTOR_VERSION_GET,
                HELPER_TOOLS.ACTOR_CREATE,
                HELPER_TOOLS.ACTOR_VERSION_UPDATE,
                HELPER_TOOLS.ACTOR_VERSION_CREATE,
                HELPER_TOOLS.ACTOR_VERSION_DELETE,
            ];
            expect(toolNames(defaultCategories.versions)).toEqual(expected);
            expect(toolNames(appsCategories.versions)).toEqual(expected);
        });

        it('has correct tools in env-vars category (both modes)', () => {
            const expected = [HELPER_TOOLS.ACTOR_ENV_VAR_LIST_GET];
            expect(toolNames(defaultCategories['env-vars'])).toEqual(expected);
            expect(toolNames(appsCategories['env-vars'])).toEqual(expected);
        });

        it('has correct tools in api category (both modes)', () => {
            const expected = [
                HELPER_TOOLS.API_SEARCH,
                HELPER_TOOLS.API_DETAILS,
                HELPER_TOOLS.API_READ,
                HELPER_TOOLS.API_WRITE,
            ];
            expect(toolNames(defaultCategories.api)).toEqual(expected);
            expect(toolNames(appsCategories.api)).toEqual(expected);
        });

        it('has correct tools in dev category (both modes)', () => {
            const expected = [HELPER_TOOLS.FEEDBACK_SEND];
            expect(toolNames(defaultCategories.dev)).toEqual(expected);
            expect(toolNames(appsCategories.dev)).toEqual(expected);
        });
    });

    describe('tool name invariance across modes', () => {
        // Tool names MUST be identical across all modes for every category that has tools in both modes.
        // This invariant is relied upon by getExpectedToolNamesByCategories, getUnauthEnabledToolCategories,
        // and isApiTokenRequired — which all hardcode 'default' mode internally.
        for (const categoryName of CATEGORY_NAMES) {
            const defaultNames = toolNames(defaultCategories[categoryName]);
            const appsNames = toolNames(appsCategories[categoryName]);
            const bothModesHaveCategory = defaultNames.length > 0 && appsNames.length > 0;

            it.runIf(bothModesHaveCategory)(
                `should have identical tool names in ${categoryName} category across modes`,
                () => {
                    expect(defaultNames).toEqual(appsNames);
                },
            );
        }
    });

    describe('base data tools have no widget meta in either mode', () => {
        const baseTools: { name: HelperToolName; category: keyof typeof defaultCategories }[] = [
            { name: HELPER_TOOLS.ACTOR_GET_DETAILS, category: 'actors' },
            { name: HELPER_TOOLS.STORE_SEARCH, category: 'actors' },
            { name: HELPER_TOOLS.ACTOR_CALL, category: 'actors' },
            { name: HELPER_TOOLS.ACTOR_RUNS_GET, category: 'runs' },
        ];
        for (const mode of SERVER_MODES) {
            for (const { name, category } of baseTools) {
                it(`${name} should have no ui/openai _meta keys in ${mode} mode`, () => {
                    const categories = getCategoryTools(mode);
                    const base = categories[category].find((t) => t.name === name);
                    expect(base).toBeDefined();
                    const meta = base!._meta ?? {};
                    for (const key of Object.keys(meta)) {
                        expect(key).not.toMatch(/^openai\//);
                        expect(key).not.toBe('ui');
                    }
                });
            }
        }
    });

    describe('inputSchema parity for mode-variant tools', () => {
        const modeVariantToolNames = [
            HELPER_TOOLS.STORE_SEARCH,
            HELPER_TOOLS.ACTOR_GET_DETAILS,
            HELPER_TOOLS.ACTOR_CALL,
            HELPER_TOOLS.ACTOR_RUNS_GET,
        ];

        for (const name of modeVariantToolNames) {
            it(`should have identical inputSchema for ${name} across modes`, () => {
                const defaultTool = [...defaultCategories.actors, ...defaultCategories.runs].find(
                    (t) => t.name === name,
                );
                const appsTool = [...appsCategories.actors, ...appsCategories.runs].find((t) => t.name === name);

                expect(defaultTool).toBeDefined();
                expect(appsTool).toBeDefined();
                expect(defaultTool!.inputSchema).toEqual(appsTool!.inputSchema);
            });
        }

        // Locks the invariant that search-actors-widget reuses the shared base schema
        // verbatim (see #700). Prevents silent drift on limit/offset/keywords.
        it('uses searchActorsBaseArgsSchema.strict() for search-actors-widget inputSchema', () => {
            const widgetTool = WIDGET_BY_BASE_TOOL.get(HELPER_TOOLS.STORE_SEARCH);
            expect(widgetTool).toBeDefined();
            expect(widgetTool!.name).toBe(HELPER_TOOLS.STORE_SEARCH_WIDGET);
            expect(widgetTool!.inputSchema).toEqual(
                fixZodSchemaRequired(z.toJSONSchema(searchActorsBaseArgsSchema.strict())),
            );
        });
    });

    describe('call-actor is mode-agnostic (its widget addendum is session-gated, not mode-gated)', () => {
        it('is the exact same tool entry in both modes', () => {
            const appsCallActor = appsCategories.actors.find((t) => t.name === HELPER_TOOLS.ACTOR_CALL);
            const defaultCallActor = defaultCategories.actors.find((t) => t.name === HELPER_TOOLS.ACTOR_CALL);

            expect(appsCallActor).toBeDefined();
            expect(appsCallActor).toBe(defaultCallActor);
        });
    });

    describe('fetch-actor-details name-resolution guidance', () => {
        it('sends the model to search-actors for an inexact name when that tool is served', () => {
            const { description } = getToolPublicFieldOnly(fetchActorDetails, {
                presentTools: new Set([HELPER_TOOLS.ACTOR_GET_DETAILS, HELPER_TOOLS.STORE_SEARCH]),
            });

            expect(description).toContain('Requires the exact ID or full name');
            expect(description).toContain(`find it with ${HELPER_TOOLS.STORE_SEARCH} first`);
        });

        // The half of the guidance that names no tool must survive a session without
        // search-actors — it is the only instruction there against inventing a name.
        it('keeps the exact-name requirement when search-actors is absent', () => {
            const { description } = getToolPublicFieldOnly(fetchActorDetails, {
                presentTools: new Set([HELPER_TOOLS.ACTOR_GET_DETAILS]),
            });

            expect(description).toContain('do not construct a plausible-looking name');
            expect(description).not.toContain(HELPER_TOOLS.STORE_SEARCH);
        });
    });

    describe('fetch-actor-details MCP tool guidance', () => {
        it('names fetch-actor-mcp-tool-list only when that tool is served', () => {
            const withList = getToolPublicFieldOnly(fetchActorDetails, {
                presentTools: new Set([HELPER_TOOLS.ACTOR_GET_DETAILS, HELPER_TOOLS.ACTOR_MCP_TOOL_LIST]),
            });
            const withoutList = getToolPublicFieldOnly(fetchActorDetails, {
                presentTools: new Set([HELPER_TOOLS.ACTOR_GET_DETAILS]),
            });

            expect(withList.description).toContain(`${HELPER_TOOLS.ACTOR_MCP_TOOL_LIST} lists its MCP tools`);
            expect(withoutList.description).not.toContain(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST);
        });
    });

    describe('tool definitions are frozen', () => {
        for (const mode of SERVER_MODES) {
            const categories = getCategoryTools(mode);

            for (const categoryName of CATEGORY_NAMES) {
                for (const tool of categories[categoryName]) {
                    it(`${tool.name} (${mode} mode) should be frozen`, () => {
                        expect(Object.isFrozen(tool)).toBe(true);
                    });
                }
            }
        }

        for (const widget of ALL_WIDGET_TOOLS) {
            it(`${widget.name} widget should be frozen`, () => {
                expect(Object.isFrozen(widget)).toBe(true);
            });
        }

        for (const tool of UNCATEGORIZED_TOOLS) {
            it(`${tool.name} (no category) should be frozen`, () => {
                expect(Object.isFrozen(tool)).toBe(true);
            });
        }
    });

    describe('all tool names match HELPER_TOOLS values', () => {
        const allHelperToolNames = new Set(Object.values(HELPER_TOOLS));

        for (const mode of SERVER_MODES) {
            const categories = getCategoryTools(mode);

            for (const categoryName of CATEGORY_NAMES) {
                for (const tool of categories[categoryName]) {
                    it(`${tool.name} (${mode} mode) should be a known HELPER_TOOLS value`, () => {
                        expect(allHelperToolNames.has(tool.name as HelperToolName)).toBe(true);
                    });
                }
            }
        }

        for (const widget of ALL_WIDGET_TOOLS) {
            it(`${widget.name} widget should be a known HELPER_TOOLS value`, () => {
                expect(allHelperToolNames.has(widget.name as HelperToolName)).toBe(true);
            });
        }

        for (const tool of UNCATEGORIZED_TOOLS) {
            it(`${tool.name} (no category) should be a known HELPER_TOOLS value`, () => {
                expect(allHelperToolNames.has(tool.name as HelperToolName)).toBe(true);
            });
        }
    });
});

describe('apps-mode widget pairing in getToolsForServerMode', () => {
    function namesFor(input: Input, mode: SERVER_MODE): string[] {
        return getToolsForServerMode(input, [], mode).map((t) => t.name);
    }

    it('tools: ["docs"] in apps mode includes no widget tools', () => {
        const names = namesFor({ tools: ['docs'] }, SERVER_MODE.APPS);
        expect(names).toContain(HELPER_TOOLS.DOCS_SEARCH);
        expect(names).toContain(HELPER_TOOLS.DOCS_FETCH);
        expect(names).not.toContain(HELPER_TOOLS.STORE_SEARCH_WIDGET);
        expect(names).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET);
    });

    it('tools: ["search-actors"] in apps mode pairs only the search-actors widget', () => {
        const names = namesFor({ tools: ['search-actors'] }, SERVER_MODE.APPS);
        expect(names).toContain(HELPER_TOOLS.STORE_SEARCH);
        expect(names).toContain(HELPER_TOOLS.STORE_SEARCH_WIDGET);
        expect(names).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET);
    });

    // call-actor and get-actor-run don't auto-pair with their widget (unlike search-actors/
    // fetch-actor-details) — the widget must be selected explicitly.
    it('tools: ["call-actor"] in apps mode auto-injects get-actor-run but pairs no widgets', () => {
        const names = namesFor({ tools: ['call-actor'] }, SERVER_MODE.APPS);
        expect(names).toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(names).toContain(HELPER_TOOLS.ACTOR_RUNS_GET);
        expect(names).not.toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
        expect(names).not.toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
        expect(names).not.toContain(HELPER_TOOLS.STORE_SEARCH_WIDGET);
        expect(names).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET);
    });

    it('tools: ["actors"] category in apps mode pairs the search and details widgets only', () => {
        const names = namesFor({ tools: ['actors'] }, SERVER_MODE.APPS);
        expect(names).toContain(HELPER_TOOLS.STORE_SEARCH_WIDGET);
        expect(names).toContain(HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET);
        expect(names).toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(names).not.toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
    });

    it('default mode adds no widget tools regardless of selection', () => {
        const names = namesFor({ tools: ['actors'] }, SERVER_MODE.DEFAULT);
        expect(names).not.toContain(HELPER_TOOLS.STORE_SEARCH_WIDGET);
        expect(names).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET);
    });

    describe('explicit ?tools= selection of the unpaired widgets', () => {
        it('call-actor-widget alone: selectable, and auto-injects the same run-workflow helpers call-actor gets', () => {
            const names = namesFor({ tools: ['call-actor-widget'] }, SERVER_MODE.APPS);
            expect(names).toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
            expect(names).not.toContain(HELPER_TOOLS.ACTOR_CALL); // widget-only, no base auto-added
            expect(names).toContain(HELPER_TOOLS.ACTOR_RUNS_GET);
            expect(names).toContain(HELPER_TOOLS.DATASET_GET_ITEMS);
            expect(names).toContain(HELPER_TOOLS.KEY_VALUE_STORE_RECORD_GET);
            expect(names).toContain(HELPER_TOOLS.ACTOR_RUNS_ABORT);
        });

        it('get-actor-run-widget alone: selectable, auto-injects get-dataset-items but NOT get-actor-run itself (a bundle member)', () => {
            const names = namesFor({ tools: ['get-actor-run-widget'] }, SERVER_MODE.APPS);
            expect(names).toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
            expect(names).not.toContain(HELPER_TOOLS.ACTOR_RUNS_GET); // widget-only, no base auto-added
            expect(names).toContain(HELPER_TOOLS.DATASET_GET_ITEMS);
            expect(names).toContain(HELPER_TOOLS.KEY_VALUE_STORE_RECORD_GET);
            expect(names).toContain(HELPER_TOOLS.ACTOR_RUNS_ABORT);
        });

        it('call-actor + call-actor-widget together: both present, no duplicate auto-injection', () => {
            const names = namesFor({ tools: ['call-actor', 'call-actor-widget'] }, SERVER_MODE.APPS);
            expect(names).toContain(HELPER_TOOLS.ACTOR_CALL);
            expect(names).toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
            expect(names.filter((n) => n === HELPER_TOOLS.ACTOR_RUNS_GET)).toHaveLength(1);
        });

        it('call-actor-widget + get-actor-run-widget together, no bases: neither widget pulls in get-actor-run', () => {
            const names = namesFor({ tools: ['call-actor-widget', 'get-actor-run-widget'] }, SERVER_MODE.APPS);
            expect(names).toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
            expect(names).toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
            expect(names).not.toContain(HELPER_TOOLS.ACTOR_CALL);
            expect(names).not.toContain(HELPER_TOOLS.ACTOR_RUNS_GET); // neither widget alone has standing to add it
            expect(names).toContain(HELPER_TOOLS.DATASET_GET_ITEMS);
            expect(names).toContain(HELPER_TOOLS.KEY_VALUE_STORE_RECORD_GET);
            expect(names).toContain(HELPER_TOOLS.ACTOR_RUNS_ABORT);
        });

        it('call-actor + call-actor-widget + get-actor-run-widget: hard trigger still wins, get-actor-run included', () => {
            const names = namesFor(
                { tools: ['call-actor', 'call-actor-widget', 'get-actor-run-widget'] },
                SERVER_MODE.APPS,
            );
            expect(names).toContain(HELPER_TOOLS.ACTOR_CALL);
            expect(names).toContain(HELPER_TOOLS.ACTOR_RUNS_GET); // call-actor is a hard trigger, unaffected by the widget
        });

        it('call-actor-widget/get-actor-run-widget selectors are silently dropped in default mode', () => {
            const names = namesFor({ tools: ['call-actor-widget', 'get-actor-run-widget'] }, SERVER_MODE.DEFAULT);
            expect(names).not.toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
            expect(names).not.toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
        });
    });
});

describe('taskSupport contract across tool categories', () => {
    for (const mode of SERVER_MODES) {
        it(`declares taskSupport only on call-actor and call-actor-task in ${mode} mode, with an allowed value`, () => {
            const categories = getCategoryTools(mode);
            const toolsWithTaskSupport: { name: string; value: unknown }[] = [];

            for (const categoryName of CATEGORY_NAMES) {
                for (const tool of categories[categoryName]) {
                    if (tool.execution?.taskSupport !== undefined) {
                        toolsWithTaskSupport.push({ name: tool.name, value: tool.execution.taskSupport });
                    }
                }
            }

            // Only the run tools call-actor and call-actor-task declare taskSupport among static internal tools.
            // (Dynamically-created Actor tools from actor_tools_factory also declare it, but those
            // are not returned by getCategoryTools.)
            expect(toolsWithTaskSupport.map((t) => t.name)).toEqual([
                HELPER_TOOLS.ACTOR_CALL,
                HELPER_TOOLS.ACTOR_TASK_CALL,
            ]);

            for (const { value } of toolsWithTaskSupport) {
                expect(ALLOWED_TASK_TOOL_EXECUTION_MODES).toContain(value);
            }
        });
    }

    // Widgets render their own progress UI; they MUST NOT participate in the MCP task lifecycle,
    // otherwise a `request.params.task` call would be accepted and would duplicate the widget's
    // live-progress channel.
    for (const widget of ALL_WIDGET_TOOLS) {
        it(`${widget.name} widget must not declare taskSupport`, () => {
            expect(widget.execution?.taskSupport).toBeUndefined();
        });
    }
});

describe('getToolPublicFieldOnly inputSchema normalization', () => {
    it('does not expose Zod-defaulted fields as JSON Schema required (search-apify-docs)', () => {
        const { inputSchema } = getToolPublicFieldOnly(searchApifyDocs);
        const schema = inputSchema as { required?: string[]; properties?: Record<string, { default?: unknown }> };

        expect(schema.required).toEqual(['query']);
        expect(schema.properties?.docSource).toMatchObject({ default: 'apify' });
        expect(schema.properties?.limit).toMatchObject({ default: 5 });
        expect(schema.properties?.offset).toMatchObject({ default: 0 });
    });

    // Regression: #637 — Actor required fields were dropped from tools/list output.
    it('preserves required fields from Apify Actor-shape inputSchemas', () => {
        const actorShapeTool = {
            name: 'apify--some-actor',
            description: 'Test Actor tool',
            inputSchema: {
                type: 'object',
                properties: {
                    query: { type: 'string', description: 'Search query' },
                    maxResults: { type: 'integer', description: 'Limit', default: 3 },
                },
                required: ['query'],
            },
        } as unknown as ToolBase;

        const { inputSchema } = getToolPublicFieldOnly(actorShapeTool);
        const schema = inputSchema as { required?: string[] };

        expect(schema.required).toEqual(['query']);
    });
});

/**
 * A description must not name a tool that is absent from the same session — the model would call
 * something `tools/list` never returned. Cross-tool references are gated per session via
 * `buildDescription` + `ctx.hasTool(...)` and rendered at the tools/list boundary
 * (`getToolPublicFieldOnly` with `presentTools`). This renders every session shape the same way
 * the list handlers do and checks the result.
 */
describe('tool descriptions never name a tool absent from the session', () => {
    it('renders byte-identical to the pre-gating text when call-actor is loaded (ALL_TOOLS_PRESENT)', () => {
        expect(actorToolStub.description).toBe(
            `This tool calls the Actor "apify/test-actor" and retrieves its output results.\n` +
                `Use this tool instead of the "${HELPER_TOOLS.ACTOR_CALL}" if user requests this specific Actor.\n` +
                `Actor description: Test actor for description-gating coverage.`,
        );
    });

    it('snapshots Actor fields used by the description builder', async () => {
        const actorInfo = buildFixtureActorInfo('apify/test-actor');
        const [actorTool] = (await getNormalActorsAsTools([actorInfo])).tools;
        actorInfo.definition.actorFullName = 'apify/changed-actor';
        actorInfo.definition.description = 'Changed description.';

        expect(actorTool.buildDescription?.({ hasTool: () => true })).toBe(actorTool.description);
    });

    const ALL_TOOL_NAMES: string[] = [...Object.values(HELPER_TOOLS), actorToolStub.name];

    const sessions: { label: string; input: Input; actorTools: ToolEntry[] }[] = [
        { label: 'default (no selectors)', input: {}, actorTools: [actorToolStub] },
        { label: "tools: ['docs']", input: { tools: ['docs'] }, actorTools: [] },
        { label: "tools: ['runs']", input: { tools: ['runs'] }, actorTools: [] },
        { label: "tools: ['storage']", input: { tools: ['storage'] }, actorTools: [] },
        { label: "tools: ['actors']", input: { tools: ['actors'] }, actorTools: [] },
        { label: "tools: ['schedules']", input: { tools: ['schedules'] }, actorTools: [] },
        { label: "tools: ['versions']", input: { tools: ['versions'] }, actorTools: [] },
        { label: "tools: ['env-vars']", input: { tools: ['env-vars'] }, actorTools: [] },
        { label: "tools: ['api']", input: { tools: ['api'] }, actorTools: [] },
        ...ALL_TOOL_NAMES.map((name) => ({
            label: `tools: ['${name}']`,
            input: { tools: [name] },
            actorTools: [],
        })),
        {
            label: 'Actor tool only',
            input: { tools: ['apify/test-actor'] },
            actorTools: [actorToolStub],
        },
        // Mixed cross-category selectors — arbitrary combinations must render correctly too.
        {
            label: "tools: ['call-actor', 'get-dataset']",
            input: { tools: [HELPER_TOOLS.ACTOR_CALL, HELPER_TOOLS.DATASET_GET] },
            actorTools: [],
        },
        {
            label: "tools: ['search-actors', 'fetch-apify-docs']",
            input: { tools: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.DOCS_FETCH] },
            actorTools: [],
        },
        {
            label: "tools: ['docs', 'get-key-value-store-keys']",
            input: { tools: ['docs', HELPER_TOOLS.KEY_VALUE_STORE_KEYS_GET] },
            actorTools: [],
        },
        // Dedicated Actor tools with and without discovery tools and each other.
        { label: 'RAG Web Browser only', input: { tools: [RAG_WEB_BROWSER] }, actorTools: [ragToolStub] },
        {
            label: 'search-actors, fetch-actor-details and RAG Web Browser',
            input: { tools: [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS, RAG_WEB_BROWSER] },
            actorTools: [ragToolStub],
        },
        {
            label: 'RAG Web Browser and Web Fetch',
            input: { tools: [RAG_WEB_BROWSER, WEB_FETCH] },
            actorTools: [ragToolStub, webFetchToolStub],
        },
        { label: 'Web Search only', input: { tools: [WEB_SEARCH] }, actorTools: [webSearchToolStub] },
        {
            label: 'Web Search and Web Fetch',
            input: { tools: [WEB_SEARCH, WEB_FETCH] },
            actorTools: [webSearchToolStub, webFetchToolStub],
        },
        {
            label: 'all three dedicated Actors',
            input: { tools: [RAG_WEB_BROWSER, WEB_FETCH, WEB_SEARCH] },
            actorTools: [ragToolStub, webFetchToolStub, webSearchToolStub],
        },
    ];
    // A dedicated Actor is named by its tool name, or by its full name in a tool reference
    // ("use apify/rag-web-browser", "prefer the dedicated apify/web-fetch tool"); a full name given as
    // an example Actor (e.g. "apify/rag-web-browser" as a call-actor input) is not a tool reference.
    const DEDICATED_ACTORS = [
        { name: ragToolStub.name, actorFullName: RAG_WEB_BROWSER },
        { name: webFetchToolStub.name, actorFullName: WEB_FETCH },
        { name: webSearchToolStub.name, actorFullName: WEB_SEARCH },
    ];

    for (const mode of SERVER_MODES) {
        for (const { label, input, actorTools } of sessions) {
            it(`${label} in ${mode} mode`, () => {
                const tools = getToolsForServerMode(input, actorTools, mode);
                const present = new Set(tools.map((t) => t.name));
                const absent = ALL_TOOL_NAMES.filter((name) => !present.has(name));

                const absentDedicatedActors = DEDICATED_ACTORS.filter(({ name }) => !present.has(name));

                const violations: string[] = [];
                for (const tool of tools) {
                    const { description } = getToolPublicFieldOnly(tool, { presentTools: present });
                    for (const line of (description ?? '').split('\n')) {
                        if (line.includes('available in this session')) {
                            violations.push(`${tool.name} still hedges instead of rendering: ${line.trim()}`);
                        }
                        for (const name of absent) {
                            // Boundary guard so `get-dataset` does not match inside `get-dataset-items`,
                            // nor `call-actor` inside `call-actor-widget`.
                            if (new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(line)) {
                                violations.push(`${tool.name} names absent ${name}: ${line.trim()}`);
                            }
                        }
                        for (const { name, actorFullName } of absentDedicatedActors) {
                            if (
                                line.includes(name) ||
                                new RegExp(`\\b(?:use|prefer|dedicated) (?:the )?${actorFullName}\\b`).test(line)
                            ) {
                                violations.push(`${tool.name} names absent ${actorFullName}: ${line.trim()}`);
                            }
                        }
                    }
                }

                expect(violations).toEqual([]);
            });
        }
    }
});
