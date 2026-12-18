import { describe, expect, it } from 'vitest';

import { HELPER_TOOLS, RAG_WEB_BROWSER, WEB_FETCH } from '../../src/const.js';
import { parseInputParamsFromUrl } from '../../src/mcp/utils.js';
import { actorNameToToolName } from '../../src/tools/actor_tool_naming.js';
import { ALL_TOOLS_PRESENT, SERVER_MODE } from '../../src/types.js';
import { getServerInstructions } from '../../src/utils/server-instructions/index.js';
import { AUTO_INJECTED_TOOLS, getToolsForServerMode, resolveToolNamesFromInput } from '../../src/utils/tools_loader.js';
import { CLAUDE_CONNECTOR_TOOLS } from './helpers/claude_connector_tools.js';
import { only } from './helpers/tool_context.js';

const RUN_LIMITATION_LINE =
    '- This session can run only Actors exposed as dedicated tools, not other Apify Store Actors. To use another Actor, create your own Apify MCP server configuration at https://mcp.apify.com and add it to your agent.\n';

describe('getServerInstructions()', () => {
    it('defaults to ALL_TOOLS_PRESENT — no regression for the common case (every tool loaded)', () => {
        expect(getServerInstructions(SERVER_MODE.DEFAULT)).toBe(
            getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT),
        );
    });

    it('mentions send-feedback with a gentle, non-mandatory nudge when feedback is available', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT);
        expect(instructions).toContain(HELPER_TOOLS.FEEDBACK_SEND);
        expect(instructions).toContain(
            `If a tool or Actor fails, or a step is confusing or takes several attempts, you can report it with \`${HELPER_TOOLS.FEEDBACK_SEND}\`.`,
        );
        // No hard directive — the directory review rejects MUST-style solicitation.
        expect(instructions).not.toContain('MUST');
        expect(instructions).not.toContain('Reporting problems and feedback');
    });

    it('describes a capped wait as returning the current run status', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT);
        expect(instructions).toContain('returns its current status, storage IDs and any `output` links');
        expect(instructions).not.toContain('returns its final status');
    });

    it('prefers dedicated Actor tools without naming a web tool', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT);
        expect(instructions).toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(instructions).toContain('Prefer dedicated tools when available');
        // As in the call-actor description: a dedicated tool does not rule out a requested dataset run.
        expect(instructions).toContain(
            'runs an Actor that has no dedicated tool, and batch work whose results belong in a dataset',
        );
        expect(instructions).not.toContain(RAG_WEB_BROWSER);
        expect(instructions).not.toContain(WEB_FETCH);
    });

    it('omits every call-actor mention when call-actor is absent from the session', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.STORE_SEARCH));
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(instructions).toContain(HELPER_TOOLS.STORE_SEARCH); // no dead end
    });

    it('omits the apps-mode widget-disambiguation call-actor line when call-actor is absent', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.STORE_SEARCH));
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_CALL);
    });

    it('omits send-feedback when it is absent from the session', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_CALL));
        expect(instructions).not.toContain(HELPER_TOOLS.FEEDBACK_SEND);
        expect(instructions).toContain(HELPER_TOOLS.ACTOR_CALL); // no dead end
    });

    it('omits apify/rag-web-browser and apify/web-fetch mentions when both are absent', () => {
        const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_CALL));
        expect(instructions).not.toContain(RAG_WEB_BROWSER);
        expect(instructions).not.toContain(WEB_FETCH);
        expect(instructions).toContain('Prefer dedicated tools when available'); // no dead end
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

    // Apps mode with everything loaded: every hosted apps session, and the one combination other cases don't cover.
    it('keeps every call-actor mention in apps mode when the session has call-actor, and includes both widgets when they are also loaded', () => {
        const instructions = getServerInstructions(SERVER_MODE.APPS, ALL_TOOLS_PRESENT);
        expect(instructions).toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(instructions).toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
        expect(instructions).toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
        expect(instructions).toContain('### Tool dependencies');
        expect(instructions).toContain('Prefer dedicated tools when available');
    });

    describe('call-actor-widget / get-actor-run-widget (not auto-paired — explicit ?tools= only)', () => {
        it('call-actor-widget alone: no bare "Widget workflow" heading (nothing to warn against), but the data-vs-widget bullet renders standalone', () => {
            const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.ACTOR_CALL_WIDGET));
            expect(instructions).not.toContain('Widget workflow');
            expect(instructions).toContain(
                '- `call-actor-widget` renders an interactive UI element (widget) that starts an Actor run and tracks its live progress',
            );
            expect(instructions).not.toContain('`call-actor` runs the Actor'); // absent tool, never named
        });

        it('get-actor-run-widget alone: self-referential duplicate-poll warning renders, names no absent tool', () => {
            const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET));
            expect(instructions).toContain('## Widget workflow');
            expect(instructions).toContain(
                '**After `get-actor-run-widget`, never call `get-actor-run-widget` for the same run.**',
            );
            expect(instructions).not.toContain('`get-actor-run` is a silent data lookup'); // absent tool
            expect(instructions).toContain(
                '- `get-actor-run-widget` renders an interactive UI element (widget) showing live run progress',
            );
        });

        it('call-actor + call-actor-widget together: comparison bullet, and "never call" omits get-actor-run-widget (absent)', () => {
            const instructions = getServerInstructions(
                SERVER_MODE.APPS,
                only(HELPER_TOOLS.ACTOR_CALL, HELPER_TOOLS.ACTOR_RUNS_GET, HELPER_TOOLS.ACTOR_CALL_WIDGET),
            );
            expect(instructions).toContain(
                '**After `call-actor-widget`, never call `get-actor-run` for the same run.**',
            );
            expect(instructions).not.toContain('get-actor-run-widget'); // not in this session
            expect(instructions).toContain('Polling `get-actor-run` after `call-actor` is fine');
            expect(instructions).toContain(
                '`call-actor` runs the Actor and returns its run status, storage IDs and any `output` links (no UI); `call-actor-widget` renders',
            );
        });

        it('get-actor-run + get-actor-run-widget together: comparison bullet, full duplicate-poll warning', () => {
            const instructions = getServerInstructions(
                SERVER_MODE.APPS,
                only(HELPER_TOOLS.ACTOR_RUNS_GET, HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET),
            );
            expect(instructions).toContain(
                '**After `get-actor-run-widget`, never call `get-actor-run` or `get-actor-run-widget` for the same run.**',
            );
            expect(instructions).toContain(
                '`get-actor-run` is a silent data lookup (run status, dataset IDs, stats) with no UI; `get-actor-run-widget` renders',
            );
        });

        it('both widgets, neither base tool: combined warning, correct plural grammar, both standalone bullets', () => {
            const instructions = getServerInstructions(
                SERVER_MODE.APPS,
                only(HELPER_TOOLS.ACTOR_CALL_WIDGET, HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET),
            );
            expect(instructions).toContain(
                '**After `call-actor-widget` or `get-actor-run-widget`, never call `get-actor-run-widget` for the same run.** Both widgets render live progress and poll themselves',
            );
            expect(instructions).not.toContain('`call-actor` runs the Actor');
            expect(instructions).not.toContain('`get-actor-run` is a silent data lookup');
        });

        it('default mode never mentions either widget, even with everything loaded', () => {
            const instructions = getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT);
            expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_CALL_WIDGET);
            expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
        });
    });

    /** The `## <heading>` block, up to the next `## ` heading; '' when the heading is absent. */
    const sectionOf = (instructions: string, heading: string): string => {
        const start = instructions.indexOf(heading);
        if (start === -1) return '';
        const end = instructions.indexOf('\n## ', start + 1);
        return instructions.slice(start, end === -1 ? undefined : end);
    };

    it.each([SERVER_MODE.DEFAULT, SERVER_MODE.APPS])(
        'preserves all-tools task and schedule text in %s mode',
        (mode) => {
            const instructions = getServerInstructions(mode, ALL_TOOLS_PRESENT);
            const sections = instructions.slice(
                instructions.indexOf('## Actor tasks'),
                instructions.indexOf('\n## Storage types'),
            );
            expect(sections).toBe(
                [
                    '## Actor tasks',
                    '- An Actor task is a saved, reusable configuration of an Actor. It stores the Actor input and run options such as the build, memory, and timeout.',
                    '- Tasks are useful for repeated or scheduled jobs, because the user does not have to configure the Actor again for every run.',
                    "- `get-actor-task-list` lists the account's saved tasks; use it to find a task the user describes without naming it.",
                    '- `call-actor-task` runs a saved task with its stored input and run options; fields given in `input` or `callOptions` override only those fields.',
                    '- Creating or updating a task does not make it public.',
                    "- Publishing a task creates a public landing page for one specific use case. The page shows what the task does, the selected input values, and the expected output. Published tasks appear in the Actor's Examples tab, where users, search engines, and AI agents can discover them, which can help people understand the Actor and increase its runs.",
                    '- Publish only tasks that represent a useful, reliable, and specific use case. Not every saved task needs to be public.',
                    '',
                    '## Schedules',
                    "- A schedule runs Actors and/or saved tasks automatically on a cron expression, evaluated in the schedule's time zone (default UTC).",
                    '- A cron expression has 5 fields (minute hour day-of-month month day-of-week), with an optional leading seconds field. The shortcuts @hourly, @daily, @weekly, @monthly and @yearly fire at a random offset inside their period, so use an explicit expression when the user names a time.',
                    '- The platform creates schedules disabled by default, but the create tool here enables them unless told otherwise. Disabling a schedule pauses it without losing its configuration.',
                    '- With isExclusive (the default), a run is skipped while the previous run from the same action is still running.',
                    "- Updating a schedule's actions replaces the whole list, so send every action to keep.",
                    '- A schedule holds at most 10 Actor actions and 10 task actions.',
                    '',
                ].join('\n'),
            );
        },
    );

    it.each(['## Actor tasks', '## Schedules'])('omits %s when its tools are absent', (heading) => {
        expect(getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.STORE_SEARCH))).not.toContain(heading);
    });

    describe('"## Actor tasks" section', () => {
        it.each([
            [HELPER_TOOLS.ACTOR_TASK_CREATE, true, false, false, false],
            [HELPER_TOOLS.ACTOR_TASK_GET, false, false, false, false],
            [HELPER_TOOLS.ACTOR_TASK_LIST_GET, false, false, false, true],
            [HELPER_TOOLS.ACTOR_TASK_UPDATE, true, false, false, false],
            [HELPER_TOOLS.ACTOR_TASK_CALL, false, false, true, false],
            [HELPER_TOOLS.ACTOR_TASK_PUBLISH, false, true, false, false],
            [HELPER_TOOLS.ACTOR_TASK_UNPUBLISH, false, false, false, false],
        ] as const)('gates task guidance with %s alone', (toolName, hasPrivacy, hasPublish, hasRun, hasList) => {
            const section = sectionOf(getServerInstructions(SERVER_MODE.DEFAULT, only(toolName)), '## Actor tasks');
            expect(section).toContain('- An Actor task is a saved, reusable configuration of an Actor.');
            expect(section).toContain('Tasks are useful for repeated or scheduled jobs');
            expect(section.includes('Creating or updating a task')).toBe(hasPrivacy);
            expect(section.includes('Publishing a task')).toBe(hasPublish);
            expect(section.includes('Publish only tasks')).toBe(hasPublish);
            expect(section.includes(`\`${HELPER_TOOLS.ACTOR_TASK_CALL}\` runs a saved task`)).toBe(hasRun);
            expect(section.includes(`\`${HELPER_TOOLS.ACTOR_TASK_LIST_GET}\` lists the account's saved tasks`)).toBe(
                hasList,
            );
        });
    });

    describe('"## Schedules" section', () => {
        it.each([
            [HELPER_TOOLS.SCHEDULE_CREATE, true, false, true],
            [HELPER_TOOLS.SCHEDULE_GET, false, false, false],
            [HELPER_TOOLS.SCHEDULE_UPDATE, false, true, true],
            [HELPER_TOOLS.SCHEDULE_DELETE, false, false, false],
        ] as const)('gates schedule guidance with %s alone', (toolName, hasCreate, hasUpdate, hasCronAdvice) => {
            const section = sectionOf(getServerInstructions(SERVER_MODE.DEFAULT, only(toolName)), '## Schedules');
            expect(section).toContain('- A schedule runs Actors and/or saved tasks automatically on a cron expression');
            expect(section).toContain('Disabling a schedule pauses it without losing its configuration.');
            expect(section).toContain('- A schedule holds at most 10 Actor actions and 10 task actions.');
            expect(section.includes('the create tool here')).toBe(hasCreate);
            expect(section.includes("Updating a schedule's actions")).toBe(hasUpdate);
            expect(section.includes('so use an explicit expression')).toBe(hasCronAdvice);
        });
    });

    /** Whether `text` names `toolName` as a whole name, so `call-actor` is not found inside `call-actor-task`. */
    const namesTool = (text: string, toolName: string): boolean =>
        new RegExp(`(?<![\\w-])${toolName}(?![\\w-])`).test(text);

    // Group-level gating must not expose names of individual tools that may be absent.
    it('names no tool in ## Schedules', () => {
        const block = sectionOf(getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT), '## Schedules');
        expect(block).not.toBe('');
        for (const toolName of Object.values(HELPER_TOOLS)) {
            expect(block).not.toContain(toolName);
        }
    });

    const NAMEABLE_TASK_TOOLS: string[] = [HELPER_TOOLS.ACTOR_TASK_CALL, HELPER_TOOLS.ACTOR_TASK_LIST_GET];

    it.each(Object.values(HELPER_TOOLS).filter((toolName) => toolName.includes('-actor-task')))(
        'names in ## Actor tasks only call-actor-task and get-actor-task-list, each only when it is served (%s alone)',
        (servedToolName) => {
            const block = sectionOf(getServerInstructions(SERVER_MODE.DEFAULT, only(servedToolName)), '## Actor tasks');
            expect(block).not.toBe('');
            for (const toolName of Object.values(HELPER_TOOLS)) {
                const isNameable = NAMEABLE_TASK_TOOLS.includes(toolName) && toolName === servedToolName;
                expect(namesTool(block, toolName), toolName).toBe(isNameable);
            }
        },
    );

    it('separates the read-only task and schedule sections with blank lines', () => {
        const instructions = getServerInstructions(
            SERVER_MODE.DEFAULT,
            only(HELPER_TOOLS.ACTOR_TASK_GET, HELPER_TOOLS.SCHEDULE_GET),
        );
        for (const heading of ['## Actor tasks', '## Schedules', '## Storage types']) {
            expect(instructions).toContain(`\n\n${heading}\n`);
        }
    });

    describe('"## Storage types" section', () => {
        it('states the retention of unnamed and named storages', () => {
            const block = sectionOf(getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT), '## Storage types');
            expect(block).toContain(
                "- Unnamed storages are deleted after the account's data-retention period; named storages are kept until deleted.",
            );
        });
    });

    describe('"## Apify API resources" section', () => {
        const API_READ_LINE =
            `- Use \`${HELPER_TOOLS.API_READ}\` for API GETs. If your client can read resources, \`resources/read\` ` +
            `also returns binary records, such as key-value store files, which \`${HELPER_TOOLS.API_READ}\` does not.\n`;

        it('sends API GETs to apify-api-read when the session has it', () => {
            const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.API_READ));
            const start = instructions.indexOf('## Apify API resources');
            const end = instructions.indexOf('\n## ', start + 1);
            expect(instructions.slice(start, end === -1 ? undefined : end)).toContain(API_READ_LINE);
        });

        it('adds only that line, and nothing when the session lacks apify-api-read', () => {
            const withRead = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.API_READ));
            const withoutRead = getServerInstructions(
                SERVER_MODE.DEFAULT,
                only(HELPER_TOOLS.API_SEARCH, HELPER_TOOLS.API_DETAILS),
            );
            expect(withoutRead).not.toContain(HELPER_TOOLS.API_READ);
            expect(withRead).not.toBe(withoutRead);
            expect(withRead.replace(API_READ_LINE, '')).toBe(withoutRead);
        });
    });

    describe('"Tool dependencies and disambiguation" section', () => {
        const HEADING = '## Tool dependencies and disambiguation';

        it('omits the heading when every subsection is gated away', () => {
            // Only run/storage helpers, no widgets: nothing under the heading renders, so it must not be emitted either.
            const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_RUNS_GET));
            expect(instructions).not.toContain(HEADING);
        });

        it('separates the two subsections with a blank line', () => {
            expect(getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT)).toContain(
                '\n\n### Tool disambiguation',
            );
        });

        it('keeps a blank line after the heading when only bullets render', () => {
            const instructions = getServerInstructions(SERVER_MODE.APPS, only(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET));
            expect(instructions).toContain(`${HEADING}\n\n- **Data vs widget Actor tools`);
        });
    });

    describe('run limitation without call-actor', () => {
        it('states the limitation right after the search-first bullet when the session has an Actor tool but no call-actor', () => {
            const instructions = getServerInstructions(
                SERVER_MODE.APPS,
                only(HELPER_TOOLS.STORE_SEARCH, actorNameToToolName(RAG_WEB_BROWSER)),
            );
            expect(instructions).toContain(
                `- Search the Apify Store first; a relevant Actor likely already exists.\n${RUN_LIMITATION_LINE}- When multiple options exist`,
            );
            // No hard directive — the directory review rejects MUST-style solicitation.
            expect(instructions).not.toContain('MUST');
        });

        it('states the limitation when the session can only fetch Actor details', () => {
            const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_GET_DETAILS));
            expect(instructions).toContain(RUN_LIMITATION_LINE);
            expect(instructions).not.toContain('MUST');
        });

        it('omits the limitation when the session cannot discover Store Actors', () => {
            const instructions = getServerInstructions(
                SERVER_MODE.DEFAULT,
                only(HELPER_TOOLS.DOCS_SEARCH, actorNameToToolName(RAG_WEB_BROWSER)),
            );
            expect(instructions).not.toContain(RUN_LIMITATION_LINE);
        });

        it('omits the limitation when every tool is loaded', () => {
            expect(getServerInstructions(SERVER_MODE.DEFAULT, ALL_TOOLS_PRESENT)).not.toContain(RUN_LIMITATION_LINE);
            expect(getServerInstructions(SERVER_MODE.APPS, ALL_TOOLS_PRESENT)).not.toContain(RUN_LIMITATION_LINE);
        });

        it('omits the limitation when the session has call-actor', () => {
            const instructions = getServerInstructions(SERVER_MODE.DEFAULT, only(HELPER_TOOLS.ACTOR_CALL));
            expect(instructions).not.toContain(RUN_LIMITATION_LINE);
        });

        it('states the limitation when the session has only create-schedule', () => {
            const instructions = getServerInstructions(
                SERVER_MODE.DEFAULT,
                only(HELPER_TOOLS.STORE_SEARCH, HELPER_TOOLS.SCHEDULE_CREATE),
            );
            expect(instructions).toContain(RUN_LIMITATION_LINE);
        });

        // Regression: #1532 — apps mode advised silent lookups before running an Actor the session could not run.
        it('omits the silent-lookup bullet in apps mode when no tool can run an Actor', () => {
            const discoveryTools = [
                HELPER_TOOLS.STORE_SEARCH,
                HELPER_TOOLS.STORE_SEARCH_WIDGET,
                HELPER_TOOLS.ACTOR_GET_DETAILS,
                HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET,
            ];
            const silentLookup = 'When the next step is running an Actor, prefer silent lookups';
            expect(getServerInstructions(SERVER_MODE.APPS, only(...discoveryTools))).not.toContain(silentLookup);
            expect(getServerInstructions(SERVER_MODE.APPS, only(...discoveryTools, HELPER_TOOLS.ACTOR_CALL))).toContain(
                silentLookup,
            );
        });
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

    it('resolves to exactly the expected internal tools, no call-actor, and instructions mention it nowhere', () => {
        const resolved = new Set(resolveToolNames(listedUrl));
        expect(resolved).toEqual(new Set(expectedInternalToolNames));
        expect(resolved.has(HELPER_TOOLS.ACTOR_CALL)).toBe(false);

        const instructions = getServerInstructions(SERVER_MODE.APPS, { hasTool: (name) => resolved.has(name) });
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_CALL);
    });

    it('names every auto-injected tool explicitly, so the listed URL shows the whole served surface', () => {
        for (const tool of AUTO_INJECTED_TOOLS) expect(CLAUDE_CONNECTOR_TOOLS).toContain(tool.name);
    });

    it('serves the same tools with and without ?client=claude', () => {
        expect(resolveToolNames(listedUrl)).toEqual(resolveToolNames(listedUrl.replace('&client=claude', '')));
    });

    it('states the run limitation in the discovery section once Actor tools are resolved offline', () => {
        const resolved = resolveToolNamesFromInput(parseInputParamsFromUrl(listedUrl), SERVER_MODE.APPS);
        expect(resolved.has(actorNameToToolName(RAG_WEB_BROWSER))).toBe(true);
        expect(resolved.has(HELPER_TOOLS.ACTOR_CALL)).toBe(false);

        const instructions = getServerInstructions(SERVER_MODE.APPS, { hasTool: (name) => resolved.has(name) });
        expect(instructions).toContain(
            `- Search the Apify Store first; a relevant Actor likely already exists.\n${RUN_LIMITATION_LINE}- When multiple options exist`,
        );
        expect(instructions).not.toContain(HELPER_TOOLS.ACTOR_CALL);
        expect(instructions).not.toContain('MUST');
    });

    it('omits the task and schedule sections', () => {
        const resolved = resolveToolNamesFromInput(parseInputParamsFromUrl(listedUrl), SERVER_MODE.APPS);
        const instructions = getServerInstructions(SERVER_MODE.APPS, { hasTool: (name) => resolved.has(name) });
        expect(instructions).not.toContain('## Actor tasks');
        expect(instructions).not.toContain('## Schedules');
    });
});
