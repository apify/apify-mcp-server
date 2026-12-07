import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DOCS_SNIPPET_HIGHLIGHT_TAG, DOCS_SNIPPET_MAX_WORDS } from '../../src/const.js';
import { searchDocsBySource } from '../../src/utils/apify_docs.js';

const searchMock = vi.fn();

vi.mock('algoliasearch', () => ({
    // Return a client whose `search` is our spy so we can assert the request and stub hits.
    algoliasearch: vi.fn(() => ({ search: searchMock })),
}));

describe('searchDocsBySource()', () => {
    beforeEach(() => {
        searchMock.mockReset();
        searchMock.mockResolvedValue({ results: [{ hits: [] }] });
    });

    describe('Algolia request', () => {
        it('asks Algolia for a bounded, match-centered content snippet', async () => {
            await searchDocsBySource('apify', 'standby actor');

            const request = searchMock.mock.calls[0]?.[0]?.requests?.[0];
            expect(request.attributesToSnippet).toEqual([`content:${DOCS_SNIPPET_MAX_WORDS}`]);
            // Highlight markup must use a strippable sentinel, not Algolia's default <span>.
            expect(request.highlightPreTag).toBe(DOCS_SNIPPET_HIGHLIGHT_TAG);
            expect(request.highlightPostTag).toBe(DOCS_SNIPPET_HIGHLIGHT_TAG);
        });

        it('preserves the source filters alongside the snippet params', async () => {
            await searchDocsBySource('apify', 'standby actor');

            const request = searchMock.mock.calls[0]?.[0]?.requests?.[0];
            expect(request.filters).toBe('version:latest');
        });
    });

    describe('Crawlee release version', () => {
        afterEach(() => {
            vi.useRealTimers();
        });

        async function importDocsSearch() {
            // A fresh module graph, so the version cache in state.ts starts empty.
            vi.resetModules();
            return (await import('../../src/utils/apify_docs.js')).searchDocsBySource;
        }

        function stubVersionFacet(versions: string[]) {
            searchMock.mockImplementation(async ({ requests }: { requests: { facets?: string[] }[] }) =>
                requests[0].facets
                    ? { results: [{ hits: [], facets: { version: Object.fromEntries(versions.map((v) => [v, 1])) } }] }
                    : { results: [{ hits: [] }] },
            );
        }

        function getFacetQueries() {
            return searchMock.mock.calls.filter(([{ requests }]) => requests[0].facets);
        }

        function getLastSearchRequest() {
            return searchMock.mock.calls.at(-1)?.[0]?.requests?.[0];
        }

        it('applies the latest release filter for each Crawlee source', async () => {
            const search = await importDocsSearch();

            stubVersionFacet(['current', '3.18', '3.9', '3.17']);
            await search('crawlee-js', 'proxy');
            expect(getLastSearchRequest().facetFilters).toEqual([
                'language:en',
                ['docusaurus_tag:default', 'docusaurus_tag:docs-default-3.18'],
            ]);

            stubVersionFacet(['current', '1.11', '0.6']);
            await search('crawlee-py', 'request queue');
            expect(getLastSearchRequest().facetFilters).toEqual(['language:en', ['docusaurus_tag:docs-default-1.11']]);
        });

        it('searches without a version tag when the facet lists no numeric release', async () => {
            stubVersionFacet(['current', 'next']);

            const search = await importDocsSearch();
            await search('crawlee-js', 'proxy');

            expect(getLastSearchRequest().facetFilters).toEqual(['language:en']);
        });

        it('caches both source releases for an hour', async () => {
            const startedAt = new Date('2026-10-30T12:00:00Z').getTime();
            vi.useFakeTimers();
            vi.setSystemTime(startedAt);
            stubVersionFacet(['3.18']);
            const search = await importDocsSearch();

            await search('crawlee-js', 'proxy');
            await search('crawlee-py', 'request queue');
            await search('crawlee-js', 'crawler');
            await search('crawlee-py', 'proxy');
            expect(getFacetQueries()).toHaveLength(2);

            vi.setSystemTime(startedAt + 60 * 60 * 1000 + 1);
            await search('crawlee-js', 'proxy');
            await search('crawlee-py', 'request queue');
            expect(getFacetQueries()).toHaveLength(4);
        });

        it('searches without a version after a failed lookup and retries on the next search', async () => {
            stubVersionFacet(['3.18']);
            searchMock.mockRejectedValueOnce(new Error('Algolia unreachable'));
            const search = await importDocsSearch();

            await search('crawlee-js', 'proxy');
            expect(getLastSearchRequest().facetFilters).toEqual(['language:en']);

            await search('crawlee-js', 'proxy');
            expect(getLastSearchRequest().facetFilters).toEqual([
                'language:en',
                ['docusaurus_tag:default', 'docusaurus_tag:docs-default-3.18'],
            ]);
        });
    });

    describe('result processing', () => {
        it('returns the snippet with highlight sentinels stripped, not the full content attribute', async () => {
            const tag = DOCS_SNIPPET_HIGHLIGHT_TAG;
            searchMock.mockResolvedValue({
                results: [
                    {
                        hits: [
                            {
                                url_without_anchor: 'https://docs.apify.com/platform/actors/running/standby',
                                anchor: 'how-do-i-authenticate-my-requests',
                                content: 'FULL 34k-char indexed attribute that must not be returned',
                                _snippetResult: {
                                    content: { value: `authenticate your ${tag}standby${tag} requests…` },
                                },
                            },
                        ],
                    },
                ],
            });

            const results = await searchDocsBySource('apify', 'standby authenticate');

            expect(results).toEqual([
                {
                    url: 'https://docs.apify.com/platform/actors/running/standby#how-do-i-authenticate-my-requests',
                    content: 'authenticate your standby requests…',
                },
            ]);
        });

        it('omits content for hits without a snippet (e.g. crawlee lvl1 records)', async () => {
            searchMock.mockResolvedValue({
                results: [{ hits: [{ url_without_anchor: 'https://crawlee.dev/js/docs/guides/request-storage' }] }],
            });

            const results = await searchDocsBySource('crawlee-js', 'request storage');

            expect(results).toEqual([{ url: 'https://crawlee.dev/js/docs/guides/request-storage' }]);
        });
    });
});
