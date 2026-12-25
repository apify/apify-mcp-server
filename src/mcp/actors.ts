import type { ActorDefinition } from 'apify-client';

import log from '@apify/log';

import { getApifyAPIBaseUrl } from '../apify_client.js';
import type { Actor, ActorDefinitionPruned } from '../types.js';
import { parseCommaSeparatedList } from '../utils/generic.js';
import { MCP_STREAMABLE_ENDPOINT } from './const.js';

/**
 * Returns the MCP endpoint path an Actor declares in `webServerMcpPath`, or null when it declares none.
 *
 * Actors may list several comma-separated endpoints, typically a legacy SSE one next to `/mcp`.
 * Only an exact `/mcp` match is preferred; any other spelling falls back to the first listed path.
 */
export function getActorMCPServerPath(actorDefinition: ActorDefinition | ActorDefinitionPruned): string | null {
    if ('webServerMcpPath' in actorDefinition && typeof actorDefinition.webServerMcpPath === 'string') {
        const webServerMcpPath = actorDefinition.webServerMcpPath.trim();

        const paths = parseCommaSeparatedList(webServerMcpPath);
        if (paths.length === 1) {
            return paths[0];
        }

        const streamablePath = paths.find((path) => path === MCP_STREAMABLE_ENDPOINT);
        if (streamablePath) {
            return streamablePath;
        }
        return paths[0];
    }

    return null;
}

/** The platform serves Server Actors on https subdomains of this domain. */
const SERVER_ACTOR_DOMAIN = 'apify.actor';

function isLoopbackHost(hostname: string): boolean {
    return hostname === 'localhost' || hostname.endsWith('.localhost') || ['127.0.0.1', '[::1]'].includes(hostname);
}

/**
 * Whether requests carrying the caller's token may go to `serverUrl`: an https subdomain of the Server Actor
 * domain on the default port, or, only when `apiBaseUrl` is itself on a loopback host (local development),
 * a loopback host. Credentials in the URL are refused.
 *
 * A second guard: the platform assigns `standbyUrl`, so a genuine Actor always passes. It holds when a response
 * that is not an Actor is read as one.
 */
function isAllowedServerActorUrl(serverUrl: URL, apiBaseUrl: string): boolean {
    if (serverUrl.username || serverUrl.password) return false;
    if (serverUrl.protocol === 'https:' && !serverUrl.port && serverUrl.hostname.endsWith(`.${SERVER_ACTOR_DOMAIN}`)) {
        return true;
    }
    return (
        ['http:', 'https:'].includes(serverUrl.protocol) &&
        isLoopbackHost(serverUrl.hostname) &&
        URL.canParse(apiBaseUrl) &&
        isLoopbackHost(new URL(apiBaseUrl).hostname)
    );
}

/**
 * Resolves `path` against the Actor's platform-assigned `standbyUrl` (absent when Actor Standby is off).
 *
 * `path` is publisher-controlled, and the caller's Apify token goes to whatever host the result names. On the
 * standby origin that host is the Apify platform, which authenticates the caller with the token and removes it
 * before the request reaches the Actor's code. Any other host would receive the token as sent. A crafted
 * path (`@host/...`, `.host/...`, `//host/...`, `https://host/...`) could point the token at a third-party host,
 * so `url` is null when the path leaves the standby origin or does not parse. Returns null when the Actor has no
 * valid standby URL, or one that `isAllowedServerActorUrl` refuses; don't build a fallback hostname from the Actor
 * ID: the platform never assigned it. `apiBaseUrl` is the server's API origin (`ApifyClient.platformUrls`).
 */
export function resolveOnStandbyOrigin(
    actor: Pick<Actor, 'standbyUrl'>,
    path: string,
    apiBaseUrl = getApifyAPIBaseUrl(),
): { standbyOrigin: string; url: URL | null } | null {
    if (!actor.standbyUrl || !URL.canParse(actor.standbyUrl)) return null;
    // Compare origins produced by the same parser; a raw-string comparison would miss case and default-port
    // differences.
    const standby = new URL(actor.standbyUrl);
    if (!isAllowedServerActorUrl(standby, apiBaseUrl)) {
        log.warning('Server Actor URL is outside the Server Actor domain; nothing is sent to it', {
            serverActorOrigin: standby.origin,
        });
        return null;
    }
    const url = URL.canParse(path, standby.href) ? new URL(path, standby) : null;
    return { standbyOrigin: standby.origin, url: url?.origin === standby.origin ? url : null };
}

/** Returns the Actor's MCP server URL: `mcpServerPath` (its `webServerMcpPath`) resolved by `resolveOnStandbyOrigin`. */
export async function getActorMCPServerURL(
    actor: Pick<Actor, 'id' | 'standbyUrl'>,
    mcpServerPath: string,
    apiBaseUrl?: string,
): Promise<string> {
    const resolved = resolveOnStandbyOrigin(actor, mcpServerPath, apiBaseUrl);
    if (!resolved) {
        throw new Error(
            `Actor ${actor.id} has no valid standby URL in its Actor Standby configuration, so its MCP server cannot be reached`,
        );
    }
    const { url } = resolved;
    if (!url) throw new Error(`Actor ${actor.id} declares a webServerMcpPath that resolves outside its standby origin`);
    // `origin` excludes userinfo, so `https://user:pass@<standby host>/mcp` passes the origin check; drop it here.
    url.username = '';
    url.password = '';
    return url.toString();
}
