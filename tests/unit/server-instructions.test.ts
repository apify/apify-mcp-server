import { describe, expect, it } from 'vitest';

import { HELPER_TOOLS, RAG_WEB_BROWSER, WEB_FETCH } from '../../src/const.js';
import { parseInputParamsFromUrl } from '../../src/mcp/utils.js';
import { actorNameToToolName } from '../../src/tools/actor_tool_naming.js';
import { ALL_TOOLS_PRESENT, SERVER_MODE } from '../../src/types.js';
import { getServerInstructions } from '../../src/utils/server-instructions/index.js';
import { AUTO_INJECTED_TOOLS, getToolsForServerMode, resolveToolNamesFromInput } from '../../src/utils/tools_loader.js';
import { CLAUDE_CONNECTOR_TOOLS } from './helpers/claude_connector_tools.js';
import { only } from './helpers/tool_context.js';

/** The `## <heading>` block, up to the next `## ` heading; '' when the heading is absent. */
const sectionOf = (instructions: string, heading: string): string => {
    const start = instructions.indexOf(heading);
    if (start === -1) return '';
    const end = instructions.indexOf('\n## ', start + 1);
    return instructions.slice(start, end === -1 ? undefined : end);
};

/** Whether `text` names `toolName` as a whole name, so `call-actor` is not found inside `call-actor-task`. */
const namesTool = (text: string, toolName: string): boolean =>
    new RegExp(`(?<![\\w-])${toolName}(?![\\w-])`).test(text);

describe('getServerInstructions()', () => {
    it('defaults to ALL_TOOLS_PRESENT — no regression for the common case (every tool loaded)', () => {
        expect(getServerInstructions(SERVER_MODE.DEFAULT)).toBe(
            getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT),
        );
    });

    it('omits every call-actor mention when call-actor is absent from the session', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.STORE_SEARCH));
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(instructions).toContain(HELPER_TOOLS.STORE_SEARCH);
    });

    it('omits the apps-mode widget-disambiguation call-actor line when call-actor is absent', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.STORE_SEARCH));
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_CALL);
    });

    it('omits report-problem when it is absent from the session', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_CALL));
        expect(instructions).not.toContain(HELPER_TOOLS.PROBLEM_REPORT);
        expect(instructions).toContain(HELPER_TOOLS.ACTOR_CALL);
    });

    it('omits apify/rag-web-browser and apify/web-fetch mentions when both are absent', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_CALL));
        expect(instructions).not.toContain(RAG_WEB_BROWSER);
        expect(instructions).not.toContain(WEB_FETCH);
    });

    it('omits the search-vs-details disambiguation when only one side is loaded, but still names it', () => {
        const searchOnly = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.STORE_SEARCH));
        expect(searchOnly).toContain(HELPER_TOOLS.STORE_SEARCH);
        expect(searchOnly).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);

        const detailsOnly = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_GET_DETAILS));
        expect(detailsOnly).toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        expect(detailsOnly).not.toContain(HELPER_TOOLS.STORE_SEARCH);
    });

    it('omits the search-vs-details disambiguation entirely when neither is loaded', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_CALL));
        expect(instructions).not.toContain(HELPER_TOOLS.STORE_SEARCH);
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });

    it('omits the apps-mode data-vs-widget section when neither search-actors nor fetch-actor-details is loaded', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.DOCS_SEARCH));
        expect(instructions).not.toContain('Data vs widget Actor tools');
    });

    it('omits the data-vs-widget section for get-actor-run alone — its widget is not auto-paired', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.ACTOR_RUNS_GET));
        expect(instructions).not.toContain('Data vs widget Actor tools');
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
    });

    it('renders only the data-vs-widget bullets for tools actually loaded, in apps mode', () => {
        const instructions = getServerInstructions(
            SERVER_MODE.APPS,
            only(HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.STORE_SEARCH_WIDGET),
        );
        expect(instructions).toContain(HELPER_TOOLS.STORE_SEARCH_WIDGET);
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET);
    });

    // Regression: the bullet must require BOTH tools, not just the base one — pairing could stop
    // being unconditional for these two as well (as it already has for call-actor/get-actor-run).
    it('omits the data-vs-widget bullet when the base tool is loaded but its widget is not', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.STORE_SEARCH));
        expect(instructions).not.toContain('Data vs widget Actor tools');
        expect(instructions).not.toContain(HELPER_TOOLS.STORE_SEARCH_WIDGET);
    });

    // Widget-only selection is possible (pairing is one-way, base -> widget) — naming the absent
    // base tool would be just as wrong as naming the absent widget.
    it('omits the data-vs-widget bullet when the widget is loaded but its base tool is not', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.STORE_SEARCH_WIDGET));
        expect(instructions).not.toContain('Data vs widget Actor tools');
        expect(instructions).not.toContain(HELPER_TOOLS.STORE_SEARCH);
    });

    it('omits the search-actors-vs-rag-web-browser comparison when search-actors is absent', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(actorNameToToolName(RAG_WEB_BROWSER)));
        expect(instructions).not.toContain(HELPER_TOOLS.STORE_SEARCH);
    });

    it('keeps call-actor and both widgets in apps mode when they are loaded', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, ALL_TOOLS_PRESENT);
        expect(instructions).toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(instructions).toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
        expect(instructions).toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
        expect(instructions).toContain('### Tool dependencies');
    });

    describe('call-actor-widget / get-actor-run-widget (not auto-paired — explicit ?tools= only)', () => {
        it('call-actor-widget alone does not name the absent call-actor base tool', () => {
            const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.ACTOR_CALL_WIDGET));
            expect(namesTool(instructions, HELPER_TOOLS.ACTOR_CALL)).toBe(false);
        });

        it('get-actor-run-widget alone does not name the absent get-actor-run base tool', () => {
            const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET));
            expect(namesTool(instructions, HELPER_TOOLS.ACTOR_RUNS_GET)).toBe(false);
        });

        it('call-actor + call-actor-widget together do not name the absent get-actor-run-widget', () => {
            const instructions = getServerInstructions(
                SERVER_MODE.APPS,
                only(HELPER_TOOLS.ACTOR_CALL, HELPER_TOOLS.ACTOR_RUNS_GET, HELPER_TOOLS.ACTOR_CALL_WIDGET),
            );
            expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
        });

        it('both widgets, neither base tool: does not name either absent base tool', () => {
            const instructions = getServerInstructions(
                SERVER_MODE.APPS,
                only(HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET),
            );
            expect(namesTool(instructions, HELPER_TOOLS.ACTOR_CALL)).toBe(false);
            expect(namesTool(instructions, HELPER_TOOLS.ACTOR_RUNS_GET)).toBe(false);
        });

        it('default mode never mentions either widget, even with everything loaded', () => {
            const instructions = getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT);
            expect(namesTool(instructions, HELPER_TOOLS.ACTOR_CALL_WIDGET)).toBe(false);
            expect(namesTool(instructions, HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET)).toBe(false);
        });
    });

    it.each(['## Actor tasks', '## Schedules'])('omits %s when its tools are absent', (heading) => {
        expect(getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.STORE_SEARCH))).not.toContain(heading);
    });

    it.each(Object.values(HELPER_TOOLS).filter((toolName) => toolName.includes('-actor-task')))(
        'names in ## Actor tasks only call-actor-task, and only when it is served (%s alone)',
        (servedToolName) => {
            const block = sectionOf(getServerInstructions(SERVER_MODE.DEFAULT, only(servedToolName)), '## Actor tasks');
            expect(block).not.toBe('');
            for (const toolName of Object.values(HELPER_TOOLS)) {
                const isNameable = toolName === HELPER_TOOLS.ACTOR_TASK_CALL && toolName === servedToolName;
                expect(namesTool(block, toolName), toolName).toBe(isNameable);
            }
        },
    );

    // Group-level gating must not expose names of individual tools that may be absent.
    it('names no tool in ## Schedules', () => {
        const block = sectionOf(getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT), '## Schedules');
        expect(block).not.toBe('');
        for (const toolName of Object.values(HELPER_TOOLS)) {
            expect(block).not.toContain(toolName);
        }
    });

    it('names apify-api-read only when it is served', () => {
        const withRead = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.API_READ));
        const withoutRead = getServerInstructions(
            SERVER_MODE.DEFAULT,
            only(HELPER_TOOLS.API_SEARCH, HELPER_TOOLS.API_DETAILS),
        );
        expect(withRead).toContain(HELPER_TOOLS.API_READ);
        expect(withoutRead).not.toContain(HELPER_TOOLS.API_READ);
    });

    describe('"Tool dependencies and disambiguation" section', () => {
        const HEADING = '## Tool dependencies and disambiguation';

        it('omits the heading when every subsection is gated away', () => {
            const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_RUNS_GET));
            expect(instructions).not.toContain(HEADING);
        });
    });
});

/** Pins the Claude-connector tool surface (no call-actor); offline, no network or fixture. */
describe('Claude-connector tool surface (no call-actor)', () => {
    const listedUrl = `https://mcp.apify.com/?tools=${CLAUDE_CONNECTOR_TOOLS.join(',')}&client=claude`;

    // Internal-tool subset of the fixture: Actor selectors (contain '/') resolve only with pre-fetched Actor tools.
    const expectedInternalToolNames = CLAUDE_CONNECTOR_TOOLS.filter((tool) => !tool.includes('/'));

    const resolveToolNames = (url: string) =>
        getToolsForServerMode(parseInputParamsFromUrl(url), [], SERVER_MODE.APPS).map((tool) => tool.name);

    it('resolves to exactly the expected internal tools and does not name call-actor', () => {
        const resolved = new Set(resolveToolNames(listedUrl));
        expect(resolved).toEqual(new Set(expectedInternalToolNames));

        const instructions = getServerInstructions(SERVER_MODE.APPS, { hasTool: (name) => resolved.has(name) });
        expect(namesTool(instructions, HELPER_TOOLS.ACTOR_CALL)).toBe(false);
    });

    it('names every auto-injected tool explicitly, so the listed URL shows the whole served surface', () => {
        for (const tool of AUTO_INJECTED_TOOLS) expect(CLAUDE_CONNECTOR_TOOLS).toContain(tool.name);
    });

    it('serves the same tools with and without ?client=claude', () => {
        expect(resolveToolNames(listedUrl)).toEqual(resolveToolNames(listedUrl.replace('&client=claude', '')));
    });

    it('omits the task and schedule sections', () => {
        const resolved = resolveToolNamesFromInput(parseInputParamsFromUrl(listedUrl), SERVER_MODE.APPS);
        const instructions = getServerInstructions(SERVER_MODE.APPS, { hasTool: (name) => resolved.has(name) });
        expect(instructions).not.toContain('## Actor tasks');
        expect(instructions).not.toContain('## Schedules');
    });
});
