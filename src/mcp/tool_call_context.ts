import type { REQUEST_ORIGIN } from '../apify_client.js';
import { ApifyClient } from '../apify_client.js';
import { maskLoggedValues } from '../resources/api_resources.js';
import type { ApifyToken, ToolEntry } from '../types.js';
import { TOOL_TYPE } from '../types.js';
import { REDACTION_PLACEHOLDER } from '../utils/access_key_token_mask.js';
import { isValidResourceId } from '../utils/apify_resource_id.js';

export type PrepareToolCallContextResult = {
    /** A copy of the tool args, safe for AJV validation (which mutates it) and Actor input. */
    toolArgs: Record<string, unknown>;
    /** Tool args with sensitive fields redacted (e.g. `[REDACTED]`) — safe for logging. */
    toolArgsRedacted: unknown;
    apifyClient: ApifyClient;
};

/** Replaces a logged `actor` that is not shaped like an Actor ID or name: it can be a pasted secret. */
function redactLoggedActorName(loggedArgs: Record<string, unknown>): Record<string, unknown> {
    const { actor } = loggedArgs;
    if (typeof actor !== 'string' || isValidResourceId(actor.trim())) return loggedArgs;
    return { ...loggedArgs, actor: REDACTION_PLACEHOLDER };
}

function snakeToCamel(key: string): string {
    return key.replace(/_([a-z])/g, (_, char: string) => char.toUpperCase());
}

function normalizeInternalToolArgs(tool: ToolEntry, args: Record<string, unknown>): Record<string, unknown> {
    if (tool.type !== TOOL_TYPE.INTERNAL || !tool.inputSchema?.properties) {
        return { ...args };
    }
    const schemaProps = tool.inputSchema.properties;
    const normalized: Record<string, unknown> = { ...args };
    for (const [key, value] of Object.entries(args)) {
        if (!key.includes('_') || key in schemaProps) continue;
        const camelKey = snakeToCamel(key);
        if (camelKey in schemaProps && !(camelKey in normalized)) {
            normalized[camelKey] = value;
            delete normalized[key];
        }
    }
    return normalized;
}

/** Runs before validation: AJV's in-place `removeAdditional` must not change the copy that is logged. */
export function prepareToolCallContext(input: {
    tool: ToolEntry;
    args: Record<string, unknown>;
    apifyToken: ApifyToken;
    /** Request origin to attribute started runs to (from getRequestOriginForClient). Defaults to MCP. */
    requestOrigin?: REQUEST_ORIGIN;
}): PrepareToolCallContextResult {
    const { tool, args, apifyToken, requestOrigin } = input;
    // A direct Actor tool's arguments are the Actor input, and a proxied MCP tool's are the remote tool's: either can
    // hold credentials, so only their key names are logged.
    const toolArgsRedacted =
        tool.type === TOOL_TYPE.ACTOR || tool.type === TOOL_TYPE.ACTOR_MCP
            ? maskLoggedValues(args, Object.keys(args))
            : redactLoggedActorName(tool.redactArgs?.(args) ?? args);

    return {
        toolArgs: normalizeInternalToolArgs(tool, args),
        toolArgsRedacted,
        apifyClient: new ApifyClient({ token: apifyToken, requestOrigin }),
    };
}
