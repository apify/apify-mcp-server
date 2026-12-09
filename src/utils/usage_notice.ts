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

/** Tool types whose every call uses an Actor run, which counts toward the monthly usage. */
const ACTOR_RUNNING_TOOL_TYPES = new Set<string>([TOOL_TYPE.ACTOR, TOOL_TYPE.ACTOR_MCP, TOOL_TYPE.ACTOR_SERVER]);

/** Internal tools that use an Actor run. */
const ACTOR_RUNNING_INTERNAL_TOOLS = new Set<string>([
    HELPER_TOOLS.ACTOR_CALL,
    HELPER_TOOLS.ACTOR_CALL_WIDGET,
    HELPER_TOOLS.ACTOR_MCP_TOOL_CALL,
    HELPER_TOOLS.ACTOR_SERVER_REQUEST,
    HELPER_TOOLS.ACTOR_TASK_CALL,
]);

/** Tool types whose output schema has a `usageNotice` field. */
const NOTICE_FIELD_TOOL_TYPES = new Set<string>([TOOL_TYPE.ACTOR, TOOL_TYPE.ACTOR_SERVER]);

/** Internal tools whose output schema has a `usageNotice` field. */
const NOTICE_FIELD_INTERNAL_TOOLS = new Set<string>([
    HELPER_TOOLS.ACTOR_CALL,
    HELPER_TOOLS.ACTOR_SERVER_REQUEST,
    HELPER_TOOLS.ACTOR_TASK_CALL,
]);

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
    /** The tool's output schema has a `usageNotice` field. */
    hasUsageNoticeField: boolean;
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
    const hasUsageNoticeField = NOTICE_FIELD_TOOL_TYPES.has(tool.type) || NOTICE_FIELD_INTERNAL_TOOLS.has(tool.name);
    return { ...options, apifyClient, toolName: getToolFullName(tool), signal, hasUsageNoticeField };
}

/**
 * Asks the API for the warning and appends it as the last content item. When the tool's output schema has a
 * `usageNotice` field, the warning goes there too. Any failure returns the result unchanged.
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
            signal: AbortSignal.timeout(USAGE_NOTICE_TIMEOUT_MS),
        });
        const notice = (response.data as { data?: { notice?: unknown } } | undefined)?.data?.notice;
        // A refusal, such as a scoped token's 403, carries no warning either.
        if (response.status !== 200 || typeof notice !== 'string' || !notice) return result;
        const content = (result.content as unknown[] | undefined) ?? [];
        const withNotice: Record<string, unknown> = {
            ...result,
            content: [...content, { type: 'text', text: notice }],
        };
        // Some clients, Claude Code among them, show the model only the structured output when a tool returns one.
        // An Actor-MCP tool's structured output follows the remote server's schema, so it gets the text item only.
        const { structuredContent } = result;
        if (check.hasUsageNoticeField && typeof structuredContent === 'object' && structuredContent !== null) {
            const { nextStep } = structuredContent as { nextStep?: unknown };
            // Agents follow nextStep: without this line, weaker models went on to the dataset and dropped the notice.
            const tellUser = 'Tell the user what usageNotice says in your answer.';
            withNotice.structuredContent = {
                ...structuredContent,
                usageNotice: notice,
                nextStep: typeof nextStep === 'string' ? `${tellUser} ${nextStep}` : tellUser,
            };
        }
        return withNotice;
    } catch (error) {
        log.softFail('Failed to get the usage notice', {
            errMessage: sanitizeMezmoMessage(error instanceof Error ? error.message : String(error)),
        });
        return result;
    }
}
