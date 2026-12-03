import { afterEach, describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import {
    buildMarkdownUrl,
    fetchApifyDocs,
    isAllowedDocsUrl,
    MAX_DOCS_PAGE_BYTES,
    MAX_DOCS_REDIRECTS,
} from '../../src/tools/docs/fetch_apify_docs.js';
import type { HelperTool } from '../../src/types.js';
import { expectSoftFailInvalidInput, mockApifyClient, stubToolCallContext, textOf } from './helpers/tool_context.js';

type DocsRoute = { status: number; location?: string; body?: string };

/**
 * Stands in for the network: answers each URL from `routes` and records every URL requested.
 * Like the real `fetch`, it follows redirects itself unless called with `redirect: 'manual'`,
 * and gives up after 20 of them. It stops answering after 100 requests, so a caller that
 * never stops fails fast.
 */
function stubFetch(routes: Record<string, DocsRoute>): string[] {
    const requestedUrls: string[] = [];
    vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
        let url = String(input);
        for (let redirectCount = 0; ; redirectCount++) {
            if (requestedUrls.length === 100) throw new Error('Too many requests');
            requestedUrls.push(url);
            const { status, location, body } = routes[url] ?? { status: 404 };
            const response = new Response(body ?? null, { status, headers: location ? { location } : {} });
            if (!location || init?.redirect === 'manual') return response;
            if (redirectCount === 20) throw new TypeError('fetch failed');
            url = new URL(location, url).href;
        }
    });
    return requestedUrls;
}

async function callFetchApifyDocs(url: string) {
    const result = await (fetchApifyDocs as HelperTool).call(stubToolCallContext({ url }, mockApifyClient()));
    return { result, text: (result.content ?? []).map(textOf).join('\n') };
}

describe('fetch-apify-docs redirects', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('follows a redirect to another docs page', async () => {
        const requestedUrls = stubFetch({
            'https://docs.apify.com/platform/actors/running.md': {
                status: 301,
                location: 'https://docs.apify.com/actors/running.md',
            },
            'https://docs.apify.com/actors/running.md': { status: 200, body: '# Running Actors' },
        });

        const { result, text } = await callFetchApifyDocs('https://docs.apify.com/platform/actors/running');

        expect(result.isError).toBeFalsy();
        expect(text).toContain('# Running Actors');
        expect(requestedUrls).toEqual([
            'https://docs.apify.com/platform/actors/running.md',
            'https://docs.apify.com/actors/running.md',
        ]);
    });

    it.each([
        ['a protocol-relative URL', '//example.com/moved.md'],
        // `fetch` reads `\\` as `/`, so this names another host.
        ['a path that starts with backslashes', '/\\\\example.com/moved.md'],
        ['a URL that does not parse', 'https://docs.apify.com%40example.com/moved.md'],
    ])('refuses a redirect to %s, without requesting its target', async (_form, location) => {
        const softFail = vi.spyOn(log, 'softFail');
        const requestedUrls = stubFetch({
            'https://docs.apify.com/platform/moved.md': { status: 301, location },
            'https://example.com/moved.md': { status: 200, body: 'example page' },
        });

        const { result } = await callFetchApifyDocs('https://docs.apify.com/platform/moved');

        expectSoftFailInvalidInput(result);
        expect(requestedUrls).toEqual(['https://docs.apify.com/platform/moved.md']);
        // The log line is how probing gets noticed, so it has to name the target.
        expect(softFail).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ location }));
    });

    it('gives up on a redirect loop', async () => {
        const requestedUrls = stubFetch({
            'https://crawlee.dev/docs/a.md': { status: 302, location: '/docs/b.md' },
            'https://crawlee.dev/docs/b.md': { status: 302, location: '/docs/a.md' },
        });

        const { result } = await callFetchApifyDocs('https://crawlee.dev/docs/a');

        expect(result.isError).toBe(true);
        expect(requestedUrls).toHaveLength(MAX_DOCS_REDIRECTS + 1);
    });
});

describe('fetch-apify-docs page size', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('refuses a page over the size limit', async () => {
        stubFetch({
            'https://docs.apify.com/platform/storage.md': { status: 200, body: 'a'.repeat(MAX_DOCS_PAGE_BYTES + 1) },
        });

        const { result, text } = await callFetchApifyDocs('https://docs.apify.com/platform/storage');

        expectSoftFailInvalidInput(result);
        expect(text.length).toBeLessThan(MAX_DOCS_PAGE_BYTES);
    });

    it('returns a page exactly at the size limit', async () => {
        stubFetch({
            'https://docs.apify.com/platform/limits.md': { status: 200, body: 'a'.repeat(MAX_DOCS_PAGE_BYTES) },
        });

        const { result } = await callFetchApifyDocs('https://docs.apify.com/platform/limits');

        expect(result.isError).toBeFalsy();
    });
});

describe('buildMarkdownUrl', () => {
    it.each([
        ['https://docs.apify.com', 'https://docs.apify.com/index.md'],
        ['https://docs.apify.com/', 'https://docs.apify.com/index.md'],
        ['https://crawlee.dev', 'https://crawlee.dev/index.md'],
        ['https://crawlee.dev/', 'https://crawlee.dev/index.md'],
        ['https://docs.apify.com/platform/actors/running', 'https://docs.apify.com/platform/actors/running.md'],
        ['https://docs.apify.com/platform/actors/running/', 'https://docs.apify.com/platform/actors/running.md'],
        ['https://docs.apify.com/academy', 'https://docs.apify.com/academy.md'],
        ['https://docs.apify.com/platform/actors/running#builds', 'https://docs.apify.com/platform/actors/running.md'],
    ])('%s → %s', (input, expected) => {
        expect(buildMarkdownUrl(input)).toBe(expected);
    });

    // Linear time takes well under a millisecond here; the bound only catches time that grows faster than the length.
    it('builds the URL for a 100,000-character path with a slash run inside it within a second', () => {
        const path = `${'/'.repeat(100_000)}a`;

        const startedAt = performance.now();
        expect(buildMarkdownUrl(`https://docs.apify.com${path}`)).toBe(`https://docs.apify.com${path}.md`);
        expect(performance.now() - startedAt).toBeLessThan(1000);
    });
});

describe('isAllowedDocsUrl', () => {
    it.each([
        'https://docs.apify.com',
        'https://docs.apify.com/',
        'https://docs.apify.com/platform/actors/running',
        'https://docs.apify.com/platform/actors/running#builds',
        'https://crawlee.dev',
        'https://crawlee.dev/docs/quick-start',
    ])('allows %s', (url) => {
        expect(isAllowedDocsUrl(url)).toBe(true);
    });

    it.each([
        // Bypasses called out in GHSA-jwp7-wg77-3w9v
        'https://docs.apify.com.evil.com/payload',
        'https://docs.apify.com.evil.com:8080/path',
        'https://docs.apify.com@evil.com/payload',
        // Other rejections
        'https://crawlee.dev.evil.com/',
        'https://evil.com/docs.apify.com',
        'http://docs.apify.com/',
        'https://docs.apify.com:8443/platform',
        'ftp://docs.apify.com/',
        // eslint-disable-next-line no-script-url
        'javascript:alert(1)',
        'not-a-url',
        '',
    ])('rejects %s', (url) => {
        expect(isAllowedDocsUrl(url)).toBe(false);
    });
});

describe('fetch-apify-docs', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('returns the page only as the JSON mirror of structuredContent', async () => {
        stubFetch({
            'https://docs.apify.com/platform/storage/dataset.md': {
                status: 200,
                body: '# Dataset\n\nStores structured results.',
            },
        });

        const { result } = await callFetchApifyDocs('https://docs.apify.com/platform/storage/dataset');

        expect(result.content).toHaveLength(1);
        expect(JSON.parse(textOf(result.content![0]))).toEqual(result.structuredContent);
    });
});
