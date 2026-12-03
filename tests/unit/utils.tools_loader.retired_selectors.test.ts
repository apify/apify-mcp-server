import { InMemoryTaskStore } from '@modelcontextprotocol/sdk/experimental/tasks/stores/in-memory.js';
import { ApifyClient } from 'apify-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { ActorsMcpServer } from '../../src/index.js';
import type * as ToolsIndexModule from '../../src/tools/index.js';
import { SERVER_MODE } from '../../src/types.js';
import { getActors, getToolsForServerMode, toolNamesToInput } from '../../src/utils/tools_loader.js';

const RETIRED_SELECTORS = [
    'add-actor',
    'experimental',
    'preview',
    'get-actor-log',
    'source',
    'docs',
    'search-apify-docs',
    'fetch-apify-docs',
] as const;

vi.mock('../../src/tools/index.js', async (importOriginal) => {
    const actual = await importOriginal<typeof ToolsIndexModule>();
    return { ...actual, getActorsAsTools: vi.fn().mockResolvedValue({ tools: [], errors: [] }) };
});

const { getActorsAsTools } = await import('../../src/tools/index.js');
const getActorsAsToolsMock = vi.mocked(getActorsAsTools);
const apifyClient = new ApifyClient({ token: 'test-token' });

beforeEach(() => {
    getActorsAsToolsMock.mockClear();
});

describe('withdrawn docs tools', () => {
    const DOCS_TOOL_NAMES = [HELPER_TOOLS.DOCS_SEARCH, HELPER_TOOLS.DOCS_FETCH];

    it.for([
        { label: 'default session', input: {} },
        { label: 'docs category', input: { tools: ['docs'] } },
        { label: 'docs tools by name', input: { tools: [...DOCS_TOOL_NAMES] } },
    ])('serves no docs tool for $label', ({ input }) => {
        for (const mode of [SERVER_MODE.DEFAULT, SERVER_MODE.APPS]) {
            const names = getToolsForServerMode(input, [], mode).map((tool) => tool.name);
            for (const name of DOCS_TOOL_NAMES) expect(names).not.toContain(name);
        }
    });
});

describe('getActors()', () => {
    it.for(RETIRED_SELECTORS)('does not fetch retired selector "%s"', async (selector) => {
        const tools = await getActors({ tools: [selector] }, apifyClient, undefined);

        expect(tools).toEqual([]);
        expect(getActorsAsToolsMock).not.toHaveBeenCalled();
    });
});

describe('toolNamesToInput()', () => {
    it.for(RETIRED_SELECTORS)('drops retired selector "%s" during restore conversion', (selector) => {
        expect(toolNamesToInput([selector, HELPER_TOOLS.STORE_SEARCH])).toEqual({
            tools: [HELPER_TOOLS.STORE_SEARCH],
        });
    });
});

describe('ActorsMcpServer.loadToolsByName()', () => {
    it.for(RETIRED_SELECTORS)('drops restored retired selector "%s" without fetching', async (selector) => {
        const server = new ActorsMcpServer({
            setupSigintHandler: false,
            taskStore: new InMemoryTaskStore(),
            serverMode: SERVER_MODE.DEFAULT,
        });

        await server.loadToolsByName([selector], apifyClient);

        expect(getActorsAsToolsMock).not.toHaveBeenCalled();
        expect(server.listAllToolNames()).toEqual([]);
    });
});
