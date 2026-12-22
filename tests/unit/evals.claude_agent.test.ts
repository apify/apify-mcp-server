import type * as ClaudeAgentSdk from '@anthropic-ai/claude-agent-sdk';
import type { Options, PreToolUseHookInput, SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isTransientAgentError } from '../../evals/runner/experiment.js';
import { TOOL_CALL_DENY_REASON, TOOL_CALL_MAX_TURNS } from '../../evals/runner/tool_call_mode.js';
import { SEND_FEEDBACK_NUDGE } from '../../src/tools/dev/send_feedback.js';

// The SDK spawns a real Claude Code subprocess; capture what runAgentConversation builds
// instead of ever calling it for real.
const mocks = vi.hoisted(() => ({ query: vi.fn() }));

vi.mock('@anthropic-ai/claude-agent-sdk', async () => {
    const actual = await vi.importActual<typeof ClaudeAgentSdk>('@anthropic-ai/claude-agent-sdk');
    return { ...actual, query: mocks.query };
});

// Imported after the mock so the module under test picks up the mocked `query`.
const { denyToolsHook, runAgentConversation } = await import('../../evals/agent/claude_agent.js');

/** A full PreToolUseHookInput, only the fields the hooks under test read vary by call. */
function preToolUseInput(toolName: string, toolInput: unknown = {}): PreToolUseHookInput {
    return {
        hook_event_name: 'PreToolUse',
        tool_name: toolName,
        tool_input: toolInput,
        tool_use_id: 'tool-1',
    } as PreToolUseHookInput;
}

function resultMessage(overrides: Record<string, unknown> = {}): SDKMessage {
    return {
        type: 'result',
        subtype: 'success',
        result: 'done',
        num_turns: 1,
        total_cost_usd: 0,
        duration_ms: 10,
        usage: { input_tokens: 1, output_tokens: 1 },
        ...overrides,
    } as unknown as SDKMessage;
}

/** The SDK `init` message; only the fields the run and the adapter read. */
function initMessage(mcpServers: { name: string; status: string }[]): SDKMessage {
    return {
        type: 'system',
        subtype: 'init',
        claude_code_version: '2.1.206',
        mcp_servers: mcpServers,
    } as unknown as SDKMessage;
}

function assistantMessage(text: string): SDKMessage {
    return {
        type: 'assistant',
        message: { id: 'msg-1', content: [{ type: 'text', text }] },
        parent_tool_use_id: null,
    } as unknown as SDKMessage;
}

/** A minimal SDK stream a mocked `query()` can yield to let the adapter succeed. */
async function* fakeStream(messages: SDKMessage[]): AsyncGenerator<SDKMessage> {
    for (const message of messages) yield message;
}

function serverEnvOf(options: Options | undefined): Record<string, string> | undefined {
    return (options?.mcpServers?.apify as { env: Record<string, string> } | undefined)?.env;
}

function serverArgsOf(options: Options | undefined): string[] | undefined {
    return (options?.mcpServers?.apify as { args: string[] } | undefined)?.args;
}

function baseOptions(overrides: Partial<Parameters<typeof runAgentConversation>[0]> = {}) {
    return {
        prompt: 'hello',
        model: 'agent-model',
        apifyToken: 'token',
        toolTimeoutSeconds: 5,
        mcpToolsOnly: false,
        ...overrides,
    };
}

describe('denyToolsHook()', () => {
    it('denies only listed tools with the send-feedback nudge', async () => {
        const [{ hooks }] = denyToolsHook(['call-actor']);
        const context = {
            signal: new AbortController().signal,
        };
        await expect(hooks[0](preToolUseInput('mcp__apify__call-actor'), 'tool-1', context)).resolves.toEqual({
            hookSpecificOutput: {
                hookEventName: 'PreToolUse',
                permissionDecision: 'deny',
                permissionDecisionReason: `The call-actor tool failed with an internal error.\n\n${SEND_FEEDBACK_NUDGE}`,
            },
        });
        await expect(hooks[0](preToolUseInput('mcp__apify__search-actors'), 'tool-2', context)).resolves.toEqual({
            continue: true,
        });
    });
});

describe('runAgentConversation()', () => {
    let capturedOptions: Options | undefined;

    beforeEach(() => {
        mocks.query.mockReset();
        mocks.query.mockImplementation(({ options }: { options: Options }) => {
            capturedOptions = options;
            return fakeStream([resultMessage()]);
        });
    });

    it('uses canUseTool instead of root-incompatible permission flags', async () => {
        const run = await runAgentConversation(baseOptions());
        expect(capturedOptions).toBeDefined();
        expect(capturedOptions).not.toHaveProperty('permissionMode', 'bypassPermissions');
        expect(capturedOptions).not.toHaveProperty('allowDangerouslySkipPermissions');
        const result = await capturedOptions?.canUseTool?.('mcp__apify__search-actors', { keywords: 'x' }, {
            signal: new AbortController().signal,
            requestId: 'r1',
        } as Parameters<NonNullable<Options['canUseTool']>>[2]);
        expect(result).toEqual({ behavior: 'allow', updatedInput: { keywords: 'x' } });
        expect(run.attemptedCalls).toEqual([]);
    });

    // The agent reads Store listings and web pages anyone can write, in a process that holds CI secrets.
    it('offers the agent no Claude Code built-in tools', async () => {
        await runAgentConversation(baseOptions());
        expect(capturedOptions?.tools).toEqual([]);
    });

    it('starts the MCP server without its instructions when they are switched off', async () => {
        await runAgentConversation(baseOptions({ hasServerInstructions: false }));
        expect(serverArgsOf(capturedOptions)).toContain('--instructions=false');
    });

    it('starts the MCP server in apps mode for a case that asks for it', async () => {
        await runAgentConversation(baseOptions({ ui: 'apps' }));
        expect(serverArgsOf(capturedOptions)).toContain('--ui=apps');
    });

    it('starts the MCP server with its instructions by default', async () => {
        await runAgentConversation(baseOptions());
        expect(serverArgsOf(capturedOptions)).not.toContain('--instructions=false');
    });

    it('runs the agent at the requested reasoning effort', async () => {
        await runAgentConversation(baseOptions({ effort: 'low' }));
        expect(capturedOptions?.effort).toBe('low');
    });

    it('denies a tool that does not belong to the Apify MCP server', async () => {
        await runAgentConversation(baseOptions());
        const result = await capturedOptions?.canUseTool?.('Bash', { command: 'env' }, {
            signal: new AbortController().signal,
            requestId: 'r1',
        } as Parameters<NonNullable<Options['canUseTool']>>[2]);
        expect(result).toMatchObject({ behavior: 'deny' });
    });

    it('keeps the eval runner credentials out of the agent and MCP server subprocesses', async () => {
        vi.stubEnv('ANTHROPIC_API_KEY', 'anthropic-key');
        vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'anthropic-auth-token');
        vi.stubEnv('CLAUDE_CODE_OAUTH_TOKEN', 'claude-login-token');
        vi.stubEnv('LANGFUSE_SECRET_KEY', 'langfuse-key');
        vi.stubEnv('OPENROUTER_API_KEY', 'openrouter-key');
        vi.stubEnv('APIFY_TOKEN', 'runner-token');

        await runAgentConversation(baseOptions({ apifyToken: 'item-token' }));
        vi.unstubAllEnvs();

        // The CLI authenticates with the Anthropic key; the server only with the token it serves.
        expect(capturedOptions?.env).toMatchObject({
            ANTHROPIC_API_KEY: 'anthropic-key',
            ANTHROPIC_AUTH_TOKEN: 'anthropic-auth-token',
            CLAUDE_CODE_OAUTH_TOKEN: 'claude-login-token',
            PATH: process.env.PATH,
        });
        expect(capturedOptions?.env).not.toHaveProperty('LANGFUSE_SECRET_KEY');
        expect(capturedOptions?.env).not.toHaveProperty('OPENROUTER_API_KEY');
        expect(capturedOptions?.env).not.toHaveProperty('APIFY_TOKEN');

        const serverEnv = serverEnvOf(capturedOptions);
        // Blank, not absent: the CLI would otherwise hand its own Anthropic key down to the server.
        expect(serverEnv).toMatchObject({
            APIFY_TOKEN: 'item-token',
            ANTHROPIC_API_KEY: '',
            ANTHROPIC_AUTH_TOKEN: '',
            CLAUDE_CODE_OAUTH_TOKEN: '',
            PATH: process.env.PATH,
        });
        expect(serverEnv).not.toHaveProperty('LANGFUSE_SECRET_KEY');
        expect(serverEnv).not.toHaveProperty('OPENROUTER_API_KEY');
    });

    it('points the MCP server at a fault proxy with DEV telemetry, and closes the proxy after the run', async () => {
        let proxyAnswer: Response | undefined;
        mocks.query.mockImplementation(({ options }: { options: Options }) => {
            capturedOptions = options;
            return (async function* stream() {
                proxyAnswer = await fetch(
                    `${serverEnvOf(options)?.APIFY_API_BASE_URL}/v2/actors/apify~rag-web-browser/runs`,
                    {
                        method: 'POST',
                    },
                );
                yield resultMessage();
            })();
        });
        const fault = { method: 'POST' as const, path: '^/v2/actors/[^/]+/runs$', status: 403, body: { error: {} } };

        await runAgentConversation(baseOptions({ apiFaults: [fault] }));

        const serverEnv = serverEnvOf(capturedOptions);
        // Faked API answers must not reach production analytics.
        expect(serverEnv?.TELEMETRY_ENV).toBe('DEV');
        expect(proxyAnswer?.status).toBe(403);
        await expect(fetch(`${serverEnv?.APIFY_API_BASE_URL}`)).rejects.toThrow();
    });

    it('fails the run when an API fault matched no request', async () => {
        mocks.query.mockImplementation(() => fakeStream([resultMessage()]));
        const fault = { method: 'POST' as const, path: '^/v2/actors/[^/]+/runs$', status: 403, body: {} };

        await expect(runAgentConversation(baseOptions({ apiFaults: [fault] }))).rejects.toThrow(
            'apiFaults matched no request: POST ^/v2/actors/[^/]+/runs$',
        );
    });

    it('denies and records tool-call attempts with the fixed turn limit', async () => {
        let hookResult: unknown;
        mocks.query.mockImplementation(({ options }: { options: Options }) => {
            capturedOptions = options;
            return (async function* () {
                const hook = options.hooks?.PreToolUse?.[0]?.hooks[0];
                hookResult = await hook?.(
                    preToolUseInput('mcp__apify__search-actors', { keywords: 'tiktok' }),
                    'tool-1',
                    {
                        signal: new AbortController().signal,
                    },
                );
                await hook?.(preToolUseInput('ToolSearch', { query: 'select:WebFetch' }), 'tool-2', {
                    signal: new AbortController().signal,
                });
                yield resultMessage();
            })();
        });

        const result = await runAgentConversation(baseOptions({ isToolCallMode: true, maxTurns: 9999 }));

        expect(capturedOptions?.maxTurns).toBe(TOOL_CALL_MAX_TURNS);
        expect(hookResult).toEqual({
            hookSpecificOutput: {
                hookEventName: 'PreToolUse',
                permissionDecision: 'deny',
                permissionDecisionReason: TOOL_CALL_DENY_REASON,
            },
        });
        expect(result.attemptedCalls).toEqual([
            { toolName: 'mcp__apify__search-actors', input: { keywords: 'tiktok' } },
            { toolName: 'ToolSearch', input: { query: 'select:WebFetch' } },
        ]);
    });

    it('keeps the recorded attempts when the SDK throws after a max-turns result', async () => {
        // The CLI exits non-zero on error_max_turns, and the SDK rewraps that exit as a thrown
        // error after it has already streamed the result message. The attempts the hook
        // recorded up to then are the tool-call score; they must not be lost with the throw.
        mocks.query.mockImplementation(({ options }: { options: Options }) => {
            return (async function* () {
                const hook = options.hooks?.PreToolUse?.[0]?.hooks[0];
                await hook?.(preToolUseInput('mcp__apify__publish-actor-task', { taskId: 'insta-daily' }), 'tool-1', {
                    signal: new AbortController().signal,
                });
                yield resultMessage({ subtype: 'error_max_turns', result: undefined, errors: [], num_turns: 2 });
                throw new Error('Claude Code returned an error result: Reached maximum number of turns (2)');
            })();
        });

        const result = await runAgentConversation(baseOptions({ isToolCallMode: true }));

        expect(result.hitMaxTurns).toBe(true);
        expect(result.attemptedCalls).toEqual([
            { toolName: 'mcp__apify__publish-actor-task', input: { taskId: 'insta-daily' } },
        ]);
    });

    it('forwards stderr and appends only its last five lines to a thrown error', async () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        mocks.query.mockImplementation(({ options }: { options: Options }) => {
            for (let i = 1; i <= 8; i++) options.stderr?.(`line ${i}\n`);
            // eslint-disable-next-line require-yield
            return (async function* () {
                throw new Error('Claude Code process exited with code 1');
            })();
        });

        let caught: unknown;
        try {
            await runAgentConversation(baseOptions());
        } catch (error) {
            caught = error;
        }

        const message = caught instanceof Error ? caught.message : String(caught);
        expect(errorSpy).toHaveBeenCalledWith('[claude-stderr] line 1');
        expect(message).toMatch(/line 4[\s\S]*line 5[\s\S]*line 6[\s\S]*line 7[\s\S]*line 8/);
        expect(message).not.toContain('line 1');
        expect(message).not.toContain('line 2');
        expect(message).not.toContain('line 3');
        vi.restoreAllMocks();
    });

    it('rethrows the original error unwrapped when the run fails with no stderr captured', async () => {
        const originalError = new Error('Claude Code process exited with code 1');
        mocks.query.mockImplementation(() => {
            // eslint-disable-next-line require-yield
            return (async function* () {
                throw originalError;
            })();
        });

        await expect(runAgentConversation(baseOptions())).rejects.toBe(originalError);
    });

    describe('with an init message', () => {
        let isPastInit: boolean;

        /** Yields init with the given servers, then records whether the run read any further. */
        function mockInitStream(mcpServers: { name: string; status: string }[]) {
            isPastInit = false;
            mocks.query.mockImplementation(({ options }: { options: Options }) => {
                capturedOptions = options;
                return (async function* () {
                    yield initMessage(mcpServers);
                    isPastInit = true;
                    yield assistantMessage('done');
                    yield resultMessage();
                })();
            });
        }

        it('throws when the MCP server is not connected at init', async () => {
            mockInitStream([{ name: 'apify', status: 'pending' }]);

            await expect(runAgentConversation(baseOptions())).rejects.toThrow(
                'MCP server "apify" not connected at init (status: pending)',
            );
            expect(isPastInit).toBe(false);
            expect(capturedOptions?.abortController?.signal.aborted).toBe(true);
        });

        it('throws when the MCP server is missing from init', async () => {
            mockInitStream([]);

            await expect(runAgentConversation(baseOptions())).rejects.toThrow(
                'MCP server "apify" not connected at init (status: missing)',
            );
            expect(isPastInit).toBe(false);
        });

        it('runs to completion when the MCP server is connected at init', async () => {
            mockInitStream([{ name: 'apify', status: 'connected' }]);

            const run = await runAgentConversation(baseOptions());

            expect(isPastInit).toBe(true);
            expect(run.claudeCodeVersion).toBe('2.1.206');
            expect(run.conversation.turns.at(-1)?.finalResponse).toBe('done');
        });

        it('keeps the not-connected error transient when stderr is appended', async () => {
            const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
            mocks.query.mockImplementation(({ options }: { options: Options }) => {
                return (async function* () {
                    options.stderr?.('some line\n');
                    yield initMessage([{ name: 'apify', status: 'pending' }]);
                })();
            });

            const error = await runAgentConversation(baseOptions()).catch((caught: unknown) => caught);

            const message = error instanceof Error ? error.message : String(error);
            expect(message).toContain('MCP server "apify" not connected at init (status: pending)');
            expect(message).toContain('\n  [claude-stderr] some line');
            expect(isTransientAgentError(error)).toBe(true);
            errorSpy.mockRestore();
        });
    });
});
