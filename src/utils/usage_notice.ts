import log from '@apify/log';

import { type ApifyClient, getApifyAPIBaseUrl, sendApifyApiRequest } from '../apify_client.js';
import { HELPER_TOOLS } from '../const.js';
import type { McpClientContext } from '../mcp/client_context.js';
import { TOOL_TYPE, type ToolEntry } from '../types.js';
import { sanitizeMezmoMessage } from './logging.js';
import { getToolFullName } from './tools.js';

/**
 * Warns the agent when the account nears its monthly usage limit, so it tells the user while they can still upgrade
 * or raise the limit. The Apify API decides whether to warn and returns the text.
 */

/** API endpoint that returns the warning, or null. A returned warning is used up, so it's asked after the tool call. */
const USAGE_NOTICE_PATH = '/unstable/users/me/usage-notice';

/** Tool types that run an Actor; the notice is asked after each of their results, errors included. */
const ACTOR_RUNNING_TOOL_TYPES = new Set<string>([TOOL_TYPE.ACTOR, TOOL_TYPE.ACTOR_MCP, TOOL_TYPE.ACTOR_SERVER]);

/** Internal tools that run an Actor. */
const ACTOR_RUNNING_INTERNAL_TOOLS = new Set<string>([
    HELPER_TOOLS.ACTOR_CALL,
    HELPER_TOOLS.ACTOR_CALL_WIDGET,
    HELPER_TOOLS.ACTOR_MCP_TOOL_CALL,
    HELPER_TOOLS.ACTOR_SERVER_REQUEST,
    HELPER_TOOLS.ACTOR_TASK_CALL,
]);

/**
 * Goes before `nextStep`, which agents follow: without it, weaker models dropped the notice, and without its second
 * half they left out what the user can do about it. Not "the link": a notice for an organization member has none.
 */
const TELL_USER_NEXT_STEP =
    'Tell the user what usageNotice says in your answer, including what they can do about it, with any URL it contains.';

/** How long a finished tool call waits for the warning; after that it returns without one. */
const USAGE_NOTICE_TIMEOUT_MS = 2_000;

export type UsageNoticeOptions = {
    mcpClientName: string;
};

/** What {@link appendUsageNotice} needs to ask for the warning after a tool call that runs an Actor. */
export type UsageCheck = UsageNoticeOptions & {
    apifyClient: ApifyClient;
    toolName: string;
    signal: AbortSignal;
    /** Properties of the tool's output schema; undefined when it serves none, as Actor-MCP tools. */
    outputProperties: Record<string, unknown> | undefined;
};

/**
 * The usage notice options for one request. Undefined when telemetry is off: the API sends an analytics event for
 * every warning it returns.
 */
export function getUsageNoticeOptions(
    host: { telemetryEnabled: boolean },
    clientContext: McpClientContext | undefined,
): UsageNoticeOptions | undefined {
    if (!host.telemetryEnabled) return undefined;
    return { mcpClientName: clientContext?.clientInfo?.name ?? '' };
}

/**
 * The usage check for a tool call that uses an Actor run (the tool lists above). Null when there are no options
 * (telemetry off), no token, or the tool runs no Actor.
 */
export function prepareUsageCheck(params: {
    options: UsageNoticeOptions | undefined;
    tool: ToolEntry;
    apifyToken: string | undefined;
    apifyClient: ApifyClient;
    signal: AbortSignal;
}): UsageCheck | null {
    const { options, tool, apifyToken, apifyClient, signal } = params;
    if (!options || !apifyToken) return null;
    if (!ACTOR_RUNNING_TOOL_TYPES.has(tool.type) && !ACTOR_RUNNING_INTERNAL_TOOLS.has(tool.name)) return null;
    const outputProperties = tool.outputSchema?.properties;
    return { ...options, apifyClient, toolName: getToolFullName(tool), signal, outputProperties };
}

/**
 * Asks the API for the warning and appends it as the last content item. Structured output gets it as `usageNotice`,
 * with {@link TELL_USER_NEXT_STEP} before `nextStep` when the schema has one. Any failure returns the result unchanged.
 */
export async function appendUsageNotice(
    result: Record<string, unknown>,
    check: UsageCheck | null,
): Promise<Record<string, unknown>> {
    // A cancelled call's result reaches no one, so it must not use up the warning.
    if (!check || check.signal.aborted) return result;

    try {
        const response = await sendApifyApiRequest(check.apifyClient, {
            url: `${getApifyAPIBaseUrl()}${USAGE_NOTICE_PATH}`,
            method: 'POST',
            data: { toolName: check.toolName, mcpClientName: check.mcpClientName },
            signal: AbortSignal.any([check.signal, AbortSignal.timeout(USAGE_NOTICE_TIMEOUT_MS)]),
        });
        // An error answer, such as a scoped token's 403 or the 404 before the endpoint is deployed, has no notice.
        const notice = (response.data as { data?: { notice?: unknown } } | undefined)?.data?.notice;
        if (typeof notice !== 'string' || !notice) return result;
        const content = (result.content as unknown[] | undefined) ?? [];
        const withNotice: Record<string, unknown> = {
            ...result,
            content: [...content, { type: 'text', text: notice }],
        };
        // Some clients, Claude Code among them, show the model only the structured output when a tool returns one.
        const { structuredContent } = result;
        const props = check.outputProperties;
        if (typeof structuredContent === 'object' && structuredContent !== null && (!props || 'usageNotice' in props)) {
            const withField: Record<string, unknown> = { ...structuredContent, usageNotice: notice };
            if (props && 'nextStep' in props) {
                const { nextStep } = structuredContent as { nextStep?: unknown };
                withField.nextStep =
                    typeof nextStep === 'string' ? `${TELL_USER_NEXT_STEP} ${nextStep}` : TELL_USER_NEXT_STEP;
            }
            withNotice.structuredContent = withField;
        }
        return withNotice;
    } catch (error) {
        if (check.signal.aborted) return result;
        log.softFail('Failed to get the usage notice', {
            errMessage: sanitizeMezmoMessage(error instanceof Error ? error.message : String(error)),
        });
        return result;
    }
}
