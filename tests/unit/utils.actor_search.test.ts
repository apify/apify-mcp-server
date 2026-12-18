import { beforeEach, describe, expect, it, vi } from 'vitest';

import { searchActorsByKeywords } from '../../src/utils/actor_search.js';
import { mockApifyClient } from './helpers/tool_context.js';

const listMock = vi.fn();
const paramsHolder: { params: Record<string, unknown> } = { params: {} };

const stubApifyClient = mockApifyClient({
    store: () => ({
        get params(): Record<string, unknown> {
            return paramsHolder.params;
        },
        set params(value: Record<string, unknown>) {
            paramsHolder.params = value;
        },
        list: listMock,
    }),
});

const TRACKING = { traceId: 'thread-1', useCase: 'find a scraper' };

describe('searchActorsByKeywords', () => {
    beforeEach(() => {
        listMock.mockReset();
        paramsHolder.params = {};
    });

    it('forwards the `tracking` option as `_traceId` and `_useCase`', async () => {
        listMock.mockResolvedValueOnce({ items: [] });
        await searchActorsByKeywords({ search: 'foo', apifyClient: stubApifyClient, limit: 5, tracking: TRACKING });
        expect(paramsHolder.params).toMatchObject({ _traceId: 'thread-1', _useCase: 'find a scraper' });
    });

    it('always sets `_useNewStoreBackend`', async () => {
        listMock.mockResolvedValueOnce({ items: [] });
        await searchActorsByKeywords({ search: 'foo', apifyClient: stubApifyClient, limit: 5 });
        expect(paramsHolder.params).toMatchObject({ _useNewStoreBackend: true });
    });
});
