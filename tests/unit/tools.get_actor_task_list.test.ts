import { describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { actorTaskListOutputSchema } from '../../src/tools/structured_output_schemas.js';
import { getActorTaskList } from '../../src/tools/tasks/get_actor_task_list.js';
import type { HelperTool } from '../../src/types.js';
import { ALL_TOOLS_PRESENT } from '../../src/types.js';
import {
    expectSchemaConformingStructuredContent,
    mockApifyClient,
    only,
    stubToolCallContext,
    type TextToolResult,
} from './helpers/tool_context.js';

/** An item of `GET /v2/actor-tasks`, with fields the tool must not pass through (`userId`, `stats`). */
function mockTaskListItem(overrides: Record<string, unknown> = {}) {
    return {
        id: 'task-1',
        userId: 'user-secret',
        actId: 'actor-id-1',
        actName: 'normal-mode-test-actor',
        actUsername: 'apify',
        name: 'eval-sum-nightly',
        title: 'Nightly sum',
        username: 'alice',
        createdAt: new Date('2026-09-15T14:06:06.747Z'),
        modifiedAt: new Date('2026-09-16T07:32:23.425Z'),
        stats: { totalRuns: 3, lastRunStartedAt: null },
        isPublic: true,
        ...overrides,
    };
}

function mockPage(overrides: Record<string, unknown> = {}) {
    return { total: 1, count: 1, offset: 0, limit: 10, desc: false, items: [mockTaskListItem()], ...overrides };
}

/** Calls the tool against a client whose `tasks().list()` resolves to `page`. */
async function callTool(page: unknown, args: Record<string, unknown> = {}) {
    const list = vi.fn().mockResolvedValue(page);
    const apifyClient = mockApifyClient({ tasks: () => ({ list }) });
    const result = (await (getActorTaskList as HelperTool).call(
        stubToolCallContext(args, apifyClient),
    )) as TextToolResult;
    return { list, result };
}

describe('get-actor-task-list', () => {
    it('lists the tasks with the default paging', async () => {
        const { list } = await callTool(mockPage());

        expect(list).toHaveBeenCalledWith({ offset: 0, limit: 10, desc: false });
    });

    it('forwards offset, limit and desc', async () => {
        const { list } = await callTool(mockPage({ offset: 5, limit: 20, desc: true, items: [] }), {
            offset: 5,
            limit: 20,
            desc: true,
        });

        expect(list).toHaveBeenCalledWith({ offset: 5, limit: 20, desc: true });
    });

    it('returns only the allowlisted task fields, with the Actor full name and ISO dates', async () => {
        const { result } = await callTool(mockPage());

        const summary = 'Your account has 1 task; showing 1 from offset 0.';
        const nextStep = 'No more pages.';
        expect(result.structuredContent).toEqual({
            total: 1,
            count: 1,
            offset: 0,
            limit: 10,
            desc: false,
            items: [
                {
                    taskId: 'task-1',
                    name: 'eval-sum-nightly',
                    title: 'Nightly sum',
                    actorId: 'actor-id-1',
                    actorName: 'apify/normal-mode-test-actor',
                    createdAt: '2026-09-15T14:06:06.747Z',
                    modifiedAt: '2026-09-16T07:32:23.425Z',
                    isPublished: true,
                },
            ],
            summary,
            nextStep,
        });
        expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
        expect(result.content[1].text).toBe(`${summary}\n${nextStep}`);
        expectSchemaConformingStructuredContent(result, actorTaskListOutputSchema);
    });

    // The API returns `actName: null` when the task's Actor was deleted.
    it('returns nulls for a task without a title and for an Actor that no longer exists', async () => {
        const item = mockTaskListItem({ title: undefined, actName: null, actUsername: null, isPublic: false });

        const { result } = await callTool(mockPage({ items: [item] }));

        expect(result.structuredContent).toMatchObject({
            items: [{ title: null, actorName: null, isPublished: false }],
        });
        expectSchemaConformingStructuredContent(result, actorTaskListOutputSchema);
    });

    it('points at the next page while more tasks remain', async () => {
        const items = [mockTaskListItem(), mockTaskListItem({ id: 'task-2', name: 'other' })];

        const { result } = await callTool(mockPage({ total: 25, count: 2, items }));

        expect(result.content[1].text).toBe(
            'Your account has 25 tasks; showing 2 from offset 0.\n' +
                'Call this tool again with offset=2 to fetch the next page.',
        );
    });

    it('returns an empty page for an account without tasks', async () => {
        const { result } = await callTool(mockPage({ total: 0, count: 0, items: [] }));

        expect(result.structuredContent).toMatchObject({ total: 0, count: 0, items: [] });
        expect(result.content[1].text).toBe('Your account has 0 tasks; showing 0 from offset 0.\nNo more pages.');
        expectSchemaConformingStructuredContent(result, actorTaskListOutputSchema);
    });

    it('validates offset and limit against the API bounds', () => {
        const tool = getActorTaskList as HelperTool;
        expect(tool.ajvValidate({})).toBe(true);
        expect(tool.ajvValidate({ offset: 0, limit: 20 })).toBe(true);
        expect(tool.ajvValidate({ limit: 21 })).toBe(false);
        expect(tool.ajvValidate({ limit: 0 })).toBe(false);
        expect(tool.ajvValidate({ offset: -1 })).toBe(false);
    });

    it('names get-actor-task in the description only when it is served', () => {
        const full = getActorTaskList.buildDescription!(ALL_TOOLS_PRESENT);
        const alone = getActorTaskList.buildDescription!(only(HELPER_TOOLS.ACTOR_TASK_LIST_GET));

        expect(getActorTaskList.description).toBe(full);
        expect(full).toContain(`use ${HELPER_TOOLS.ACTOR_TASK_GET} with a task's name`);
        expect(alone).not.toContain(HELPER_TOOLS.ACTOR_TASK_GET);
    });
});
