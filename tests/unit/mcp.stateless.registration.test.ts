import { Server } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';

import {
    listStatelessHandlerMethods,
    STATELESS_PROTOCOL_VERSION,
    withStatelessServer,
    withTestPrompt,
} from './helpers/mcp_server.js';

describe('Stateless MCP methods and capabilities', () => {
    const SERVED_CAPABILITIES = { tools: {}, resources: {} };
    const SERVED_METHODS = ['tools/list', 'tools/call', 'resources/list', 'resources/templates/list', 'resources/read'];

    it('registers adapter methods for tools and resources', async () => {
        await withStatelessServer(async ({ buildServer }) => {
            // Subtract the SDK's built-in handlers so the assertion covers the adapter's registrations.
            const sdkOwnMethods = listStatelessHandlerMethods(
                new Server({ name: 'baseline', version: '0.0.0' }, { capabilities: SERVED_CAPABILITIES }),
            );
            const ourMethods = listStatelessHandlerMethods(buildServer()).filter(
                (method) => !sdkOwnMethods.includes(method),
            );
            expect(ourMethods.sort()).toEqual([...SERVED_METHODS].sort());
        });
    });

    it('registers no task handler, leaving tasks/* to the SDK', async () => {
        await withStatelessServer(async ({ buildServer }) => {
            const methods = listStatelessHandlerMethods(buildServer());
            expect(methods.filter((method) => method.startsWith('tasks/'))).toEqual([]);
        });
    });

    // Unlike `tasks/*`, registering nothing does not make the method answer method-not-found: the
    // SDK's serving entry answers `subscriptions/listen` itself. No declared capability is
    // subscribable, so it acknowledges an empty filter, sends a completion result and closes the
    // stream. That is SDK behavior, so only the handler absence is asserted here.
    it('registers no subscriptions/listen handler', async () => {
        await withStatelessServer(async ({ buildServer }) => {
            expect(listStatelessHandlerMethods(buildServer())).not.toContain('subscriptions/listen');
        });
    });

    it('advertises prompts through discovery when the host has a prompt', async () => {
        await withTestPrompt(async () => {
            await withStatelessServer(async ({ call }) => {
                const response = await call('server/discover');
                expect(response.result?.capabilities).toEqual({ ...SERVED_CAPABILITIES, prompts: {} });
            });
        });
    });

    describe('prompts/* without prompts', () => {
        for (const [method, params] of [
            ['prompts/list', {}],
            ['prompts/get', { name: 'greet' }],
        ] as const) {
            it(`answers ${method} with method not found`, async () => {
                await withStatelessServer(async ({ call }) => {
                    const response = await call(method, params);
                    expect(response.error?.code).toBe(-32601);
                });
            });
        }
    });

    describe('tasks/*', () => {
        // Tasks are out of scope on this revision: registering nothing is what makes the SDK answer
        // method-not-found by itself.
        for (const method of ['tasks/list', 'tasks/get', 'tasks/cancel']) {
            it(`answers ${method} with method not found`, async () => {
                await withStatelessServer(async ({ call }) => {
                    const response = await call(method, { taskId: 'whatever' });
                    expect(response.error?.code).toBe(-32601);
                    expect(response.error?.message).toBe('Method not found');
                });
            });
        }
    });

    it('advertises tools and resources when the host has no prompts', async () => {
        await withStatelessServer(async ({ call }) => {
            const response = await call('server/discover');
            expect(response.result).toMatchObject({ supportedVersions: [STATELESS_PROTOCOL_VERSION] });
            expect(response.result?.capabilities).toEqual(SERVED_CAPABILITIES);
        });
    });
});
