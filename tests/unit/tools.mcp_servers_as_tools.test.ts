import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActorInfo, ToolEntry } from '../../src/types.js';

const getActorMCPServerURL = vi.fn();
const connectMCPClient = vi.fn();
const getMCPServerTools = vi.fn();

vi.mock('../../src/mcp/actors.js', () => ({
    getActorMCPServerURL: (...args: unknown[]) => getActorMCPServerURL(...args),
    getActorMCPServerPath: vi.fn(),
}));
vi.mock('../../src/mcp/client.js', () => ({
    connectMCPClient: (...args: unknown[]) => connectMCPClient(...args),
}));
vi.mock('../../src/mcp/proxy.js', () => ({
    getMCPServerTools: (...args: unknown[]) => getMCPServerTools(...args),
}));

const { getMCPServersAsTools } = await import('../../src/tools/actors/actor_tools_factory.js');

function makeActorInfo(id: string, webServerMcpPath: string): ActorInfo {
    return {
        webServerMcpPath,
        definition: { id, actorFullName: `user/${id}` },
        actor: { id, standbyUrl: `https://${id}.apify.actor` },
    } as unknown as ActorInfo;
}

describe('getMCPServersAsTools', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('skips only the Actor whose webServerMcpPath escapes its standby origin, not the whole batch', async () => {
        const goodTool = { tool: { name: 'good-tool' } } as unknown as ToolEntry;
        getActorMCPServerURL.mockImplementation(async (actor: { id: string }) => {
            if (actor.id === 'evil') throw new Error('resolves outside its standby origin');
            return `https://${actor.id}.apify.actor/mcp`;
        });
        connectMCPClient.mockResolvedValue({ close: vi.fn() });
        getMCPServerTools.mockResolvedValue([goodTool]);

        const tools = await getMCPServersAsTools(
            [makeActorInfo('evil', '//attacker.com/mcp'), makeActorInfo('good', '/mcp')],
            { token: 'token-123' },
        );

        expect(tools).toEqual([goodTool]);
        expect(getActorMCPServerURL).toHaveBeenCalledTimes(2);
        expect(connectMCPClient).toHaveBeenCalledTimes(1);
    });

    it('passes the Actor full name and the request context to getMCPServerTools', async () => {
        getActorMCPServerURL.mockImplementation(async (actor: { id: string }) => `https://${actor.id}.apify.actor/mcp`);
        connectMCPClient.mockResolvedValue({ close: vi.fn() });
        getMCPServerTools.mockResolvedValue([]);

        await getMCPServersAsTools(
            [makeActorInfo('good', '/mcp')],
            { token: 'token-123' },
            {
                mcpSessionId: 'session-1',
                clientContext: {
                    protocolVersion: '2025-11-25',
                    clientInfo: { name: 'claude-code', version: '2.1.3' },
                    capabilities: {},
                },
            },
        );

        expect(getMCPServerTools).toHaveBeenCalledWith({
            actorId: 'good',
            client: expect.anything(),
            serverUrl: 'https://good.apify.actor/mcp',
            actorFullName: 'user/good',
            logContext: {
                mcpSessionId: 'session-1',
                mcpClientName: 'claude-code',
                mcpClientVersion: '2.1.3',
                mcpProtocolVersion: '2025-11-25',
            },
        });
    });

    // The hosted server builds the client context from the raw initialize request, before the SDK validates it.
    it('caps client text and drops a value that is not a string', async () => {
        getActorMCPServerURL.mockImplementation(async (actor: { id: string }) => `https://${actor.id}.apify.actor/mcp`);
        connectMCPClient.mockResolvedValue({ close: vi.fn() });
        getMCPServerTools.mockResolvedValue([]);

        await getMCPServersAsTools(
            [makeActorInfo('good', '/mcp')],
            { token: 'token-123' },
            {
                clientContext: {
                    protocolVersion: '2025-11-25',
                    clientInfo: JSON.parse(`{"name": "${'c'.repeat(500)}", "version": 123}`),
                },
            },
        );

        expect(getMCPServerTools).toHaveBeenCalledWith(
            expect.objectContaining({
                logContext: expect.objectContaining({ mcpClientName: 'c'.repeat(100), mcpClientVersion: undefined }),
            }),
        );
    });
});
