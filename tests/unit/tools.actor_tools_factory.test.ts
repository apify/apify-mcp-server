import { describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import { ACTOR_LOAD_ERROR_KIND } from '../../src/errors.js';
import { MAX_UNTRUSTED_SCHEMA_BYTES } from '../../src/tools/actor_input_schema.js';
import { WAIT_SECS_MAX } from '../../src/tools/actors/actor_run_response.js';
import { getActorsAsTools, getNormalActorsAsTools } from '../../src/tools/actors/actor_tools_factory.js';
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

describe('getNormalActorsAsTools()', () => {
    describe('input schema is shared across sessions', () => {
        it('shares one input schema between builds of the same Actor', async () => {
            // Each session's build starts from its own clone of the definition, as getActorsAsTools hands them out.
            const [first] = (await getNormalActorsAsTools([createMockActorInfo('apify/shared-schema-copies')])).tools;
            const [second] = (await getNormalActorsAsTools([createMockActorInfo('apify/shared-schema-copies')])).tools;

            expect(second.inputSchema).toBe(first.inputSchema);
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
        });
    });

    describe('input schema and input', () => {
        it.each<[string, Partial<SchemaProperties>, string[]]>([
            ['a falsy default is optional', { type: 'integer', default: 0, prefill: 100 }, []],
            ['a null default is optional', { type: 'string', default: null }, []],
            ['an undefined default is required', { type: 'string', default: undefined }, ['value']],
            ['only a prefill is required', { type: 'string', prefill: 'example' }, ['value']],
        ])('serves a required field: %s', async (_label, property, required) => {
            const actorInfo = createMockActorInfo('someone/defaults', {
                inputProperties: { value: { type: 'string', ...property } },
                inputRequired: ['value'],
            });
            const upstream = structuredClone(actorInfo);
            const [tool] = (await getNormalActorsAsTools([actorInfo])).tools;

            expect(getToolPublicFieldOnly(tool).inputSchema.required).toEqual(required);
            expect(actorInfo).toEqual(upstream);
        });

        it('hides a hidden field from the served schema', async () => {
            const info = createMockActorInfo('someone/hidden', {
                inputProperties: { internal: { type: 'string', editor: 'hidden' } },
            });
            const [tool] = (await getNormalActorsAsTools([info])).tools;

            expect(tool.inputSchema.properties).not.toHaveProperty('internal');
        });

        // The platform validates the input, against the build that runs.
        it('accepts and keeps input that does not match the schema', async () => {
            const info = createMockActorInfo('someone/strict', {
                inputProperties: { maxItems: { type: 'integer' }, tags: { type: 'array' } },
                inputRequired: ['url'],
            });
            Object.assign(info.definition.input!, { additionalProperties: false });
            const [tool] = (await getNormalActorsAsTools([info])).tools;

            const args = { maxItems: '5', tags: null, unknown: 1 };
            expect(tool.ajvValidate(args)).toBe(true);
            expect(args).toEqual({ maxItems: '5', tags: null, unknown: 1 });
        });

        it('rejects waitSecs above the cap', async () => {
            const [tool] = (await getNormalActorsAsTools([createMockActorInfo('someone/strict')])).tools;

            expect(tool.ajvValidate({ waitSecs: WAIT_SECS_MAX })).toBe(true);
            expect(tool.ajvValidate({ waitSecs: WAIT_SECS_MAX + 1 })).toBe(false);
        });

        it('loads the other Actors when an input schema is malformed or too large', async () => {
            const { tools, errors } = await getNormalActorsAsTools([
                createMockActorInfo('someone/good'),
                // Every field must have a description.
                createMockActorInfo('someone/malformed', {
                    inputProperties: { choice: { type: 'string', description: undefined } },
                }),
                createMockActorInfo('someone/too-large', {
                    inputProperties: { choice: { type: 'string', default: 'x'.repeat(MAX_UNTRUSTED_SCHEMA_BYTES) } },
                }),
                createMockActorInfo('someone/other'),
            ]);

            expect(tools.map((tool) => tool.name)).toEqual(['someone--good', 'someone--other']);
            expect(errors).toMatchObject([
                { kind: ACTOR_LOAD_ERROR_KIND.INVALID_INPUT_SCHEMA, actorName: 'someone/malformed' },
                { kind: ACTOR_LOAD_ERROR_KIND.INVALID_INPUT_SCHEMA, actorName: 'someone/too-large' },
            ]);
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
        });

        it('removes denied fields from required', async () => {
            const info = structuredClone(actorInfo);
            info.definition.input!.required = ['url', 'initialCookies'];
            const [tool] = (await getNormalActorsAsTools([info])).tools;
            expect(tool.inputSchema.required).toEqual(['url']);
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
