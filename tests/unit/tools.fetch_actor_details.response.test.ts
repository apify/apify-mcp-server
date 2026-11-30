import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import {
    actorDetailsOutputDefaults,
    buildActorDetailsTextResponse,
    buildActorNotFoundResponse,
    buildActorNotRunnableGuidance,
    buildFetchActorDetailsResult,
} from '../../src/tools/actors/fetch_actor_details.js';
import type { ActorDetailsResult } from '../../src/utils/actor_details.js';
import { fetchActorDetails } from '../../src/utils/actor_details.js';
import { VERBATIM_LINKS_NUDGE } from '../../src/utils/console_link.js';
import { getUserInfoCached } from '../../src/utils/userid_cache.js';
import { mockApifyClient, mockUserInfo, stubToolCallContext, textOf } from './helpers/tool_context.js';

vi.mock('../../src/utils/actor_details.js', async () => {
    const actual = await vi.importActual<Record<string, unknown>>('../../src/utils/actor_details.js');
    return {
        ...actual,
        fetchActorDetails: vi.fn(),
    };
});

vi.mock('../../src/utils/userid_cache.js', () => ({
    getUserInfoCached: vi.fn(),
}));

const MOCK_DETAILS = {
    actorInfo: {
        id: 'actor-id-1',
        name: 'example-mcp-server',
        username: 'apify',
        title: 'Example MCP Server',
        description: 'An example MCP server actor.',
        categories: ['MCP Servers'],
    },
    actorCard: '# Actor card',
    actorCardStructured: {
        id: 'actor-id-1',
        fullName: 'apify/example-mcp-server',
        url: 'https://apify.com/apify/example-mcp-server',
        title: 'Example MCP Server',
        description: 'An example MCP server actor.',
        categories: ['MCP Servers'],
        isDeprecated: false,
        developer: { username: 'apify', isOfficialApify: true, url: 'https://apify.com/apify' },
    },
    inputSchema: { type: 'object', properties: {} },
    readme: '# Example MCP Server',
    readmeSummary: 'Short summary.',
} as unknown as ActorDetailsResult;

describe('buildActorDetailsTextResponse()', () => {
    describe('with a Console link context', () => {
        const linkContext = {};
        const inputSchemaOnlyOutput = {
            ...actorDetailsOutputDefaults,
            description: false,
            stats: false,
            pricing: false,
            rating: false,
            metadata: false,
            readme: false,
        };

        // Console links come only from the Actor card; without it the response has no URL to keep verbatim.
        it('returns no text for an input-schema-only result, which carries no URL', () => {
            const { texts } = buildActorDetailsTextResponse({
                details: MOCK_DETAILS,
                output: inputSchemaOnlyOutput,
                linkContext,
            });

            expect(texts).toEqual([]);
        });

        it('appends the verbatim-links nudge as the last text when the Actor card is returned', () => {
            const { texts } = buildActorDetailsTextResponse({
                details: MOCK_DETAILS,
                output: { ...inputSchemaOnlyOutput, metadata: true },
                linkContext,
            });

            expect(texts.at(-1)).toBe(VERBATIM_LINKS_NUDGE);
        });

        it('omits the nudge without a link context', () => {
            const { texts } = buildActorDetailsTextResponse({
                details: MOCK_DETAILS,
                output: { ...inputSchemaOnlyOutput, metadata: true },
            });

            expect(texts).toEqual([]);
        });
    });

    describe('with facts the mirror alone does not state', () => {
        const noOutput = {
            ...actorDetailsOutputDefaults,
            description: false,
            stats: false,
            pricing: false,
            rating: false,
            metadata: false,
            inputSchema: false,
            readme: false,
        };

        // `pricing.model: 'FREE'` reads as "costs nothing"; the Actor card prose used to say otherwise.
        it('says runs are charged for platform usage when the pricing model is FREE', () => {
            const details = {
                ...MOCK_DETAILS,
                actorCardStructured: { ...MOCK_DETAILS.actorCardStructured, pricing: { model: 'FREE' } },
            } as unknown as ActorDetailsResult;

            const { texts } = buildActorDetailsTextResponse({ details, output: { ...noOutput, pricing: true } });

            expect(texts).toEqual([
                'Pricing model FREE: the Actor adds no fee of its own. Runs are charged for Apify platform usage.',
            ]);
        });

        it('adds no pricing text for a paid model, which the mirror describes', () => {
            const details = {
                ...MOCK_DETAILS,
                actorCardStructured: { ...MOCK_DETAILS.actorCardStructured, pricing: { model: 'PAY_PER_EVENT' } },
            } as unknown as ActorDetailsResult;

            const { texts } = buildActorDetailsTextResponse({ details, output: { ...noOutput, pricing: true } });

            expect(texts).toEqual([]);
        });

        it('says the README is a summary when the summary is returned', () => {
            const { texts, structuredContent } = buildActorDetailsTextResponse({
                details: MOCK_DETAILS,
                output: { ...noOutput, readme: true },
            });

            expect(structuredContent.readme).toBe(MOCK_DETAILS.readmeSummary);
            expect(texts).toEqual(['The `readme` field is a summary of the Actor README, not the full text.']);
        });

        it('adds no README text when the full README is returned', () => {
            const { texts, structuredContent } = buildActorDetailsTextResponse({
                details: { ...MOCK_DETAILS, readmeSummary: undefined },
                output: { ...noOutput, readme: true },
            });

            expect(structuredContent.readme).toBe(MOCK_DETAILS.readme);
            expect(texts).toEqual([]);
        });
    });
});

describe('buildFetchActorDetailsResult()', () => {
    beforeEach(() => {
        vi.mocked(fetchActorDetails).mockReset();
        vi.mocked(getUserInfoCached).mockReset();
        vi.mocked(fetchActorDetails).mockResolvedValue(MOCK_DETAILS);
    });

    // pricing: false → the users/me lookup is needed only for Console UI tokens.
    // call-actor loaded so these unrelated assertions aren't perturbed by the not-runnable guidance.
    const callWithToken = async (apifyToken: string) => {
        const result = await buildFetchActorDetailsResult({
            ...stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { inputSchema: true } },
                mockApifyClient(),
                { loadedToolNames: [HELPER_TOOLS.ACTOR_CALL] },
            ),
            apifyToken,
        });
        return result as { content: { type: string; text: string }[] };
    };

    it('skips the users/me lookup for API tokens when pricing is not rendered', async () => {
        const { content } = await callWithToken('apify_api_test');

        expect(getUserInfoCached).not.toHaveBeenCalled();
        // No link context, so the card formatters keep the public apify.com links.
        expect(vi.mocked(fetchActorDetails).mock.calls[0][2]?.cardOptions?.linkContext).toBeUndefined();
        expect(content.at(-1)?.text).not.toBe(VERBATIM_LINKS_NUDGE);
    });

    it('performs the lookup for Console UI tokens and mints Console links', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());

        const { content } = await callWithToken('apify_ui_test');

        expect(getUserInfoCached).toHaveBeenCalledOnce();
        // linkContext is forwarded to the card formatters.
        expect(vi.mocked(fetchActorDetails).mock.calls[0][2]?.cardOptions).toMatchObject({
            linkContext: {},
        });
        // Input schema only: no card, so no Console URL in the result to keep verbatim.
        expect(content.at(-1)?.text).not.toBe(VERBATIM_LINKS_NUDGE);
    });

    // The direct buildActorNotFoundResponse() tests below cannot see whether this function
    // forwards the session's tool names, so a hardcoded [] here would go unnoticed.
    it('forwards the session tool names to the not-found response', async () => {
        vi.mocked(fetchActorDetails).mockResolvedValue(null as unknown as ActorDetailsResult);

        // output narrowed as in callWithToken above: pricing: false skips the users/me lookup.
        const notFoundArgs = { actor: 'jane.doe/typo', output: { inputSchema: true } };
        const served = await buildFetchActorDetailsResult(
            stubToolCallContext(notFoundArgs, mockApifyClient(), { loadedToolNames: [HELPER_TOOLS.STORE_SEARCH] }),
        );
        const unserved = await buildFetchActorDetailsResult(
            stubToolCallContext(notFoundArgs, mockApifyClient(), { loadedToolNames: [] }),
        );

        expect((served.content ?? []).map(textOf).join('\n')).toContain(HELPER_TOOLS.STORE_SEARCH);
        expect((unserved.content ?? []).map(textOf).join('\n')).not.toContain(HELPER_TOOLS.STORE_SEARCH);
    });

    // Regression: a 401 (invalid/expired APIFY_TOKEN) must not surface as "Actor ... was not
    // found" — that message wrongly nudges the caller to retry search-actors instead of fixing
    // the credential. fetchActorDetails() is expected to propagate auth errors (see
    // utils.actor_details.test.ts); this asserts the tool handler doesn't swallow them either.
    it('propagates a 401 from fetchActorDetails instead of returning the not-found response', async () => {
        vi.mocked(fetchActorDetails).mockRejectedValue(
            Object.assign(new Error('Authentication token is not valid'), {
                statusCode: 401,
            }),
        );

        await expect(callWithToken('apify_api_test')).rejects.toMatchObject({ statusCode: 401 });
    });

    it('returns the details only as the JSON mirror of structuredContent', async () => {
        const result = await buildFetchActorDetailsResult(
            stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { inputSchema: true } },
                mockApifyClient(),
                { loadedToolNames: [HELPER_TOOLS.ACTOR_CALL] },
            ),
        );
        const content = (result.content ?? []).map(textOf);

        expect(content).toHaveLength(1);
        expect(JSON.parse(content[0])).toEqual(result.structuredContent);
    });

    it('keeps only the links nudge and the not-runnable guidance after the mirror', async () => {
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());
        const result = await buildFetchActorDetailsResult({
            ...stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { metadata: true } },
                mockApifyClient(),
                { loadedToolNames: [] },
            ),
            apifyToken: 'apify_ui_test',
        });
        const content = (result.content ?? []).map(textOf);

        expect(JSON.parse(content[0])).toEqual(result.structuredContent);
        expect(content.slice(1)).toEqual([
            VERBATIM_LINKS_NUDGE,
            buildActorNotRunnableGuidance(MOCK_DETAILS.actorInfo.id, [], new Set()),
        ]);
    });

    it('appends not-runnable guidance when neither call-actor nor a dedicated tool is loaded', async () => {
        const result = await buildFetchActorDetailsResult(
            stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { inputSchema: true } },
                mockApifyClient(),
                { loadedToolNames: [] },
            ),
        );
        const text = ((result as { content: { text: string }[] }).content ?? []).map((c) => c.text).join('\n');

        expect(text).toContain('This Actor is not exposed as a tool and cannot be run in this configuration.');
    });

    it('omits not-runnable guidance when call-actor is loaded', async () => {
        const result = await buildFetchActorDetailsResult(
            stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { inputSchema: true } },
                mockApifyClient(),
                { loadedToolNames: [HELPER_TOOLS.ACTOR_CALL] },
            ),
        );
        const text = ((result as { content: { text: string }[] }).content ?? []).map((c) => c.text).join('\n');

        expect(text).not.toContain('cannot be run in this configuration');
    });

    it('omits not-runnable guidance when the Actor has its own dedicated tool loaded', async () => {
        const result = await buildFetchActorDetailsResult(
            stubToolCallContext(
                { actor: 'apify/example-mcp-server', output: { inputSchema: true } },
                mockApifyClient(),
                { loadedToolNames: [], loadedActorIds: [MOCK_DETAILS.actorInfo.id] },
            ),
        );
        const text = ((result as { content: { text: string }[] }).content ?? []).map((c) => c.text).join('\n');

        expect(text).not.toContain('cannot be run in this configuration');
    });
});

describe('buildActorNotRunnableGuidance()', () => {
    it('is empty when call-actor is loaded', () => {
        expect(buildActorNotRunnableGuidance('actor-id-1', [HELPER_TOOLS.ACTOR_CALL], new Set())).toBe('');
    });

    it('names no tool, only states the Actor cannot run, when neither is loaded', () => {
        const text = buildActorNotRunnableGuidance('actor-id-1', [], new Set());
        expect(text).toContain('cannot be run in this configuration');
    });
});

// Result text has no `hasTool`, so tools.mode_contract.test.ts does not cover it. A guessed Actor
// name is the common way to land here, and naming a recovery tool the session never received
// sends the model after something that does not exist.
describe('buildActorNotFoundResponse()', () => {
    it('points at the search tool when the session was served it', () => {
        const text = (buildActorNotFoundResponse('jane.doe/typo', [HELPER_TOOLS.STORE_SEARCH]).content ?? [])
            .map(textOf)
            .join('\n');
        expect(text).toContain('was not found');
        expect(text).toContain(HELPER_TOOLS.STORE_SEARCH);
    });

    it('names no tool when the session was not served one', () => {
        const text = (buildActorNotFoundResponse('jane.doe/typo', []).content ?? []).map(textOf).join('\n');
        expect(text).toContain('was not found');
        expect(text).not.toContain(HELPER_TOOLS.STORE_SEARCH);
    });
});
