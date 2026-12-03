import { z } from 'zod';

import log from '@apify/log';

import { ALLOWED_DOC_DOMAINS, HELPER_TOOLS } from '../../const.js';
import { fetchApifyDocsCache } from '../../state.js';
import type { InternalToolArgs, ToolDescriptionContext, ToolEntry, ToolInputSchema } from '../../types.js';
import { ALL_TOOLS_PRESENT, TOOL_TYPE } from '../../types.js';
import { compileSchema } from '../../utils/ajv.js';
import { stripTrailingChars } from '../../utils/generic.js';
import { logHttpError } from '../../utils/logging.js';
import { respondOk, respondServerError, respondUserError } from '../../utils/mcp.js';
import { fetchApifyDocsToolOutputSchema } from '../structured_output_schemas.js';

const fetchApifyDocsToolArgsSchema = z.object({
    url: z
        .string()
        .min(1)
        .describe(
            `URL of the Apify documentation page to fetch. This should be the full URL, including the protocol (e.g., https://docs.apify.com/).`,
        ),
});

const fetchApifyDocsToolInputSchema = z.toJSONSchema(fetchApifyDocsToolArgsSchema) as ToolInputSchema;

/**
 * Apify/Crawlee docs serve Markdown at `{path}.md`. We append `.md` to the pathname,
 * not the full URL string — otherwise bare-host URLs like `https://docs.apify.com`
 * would become `docs.apify.com.md` (a DNS lookup, not a path).
 */
export function buildMarkdownUrl(url: string): string {
    const parsed = new URL(url);
    parsed.hash = '';
    const path = stripTrailingChars(parsed.pathname, '/');
    parsed.pathname = path ? `${path}.md` : '/index.md';
    return parsed.toString();
}

const ALLOWED_DOC_HOSTS: ReadonlySet<string> = new Set(ALLOWED_DOC_DOMAINS.map((d) => new URL(d).hostname));

// `startsWith` on the raw URL is bypassable via `https://docs.apify.com.evil.com/`
// or `https://docs.apify.com@evil.com/` — parse and compare the hostname (default port only) instead.
export function isAllowedDocsUrl(url: string): boolean {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return false;
    }
    if (parsed.protocol !== 'https:') return false;
    return parsed.port === '' && ALLOWED_DOC_HOSTS.has(parsed.hostname);
}

/** Redirects followed for one docs page; old versioned Crawlee URLs take two. */
export const MAX_DOCS_REDIRECTS = 2;

/**
 * Largest docs page returned. The largest page in the docs sitemaps is about 290 kB, while
 * `llms-full.txt` on docs.apify.com is 46 MB and a docs redirect can lead to it. Each page is
 * cached, so memory use is bounded by this limit times the cache size.
 */
export const MAX_DOCS_PAGE_BYTES = 1024 * 1024;

/** How long one docs page may take, redirects and body included; MCP clients stop waiting for a tool call after 60 seconds. */
const DOCS_FETCH_TIMEOUT_MS = 30_000;

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/**
 * Fetches a docs page, requesting only URLs that pass `isAllowedDocsUrl`; plain `fetch` follows a
 * redirect to any host. Returns `undefined` when a redirect leaves the docs and throws after
 * `MAX_DOCS_REDIRECTS` redirects.
 */
async function fetchDocsPage(url: string, signal: AbortSignal): Promise<Response | undefined> {
    let currentUrl = url;
    for (let redirectCount = 0; ; redirectCount++) {
        if (!isAllowedDocsUrl(currentUrl)) return undefined;
        const response = await fetch(currentUrl, { redirect: 'manual', signal });
        const location = response.headers.get('location');
        if (!REDIRECT_STATUSES.has(response.status) || location === null) return response;
        await response.body?.cancel();
        if (redirectCount === MAX_DOCS_REDIRECTS) throw new Error(`Too many redirects (limit ${MAX_DOCS_REDIRECTS})`);
        // Resolved the way `fetch` resolves it, so the checked string is the one requested.
        // A Location that does not parse is refused like one that leaves the docs.
        const redirectUrl = URL.canParse(location, currentUrl) ? new URL(location, currentUrl).href : undefined;
        if (redirectUrl === undefined || !isAllowedDocsUrl(redirectUrl)) {
            log.softFail('[fetch-apify-docs] Redirect leaves the docs hosts', {
                url: currentUrl,
                location,
                redirectUrl,
            });
            return undefined;
        }
        currentUrl = redirectUrl;
    }
}

/** Reads the body as text, or returns `undefined` and stops the download once it passes `MAX_DOCS_PAGE_BYTES`. */
async function readDocsPage(response: Response): Promise<string | undefined> {
    if (!response.body) return '';
    const decoder = new TextDecoder();
    let text = '';
    let byteCount = 0;
    for await (const chunk of response.body) {
        byteCount += chunk.byteLength;
        // Leaving the loop cancels the stream.
        if (byteCount > MAX_DOCS_PAGE_BYTES) return undefined;
        text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
}

function buildFetchErrorMessage(url: string, detail: string): string {
    return `Failed to fetch the documentation page at "${url}". ${detail} \
Please verify the URL is correct and accessible. \
You can search for available documentation pages using the ${HELPER_TOOLS.DOCS_SEARCH} tool.`;
}

function buildDescription({ hasTool }: ToolDescriptionContext): string {
    return `Fetch the full content of an Apify or Crawlee documentation page by its URL.
${hasTool(HELPER_TOOLS.DOCS_SEARCH) ? `Use this after finding a relevant page with the ${HELPER_TOOLS.DOCS_SEARCH} tool.\n` : ''}
USAGE:
- Use when you need the complete content of a specific docs page for detailed answers.

USAGE EXAMPLES:
- user_input: Fetch https://docs.apify.com/platform/actors/running#builds
- user_input: Fetch https://docs.apify.com/academy
- user_input: Fetch https://crawlee.dev/docs/guides/basic-concepts`;
}

export const fetchApifyDocs: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.DOCS_FETCH,
    title: 'Fetch Apify docs',
    description: buildDescription(ALL_TOOLS_PRESENT),
    buildDescription,
    inputSchema: fetchApifyDocsToolInputSchema,
    outputSchema: fetchApifyDocsToolOutputSchema,
    ajvValidate: compileSchema(fetchApifyDocsToolInputSchema),
    annotations: {
        title: 'Fetch Apify docs',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args } = toolArgs;

        const parsed = fetchApifyDocsToolArgsSchema.parse(args);
        const url = parsed.url.trim();

        // Allow URLs from Apify and Crawlee documentation
        const isAllowedDomain = isAllowedDocsUrl(url);

        if (!isAllowedDomain) {
            log.softFail(`[fetch-apify-docs] Invalid URL domain: ${url}`);
            return respondUserError(
                `Invalid URL: "${url}". \
Only documentation URLs from Apify and Crawlee are allowed \
(starting with ${ALLOWED_DOC_DOMAINS.map((d) => `"${d}"`).join(' or ')}). \
Please provide a valid documentation URL. \
You can find documentation URLs using the ${HELPER_TOOLS.DOCS_SEARCH} tool.`,
            );
        }

        // Cache by URL without fragment to avoid fetching the same page multiple times
        const urlWithoutFragment = url.split('#')[0];
        let markdown = fetchApifyDocsCache.get(urlWithoutFragment);

        if (!markdown) {
            const mdUrl = buildMarkdownUrl(urlWithoutFragment);
            try {
                const signal = AbortSignal.timeout(DOCS_FETCH_TIMEOUT_MS);
                const response = await fetchDocsPage(mdUrl, signal);
                if (!response) {
                    return respondUserError(
                        buildFetchErrorMessage(url, 'It redirects outside the Apify and Crawlee documentation.'),
                    );
                }
                if (!response.ok) {
                    const error = Object.assign(new Error(`HTTP ${response.status} ${response.statusText}`), {
                        statusCode: response.status,
                    });
                    logHttpError(error, 'Failed to fetch the documentation page', {
                        url: mdUrl,
                        statusText: response.statusText,
                    });
                    return respondServerError(
                        buildFetchErrorMessage(url, `HTTP Status: ${response.status} ${response.statusText}.`),
                        { error },
                    );
                }
                const page = await readDocsPage(response);
                if (page === undefined) {
                    log.softFail('[fetch-apify-docs] Page over the size limit', { url: mdUrl });
                    return respondUserError(
                        buildFetchErrorMessage(url, `The page is larger than ${MAX_DOCS_PAGE_BYTES} bytes.`),
                    );
                }
                markdown = page;
                fetchApifyDocsCache.set(urlWithoutFragment, markdown);
            } catch (error) {
                logHttpError(error, 'Failed to fetch the documentation page', { url: mdUrl });
                // A thrown fetch (network/DNS, no statusCode) is a server failure, so classify it FAILED + INTERNAL_ERROR.
                return respondServerError(
                    buildFetchErrorMessage(url, `Error: ${error instanceof Error ? error.message : String(error)}.`),
                    { error },
                );
            }
        }

        return respondOk(`Fetched content from ${url}:\n\n${markdown}`, {
            structuredContent: { url, content: markdown },
        });
    },
} as const);
