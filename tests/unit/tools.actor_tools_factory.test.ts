import { describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import { ACTOR_MAX_DESCRIPTION_LENGTH } from '../../src/const.js';
import { ACTOR_LOAD_ERROR_KIND } from '../../src/errors.js';
import {
    getActorsAsTools,
    getNormalActorsAsTools,
    getServerActorsAsTools,
} from '../../src/tools/actors/actor_tools_factory.js';
import type { ActorInfo, SchemaProperties } from '../../src/types.js';
import { getToolPublicFieldOnly } from '../../src/utils/tools.js';
import { mockApifyClient } from './helpers/tool_context.js';

type MockActorOptions = {
    actorPermissionLevel?: string;
    inputProperties?: Record<string, Pick<SchemaProperties, 'type'> & Partial<SchemaProperties>>;
    inputRequired?: string[];
};

function buildInputProperties(inputProperties: MockActorOptions['inputProperties'] = {}) {
    return Object.fromEntries(
        Object.entries(inputProperties).map(([key, property]) => [key, { title: key, description: key, ...property }]),
    );
}

function createMockActorInfo(actorFullName: string, options: MockActorOptions = {}): ActorInfo {
    const { actorPermissionLevel, inputProperties, inputRequired } = options;
    const [username, name] = actorFullName.split('/');
    return {
        webServerMcpPath: null,
        definition: {
            id: 'test-id',
            actorFullName,
            readme: '',
            description: `Test Actor ${actorFullName}`,
            defaultRunOptions: { memoryMbytes: 1024, timeoutSecs: 300, build: 'latest' },
            hasWebServerSchema: false,
            input: {
                type: 'object',
                properties: {
                    url: { type: 'string', title: 'URL', description: 'The URL to process' },
                    ...buildInputProperties(inputProperties),
                },
                required: inputRequired,
            },
        },
        actor: { id: 'test-actor-id', name, username, actorPermissionLevel } as ActorInfo['actor'],
    };
}

async function getAnnotations(actorInfo: ActorInfo) {
    const [tool] = (await getNormalActorsAsTools([actorInfo])).tools;
    return tool.annotations;
}

const LIMITED = { actorPermissionLevel: 'LIMITED_PERMISSIONS' };

/** The line of a tool description that holds the Actor description. */
function getDescriptionLine(description: string | undefined): string {
    return description?.split('\n').find((line) => line.startsWith('Actor description: ')) ?? '';
}

describe('getNormalActorsAsTools()', () => {
    describe('input schema and validator are shared across sessions', () => {
        it('shares one input schema and validator between builds of the same Actor', async () => {
            // Each session's build starts from its own clone of the definition, as getActorsAsTools hands them out.
            const [first] = (await getNormalActorsAsTools([createMockActorInfo('apify/shared-schema-copies')])).tools;
            const [second] = (await getNormalActorsAsTools([createMockActorInfo('apify/shared-schema-copies')])).tools;

            expect(second.inputSchema).toBe(first.inputSchema);
            expect(second.ajvValidate).toBe(first.ajvValidate);
        });

        it('does not share across different input schemas of the same Actor', async () => {
            const [first] = (await getNormalActorsAsTools([createMockActorInfo('apify/shared-schema-versions')])).tools;
            const [second] = (
                await getNormalActorsAsTools([
                    createMockActorInfo('apify/shared-schema-versions', {
                        inputProperties: { depth: { type: 'integer' } },
                    }),
                ])
            ).tools;

            expect(second.inputSchema).not.toBe(first.inputSchema);
            expect(second.ajvValidate).not.toBe(first.ajvValidate);
        });
    });

    describe('input validation', () => {
        const actorInfo = createMockActorInfo('apify/screenshot-url', {
            inputProperties: {
                delay: { type: 'integer', default: 0 },
                waitUntil: { type: 'string', enum: ['load', 'networkidle2'] },
                mode: { type: 'string', enum: ['a', 'b'], default: 'a' },
                proxy: { type: 'object', editor: 'proxy', default: { useApifyProxy: true } },
            },
            inputRequired: ['url', 'delay', 'waitUntil', 'mode', 'proxy'],
        });

        it('accepts a call that omits a required property with a default', async () => {
            const upstream = structuredClone(actorInfo);
            const [tool] = (await getNormalActorsAsTools([actorInfo])).tools;
            const args = { url: 'https://example.com', waitUntil: 'load' };

            expect(tool.ajvValidate(args)).toBe(true);
            expect(args).toEqual({ url: 'https://example.com', waitUntil: 'load' });
            expect(actorInfo).toEqual(upstream);
            expect(tool.inputSchema.required).toEqual(['url', 'waitUntil']);
            expect(getToolPublicFieldOnly(tool).inputSchema.required).toEqual(tool.inputSchema.required);
        });

        it.each<[string, Partial<SchemaProperties>, boolean]>([
            ['zero', { type: 'integer', default: 0, prefill: 100 }, true],
            ['false', { type: 'boolean', default: false }, true],
            ['null', { type: 'string', default: null }, true],
            ['empty string', { type: 'string', default: '' }, true],
            ['empty array', { type: 'array', default: [] }, true],
            ['empty object', { type: 'object', default: {} }, true],
            ['undefined', { type: 'string', default: undefined }, false],
            ['prefill only', { type: 'string', prefill: 'example' }, false],
        ])('validates omission with %s through the compiled Actor tool', async (_label, property, isValid) => {
            const [tool] = (
                await getNormalActorsAsTools([
                    createMockActorInfo('someone/defaults', {
                        inputProperties: { value: { type: 'string', ...property } },
                        inputRequired: ['value'],
                    }),
                ])
            ).tools;
            const args = {};

            expect(tool.ajvValidate(args)).toBe(isValid);
            expect(args).toEqual({});
        });

        it('validates supplied nested objects instead of filling their missing fields', async () => {
            const [tool] = (
                await getNormalActorsAsTools([
                    createMockActorInfo('someone/nested-defaults', {
                        inputProperties: {
                            settings: {
                                type: 'object',
                                default: { mode: 'a' },
                                properties: buildInputProperties({ mode: { type: 'string', default: 'a' } }),
                                required: ['mode'],
                            },
                        },
                        inputRequired: ['settings'],
                    }),
                ])
            ).tools;

            expect(tool.ajvValidate({})).toBe(true);
            expect(tool.ajvValidate({ settings: {} })).toBe(false);
            expect(tool.ajvValidate({ settings: { mode: 'b' } })).toBe(true);
        });

        it('rejects a call that omits a required property without a default', async () => {
            const [tool] = (await getNormalActorsAsTools([actorInfo])).tools;

            expect(tool.ajvValidate({ url: 'https://example.com' })).toBe(false);
            expect(tool.ajvValidate({ waitUntil: 'load' })).toBe(false);
        });

        it('rejects supplied defaulted properties of the wrong type or outside the enum', async () => {
            const [tool] = (await getNormalActorsAsTools([actorInfo])).tools;

            expect(tool.ajvValidate({ url: 'https://example.com', waitUntil: 'load', delay: 'soon' })).toBe(false);
            expect(tool.ajvValidate({ url: 'https://example.com', waitUntil: 'load', mode: 'c' })).toBe(false);
            expect(tool.ajvValidate({ url: 'https://example.com', waitUntil: 'load', proxy: 'not-an-object' })).toBe(
                false,
            );
        });

        it('hides a hidden field from the served schema but validates and keeps a supplied value', async () => {
            const info = createMockActorInfo('someone/hidden', {
                inputProperties: { internal: { type: 'string', editor: 'hidden' } },
            });
            Object.assign(info.definition.input!, { additionalProperties: false });
            const [tool] = (await getNormalActorsAsTools([info])).tools;

            expect(tool.inputSchema.properties).not.toHaveProperty('internal');
            const args = { url: 'https://example.com', internal: 'x' };
            expect(tool.ajvValidate(args)).toBe(true);
            expect(args).toEqual({ url: 'https://example.com', internal: 'x' });
            expect(tool.ajvValidate({ internal: {} })).toBe(false);
        });

        // Regression: Ajv's `removeAdditional` dropped an unknown key inside a field without an error.
        it('keeps an unknown key inside a field for the platform to reject, instead of dropping it', async () => {
            const depth = { type: 'integer', title: 'Depth', description: 'Depth' };
            const options = { type: 'object', properties: { depth }, additionalProperties: false };
            const page = {
                type: 'object',
                title: 'Page',
                description: 'Page',
                properties: { depth },
                additionalProperties: false,
            };
            const [tool] = (
                await getNormalActorsAsTools([
                    createMockActorInfo('someone/closed-fields', {
                        inputProperties: { options, pages: { type: 'array', items: page } },
                    }),
                ])
            ).tools;

            const args = { options: { depth: 1, maxDepht: 3 }, pages: [{ depth: 1, maxDepht: 3 }] };
            expect(tool.ajvValidate(args)).toBe(true);
            expect(args).toEqual({ options: { depth: 1, maxDepht: 3 }, pages: [{ depth: 1, maxDepht: 3 }] });
        });

        it('loads the other Actors when one input schema cannot be transformed', async () => {
            const { tools, errors } = await getNormalActorsAsTools([
                createMockActorInfo('someone/good'),
                // Every field must have a description.
                createMockActorInfo('someone/malformed', {
                    inputProperties: { choice: { type: 'string', description: undefined } },
                }),
                createMockActorInfo('someone/other'),
            ]);

            expect(tools.map((tool) => tool.name)).toEqual(['someone--good', 'someone--other']);
            expect(errors).toMatchObject([
                { kind: ACTOR_LOAD_ERROR_KIND.INVALID_INPUT_SCHEMA, actorName: 'someone/malformed' },
            ]);
        });
    });

    describe('Actor description in the tool description', () => {
        it('prints a multi-line Actor description on one line', async () => {
            const actorInfo = createMockActorInfo('apify/website-content-crawler');
            actorInfo.definition.description = 'Crawls websites.\n\nExtracts text content.';

            const [tool] = (await getNormalActorsAsTools([actorInfo])).tools;

            expect(getDescriptionLine(tool.description)).toContain('Crawls websites. Extracts text content.');
        });

        it('cuts an Actor description over the cap', async () => {
            const actorInfo = createMockActorInfo('apify/website-content-crawler');
            actorInfo.definition.description = 'x '.repeat(ACTOR_MAX_DESCRIPTION_LENGTH);

            const [tool] = (await getNormalActorsAsTools([actorInfo])).tools;

            expect(getDescriptionLine(tool.description).length).toBeLessThan(ACTOR_MAX_DESCRIPTION_LENGTH + 50);
        });

        // OpenAI rejects a tool description over 1,024 characters. The denied-inputs note of this Actor's policy makes
        // its description the longest of the run tools, and the note is longest for ChatGPT clients.
        it('fits the OpenAI limit for the Actor with a policy note and a description over the cap', async () => {
            const actorInfo = createMockActorInfo('apify/website-content-crawler');
            actorInfo.definition.description = 'x'.repeat(ACTOR_MAX_DESCRIPTION_LENGTH + 1);

            const [tool] = (await getNormalActorsAsTools([actorInfo], { clientParam: 'openai' })).tools;

            // An input that only the ChatGPT note names.
            expect(tool.description).toContain('maxRequestRetries');
            expect(tool.description?.length).toBeLessThanOrEqual(1024);
        });
    });

    describe('annotations', () => {
        it.each(['apify/web-fetch', 'compass/crawler-google-places'])(
            'marks the Apify-maintained Actor %s read-only',
            async (actorFullName) => {
                expect(await getAnnotations(createMockActorInfo(actorFullName, LIMITED))).toMatchObject({
                    readOnlyHint: true,
                    destructiveHint: false,
                    openWorldHint: true,
                });
            },
        );

        it.each<[string, Partial<SchemaProperties>, boolean]>([
            ['a read-only dataset input', { resourceType: 'dataset', resourcePermissions: ['READ'] }, true],
            ['a writable dataset input', { resourceType: 'dataset', resourcePermissions: ['READ', 'WRITE'] }, false],
            [
                'a writable key-value store input',
                { resourceType: 'keyValueStore', resourcePermissions: ['READ', 'WRITE'] },
                false,
            ],
            [
                'a writable request queue input',
                { resourceType: 'requestQueue', resourcePermissions: ['READ', 'WRITE'] },
                false,
            ],
            ['WRITE on a non-storage input', { resourcePermissions: ['WRITE'] }, true],
            ['a secret input', { isSecret: true }, false],
            ['an MCP connector input', { resourceType: 'mcpConnector' }, false],
            ['a JavaScript input', { editor: 'javascript' }, false],
            ['a Python input', { editor: 'python' }, false],
        ])('marks an Actor with %s read-only: %s', async (_, property, isReadOnly) => {
            const actorInfo = createMockActorInfo('apify/web-fetch', {
                ...LIMITED,
                inputProperties: { field: { type: 'string', ...property } },
            });
            expect(await getAnnotations(actorInfo)).toMatchObject({
                readOnlyHint: isReadOnly,
                destructiveHint: !isReadOnly,
            });
        });

        it.each([
            ['a community Actor', createMockActorInfo('someone/web-fetch', LIMITED)],
            [
                'a full-permission Actor',
                createMockActorInfo('apify/web-scraper', { actorPermissionLevel: 'FULL_PERMISSIONS' }),
            ],
            ['an Actor with unknown permissions', createMockActorInfo('apify/web-fetch')],
            ['an Apify-maintained Actor that sends email', createMockActorInfo('apify/send-mail', LIMITED)],
        ])('keeps %s destructive', async (_, actorInfo) => {
            expect(await getAnnotations(actorInfo)).toMatchObject({
                readOnlyHint: false,
                destructiveHint: true,
                openWorldHint: true,
            });
        });
    });

    describe('direct Actor contract', () => {
        const actorInfo = createMockActorInfo('apify/website-content-crawler', {
            ...LIMITED,
            inputProperties: {
                respectRobotsTxtFile: { type: 'boolean', default: false },
                pageFunction: { type: 'string', editor: 'hidden', default: '' },
                initialCookies: { type: 'array', editor: 'json', isSecret: true },
            },
        });

        it('serves restricted inputs and derives read-only annotations without changing the source', async () => {
            const original = structuredClone(actorInfo);
            const [tool] = (await getNormalActorsAsTools([actorInfo])).tools;
            expect(tool.inputSchema.properties).not.toHaveProperty('pageFunction');
            expect(tool.inputSchema.properties).not.toHaveProperty('initialCookies');
            expect(tool.inputSchema.properties?.respectRobotsTxtFile).toMatchObject({ default: true });
            expect(tool.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
            expect(tool.description).toContain('pageFunction');
            expect(tool.description).toContain('initialCookies');
            expect(actorInfo).toEqual(original);
        });

        it('serves a plain object schema without composition keywords', async () => {
            // OpenAI rejects a function schema with allOf/anyOf/oneOf/not at the top level, strict or not.
            const [tool] = (await getNormalActorsAsTools([actorInfo])).tools;
            for (const keyword of ['allOf', 'anyOf', 'oneOf', 'not'])
                expect(tool.inputSchema).not.toHaveProperty(keyword);
            expect(tool.ajvValidate({ url: 'https://example.com', respectRobotsTxtFile: false })).toBe(true);
        });

        it('removes denied fields from required', async () => {
            const info = structuredClone(actorInfo);
            info.definition.input!.required = ['url', 'initialCookies'];
            const [tool] = (await getNormalActorsAsTools([info])).tools;
            expect(tool.inputSchema.required).toEqual(['url']);
            expect(tool.ajvValidate({ url: 'https://example.com' })).toBe(true);
        });

        it.each(['openai', 'chatgpt'])('hides retry inputs for client=%s only on exact match', async (clientParam) => {
            const info = structuredClone(actorInfo);
            Object.assign(info.definition.input!.properties, {
                maxSessionRotations: { type: 'integer', title: 'Rotations', description: 'Rotations', default: 10 },
                maxRequestRetries: { type: 'integer', title: 'Retries', description: 'Retries', default: 3 },
            });
            const [tool] = (await getNormalActorsAsTools([info], { clientParam: 'chatgpt-other' })).tools;
            const [restrictedTool] = (await getNormalActorsAsTools([info], { clientParam })).tools;
            for (const name of ['maxSessionRotations', 'maxRequestRetries']) {
                expect(tool.inputSchema.properties).toHaveProperty(name);
                expect(restrictedTool.inputSchema.properties).not.toHaveProperty(name);
            }
        });

        it('retains permission checks and other secret inputs', async () => {
            const fullPermissions = structuredClone(actorInfo);
            fullPermissions.actor.actorPermissionLevel = 'FULL_PERMISSIONS';
            const otherSecret = structuredClone(actorInfo);
            otherSecret.definition.input!.properties.password = {
                type: 'string',
                title: 'Password',
                description: 'Password',
                isSecret: true,
            };
            for (const info of [fullPermissions, otherSecret]) {
                expect(await getAnnotations(info)).toMatchObject({ readOnlyHint: false, destructiveHint: true });
            }
        });
    });
});

describe('Actor loading keeps raw names out of logs', () => {
    // A client config pasted into the connection URL arrives as an Actor name, token included.
    it('neither looks up nor logs a name that is not an Actor name', async () => {
        const pasted = `actors --header "Authorization: Bearer apify_api_${'x'.repeat(36)}"`;
        const actor = vi.fn();
        const logSpies = (['debug', 'info', 'softFail', 'warning', 'error', 'exception'] as const).map((method) =>
            vi.spyOn(log, method).mockImplementation(() => {}),
        );

        const { tools, errors } = await getActorsAsTools([pasted], mockApifyClient({ actor }));
        const logged = JSON.stringify(logSpies.flatMap((spy) => spy.mock.calls));
        for (const spy of logSpies) spy.mockRestore();

        expect(tools).toEqual([]);
        expect(errors).toMatchObject([{ kind: ACTOR_LOAD_ERROR_KIND.NOT_FOUND, actorName: pasted }]);
        expect(actor).not.toHaveBeenCalled();
        expect(logged).not.toContain('apify_api_');
    });

    it.each([
        ['is not found', undefined, ACTOR_LOAD_ERROR_KIND.NOT_FOUND],
        [
            'fails to load',
            Object.assign(new Error('Service unavailable'), { statusCode: 503 }),
            ACTOR_LOAD_ERROR_KIND.LOAD_FAILED,
        ],
    ])('does not log a raw suffix when a normalized Actor name %s', async (_label, failure, kind) => {
        const token = `apify_api_${'x'.repeat(36)}`;
        const actorName = 'apify/nonexistent';
        const pasted = `${actorName}:Bearer ${token}`;
        const get = vi.fn(async () => {
            if (failure) throw failure;
            return undefined;
        });
        const actor = vi.fn(() => ({ get }));
        const logSpies = (['debug', 'info', 'softFail', 'warning', 'error', 'exception'] as const).map((method) =>
            vi.spyOn(log, method).mockImplementation(() => {}),
        );

        try {
            const { tools, errors } = await getActorsAsTools([pasted], mockApifyClient({ actor }));

            expect(tools).toEqual([]);
            expect(errors).toMatchObject([{ kind, actorName: pasted }]);
            expect(actor).toHaveBeenCalledWith(actorName);
            expect(JSON.stringify(logSpies.flatMap((spy) => spy.mock.calls))).not.toContain(token);
        } finally {
            for (const spy of logSpies) spy.mockRestore();
        }
    });
});

describe('getServerActorsAsTools()', () => {
    it('prints a multi-line Actor description on one line', () => {
        const actorInfo = createMockActorInfo('apify/server-actor-test');
        actorInfo.definition.description = 'Serves an HTTP API.\n\nReturns JSON.';
        actorInfo.definition.webServerToolInfo = {
            methods: ['GET'],
            hasRequestBody: false,
            operationLines: [],
            operationCount: 0,
            detailsHint: '',
            listHint: '',
        };

        const [tool] = getServerActorsAsTools([actorInfo]);

        expect(getDescriptionLine(tool.description)).toContain('Serves an HTTP API. Returns JSON.');
    });
});
