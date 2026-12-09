import { RESOURCE_ID_OR_NAME_MAX_LENGTH } from '../const.js';
import type { ActorInterfaceName, CallDiagnostics, ToolBase, ToolEntry, ToolInputSchema } from '../types.js';
import { TOOL_TYPE } from '../types.js';
import { fixActorNameInput } from './actor_name_normalization.js';
import { fixZodSchemaRequired } from './ajv.js';
import { isValidResourceId } from './apify_resource_id.js';

/**
 * Returns the canonical full name for a tool.
 * For actor tools this is actorFullName (e.g. "apify/rag-web-browser"),
 * for all others it's the tool name.
 */
export function getToolFullName(tool: ToolEntry): string {
    switch (tool.type) {
        case TOOL_TYPE.ACTOR:
        case TOOL_TYPE.ACTOR_SERVER:
            return tool.actorFullName;
        case TOOL_TYPE.INTERNAL:
        case TOOL_TYPE.ACTOR_MCP:
            return tool.name;
        default:
            return (tool satisfies never as ToolEntry).name;
    }
}

/**
 * Extract stable Actor ID for telemetry.
 * Available for Actor, Actor-MCP and Actor-server tools; undefined for internal tools.
 */
export function extractActorId(tool: ToolEntry): string | undefined {
    if (tool.type === TOOL_TYPE.INTERNAL) return undefined;
    return tool.actorId;
}

/**
 * Build actor identification fields for failure telemetry.
 */
export function buildActorFields(
    actorName?: string,
    actorId?: string,
): Pick<CallDiagnostics, 'actor_name' | 'actor_id'> {
    return {
        ...(actorName ? { actor_name: actorName } : {}),
        ...(actorId ? { actor_id: actorId } : {}),
    };
}

/**
 * Extract actor name for telemetry from the tool entry or the tool's `actorId` arg.
 * For actor tools, read from the tool entry. For internal tools, parse from the `actorId` arg, so every tool that
 * takes one, such as `get-actor-run-list`, reports an Actor name.
 * Returns undefined when the arg is missing/invalid. A value that is not shaped like an Actor ID or name can be a
 * pasted secret, so it is not returned. The check is on shape only: a bare secret made of the same characters passes.
 */
export function extractActorName(tool: ToolEntry, args?: Record<string, unknown>): string | undefined {
    if (tool.type !== TOOL_TYPE.INTERNAL) return tool.actorFullName;

    // A legacy "username/name:toolName" value is logged by its Actor name. The args are read before validation,
    // so a value longer than the argument limit is skipped.
    const actorArg = args?.actorId;
    if (typeof actorArg !== 'string' || actorArg.length > RESOURCE_ID_OR_NAME_MAX_LENGTH) return undefined;
    const actorName = fixActorNameInput(actorArg);
    return isValidResourceId(actorName) ? actorName : undefined;
}

/**
 * The Actor interface a tool call goes through, for telemetry: an Actor tool's own, or the one an internal tool
 * declares, where `call-actor`'s `actor:toolName` form reaches the MCP server. `undefined` for a tool that calls
 * no Actor.
 */
export function extractActorInterface(tool: ToolEntry, args?: Record<string, unknown>): ActorInterfaceName | undefined {
    if (tool.type === TOOL_TYPE.ACTOR) return 'input';
    if (tool.type === TOOL_TYPE.ACTOR_MCP) return 'mcp';
    if (tool.type === TOOL_TYPE.ACTOR_SERVER) return 'server';
    if (tool.actorInterface !== 'input') return tool.actorInterface;
    return typeof args?.actorId === 'string' && args.actorId.includes(':') ? 'mcp' : 'input';
}

type ToolPublicFieldOptions = {
    /**
     * Names served in the same tools/list response. When set, tools with a `buildDescription`
     * render their description against it, so cross-tool references to absent tools are omitted.
     * When unset, `description` (the all-tools-present render) is returned as-is.
     */
    presentTools?: ReadonlySet<string>;
    clientParam?: string;
};

/**
 * Zod 4's z.toJSONSchema() lists properties with `.default()` in `required`.
 * Clients treat that as mandatory arguments; strip them before tools/list.
 */
function fixZodInputSchemaRequired(inputSchema: ToolBase['inputSchema']): ToolBase['inputSchema'] {
    if (!inputSchema || typeof inputSchema !== 'object') return inputSchema;
    return fixZodSchemaRequired({ ...inputSchema } as Record<string, unknown>) as ToolInputSchema;
}

/**
 * Schema field descriptions ship as written. Put references to other tools in `buildDescription`,
 * where `hasTool` can gate them on what the session receives.
 */
export function getToolPublicFieldOnly(tool: ToolBase, options: ToolPublicFieldOptions = {}) {
    const { presentTools, clientParam } = options;
    const description =
        tool.buildDescription && presentTools
            ? tool.buildDescription({ hasTool: (name) => presentTools.has(name), clientParam })
            : tool.description;

    return {
        name: tool.name,
        title: tool.title,
        description,
        inputSchema: fixZodInputSchemaRequired(tool.inputSchema),
        outputSchema: tool.outputSchema,
        annotations: tool.annotations,
        icons: tool.icons,
        execution: tool.execution,
        _meta: tool._meta,
    };
}
