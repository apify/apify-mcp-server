import { ApifyClient } from 'apify-client';
import { describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import { actorNameToToolName } from '../../src/tools/actor_tool_naming.js';
import type { ActorDefinitionWithInfo } from '../../src/types.js';
import type * as ActorModule from '../../src/utils/actor.js';
import { getActorDefinitionCached } from '../../src/utils/actor.js';
import { getActors } from '../../src/utils/tools_loader.js';

// The definition fetch is the only call to the Apify API; the rest of the load runs for real.
vi.mock('../../src/utils/actor.js', async (importOriginal) => {
    const actual = await importOriginal<typeof ActorModule>();
    return { ...actual, getActorDefinitionCached: vi.fn() };
});

/** A run Actor (no Standby) with one input field. */
function runActorDefinition(actorFullName: string): ActorDefinitionWithInfo {
    const [username, name] = actorFullName.split('/');
    const id = `${username}-${name}-id`;
    return {
        definition: {
            id,
            actorFullName,
            description: `Scraper by ${username}`,
            input: { type: 'object', properties: { url: { type: 'string', title: 'URL', description: 'URL' } } },
            hasWebServerSchema: false,
        },
        info: { id, username, name },
    } as unknown as ActorDefinitionWithInfo;
}

describe('two Actors in one load that map to one tool name', () => {
    it('keeps the tool of the Actor listed first and logs the skipped Actor', async () => {
        // A dot in a username becomes `-dot-`, so both Actors get the tool name `my-dot-org--my-actor`.
        const first = 'my.org/my-actor';
        const second = 'my-dot-org/my-actor';
        vi.mocked(getActorDefinitionCached).mockImplementation(async (actorName) => runActorDefinition(actorName));
        const warning = vi.spyOn(log, 'warning').mockImplementation(() => log);

        const tools = await getActors({ actors: [first, second] }, new ApifyClient({ token: 'test-token' }));

        expect(tools).toEqual([expect.objectContaining({ name: actorNameToToolName(first), actorFullName: first })]);
        // The log is the only place the skip shows: the client is not told.
        expect(warning).toHaveBeenCalledWith(
            expect.any(String),
            expect.objectContaining({ toolName: actorNameToToolName(first), actorFullName: second }),
        );
        warning.mockRestore();
    });
});
