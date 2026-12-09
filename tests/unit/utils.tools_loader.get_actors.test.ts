import { ApifyClient } from 'apify-client';
import { describe, expect, it, vi } from 'vitest';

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

/** A run Actor (no Standby). */
function runActorDefinition(actorFullName: string): ActorDefinitionWithInfo {
    const [username, name] = actorFullName.split('/');
    const id = `${username}-${name}-id`;
    return {
        definition: {
            id,
            actorFullName,
            input: { type: 'object', properties: {} },
            hasWebServerSchema: false,
        },
        info: { id, username, name },
    } as unknown as ActorDefinitionWithInfo;
}

describe('two Actors in one load that map to one tool name', () => {
    it('keeps the tool of the Actor listed first', async () => {
        // A dot in a username becomes `-dot-`, so both Actors get the tool name `my-dot-org--my-actor`.
        const first = 'my.org/my-actor';
        const second = 'my-dot-org/my-actor';
        vi.mocked(getActorDefinitionCached).mockImplementation(async (actorName) => runActorDefinition(actorName));

        const tools = await getActors({ actors: [first, second] }, new ApifyClient({ token: 'test-token' }));

        expect(tools).toEqual([expect.objectContaining({ name: actorNameToToolName(first), actorFullName: first })]);
    });
});

describe('one Actor listed twice in one load', () => {
    it('keeps the copy listed first', async () => {
        // The definition cache keys a name and an ID apart, so the two copies can hold different schemas.
        const { definition, info } = runActorDefinition('my-org/my-actor');
        const withField = (field: string) =>
            ({
                definition: {
                    ...definition,
                    input: { type: 'object', properties: { [field]: { type: 'string', description: '' } } },
                },
                info,
            }) as unknown as ActorDefinitionWithInfo;
        vi.mocked(getActorDefinitionCached)
            .mockResolvedValueOnce(withField('currentField'))
            .mockResolvedValueOnce(withField('olderField'));

        const tools = await getActors(
            { actors: ['my-org/my-actor', 'aB3dE5fG7hJ9kL1mN'] },
            new ApifyClient({ token: 'test-token' }),
        );

        expect(tools).toHaveLength(1);
        expect(tools[0].inputSchema.properties).toHaveProperty('currentField');
    });
});
