import { McpUiResourceMetaSchema, McpUiToolMetaSchema } from '@modelcontextprotocol/ext-apps';
import { expect } from 'vitest';

import { RESOURCE_MIME_TYPE, SERVER_MODE_AUTO_DETECTION_ENABLED } from '@apify/actors-mcp-server/internals/test-kit.js';

import { ACTOR_NORMAL_MODE, expectWidgetToolMeta, getToolNames, withClient } from '../helpers.js';
import type { Case } from '../types.js';

// The default tool set serves only search-actors-widget and fetch-actor-details-widget.
const WIDGET_TOOL_NAMES = [
    'call-actor-widget',
    'get-actor-run-widget',
    'search-actors-widget',
    'fetch-actor-details-widget',
];
const WIDGET_RESOURCE_URIS = ['ui://widget/search-actors.html', 'ui://widget/actor-run.html'];
const UI_RESOURCE_PERMISSIONS = ['camera', 'microphone', 'geolocation', 'clipboardWrite'];

/**
 * Asserts a widget resource's `_meta.ui` against the MCP Apps spec. `McpUiResourceMetaSchema` checks
 * value types but strips unknown keys and accepts empty strings, so those rules are asserted here.
 */
function expectValidUiResourceMeta(ui: unknown, uri: string): void {
    expect(McpUiResourceMetaSchema.safeParse(ui).error, uri).toBeUndefined();
    const { csp, permissions, domain } = ui as {
        csp?: Record<string, string[]>;
        permissions?: Record<string, unknown>;
        domain?: string;
    };
    for (const domains of Object.values(csp ?? {})) {
        for (const cspDomain of domains) expect(cspDomain, uri).not.toBe('');
    }
    for (const permission of Object.keys(permissions ?? {})) expect(UI_RESOURCE_PERMISSIONS).toContain(permission);
    if (domain !== undefined) expect(domain, uri).not.toBe('');
}

/** Apps-mode widgets + auto server-mode from client capabilities. */
export const appsCases: Case[] = [
    {
        name: 'should render widget payload via fetch-actor-details-widget in apps mode',
        isDeploymentTest: false,
        run: withClient({ tools: ['actors'], serverMode: 'apps' }, async (client) => {
            // fetch-actor-details-widget is only available in apps mode
            const result = await client.callTool({
                name: 'fetch-actor-details-widget',
                arguments: { actor: ACTOR_NORMAL_MODE },
            });

            expect(result.content).toBeDefined();
            const content = result.content as { text: string }[];
            const allText = content.map((item) => item.text).join('\n');

            // Widget tool returns a short text pointer to the rendered widget
            expect(allText).toContain('Actor information');
            expect(allText).toContain('interactive widget');

            const structured = result.structuredContent as {
                actorDetails?: { actorInfo?: unknown; readme?: string };
            };
            expect(structured.actorDetails).toBeDefined();
            expect(structured.actorDetails!.actorInfo).toBeDefined();
            expect(typeof structured.actorDetails!.readme).toBe('string');
            expect(structured.actorDetails!.readme!.length).toBeGreaterThan(0);
        }),
    },
    {
        name: 'auto mode: client advertising UI capability receives apps-mode tools with widget metadata',
        isDeploymentTest: false,
        skipIf: () => !SERVER_MODE_AUTO_DETECTION_ENABLED,
        // serverMode omitted → server defaults to 'auto'; client sends UI capability → server resolves to 'apps'
        run: withClient(
            {
                clientCapabilities: {
                    extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [RESOURCE_MIME_TYPE] } },
                },
            },
            async (client) => {
                const tools = await client.listTools();
                expectWidgetToolMeta(tools);
            },
        ),
    },
    {
        // serverMode omitted → server defaults to 'auto'; client sends no UI capability → server resolves to 'default'
        name: 'auto mode: client without UI capability receives default-mode tools without widget metadata',
        isDeploymentTest: false,
        run: withClient(undefined, async (client) => {
            const tools = await client.listTools();
            const toolNames = getToolNames(tools);

            expect(toolNames).not.toContain('search-actors-widget');
            expect(toolNames).not.toContain('fetch-actor-details-widget');
            for (const toolName of ['search-actors', 'fetch-actor-details', 'call-actor']) {
                const tool = tools.tools.find((t) => t.name === toolName);
                expect(tool).toBeDefined();
                expect((tool?._meta as Record<string, unknown> | undefined)?.ui).toBeUndefined();
            }
        }),
    },
    {
        name: 'should return required structuredContent fields for ActorSearch widget (search-actors-widget)',
        isDeploymentTest: false,
        run: withClient({ tools: ['actors'], serverMode: 'apps' }, async (client) => {
            const result = await client.callTool({
                name: 'search-actors-widget',
                arguments: { keywords: 'python', limit: 5 },
            });

            const content = result as {
                structuredContent?: { actors: Record<string, unknown>[]; widgetActors?: Record<string, unknown>[] };
            };

            expect(content.structuredContent).toBeDefined();
            expect(Array.isArray(content.structuredContent?.actors)).toBe(true);

            // Check widgetActors presence in apps mode
            expect(Array.isArray(content.structuredContent?.widgetActors)).toBe(true);

            // Check first widget actor for required fields
            if (content.structuredContent!.widgetActors && content.structuredContent!.widgetActors.length > 0) {
                const actor = content.structuredContent!.widgetActors[0];
                expect(actor).toHaveProperty('id');
                expect(actor).toHaveProperty('name');
                expect(actor).toHaveProperty('username');
                expect(actor).toHaveProperty('description');
            }
        }),
    },
    {
        name: 'should return required structuredContent fields for ActorSearchDetail widget (fetch-actor-details-widget)',
        isDeploymentTest: false,
        run: withClient({ tools: ['actors'], serverMode: 'apps' }, async (client) => {
            const result = await client.callTool({
                name: 'fetch-actor-details-widget',
                arguments: { actor: ACTOR_NORMAL_MODE },
            });

            const content = result as {
                structuredContent?: {
                    actorDetails?: {
                        actorInfo: { id: string; name: string; username: string; description: string };
                        actorCard: string;
                        readme: string;
                    };
                };
            };

            expect(content.structuredContent).toBeDefined();
            expect(content.structuredContent?.actorDetails).toBeDefined();

            const details = content.structuredContent!.actorDetails!;
            expect(typeof details.actorCard).toBe('string');

            // Apps widget path always returns full readme
            expect(details.readme).toBeDefined();
            expect(typeof details.readme).toBe('string');

            expect(details.actorInfo).toHaveProperty('id');
            expect(details.actorInfo).toHaveProperty('name');
            expect(details.actorInfo).toHaveProperty('username');
            expect(details.actorInfo).toHaveProperty('description');
        }),
    },
    {
        // call-actor-widget/get-actor-run-widget are not auto-paired (unlike search/details); confirm
        // each still loads and renders its instruction text via explicit ?tools= selection alone.
        name: '?tools=get-actor-run-widget alone: widget tool loads, server instructions carry its paragraph',
        isDeploymentTest: false,
        run: withClient({ tools: ['get-actor-run-widget'], serverMode: 'apps' }, async (client) => {
            const toolNames = getToolNames(await client.listTools());
            expect(toolNames).toContain('get-actor-run-widget');
            expect(toolNames).not.toContain('get-actor-run'); // widget-only, no base auto-added

            const instructions = client.getInstructions();
            expect(instructions).toContain('Widget workflow');
            expect(instructions).toContain('get-actor-run-widget');
        }),
    },
    {
        name: '?tools=call-actor,call-actor-widget: call-actor description carries the WIDGET ALTERNATIVE text',
        isDeploymentTest: false,
        run: withClient({ tools: ['call-actor', 'call-actor-widget'], serverMode: 'apps' }, async (client) => {
            const tools = await client.listTools();
            const toolNames = getToolNames(tools);
            expect(toolNames).toContain('call-actor');
            expect(toolNames).toContain('call-actor-widget');

            const callActorTool = tools.tools.find((t) => t.name === 'call-actor');
            expect(callActorTool?.description).toContain('WIDGET ALTERNATIVE');
            expect(callActorTool?.description).toContain('call-actor-widget');
        }),
    },
    {
        name: '?tools=call-actor-widget alone: call-actor absent, widget tool still selectable and functional-shaped',
        isDeploymentTest: false,
        run: withClient({ tools: ['call-actor-widget'], serverMode: 'apps' }, async (client) => {
            const toolNames = getToolNames(await client.listTools());
            expect(toolNames).toContain('call-actor-widget');
            expect(toolNames).not.toContain('call-actor'); // widget-only, no base auto-added

            const instructions = client.getInstructions();
            expect(instructions).not.toContain('WIDGET ALTERNATIVE'); // that bullet lives on call-actor's own description, absent here
        }),
    },
    {
        // Regression: call-actor-widget's own bundle claim used to short-circuit past
        // get-actor-run-widget's exclusion, silently adding get-actor-run to this exact combination.
        name: '?tools=call-actor-widget,get-actor-run-widget: neither base auto-added, run-workflow helpers still load',
        isDeploymentTest: false,
        run: withClient(
            { tools: ['call-actor-widget', 'get-actor-run-widget'], serverMode: 'apps' },
            async (client) => {
                const toolNames = getToolNames(await client.listTools());
                expect(toolNames).toContain('call-actor-widget');
                expect(toolNames).toContain('get-actor-run-widget');
                expect(toolNames).not.toContain('call-actor');
                expect(toolNames).not.toContain('get-actor-run');
                expect(toolNames).toContain('get-dataset-items');
                expect(toolNames).toContain('get-key-value-store-record');
                expect(toolNames).toContain('abort-actor-run');

                const instructions = client.getInstructions();
                expect(instructions).toContain('call-actor-widget');
                expect(instructions).toContain('get-actor-run-widget');
            },
        ),
    },
    {
        // URIs are literals, not imports from WIDGET_REGISTRY: clients persist these exact strings,
        // so a rename has to fail here instead of silently following the constant.
        name: 'lists widget resources via resources/list in apps mode',
        isDeploymentTest: false,
        run: withClient({ tools: ['actors'], serverMode: 'apps' }, async (client) => {
            const { resources } = await client.listResources();

            for (const uri of WIDGET_RESOURCE_URIS) {
                const resource = resources.find((r) => r.uri === uri);

                expect(resource, `missing widget resource ${uri}`).toBeDefined();
                expect(resource?.mimeType).toBe(RESOURCE_MIME_TYPE);
                expect((resource?._meta as { ui?: { resourceUri?: string } } | undefined)?.ui?.resourceUri).toBe(uri);
                // Omitted on purpose: alongside `ui.resourceUri` it makes MCP Jam's detectUIType()
                // pick the legacy ChatGPT renderer, which does not speak JSON-RPC. See widgets.ts.
                expect(resource?._meta).not.toHaveProperty('openai/outputTemplate');
            }
        }),
    },
    {
        name: 'omits widget resources from resources/list in default mode',
        isDeploymentTest: false,
        run: withClient({ tools: ['actors'], serverMode: 'default' }, async (client) => {
            const { resources } = await client.listResources();
            expect(resources).toEqual([]);
        }),
    },
    {
        // MCP Apps spec rules for tools/list, after `mcpjam apps conformance` (see apify-mcp-server#1201).
        name: 'serves every widget tool with valid MCP Apps tool metadata in apps mode',
        isDeploymentTest: true,
        run: withClient({ tools: WIDGET_TOOL_NAMES, serverMode: 'apps' }, async (client) => {
            const { tools } = await client.listTools();

            for (const toolName of WIDGET_TOOL_NAMES) {
                const tool = tools.find((t) => t.name === toolName);
                expect(tool, `missing widget tool ${toolName}`).toBeDefined();
                expect(tool?.inputSchema.type).toBe('object');

                // The schema rejects wrong types, but accepts any resourceUri and an empty visibility array.
                const ui = tool?._meta?.ui as { resourceUri?: string; visibility?: string[] } | undefined;
                expect(McpUiToolMetaSchema.safeParse(ui).error, toolName).toBeUndefined();
                expect(WIDGET_RESOURCE_URIS, toolName).toContain(ui?.resourceUri);
                if (ui?.visibility !== undefined) expect(ui.visibility.length, toolName).toBeGreaterThan(0);
            }
        }),
    },
    {
        // MCP Apps spec rules for resources/read, after `mcpjam apps conformance` (see apify-mcp-server#1201).
        name: 'reads every widget resource as one MCP Apps HTML content in apps mode',
        isDeploymentTest: true,
        run: withClient({ tools: ['actors'], serverMode: 'apps' }, async (client) => {
            for (const uri of WIDGET_RESOURCE_URIS) {
                const { contents } = await client.readResource({ uri });
                expect(contents, uri).toHaveLength(1);
                const content = contents[0] as {
                    uri: string;
                    mimeType?: string;
                    text?: string;
                    blob?: string;
                    _meta?: { ui?: { resourceUri?: string } };
                };

                expect(content.uri).toBe(uri);
                expect(content.mimeType).toBe(RESOURCE_MIME_TYPE);
                expect(content.blob, uri).toBeUndefined();
                expect(content.text, uri).toMatch(/^<!DOCTYPE html>/);
                expect(content._meta?.ui?.resourceUri).toBe(uri);
                expectValidUiResourceMeta(content._meta?.ui, uri);
            }
        }),
    },
];
