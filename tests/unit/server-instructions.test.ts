import { describe, expect, it } from 'vitest';

import { HELPER_TOOLS, RAG_WEB_BROWSER, WEB_FETCH } from '../../src/const.js';
import { parseInputParamsFromUrl } from '../../src/mcp/utils.js';
import { actorNameToToolName, getOwnServerRemedy } from '../../src/tools/actor_tool_naming.js';
import type { ToolDescriptionContext } from '../../src/types.js';
import { ALL_TOOLS_PRESENT, SERVER_MODE } from '../../src/types.js';
import { getServerInstructions } from '../../src/utils/server-instructions/index.js';
import { AUTO_INJECTED_TOOLS, getToolsForServerMode, resolveToolNamesFromInput } from '../../src/utils/tools_loader.js';
import { CLAUDE_CONNECTOR_TOOLS } from './helpers/claude_connector_tools.js';
import { only } from './helpers/tool_context.js';

const HELPER_TOOL_NAMES = Object.values(HELPER_TOOLS);
const TOOL_NAMES = [...HELPER_TOOL_NAMES, RAG_WEB_BROWSER, WEB_FETCH];
const TOOL_NAME_PATTERN = new RegExp(`(?<![\\w-])(?:${TOOL_NAMES.join('|')})(?![\\w-])`, 'g');

/** Explains when to use each widget. `## Widget workflow` can name the same widgets, so the tests read this section only. */
const WIDGET_USAGE_HEADING = '## Tool dependencies and disambiguation';

/** Returns the helper tools and web Actors that `text` names. `call-actor-task` does not count as `call-actor`. */
function getMentionedTools(text: string): string[] {
    const mentions = new Set(text.match(TOOL_NAME_PATTERN));
    return TOOL_NAMES.filter((name) => mentions.has(name));
}

/** Returns the section from its `## ` heading up to the next one, or an empty string when it is missing. */
function getSection(instructions: string, heading: string): string {
    const start = instructions.indexOf(`\n${heading}`);
    if (start === -1) return '';
    const end = instructions.indexOf('\n## ', start + 1);
    return instructions.slice(start, end === -1 ? undefined : end);
}

/** Reports every tool as present except the named ones. The opposite of `only`. */
function allExcept(...absentToolNames: string[]): ToolDescriptionContext {
    return { hasTool: (toolName) => !absentToolNames.includes(toolName) };
}

/** Returns the advice in a section that `session` gets and `otherSession` does not. */
function getExtraAdvice(heading: string, session: ToolDescriptionContext, otherSession: ToolDescriptionContext) {
    const [advice, otherAdvice] = [session, otherSession].map((context) =>
        getSection(getServerInstructions(SERVER_MODE.DEFAULT, context), heading).split(/\n(?:- )?/),
    );

    // A tool can extend a shared line, so a line is extra only when no other line contains it without its final period.
    return advice.filter((line) => !otherAdvice.some((otherLine) => otherLine.includes(line.replace(/\.$/, ''))));
}

describe('tools mentioned in the instructions', () => {
    it('default to the same tools as a session with all tools available', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT);
        const allTools = getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT);

        expect(getMentionedTools(instructions)).toEqual(getMentionedTools(allTools));
    });

    it.each([
        HELPER_TOOLS.STORE_SEARCH,
        HELPER_TOOLS.ACTOR_GET_DETAILS,
        HELPER_TOOLS.ACTOR_CALL,
        HELPER_TOOLS.ACTOR_TASK_CALL,
        HELPER_TOOLS.API_READ,
        HELPER_TOOLS.FEEDBACK_SEND,
    ])('include %s when it is served', (toolName) => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(toolName));

        expect(getMentionedTools(instructions)).toContain(toolName);
    });

    it('include get-dataset-items when call-actor is served', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_CALL));

        expect(getMentionedTools(instructions)).toContain(HELPER_TOOLS.DATASET_GET_ITEMS);
    });

    it('omit apify-api-read when only API search and details are served', () => {
        const instructions = getServerInstructions(
            SERVER_MODE.DEFAULT,
            only(HELPER_TOOLS.API_SEARCH, HELPER_TOOLS.API_DETAILS),
        );

        expect(getMentionedTools(instructions)).not.toContain(HELPER_TOOLS.API_READ);
    });

    it('include no tool that the session does not serve', () => {
        for (const toolName of HELPER_TOOL_NAMES) {
            // The tools loader adds get-dataset-items to every session with call-actor, so its mention is not gated.
            const servedToolNames: string[] =
                toolName === HELPER_TOOLS.ACTOR_CALL ? [toolName, HELPER_TOOLS.DATASET_GET_ITEMS] : [toolName];

            // Apps mode, because its instructions hold everything from default mode plus the widgets.
            const instructions = getServerInstructions(SERVER_MODE.APPS, only(...servedToolNames));

            const unservedToolNames = getMentionedTools(instructions).filter((name) => !servedToolNames.includes(name));
            expect(unservedToolNames, `session with only ${toolName}`).toEqual([]);
        }
    });
});

describe('widgets mentioned in the instructions', () => {
    it('include both run widgets when all tools are served', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, ALL_TOOLS_PRESENT);

        expect(getMentionedTools(instructions)).toEqual(
            expect.arrayContaining([HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET]),
        );
    });

    it('include no widget in default mode', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT);

        expect(getMentionedTools(instructions).filter((toolName) => toolName.endsWith('-widget'))).toEqual([]);
    });

    it('have no usage section in apps mode when the session has no widget', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.ACTOR_RUNS_GET));

        expect(getSection(instructions, WIDGET_USAGE_HEADING)).toBe('');
    });

    it.each([
        [HELPER_TOOLS.STORE_SEARCH_WIDGET, HELPER_TOOLS.STORE_SEARCH],
        [HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET, HELPER_TOOLS.ACTOR_GET_DETAILS],
        [HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.ACTOR_CALL],
        [HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET, HELPER_TOOLS.ACTOR_RUNS_GET],
    ])('include %s next to its base tool %s when both are served', (widgetName, baseToolName) => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, only(widgetName, baseToolName));

        // One line must compare the two tools, so the model knows which one to use.
        const mentionedToolsByLine = getSection(instructions, WIDGET_USAGE_HEADING)
            .split('\n')
            .map((line) => getMentionedTools(line));
        expect(mentionedToolsByLine).toContainEqual([baseToolName, widgetName]);
    });

    it.each([HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET])(
        'include %s when it is served without its base tool',
        (widgetName) => {
            const instructions = getServerInstructions(SERVER_MODE.APPS, only(widgetName));

            expect(getMentionedTools(getSection(instructions, WIDGET_USAGE_HEADING))).toContain(widgetName);
        },
    );
});

// The section tells the model not to poll a run that a widget already tracks.
describe('"## Widget workflow" section', () => {
    it('is missing when the session has no widget', () => {
        const instructions = getServerInstructions(
            SERVER_MODE.APPS,
            only(HELPER_TOOLS.ACTOR_CALL, HELPER_TOOLS.ACTOR_RUNS_GET),
        );

        expect(instructions).not.toContain('## Widget workflow');
    });

    it('is missing when call-actor-widget is served without get-actor-run', () => {
        const instructions = getServerInstructions(
            SERVER_MODE.APPS,
            only(HELPER_TOOLS.ACTOR_CALL, HELPER_TOOLS.ACTOR_CALL_WIDGET),
        );

        expect(instructions).not.toContain('## Widget workflow');
    });

    it.each([
        [[HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET]],
        [[HELPER_TOOLS.ACTOR_RUNS_GET, HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET]],
        [[HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.ACTOR_RUNS_GET]],
        [[HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET]],
        [[HELPER_TOOLS.ACTOR_CALL, HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.ACTOR_RUNS_GET]],
    ])('mentions exactly %j when the session has them', (servedToolNames) => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, only(...servedToolNames));

        expect(getMentionedTools(getSection(instructions, '## Widget workflow'))).toEqual(servedToolNames);
    });
});

describe('"## Actor tasks" section', () => {
    it('is missing when the session has no task tool', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.STORE_SEARCH));

        expect(instructions).not.toContain('## Actor tasks');
    });

    it.each([
        HELPER_TOOLS.ACTOR_TASK_GET,
        HELPER_TOOLS.ACTOR_TASK_CALL,
        HELPER_TOOLS.ACTOR_TASK_CREATE,
        HELPER_TOOLS.ACTOR_TASK_UPDATE,
        HELPER_TOOLS.ACTOR_TASK_PUBLISH,
        HELPER_TOOLS.ACTOR_TASK_UNPUBLISH,
    ])('is included when the session has only %s', (toolName) => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(toolName));

        expect(instructions).toContain('## Actor tasks');
    });

    it.each([SERVER_MODE.DEFAULT, SERVER_MODE.APPS])('is included in %s mode when all tools are served', (mode) => {
        const instructions = getServerInstructions(mode, ALL_TOOLS_PRESENT);

        expect(instructions).toContain('## Actor tasks');
    });

    // Both tools add the same advice, so the other session has neither of them.
    it.each([HELPER_TOOLS.ACTOR_TASK_CREATE, HELPER_TOOLS.ACTOR_TASK_UPDATE])(
        'has advice for %s only when it is served',
        (toolName) => {
            const sessionWithoutTools = allExcept(HELPER_TOOLS.ACTOR_TASK_CREATE, HELPER_TOOLS.ACTOR_TASK_UPDATE);

            expect(getExtraAdvice('## Actor tasks', only(toolName), sessionWithoutTools)).not.toEqual([]);
        },
    );

    it('mentions publishing only when publish-actor-task is served', () => {
        const withTool = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_TASK_PUBLISH));
        const withoutTool = getServerInstructions(SERVER_MODE.DEFAULT, allExcept(HELPER_TOOLS.ACTOR_TASK_PUBLISH));

        expect(getSection(withTool, '## Actor tasks')).toMatch(/\bpublish/i);
        expect(getSection(withoutTool, '## Actor tasks')).not.toMatch(/\bpublish/i);
    });
});

describe('"## Schedules" section', () => {
    it('is missing when the session has no schedule tool', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.STORE_SEARCH));

        expect(instructions).not.toContain('## Schedules');
    });

    it.each([
        HELPER_TOOLS.SCHEDULE_GET,
        HELPER_TOOLS.SCHEDULE_CREATE,
        HELPER_TOOLS.SCHEDULE_UPDATE,
        HELPER_TOOLS.SCHEDULE_DELETE,
    ])('is included when the session has only %s', (toolName) => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(toolName));

        expect(instructions).toContain('## Schedules');
    });

    it.each([SERVER_MODE.DEFAULT, SERVER_MODE.APPS])('is included in %s mode when all tools are served', (mode) => {
        const instructions = getServerInstructions(mode, ALL_TOOLS_PRESENT);

        expect(instructions).toContain('## Schedules');
    });

    it.each([HELPER_TOOLS.SCHEDULE_CREATE, HELPER_TOOLS.SCHEDULE_UPDATE])(
        'has advice for %s only when it is served',
        (toolName) => {
            expect(getExtraAdvice('## Schedules', only(toolName), allExcept(toolName))).not.toEqual([]);
        },
    );

    // Both tools add the advice on cron shortcuts, so the test above does not cover it.
    it('has shared advice when create-schedule or update-schedule is served', () => {
        const sessionWithoutTools = allExcept(HELPER_TOOLS.SCHEDULE_CREATE, HELPER_TOOLS.SCHEDULE_UPDATE);
        const createAdvice = getExtraAdvice('## Schedules', only(HELPER_TOOLS.SCHEDULE_CREATE), sessionWithoutTools);
        const updateAdvice = getExtraAdvice('## Schedules', only(HELPER_TOOLS.SCHEDULE_UPDATE), sessionWithoutTools);

        expect(createAdvice.filter((line) => updateAdvice.includes(line))).not.toEqual([]);
    });
});

describe('"## Tool dependencies and disambiguation" section', () => {
    it('is missing when no served tool needs it', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_RUNS_GET));

        expect(instructions).not.toContain(WIDGET_USAGE_HEADING);
    });
});

describe('advice to add another server for Actors that the session cannot run', () => {
    it.each([SERVER_MODE.DEFAULT, SERVER_MODE.APPS])('is omitted in %s mode when all tools are served', (mode) => {
        const instructions = getServerInstructions(mode, ALL_TOOLS_PRESENT);

        expect(instructions).not.toContain(getOwnServerRemedy());
    });

    it('is omitted when call-actor is served', () => {
        const instructions = getServerInstructions(
            SERVER_MODE.DEFAULT,
            only(HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_CALL),
        );

        expect(instructions).not.toContain(getOwnServerRemedy());
    });

    it('is omitted when the session cannot find other Actors', () => {
        const instructions = getServerInstructions(
            SERVER_MODE.DEFAULT,
            only(HELPER_TOOLS.DOCS_SEARCH, actorNameToToolName(RAG_WEB_BROWSER)),
        );

        expect(instructions).not.toContain(getOwnServerRemedy());
    });

    it.each([HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS])(
        'is given when the session has only %s',
        (toolName) => {
            const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(toolName));

            expect(instructions).toContain(getOwnServerRemedy());
        },
    );

    it('is given when the session can run only a dedicated Actor tool', () => {
        const instructions = getServerInstructions(
            SERVER_MODE.APPS,
            only(HELPER_TOOLS.STORE_SEARCH, actorNameToToolName(RAG_WEB_BROWSER)),
        );

        expect(instructions).toContain(getOwnServerRemedy());
    });

    it('is given when the session can only schedule Actors', () => {
        const instructions = getServerInstructions(
            SERVER_MODE.DEFAULT,
            only(HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.SCHEDULE_CREATE),
        );

        expect(instructions).toContain(getOwnServerRemedy());
    });
});

describe('advice to look up Actors without a widget', () => {
    // Regression: #1532 — apps mode advised silent lookups before running an Actor the session could not run.
    it('is given only when the session can run Actors', () => {
        const lookupToolNames = [
            HELPER_TOOLS.STORE_SEARCH,
            HELPER_TOOLS.STORE_SEARCH_WIDGET,
            HELPER_TOOLS.ACTOR_GET_DETAILS,
            HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET,
        ];

        // Unlike call-actor, apify-api-write adds nothing else to this section.
        const withRunTool = getServerInstructions(SERVER_MODE.APPS, only(...lookupToolNames, HELPER_TOOLS.API_WRITE));
        const withoutRunTool = getServerInstructions(SERVER_MODE.APPS, only(...lookupToolNames));

        expect(getSection(withRunTool, WIDGET_USAGE_HEADING).length).toBeGreaterThan(
            getSection(withoutRunTool, WIDGET_USAGE_HEADING).length,
        );
    });

    it.each([
        [HELPER_TOOLS.ACTOR_GET_DETAILS, HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.STORE_SEARCH_WIDGET],
        [HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.ACTOR_GET_DETAILS, HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET],
    ])('does not name %s when it is not served', (unservedToolName, toolName, widgetName) => {
        const instructions = getServerInstructions(
            SERVER_MODE.APPS,
            only(toolName, widgetName, HELPER_TOOLS.ACTOR_CALL),
        );

        expect(getMentionedTools(instructions)).not.toContain(unservedToolName);
    });
});

/** Pins the Claude-connector tool surface (no call-actor); offline, no network or fixture. */
describe('Claude-connector tool surface (no call-actor)', () => {
    const listedUrl = `https://mcp.apify.com/?tools=${CLAUDE_CONNECTOR_TOOLS.join(',')}&client=claude`;

    // Internal-tool subset of the fixture: Actor selectors (contain '/') resolve only with pre-fetched Actor tools.
    // The old `report-problem` selector is served as `send-feedback`. Spelled out, not read from
    // `RENAMED_TOOL_NAMES`, so a change to that map cannot change this pinned surface unnoticed.
    const expectedInternalToolNames = CLAUDE_CONNECTOR_TOOLS.filter((tool) => !tool.includes('/')).map((tool) =>
        tool === 'report-problem' ? HELPER_TOOLS.FEEDBACK_SEND : tool,
    );

    const resolveToolNames = (url: string) =>
        getToolsForServerMode(parseInputParamsFromUrl(url), [], SERVER_MODE.APPS).map((tool) => tool.name);

    /** Resolves the Actor tools by name, so it needs no request to the Apify API. */
    function getListedInstructions(): string {
        const servedToolNames = resolveToolNamesFromInput(parseInputParamsFromUrl(listedUrl), SERVER_MODE.APPS);
        return getServerInstructions(SERVER_MODE.APPS, only(...servedToolNames));
    }

    it('serves exactly the expected internal tools, without call-actor', () => {
        const servedToolNames = new Set(resolveToolNames(listedUrl));

        expect(servedToolNames).toEqual(new Set(expectedInternalToolNames));
        expect(servedToolNames).not.toContain(HELPER_TOOLS.ACTOR_CALL);
    });

    it('serves a listed Actor as a tool', () => {
        const servedToolNames = resolveToolNamesFromInput(parseInputParamsFromUrl(listedUrl), SERVER_MODE.APPS);

        expect(servedToolNames).toContain(actorNameToToolName(RAG_WEB_BROWSER));
    });

    it('names every auto-injected tool explicitly, so the listed URL shows the whole served surface', () => {
        for (const tool of AUTO_INJECTED_TOOLS) expect(CLAUDE_CONNECTOR_TOOLS).toContain(tool.name);
    });

    it('serves the same tools with and without ?client=claude', () => {
        expect(resolveToolNames(listedUrl)).toEqual(resolveToolNames(listedUrl.replace('&client=claude', '')));
    });

    it('names only served tools in the instructions', () => {
        const mentionedToolNames = getMentionedTools(getListedInstructions());

        expect(mentionedToolNames.filter((name) => !expectedInternalToolNames.includes(name))).toEqual([]);
    });

    it('advises to add another server for other Actors', () => {
        expect(getListedInstructions()).toContain(getOwnServerRemedy());
    });

    it('omits the task and schedule sections', () => {
        const instructions = getListedInstructions();

        expect(instructions).not.toContain('## Actor tasks');
        expect(instructions).not.toContain('## Schedules');
    });
});
