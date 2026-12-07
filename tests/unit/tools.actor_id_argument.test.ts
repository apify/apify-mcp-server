import { describe, expect, it } from 'vitest';

import type { PreparedCall } from '../../src/mcp/tool_call_engine.js';
import { prepareToolCall } from '../../src/mcp/tool_call_engine.js';
import { callActor } from '../../src/tools/actors/call_actor.js';
import { callActorMcpTool } from '../../src/tools/actors/call_actor_mcp_tool.js';
import { deleteActor } from '../../src/tools/actors/delete_actor.js';
import { fetchActorDetails } from '../../src/tools/actors/fetch_actor_details.js';
import { fetchActorMcpToolList } from '../../src/tools/actors/fetch_actor_mcp_tool_list.js';
import { sendServerActorRequest } from '../../src/tools/actors/send_server_actor_request.js';
import { buildActor } from '../../src/tools/builds/build_actor.js';
import { createActorVersion } from '../../src/tools/versions/create_actor_version.js';
import { deleteActorVersion } from '../../src/tools/versions/delete_actor_version.js';
import { getActorVersion } from '../../src/tools/versions/get_actor_version.js';
import { updateActorVersion } from '../../src/tools/versions/update_actor_version.js';
import { callActorWidget } from '../../src/tools/widgets/call_actor_widget.js';
import { fetchActorDetailsWidget } from '../../src/tools/widgets/fetch_actor_details_widget.js';
import type { ToolEntry } from '../../src/types.js';

/** Every tool whose `actorId` argument was named `actor`, with the other arguments a valid call needs. */
const RENAMED_TOOLS: { tool: ToolEntry; otherArgs: Record<string, unknown> }[] = [
    { tool: callActor, otherArgs: { input: {} } },
    { tool: callActorWidget, otherArgs: { input: {} } },
    { tool: fetchActorDetails, otherArgs: {} },
    { tool: fetchActorDetailsWidget, otherArgs: {} },
    { tool: deleteActor, otherArgs: {} },
    { tool: sendServerActorRequest, otherArgs: { method: 'GET', path: '/' } },
    { tool: buildActor, otherArgs: {} },
    { tool: callActorMcpTool, otherArgs: { tool: 'search' } },
    { tool: fetchActorMcpToolList, otherArgs: {} },
    { tool: getActorVersion, otherArgs: { versionNumber: '0.1' } },
    { tool: createActorVersion, otherArgs: { versionNumber: '0.2' } },
    {
        tool: updateActorVersion,
        otherArgs: { versionNumber: '0.1', operations: [{ type: 'write', path: 'src/main.js', content: '' }] },
    },
    { tool: deleteActorVersion, otherArgs: { versionNumber: '0.1' } },
];

describe('the Actor argument is advertised as actorId and still accepted as actor', () => {
    it.each(RENAMED_TOOLS)('$tool.name lists actorId and not actor in its input schema', ({ tool }) => {
        expect(tool.inputSchema.properties).toHaveProperty('actorId');
        expect(tool.inputSchema.properties).not.toHaveProperty('actor');
    });

    it.each(RENAMED_TOOLS)('$tool.name receives a call that sends actor as actorId', async ({ tool, otherArgs }) => {
        const result = await prepareToolCall({
            tools: new Map([[tool.name, tool]]),
            apifyToken: 'fake-token',
            name: tool.name,
            args: { ...otherArgs, actor: 'apify/web-fetch' },
            meta: undefined,
            isTaskRequest: false,
            mcpSessionId: 's1',
            telemetryData: null,
            clientContext: undefined,
        });

        expect((result as PreparedCall).toolArgs).toMatchObject({ actorId: 'apify/web-fetch' });
        expect((result as PreparedCall).toolArgs).not.toHaveProperty('actor');
    });
});
