import { ApifyApiError } from 'apify-client';
import { describe, expect, it } from 'vitest';

import type { ApifyClient } from '../../src/apify_client.js';
import { createSchedule } from '../../src/tools/schedules/create_schedule.js';
import type { HelperTool } from '../../src/types.js';
import { mockActor, mockDefaultBuild } from './helpers/actor_build_client.js';
import { mockSchedule, mockScheduleApiClient, type RecordedCall } from './helpers/schedule_client.js';
import { expectSoftFailInvalidInput, mockApifyClient, stubToolCallContext, textOf } from './helpers/tool_context.js';

/** Fakes the Apify API as one account sees it. `actorIds` maps the name in a request to the ID of the account's Actor. */
function mockAccount(actorIds: Record<string, string>) {
    const { apifyClient, calls } = mockScheduleApiClient(mockSchedule());
    // Public and built, because the server caches only such Actors across accounts.
    const actor = (actorName: string) => ({
        get: async () => actorIds[actorName] && mockActor({ id: actorIds[actorName], isPublic: true }),
        defaultBuild: async () => ({ get: async () => mockDefaultBuild() }),
    });
    return { apifyClient: mockApifyClient({ ...apifyClient, actor }), calls };
}

async function createScheduleForActor(actorName: string, apifyClient: ApifyClient) {
    const toolArguments = { cronExpression: '0 9 * * *', actions: [{ actorId: actorName }] };
    return await (createSchedule as HelperTool).call(stubToolCallContext(toolArguments, apifyClient));
}

function getScheduledActorIds(calls: RecordedCall[]): string[] {
    return calls
        .filter(({ fn }) => fn === 'create')
        .flatMap(({ payload }) => (payload as { actions: { actorId: string }[] }).actions)
        .map(({ actorId }) => actorId);
}

describe('Actor that a new schedule runs', () => {
    it("is the caller's own when two accounts use the same name", async () => {
        const firstAccount = mockAccount({ '~price-tracker': 'first-account-actor-id' });
        const secondAccount = mockAccount({ '~price-tracker': 'second-account-actor-id' });

        await createScheduleForActor('price-tracker', firstAccount.apifyClient);
        await createScheduleForActor('price-tracker', secondAccount.apifyClient);

        expect(getScheduledActorIds(firstAccount.calls)).toEqual(['first-account-actor-id']);
        expect(getScheduledActorIds(secondAccount.calls)).toEqual(['second-account-actor-id']);
    });

    it('is not found when only another account uses the name', async () => {
        const otherAccount = mockAccount({ '~price-tracker': 'other-account-actor-id' });
        const callerAccount = mockAccount({});
        await createScheduleForActor('price-tracker', otherAccount.apifyClient);

        const result = await createScheduleForActor('price-tracker', callerAccount.apifyClient);

        expectSoftFailInvalidInput(result);
        expect(textOf(result.content![0])).toContain('price-tracker');
        expect(getScheduledActorIds(callerAccount.calls)).toEqual([]);
    });

    // A name of 17 letters and digits is also a valid Actor ID.
    it('is found by a name that looks like an ID', async () => {
        const { apifyClient, calls } = mockAccount({ '~pricetrackerdaily': 'daily-tracker-actor-id' });

        await createScheduleForActor('pricetrackerdaily', apifyClient);

        expect(getScheduledActorIds(calls)).toEqual(['daily-tracker-actor-id']);
    });

    // The API accepts a schedule for an Actor that was never built, but refuses to return its default build.
    it('does not need a build', async () => {
        const { apifyClient, calls } = mockScheduleApiClient(mockSchedule());
        const actorWithoutBuild = {
            get: async () => mockActor({ id: 'new-actor-id' }),
            defaultBuild: async () => {
                throw new ApifyApiError({ status: 403, data: { error: { type: 'unknown-build-tag' } } } as never, 1);
            },
        };
        const accountClient = mockApifyClient({ ...apifyClient, actor: () => actorWithoutBuild });

        await createScheduleForActor('new-scraper', accountClient);

        expect(getScheduledActorIds(calls)).toEqual(['new-actor-id']);
    });
});
