import { afterEach, describe, expect, it, vi } from 'vitest';

import { actorExecutor } from '../../src/tools/actors/actor_executor.js';
import { callActor } from '../../src/tools/actors/call_actor.js';
import type { ActorExecutionParams } from '../../src/types.js';
import { getRequestHandler, makeActorTool, withServer } from './helpers/mcp_server.js';

describe('memory-limit hint on a direct Actor tool response', () => {
    afterEach(() => vi.restoreAllMocks());

    it('gives the executor the session tools, so the hint can name call-actor', async () => {
        await withServer(async (server) => {
            let loadedToolNames: ActorExecutionParams['loadedToolNames'];
            vi.spyOn(actorExecutor, 'executeActorTool').mockImplementation(async (params) => {
                loadedToolNames = params.loadedToolNames;
                return { content: [{ type: 'text', text: 'ok' }] };
            });
            server.upsertTools([
                makeActorTool({
                    name: 'apify--website-content-crawler',
                    actorFullName: 'apify/website-content-crawler',
                }),
                callActor,
            ]);

            await getRequestHandler(server, 'tools/call')(
                {
                    method: 'tools/call',
                    params: {
                        name: 'apify--website-content-crawler',
                        arguments: {},
                        _meta: { mcpSessionId: 'sess-1' },
                    },
                },
                { signal: { aborted: false }, sendNotification: vi.fn() },
            );

            expect(loadedToolNames).toEqual([...server.tools.keys()]);
            expect(loadedToolNames).toContain(callActor.name);
        });
    });
});
