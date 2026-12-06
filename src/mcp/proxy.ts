import { createHash } from 'node:crypto';

import type { Client } from '@modelcontextprotocol/sdk/client/index.js';

import log from '@apify/log';

import { compileUntrustedSchema } from '../tools/actor_input_schema.js';
import { parseActorFullName } from '../tools/actor_tool_naming.js';
import type { ActorMcpTool, ToolEntry } from '../types.js';
import { TOOL_TYPE } from '../types.js';
import { sanitizeMezmoMessage } from '../utils/logging.js';
import {
    MAX_TOOL_NAME_LENGTH,
    MAX_TOOL_NAME_USERNAME_LENGTH,
    SERVER_ID_LENGTH,
    TOOL_NAME_HASH_LENGTH,
} from './const.js';

/**
 * Generates a unique server ID by hashing the URL.
 *
 * URL is used instead of Actor ID because one Actor may expose multiple servers - legacy SSE / streamable HTTP.
 */
export function getMCPServerID(url: string): string {
    const serverHashDigest = createHash('sha256').update(url).digest('hex');

    return serverHashDigest.slice(0, SERVER_ID_LENGTH);
}

/** Formats a proxied tool name; `shouldCapUsername` keeps sibling prefixes equal. */
export function getProxyMCPServerToolName(actorFullName: string, toolName: string, shouldCapUsername = false): string {
    const { escapedUsername, actorName } = parseActorFullName(actorFullName);
    const actorAndToolName = `${actorName}--${toolName}`;
    const fullName = escapedUsername === null ? actorAndToolName : `${escapedUsername}--${actorAndToolName}`;

    if (!shouldCapUsername && fullName.length <= MAX_TOOL_NAME_LENGTH) {
        return fullName;
    }

    // Avoid merging a trailing dash with the '--' separator.
    const cappedName =
        escapedUsername === null
            ? fullName
            : `${escapedUsername.slice(0, MAX_TOOL_NAME_USERNAME_LENGTH).replace(/-+$/, '')}--${actorAndToolName}`;

    // Both truncations are lossy, so every capped name carries the hash of the uncapped one —
    // otherwise two usernames sharing the first MAX_TOOL_NAME_USERNAME_LENGTH characters collide.
    const hash = createHash('sha256').update(fullName).digest('hex').slice(0, TOOL_NAME_HASH_LENGTH);

    return `${cappedName.slice(0, MAX_TOOL_NAME_LENGTH - TOOL_NAME_HASH_LENGTH - 1)}-${hash}`;
}

export async function getMCPServerTools(
    actorID: string,
    client: Client,
    serverUrl: string,
    actorFullName: string,
): Promise<ToolEntry[]> {
    const listStartedAt = performance.now();
    const { tools } = await client.listTools();
    const buildStartedAt = performance.now();
    const { escapedUsername, actorName } = parseActorFullName(actorFullName);
    // Keep sibling prefixes equal; see apify/apify-mcp-server#1277.
    const shouldCapUsername =
        escapedUsername !== null &&
        tools.some(({ name }) => `${escapedUsername}--${actorName}--${name}`.length > MAX_TOOL_NAME_LENGTH);

    let slowestToolName: string | undefined;
    let slowestToolBuildMillis = 0;
    const toolEntries = tools.map((tool): ActorMcpTool => {
        const toolStartedAt = performance.now();
        // AJV here is draft-07 only. A declared `$schema` makes compile throw
        // and drops every tool from this Actor. Copy first so the client object stays intact.
        const inputSchema = { ...tool.inputSchema };
        if ('$schema' in inputSchema) {
            delete (inputSchema as { $schema?: string }).$schema;
        }
        const compiled = compileUntrustedSchema(inputSchema, { actorName: actorFullName, toolName: tool.name });
        const name = getProxyMCPServerToolName(actorFullName, tool.name, shouldCapUsername);
        const toolBuildMillis = performance.now() - toolStartedAt;
        if (slowestToolName === undefined || toolBuildMillis > slowestToolBuildMillis) {
            slowestToolName = name;
            slowestToolBuildMillis = toolBuildMillis;
        }
        return {
            type: TOOL_TYPE.ACTOR_MCP,
            actorId: actorID,
            actorFullName,
            serverUrl,
            originToolName: tool.name,
            name,
            description: tool.description || '',
            inputSchema: compiled.schema,
            ajvValidate: compiled.validate,
            annotations: tool.annotations,
        };
    });

    // Actor and tool names can hold the word "error", which makes Mezmo raise the line to error level.
    log.info('Loaded tools from MCP server', {
        actorFullName: sanitizeMezmoMessage(actorFullName),
        actorId: actorID,
        toolCount: tools.length,
        // Includes any synchronous work that held the event loop while the list was on its way.
        listToolsMillis: Math.round(buildStartedAt - listStartedAt),
        // Schema compilation is synchronous, so this is time the event loop was blocked.
        buildToolsMillis: Math.round(performance.now() - buildStartedAt),
        // The served name, which is capped in length.
        slowestToolName: slowestToolName && sanitizeMezmoMessage(slowestToolName),
        slowestToolBuildMillis: Math.round(slowestToolBuildMillis),
    });
    return toolEntries;
}
