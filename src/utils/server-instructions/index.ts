/**
 * Server instructions — mode-aware text served to clients.
 *
 * Widget-related sections render only when the specific widget they name is actually in this
 * session's tools/list — never from apps mode alone, never from the base tool's presence alone.
 * Widget pairing with a base tool is optional (see `WIDGET_BY_BASE_TOOL` in `tools/registry.ts`):
 * a widget can be loaded standalone via explicit `?tools=`, so every clause here is gated on the
 * exact tool name it mentions.
 */

import { getApifyAPIPublicBaseUrl } from '../../apify_client.js';
import { HELPER_TOOLS } from '../../const.js';
import { canRunAnyActor, getOwnServerRemedy } from '../../tools/actor_tool_naming.js';
import type { ToolDescriptionContext } from '../../types.js';
import { ALL_TOOLS_PRESENT, SERVER_MODE } from '../../types.js';

const asCodeList = (names: string[]): string => names.map((n) => `\`${n}\``).join(' or ');

/**
 * Apps-mode widget workflow section. call-actor-widget/get-actor-run-widget are not auto-paired
 * with their base tool, so every name is gated on its own presence. Empty when there is nothing
 * actionable to say (e.g. call-actor-widget alone).
 */
function buildWidgetWorkflowSection({
    hasCall,
    hasRunsGet,
    hasCallWidget,
    hasRunsGetWidget,
}: Record<'hasCall' | 'hasRunsGet' | 'hasCallWidget' | 'hasRunsGetWidget', boolean>): string {
    const renderers: string[] = [];
    if (hasCallWidget) renderers.push(HELPER_TOOLS.ACTOR_CALL_WIDGET);
    if (hasRunsGetWidget) renderers.push(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
    const dontCallAgain: string[] = [];
    if (hasRunsGet) dontCallAgain.push(HELPER_TOOLS.ACTOR_RUNS_GET);
    if (hasRunsGetWidget) dontCallAgain.push(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
    if (renderers.length === 0) return '';

    const pollsItself =
        renderers.length > 1
            ? 'Both widgets render live progress and poll themselves'
            : 'It renders live progress and polls itself';
    const dupWarning =
        dontCallAgain.length > 0
            ? `- **After ${asCodeList(renderers)}, never call ${asCodeList(dontCallAgain)} for the same run.** ${pollsItself}; another call is a duplicate.\n`
            : '';
    const pollOkLine =
        hasCall && hasRunsGet
            ? `- Polling \`${HELPER_TOOLS.ACTOR_RUNS_GET}\` after \`${HELPER_TOOLS.ACTOR_CALL}\` is fine: that tool renders no UI.\n`
            : '';
    if (dupWarning === '' && pollOkLine === '') return '';

    return `
## Widget workflow (applies when tool responses include widget metadata)
${dupWarning}${pollOkLine}`;
}

/**
 * Which of an Actor's interfaces fits a task, over the interfaces this session has a tool for. Empty with fewer than
 * two, when there is no choice to make.
 */
function buildInterfaceChoice(hasTool: ToolDescriptionContext['hasTool']): string {
    const interfaces: { how: string; when: string }[] = [];
    if (hasTool(HELPER_TOOLS.ACTOR_CALL)) {
        interfaces.push({
            how: `input (\`${HELPER_TOOLS.ACTOR_CALL}\` starts a run)`,
            when: 'Prefer the input interface, a run, for many items, crawling, or anything that produces a dataset.',
        });
    }
    if (hasTool(HELPER_TOOLS.ACTOR_SERVER_REQUEST)) {
        interfaces.push({
            how: `server (\`${HELPER_TOOLS.ACTOR_SERVER_REQUEST}\` sends one HTTP request)`,
            when: 'Prefer the server interface for a single lookup, one page, or one object.',
        });
    }
    if (hasTool(HELPER_TOOLS.ACTOR_MCP_TOOL_CALL)) {
        const list = hasTool(HELPER_TOOLS.ACTOR_MCP_TOOL_LIST)
            ? `; \`${HELPER_TOOLS.ACTOR_MCP_TOOL_LIST}\` lists them`
            : '';
        interfaces.push({
            how: `MCP tools (\`${HELPER_TOOLS.ACTOR_MCP_TOOL_CALL}\` calls one${list})`,
            when: 'If the Server Actor exposes MCP tools, use those for what they cover.',
        });
    }
    if (interfaces.length < 2) return '';

    return `- An Actor can have several interfaces: ${interfaces.map(({ how }) => how).join(', ')}.
- ${interfaces.map(({ when }) => when).join(' ')}
- A server or MCP call can start a billed run, although it returns no run ID.
`;
}

/**
 * Every cross-tool mention gates on `ctx.hasTool(...)`, so a session missing a tool is never told to call it.
 *
 * Claude Code keeps the first `CLIENT_DESCRIPTION_MAX_LENGTH` characters, and only 2,048 before v2.1.296, so tool
 * choice comes first and reference facts last. What concerns one tool belongs in that tool's description.
 */
export function getServerInstructions(
    mode: SERVER_MODE = SERVER_MODE.DEFAULT,
    { hasTool, clientParam }: ToolDescriptionContext = ALL_TOOLS_PRESENT,
): string {
    const isApps = mode === SERVER_MODE.APPS;
    // Client-facing origin, matching the templates and the read gate.
    const apiBaseUrl = getApifyAPIPublicBaseUrl();

    const hasSearch = hasTool(HELPER_TOOLS.STORE_SEARCH);
    const hasDetails = hasTool(HELPER_TOOLS.ACTOR_GET_DETAILS);
    const hasCall = hasTool(HELPER_TOOLS.ACTOR_CALL);
    const hasRunsGet = hasTool(HELPER_TOOLS.ACTOR_RUNS_GET);
    const hasCallWidget = hasTool(HELPER_TOOLS.ACTOR_CALL_WIDGET);
    const hasRunsGetWidget = hasTool(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);

    const widgetWorkflowSection = isApps
        ? buildWidgetWorkflowSection({ hasCall, hasRunsGet, hasCallWidget, hasRunsGetWidget })
        : '';

    // Only worth saying when the session can discover Store Actors it cannot run.
    const runLimitationLine =
        canRunAnyActor(hasTool) || !(hasSearch || hasDetails)
            ? ''
            : `- This session can run only Actors exposed as dedicated tools, not other Apify Store Actors. To use another Actor, ${getOwnServerRemedy(clientParam)}\n`;

    const apiReadLine = hasTool(HELPER_TOOLS.API_READ)
        ? `- Use \`${HELPER_TOOLS.API_READ}\` for API GETs. If your client can read resources, \`resources/read\` also returns binary records, such as key-value store files, which \`${HELPER_TOOLS.API_READ}\` does not.\n`
        : '';

    const toolChoiceBullets = [
        hasSearch ? `- \`${HELPER_TOOLS.STORE_SEARCH}\` finds Actors by keyword.\n` : '',
        hasDetails
            ? `- \`${HELPER_TOOLS.ACTOR_GET_DETAILS}\` returns one Actor's details, README, and input schema${hasCall ? `, which \`${HELPER_TOOLS.ACTOR_CALL}\` needs` : ''}.\n`
            : '',
        hasCall
            ? `- Prefer dedicated tools when available; \`${HELPER_TOOLS.ACTOR_CALL}\` runs an Actor that has no dedicated tool, and batch work whose results belong in a dataset.\n`
            : '',
        buildInterfaceChoice(hasTool),
    ].join('');

    // search-actors/fetch-actor-details auto-pair with their widget, so require both before
    // comparing them. call-actor/get-actor-run don't auto-pair, so their bullets render from the
    // widget alone, standalone-worded.
    const hasSearchPair = hasSearch && hasTool(HELPER_TOOLS.STORE_SEARCH_WIDGET);
    const hasDetailsPair = hasDetails && hasTool(HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET);
    const widgets: string[] = [];
    const widgetUses: string[] = [];
    if (hasSearchPair) {
        widgets.push(HELPER_TOOLS.STORE_SEARCH_WIDGET);
        widgetUses.push('browse Actors');
    }
    if (hasDetailsPair) {
        widgets.push(HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET);
        widgetUses.push("see an Actor's details");
    }
    if (hasCallWidget) widgets.push(HELPER_TOOLS.ACTOR_CALL_WIDGET);
    if (hasRunsGetWidget) widgets.push(HELPER_TOOLS.ACTOR_RUNS_GET_WIDGET);
    if (hasCallWidget || hasRunsGetWidget) widgetUses.push('see run progress');
    const hasBaseTool =
        hasSearchPair || hasDetailsPair || (hasCallWidget && hasCall) || (hasRunsGetWidget && hasRunsGet);
    const widgetBullet =
        isApps && widgets.length > 0
            ? `- Widget tools (${widgets.map((name) => `\`${name}\``).join(', ')}) show the user an interactive UI, when the client supports widgets. Use one only when the user explicitly asks to ${widgetUses.join(' or ')}${hasBaseTool ? '; a tool without `-widget` in its name shows no UI' : ''}.\n`
            : '';

    const toolChoiceSection =
        toolChoiceBullets || widgetBullet ? `\n## Choosing a tool\n${toolChoiceBullets}${widgetBullet}` : '';

    const hasActorTaskTool = [
        HELPER_TOOLS.ACTOR_TASK_CREATE,
        HELPER_TOOLS.ACTOR_TASK_GET,
        HELPER_TOOLS.ACTOR_TASK_UPDATE,
        HELPER_TOOLS.ACTOR_TASK_CALL,
        HELPER_TOOLS.ACTOR_TASK_PUBLISH,
        HELPER_TOOLS.ACTOR_TASK_UNPUBLISH,
    ].some(hasTool);
    const actorTasksSection = hasActorTaskTool
        ? `
## Actor tasks
- An Actor task is a saved, reusable configuration of an Actor: its input and run options such as the build, memory, and timeout.
`
        : '';

    const hasScheduleTool = [
        HELPER_TOOLS.SCHEDULE_CREATE,
        HELPER_TOOLS.SCHEDULE_GET,
        HELPER_TOOLS.SCHEDULE_UPDATE,
        HELPER_TOOLS.SCHEDULE_DELETE,
    ].some(hasTool);
    const schedulesSection = hasScheduleTool
        ? `
## Schedules
- A schedule runs Actors and/or saved tasks automatically on a cron expression, evaluated in the schedule's time zone (default UTC).
`
        : '';

    // Restricted general resource access is the platform default: only `output` links and other pre-signed URLs open
    // without a token. https://docs.apify.com/account/collaboration/general-resource-access
    return `
Apify is a marketplace of tools for web scraping, data extraction, and web automation, called **Actors**. They extract structured data from social media, e-commerce, search engines, maps, travel sites, and many other sources.

## Actors
- An Actor is a serverless cloud application on the Apify platform: it takes input and produces output.
- Search the Apify Store first; a relevant Actor likely already exists.
${runLimitationLine}- When multiple options exist, prefer Actors with higher usage, ratings, or popularity.
- Before running an Actor, always check its **input schema** for the required parameters. Its **README** explains its capabilities.
- Every Actor run generates a **dataset** and a **key-value store** (even if empty). A run may take time, and its output can be large.
${toolChoiceSection}${widgetWorkflowSection}
## Storage types
- **Dataset:** append-only storage for tabular or list data (e.g., scraped items), read in pages.
- **Key-value store:** storage for unstructured data or files.
- Unnamed storages are deleted after the account's data-retention period; named storages are kept until deleted.
${actorTasksSection}${schedulesSection}
## Apify API resources
- \`resources/read\` returns any Apify API GET endpoint, given its full \`${apiBaseUrl}/v2/...\` URL. The server adds the session's Apify token; without a token the read fails.
- Pass a run's \`output\` links as given; those to its default storages open without a token. A URL built from a storage ID, such as \`${apiBaseUrl}/v2/datasets/{datasetId}/items\`, needs a token outside \`resources/read\` when the storage is restricted.
- A response over ~256 KB is returned as a download URL; \`limit\` and \`offset\` page large lists.
- Key-value store records are at \`/v2/key-value-stores/{storeId}/records/{recordKey}\`; \`resources/templates/list\` lists more URL shapes.
${apiReadLine}${
        hasTool(HELPER_TOOLS.FEEDBACK_SEND)
            ? `
If a tool or Actor fails, or a step is confusing or takes several attempts, you can report it with \`${HELPER_TOOLS.FEEDBACK_SEND}\`.
`
            : ''
    }`;
}
