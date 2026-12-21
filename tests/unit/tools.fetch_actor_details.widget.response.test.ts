import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HELPER_TOOLS } from '../../src/const.js';
import { WIDGET_URIS } from '../../src/resources/widgets.js';
import { fetchActorDetailsWidget } from '../../src/tools/widgets/fetch_actor_details_widget.js';
import type { HelperTool } from '../../src/types.js';
import type { ActorDetailsResult } from '../../src/utils/actor_details.js';
import { fetchActorDetails } from '../../src/utils/actor_details.js';
import { getUserInfoCached } from '../../src/utils/userid_cache.js';
import { mockApifyClient, mockUserInfo, only, stubToolCallContext, textOf } from './helpers/tool_context.js';
import { MOCK_PRICED_STORE_ACTOR } from './tools.search_actors.fixtures.js';

/**
 * Apps / UI mode: fetch-actor-details-widget renders an interactive UI element
 * (widget) with `{ actorDetails: { actorInfo, actorCard, readme } }` in
 * structuredContent and carries widget `_meta` on both the tool definition and
 * the response.
 */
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
        name: 'web-scraper',
        username: 'apify',
        title: 'Web Scraper',
        description: 'A web scraper for tests.',
        pictureUrl: 'https://example.com/pic.png',
        categories: ['SCRAPING'],
    },
    actorCard: '# Actor card',
    actorCardStructured: {
        id: 'actor-id-1',
        fullName: 'apify/web-scraper',
        url: 'https://apify.com/apify/web-scraper',
        title: 'Web Scraper',
        description: 'A web scraper for tests.',
        categories: ['SCRAPING'],
        isDeprecated: false,
        developer: { username: 'apify', isOfficialApify: true, url: 'https://apify.com/apify' },
    },
    inputSchema: { type: 'object', properties: {} },
    readme: '# Web Scraper\nDetails.',
    readmeSummary: 'Short summary.',
} as unknown as ActorDetailsResult;

describe('fetch-actor-details-widget response', () => {
    beforeEach(() => {
        vi.mocked(fetchActorDetails).mockReset();
        vi.mocked(getUserInfoCached).mockReset();
        vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo({ userId: null }));
    });

    it('returns { actorDetails: { actorInfo, actorCard, readme } } as structuredContent plus widget _meta', async () => {
        vi.mocked(fetchActorDetails).mockResolvedValue(MOCK_DETAILS);

        // call-actor loaded: this assertion is about the widget's content shape, not the guidance.
        const result = await (fetchActorDetailsWidget as HelperTool).call(
            stubToolCallContext({ actor: 'apify/web-scraper' }, mockApifyClient(), {
                loadedToolNames: [HELPER_TOOLS.ACTOR_CALL],
            }),
        );

        const { structuredContent, content, _meta } = result as {
            structuredContent: {
                actorDetails?: { actorInfo?: unknown; actorCard?: string; readme?: string };
            } & Record<string, unknown>;
            content: { type: string; text: string }[];
            _meta?: {
                ui?: { resourceUri?: string; visibility?: readonly string[]; csp?: unknown };
                'openai/widgetDescription'?: string;
            };
        };

        // Widget-only structuredContent — no top-level actorInfo/inputSchema duplication.
        expect(Object.keys(structuredContent)).toEqual(['actorDetails']);
        expect(structuredContent.actorDetails).toBeDefined();
        expect(structuredContent.actorDetails!.actorInfo).toBeDefined();
        expect(typeof structuredContent.actorDetails!.actorCard).toBe('string');
        expect(typeof structuredContent.actorDetails!.readme).toBe('string');
        expect(structuredContent.actorDetails!.readme!.length).toBeGreaterThan(0);

        // Short pointer text only; no full Actor card / input schema dump.
        expect(content).toHaveLength(1);
        expect(content[0].text).toContain('Actor information');
        expect(content[0].text).toContain('An interactive widget has been rendered');

        // Response-level widget _meta.
        expect(_meta?.ui?.resourceUri).toBe(WIDGET_URIS.SEARCH_ACTORS);
        expect(_meta?.ui?.visibility).toEqual(['model', 'app']);
        expect(_meta?.ui?.csp).toBeDefined();
        expect(_meta?.['openai/widgetDescription']).toContain('apify/web-scraper');
    });

    it('shows a README fallback when the build is missing and the summary is blank', async () => {
        vi.mocked(fetchActorDetails).mockResolvedValue({ ...MOCK_DETAILS, readme: undefined, readmeSummary: '   ' });

        const result = await (fetchActorDetailsWidget as HelperTool).call(
            stubToolCallContext({ actor: 'apify/web-scraper' }, mockApifyClient()),
        );

        const { readme } = (result.structuredContent as { actorDetails: { readme: string } }).actorDetails;
        expect(readme.trim().length).toBeGreaterThan(0);
    });

    it('carries widget _meta on the tool definition', () => {
        const tool = fetchActorDetailsWidget as HelperTool;
        const meta = tool._meta as { ui?: { resourceUri?: string; visibility?: readonly string[]; csp?: unknown } };
        expect(meta.ui?.resourceUri).toBe(WIDGET_URIS.SEARCH_ACTORS);
        expect(meta.ui?.visibility).toEqual(['model', 'app']);
        expect(meta.ui?.csp).toBeDefined();
    });

    it('carries Actor-details status text on the tool definition, not the search status text', () => {
        expect((fetchActorDetailsWidget as HelperTool)._meta).toMatchObject({
            'openai/toolInvocation/invoking': 'Fetching Actor details...',
            'openai/toolInvocation/invoked': 'Actor details loaded',
        });
    });

    it('declares a strict input schema and strips stray keys like `output` at validation time', () => {
        const tool = fetchActorDetailsWidget as HelperTool;

        // Schema-level: strict shape (no extra properties allowed).
        const schema = tool.inputSchema as {
            additionalProperties?: boolean;
            properties?: Record<string, unknown>;
            required?: string[];
        };
        expect(schema.additionalProperties).toBe(false);
        expect(Object.keys(schema.properties ?? {})).toEqual(['actor']);
        expect(schema.required).toEqual(['actor']);

        // Runtime: AJV is configured with `removeAdditional: true`, so stray keys are silently
        // stripped from the input object in place — the widget contract can't be overridden.
        const input: Record<string, unknown> = { actor: 'apify/web-scraper', output: { readme: true } };
        const ok = tool.ajvValidate(input);
        expect(ok).toBe(true);
        expect('output' in input).toBe(false);
    });

    it('accepts a valid actor-only input', () => {
        const tool = fetchActorDetailsWidget as HelperTool;
        const ok = tool.ajvValidate({ actor: 'apify/web-scraper' });
        expect(ok).toBe(true);
    });

    // The widget shares buildActorNotFoundResponse with the base tool, so it must forward the
    // session's tool names too — an apps session can be served the widget without search-actors.
    it('gates the not-found recovery tool on the names the session was served', async () => {
        vi.mocked(fetchActorDetails).mockResolvedValue(null as unknown as ActorDetailsResult);

        const served = await (fetchActorDetailsWidget as HelperTool).call(
            stubToolCallContext({ actor: 'jane.doe/typo' }, mockApifyClient(), {
                loadedToolNames: [HELPER_TOOLS.STORE_SEARCH],
            }),
        );
        const servedText = (served.content ?? []).map(textOf).join('\n');
        expect(servedText).toContain('was not found');
        expect(servedText).toContain(HELPER_TOOLS.STORE_SEARCH);

        const unserved = await (fetchActorDetailsWidget as HelperTool).call(
            stubToolCallContext({ actor: 'jane.doe/typo' }, mockApifyClient(), { loadedToolNames: [] }),
        );
        const unservedText = (unserved.content ?? []).map(textOf).join('\n');
        expect(unservedText).toContain('was not found');
        expect(unservedText).not.toContain(HELPER_TOOLS.STORE_SEARCH);
    });

    // An apps session can be served the widget without fetch-actor-details, so its pricing notes must not name it.
    it('names fetch-actor-details in the pricing notes only when the session serves it', async () => {
        vi.mocked(fetchActorDetails).mockResolvedValue({
            ...MOCK_DETAILS,
            actorInfo: { ...MOCK_DETAILS.actorInfo, currentPricingInfo: MOCK_PRICED_STORE_ACTOR.currentPricingInfo },
        } as unknown as ActorDetailsResult);
        const callWithTools = async (loadedToolNames: string[]) => {
            const result = await (fetchActorDetailsWidget as HelperTool).call(
                stubToolCallContext({ actor: 'apify/web-scraper' }, mockApifyClient(), { loadedToolNames }),
            );
            const { actorDetails } = result.structuredContent as {
                actorDetails: {
                    actorInfo: { currentPricingInfo: { pricingNote: string; eventDescriptionsNote: string } };
                };
            };
            return actorDetails.actorInfo.currentPricingInfo;
        };

        const served = await callWithTools([HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET, HELPER_TOOLS.ACTOR_GET_DETAILS]);
        expect(served.pricingNote).toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
        expect(served.eventDescriptionsNote).toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);

        const unserved = await callWithTools([HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET]);
        expect(unserved.pricingNote).toBeDefined();
        expect(unserved.eventDescriptionsNote).toBeDefined();
        expect(JSON.stringify(unserved)).not.toContain(HELPER_TOOLS.ACTOR_GET_DETAILS);
    });

    it('appends not-runnable guidance when neither call-actor nor a dedicated tool is loaded', async () => {
        vi.mocked(fetchActorDetails).mockResolvedValue(MOCK_DETAILS);

        const result = await (fetchActorDetailsWidget as HelperTool).call(
            stubToolCallContext({ actor: 'apify/web-scraper' }, mockApifyClient(), { loadedToolNames: [] }),
        );
        const text = ((result.content ?? []) as { text: string }[]).map((c) => c.text).join('\n');

        expect(text).toContain('cannot be run in this configuration');
    });

    it('omits not-runnable guidance when call-actor is loaded', async () => {
        vi.mocked(fetchActorDetails).mockResolvedValue(MOCK_DETAILS);

        const result = await (fetchActorDetailsWidget as HelperTool).call(
            stubToolCallContext({ actor: 'apify/web-scraper' }, mockApifyClient(), {
                loadedToolNames: [HELPER_TOOLS.ACTOR_CALL],
            }),
        );
        const text = ((result.content ?? []) as { text: string }[]).map((c) => c.text).join('\n');

        expect(text).not.toContain('cannot be run in this configuration');
    });

    // Regression: same fix as tools.fetch_actor_details.response.test.ts — the widget variant
    // shares fetchActorDetails() and must not turn a 401 into the not-found response either.
    it('propagates a 401 from fetchActorDetails instead of returning the not-found response', async () => {
        vi.mocked(fetchActorDetails).mockRejectedValue(
            Object.assign(new Error('Authentication token is not valid'), {
                statusCode: 401,
            }),
        );

        await expect(
            (fetchActorDetailsWidget as HelperTool).call(
                stubToolCallContext({ actor: 'apify/web-scraper' }, mockApifyClient(), { loadedToolNames: [] }),
            ),
        ).rejects.toMatchObject({ statusCode: 401 });
    });
});

// Regression: #1532 — the widget described fetching a schema before calling an Actor the session could not run.
describe('fetch-actor-details-widget buildDescription()', () => {
    it('mentions calling an Actor only when a tool can run one', () => {
        const renderDescription = (...present: string[]) => fetchActorDetailsWidget.buildDescription!(only(...present));
        const beforeCalling = 'fetching the input schema before calling an Actor';
        const pair = [HELPER_TOOLS.ACTOR_GET_DETAILS_WIDGET, HELPER_TOOLS.ACTOR_GET_DETAILS];
        expect(renderDescription(...pair)).not.toContain(beforeCalling);
        expect(renderDescription(...pair, HELPER_TOOLS.ACTOR_CALL)).toContain(beforeCalling);
    });
});
