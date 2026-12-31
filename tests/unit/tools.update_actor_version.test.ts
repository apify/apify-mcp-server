import { createHash } from 'node:crypto';

import { ApifyApiError } from 'apify-client';
import type { AxiosResponse } from 'axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { FAILURE_CATEGORY, HELPER_TOOLS, TOOL_STATUS } from '../../src/const.js';
import { prepareToolCallContext } from '../../src/mcp/tool_call_context.js';
import { updateActorVersionToolOutputSchema } from '../../src/tools/structured_output_schemas.js';
import { getActorVersion } from '../../src/tools/versions/get_actor_version.js';
import { buildFilesRevision } from '../../src/tools/versions/source_files.js';
import { updateActorVersion } from '../../src/tools/versions/update_actor_version.js';
import type { HelperTool, InternalToolArgs } from '../../src/types.js';
import { VERBATIM_LINKS_NUDGE } from '../../src/utils/console_link.js';
import { respondAborted } from '../../src/utils/mcp.js';
import { getUserInfoCached } from '../../src/utils/userid_cache.js';
import {
    expectSchemaConformingStructuredContent,
    expectSoftFailInvalidInput,
    mockUserInfo,
    stubToolCallContext,
    type TextToolResult,
    type ToolTelemetrySnapshot,
} from './helpers/tool_context.js';

vi.mock('../../src/utils/userid_cache.js', () => ({
    getUserInfoCached: vi.fn(),
}));

const actorGetMock = vi.fn();
const versionUpdateMock = vi.fn();
const buildMock = vi.fn();
const versionMock = vi.fn(() => ({ update: versionUpdateMock }));
const actorMock = vi.fn(() => ({ get: actorGetMock, version: versionMock, build: buildMock }));
// The build client, which only waiting for a build uses.
const buildClientMock = vi.fn();

const stubClient = { actor: actorMock, build: buildClientMock } as unknown as InternalToolArgs['apifyClient'];

const ACTOR_JSON = { name: '.actor/actor.json', format: 'TEXT', content: '{"actorSpecification": 1}' };
const MAIN_JS = { name: 'src/main.js', format: 'TEXT', content: 'const a = 1;\nconsole.log(a);\nexport {};\n' };
const LOGO_BYTES = Buffer.from([137, 80, 78, 71, 0, 255]);
const LOGO = { name: 'assets/logo.png', format: 'BASE64', content: LOGO_BYTES.toString('base64') };
const FOLDER = { name: 'storage', folder: true };
const EMPTY_INIT = { name: 'src/__init__.py', format: 'TEXT', content: '' };
// Stored without content, which the build worker reads as empty.
const NO_CONTENT = { name: 'src/blank.js', format: 'TEXT' };

type UpdateOutput = {
    revision: string;
    changed: boolean;
    changes: { path: string; action: string; hash?: string }[];
    warnings?: string[];
    build?: Record<string, unknown>;
    buildError?: string;
};

type UpdateResult = TextToolResult & { structuredContent: UpdateOutput; toolTelemetry?: ToolTelemetrySnapshot };

function sha256Prefix(data: Buffer | string): string {
    return createHash('sha256').update(data).digest('hex').slice(0, 16);
}

const MAIN_JS_HASH = sha256Prefix(MAIN_JS.content);

/** A SOURCE_FILES version with env vars, which a write must never send back. */
function mockVersion(overrides: Record<string, unknown> = {}) {
    return {
        versionNumber: '0.1',
        buildTag: 'latest',
        sourceType: 'SOURCE_FILES',
        envVars: [{ name: 'API_KEY', value: 'secret-value', isSecret: true }],
        sourceFiles: [ACTOR_JSON, MAIN_JS, LOGO, FOLDER],
        ...overrides,
    };
}

/** The Actor GET, which carries the versions with their files. */
function mockVersionRead(overrides: Record<string, unknown> = {}) {
    actorGetMock.mockResolvedValue({
        id: 'actor-1',
        name: 'my-actor',
        username: 'john',
        versions: [mockVersion(overrides)],
    });
}

function mockFiles(...sourceFiles: Record<string, unknown>[]) {
    mockVersionRead({ sourceFiles });
}

/** `attempt` is the attempt of the request apify-client gave up on; above 1, it retried the request. */
function apiError(status: number, message: string, type = 'some-error', attempt = 1): ApifyApiError {
    return new ApifyApiError({ data: { error: { type, message } }, status } as AxiosResponse, attempt);
}

async function callTool(args: Record<string, unknown>, signal?: AbortSignal): Promise<UpdateResult> {
    const context = stubToolCallContext({ actor: 'john/my-actor', ...args }, stubClient);
    const withSignal = signal === undefined ? context : { ...context, signal };
    return (await (updateActorVersion as HelperTool).call(withSignal)) as UpdateResult;
}

/** A call from an Apify Console session, whose UI token gets Console links. */
async function callToolInConsole(args: Record<string, unknown>, signal?: AbortSignal): Promise<UpdateResult> {
    const context = stubToolCallContext({ actor: 'john/my-actor', ...args }, stubClient);
    const withSignal = signal === undefined ? context : { ...context, signal };
    return (await (updateActorVersion as HelperTool).call({
        ...withSignal,
        apifyToken: 'apify_ui_test',
    })) as UpdateResult;
}

async function callToolExpectingUserError(args: Record<string, unknown>) {
    const result = await callTool(args);
    expectSoftFailInvalidInput(result);
    expect(versionUpdateMock).not.toHaveBeenCalled();
    return result.content[0].text;
}

/** The files of the one version PUT the call sent. */
function getPutFiles(): Record<string, unknown>[] {
    expect(versionUpdateMock).toHaveBeenCalledTimes(1);
    return (versionUpdateMock.mock.calls[0][0] as { sourceFiles: Record<string, unknown>[] }).sourceFiles;
}

type VersionRead = {
    revision: string;
    files: { path: string; sizeBytes: number; hash: string }[];
    contents: { path: string; content: string; encoding: string }[];
};

async function readVersion(args: Record<string, unknown> = {}): Promise<VersionRead> {
    const result = (await (getActorVersion as HelperTool).call(
        stubToolCallContext({ actor: 'john/my-actor', ...args }, stubClient),
    )) as { structuredContent: VersionRead };
    return result.structuredContent;
}

async function readRevision(): Promise<string> {
    return (await readVersion()).revision;
}

const write = (path: string, content: string, extra: Record<string, unknown> = {}) => ({
    type: 'write',
    path,
    content,
    ...extra,
});

const edit = (path: string, ...edits: { oldText: string; newText: string }[]) => ({ type: 'edit', path, edits });

const remove = (path: string, expectedHash: string) => ({ type: 'delete', path, expectedHash });

/** A precondition failure message, up to the detail that follows the reason. */
const failedWith = (index: number, type: string, path: string, reason: string) =>
    `Nothing was written: operations[${index}] (${type} ${path}) failed with ${reason}.`;

describe('update-actor-version', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockVersionRead();
        versionUpdateMock.mockResolvedValue({});
        buildMock.mockResolvedValue({
            id: 'build-1',
            actId: 'actor-1',
            buildNumber: '0.1.5',
            status: 'READY',
            startedAt: new Date('2026-09-01T10:00:00.000Z'),
        });
    });

    it('is a destructive, non-idempotent, open-world tool, since autoBuild starts a build', () => {
        expect(updateActorVersion.name).toBe(HELPER_TOOLS.ACTOR_VERSION_UPDATE);
        expect(updateActorVersion.annotations).toEqual({
            title: 'Update Actor version',
            readOnlyHint: false,
            destructiveHint: true,
            idempotentHint: false,
            openWorldHint: true,
        });
    });

    it('names the reason codes of a failed check in its description without asking for a retry', () => {
        expect(updateActorVersion.description).toContain(
            'one of FILE_EXISTS, FILE_NOT_FOUND, HASH_MISMATCH, NO_MATCH, MULTIPLE_MATCHES, NOT_TEXT, or REVISION_MISMATCH.',
        );
        expect(updateActorVersion.description).not.toMatch(/retry/i);
    });

    it('reads the Actor once and sends one PUT with only sourceType and sourceFiles', async () => {
        const result = await callTool({ operations: [write('src/util.js', 'export const b = 2;\n')] });

        expectSchemaConformingStructuredContent(result, updateActorVersionToolOutputSchema);
        expect(actorGetMock).toHaveBeenCalledTimes(1);
        expect(actorMock).toHaveBeenNthCalledWith(1, 'john/my-actor');
        expect(actorMock).toHaveBeenNthCalledWith(2, 'actor-1');
        expect(versionMock).toHaveBeenCalledWith('0.1');
        // Folder entries go back as stored, then the stored files in path order; new files follow in the order written.
        expect(versionUpdateMock).toHaveBeenCalledWith({
            sourceType: 'SOURCE_FILES',
            sourceFiles: [
                FOLDER,
                ACTOR_JSON,
                LOGO,
                MAIN_JS,
                { name: 'src/util.js', format: 'TEXT', content: 'export const b = 2;\n' },
            ],
        });
        expect(result.structuredContent).toEqual({
            revision: expect.stringMatching(/^[0-9a-f]{16}$/),
            changed: true,
            changes: [{ path: 'src/util.js', action: 'created', hash: sha256Prefix('export const b = 2;\n') }],
        });
        expect(result.content).toHaveLength(2);
        expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
        expect(result.content[1].text).toBe(
            'Updated version 0.1 of john/my-actor.\nNo build was started; runs use these files only after the version is built.',
        );
        expect(buildMock).not.toHaveBeenCalled();
    });

    describe('input schema', () => {
        const validate = (args: Record<string, unknown>) => (updateActorVersion as HelperTool).ajvValidate(args);
        const fullOperation = {
            type: 'edit',
            path: 'a.js',
            content: 'x',
            encoding: 'utf8',
            expectedHash: MAIN_JS_HASH,
            edits: [{ oldText: 'a', newText: 'b' }],
        };

        it('requires only actor and operations', () => {
            expect((updateActorVersion as HelperTool).inputSchema.required).toEqual(['actor', 'operations']);
        });

        it.each(['write', 'edit', 'delete'])(
            'keeps every field of an operation of type %s, the fields of the other types included, and strips unknown keys',
            (type) => {
                const args = {
                    actor: 'john/my-actor',
                    operations: [{ ...fullOperation, type, extra: 1 }],
                    expectedRevision: 'abc',
                    autoBuild: true,
                    unknown: 'x',
                };

                expect(validate(args)).toBe(true);
                expect(args).toStrictEqual({
                    actor: 'john/my-actor',
                    operations: [{ ...fullOperation, type }],
                    expectedRevision: 'abc',
                    autoBuild: true,
                });
            },
        );

        it.each<[string, Record<string, unknown>]>([
            ['no actor', { operations: [] }],
            ['an empty actor', { actor: '', operations: [] }],
            ['no operations', { actor: 'john/my-actor' }],
            ['an unknown operation type', { actor: 'a', operations: [{ type: 'rename', path: 'a.js' }] }],
            ['an operation without a type', { actor: 'a', operations: [{ path: 'a.js', content: 'x' }] }],
            ['an empty path', { actor: 'a', operations: [{ type: 'write', path: '', content: 'x' }] }],
            ['an operation without a path', { actor: 'a', operations: [{ type: 'write', content: 'x' }] }],
            [
                'an unknown encoding',
                { actor: 'a', operations: [{ type: 'write', path: 'a', content: 'x', encoding: 'hex' }] },
            ],
            ['empty edits', { actor: 'a', operations: [{ type: 'edit', path: 'a.js', edits: [] }] }],
            [
                'an empty oldText',
                { actor: 'a', operations: [{ type: 'edit', path: 'a.js', edits: [{ oldText: '', newText: 'b' }] }] },
            ],
            [
                'an edit without newText',
                { actor: 'a', operations: [{ type: 'edit', path: 'a.js', edits: [{ oldText: 'a' }] }] },
            ],
        ])('rejects %s', (_, args) => {
            expect(validate(args)).toBe(false);
        });

        it('accepts no operations and an empty newText', () => {
            expect(validate({ actor: 'a', operations: [] })).toBe(true);
            expect(
                validate({
                    actor: 'a',
                    operations: [{ type: 'edit', path: 'a.js', edits: [{ oldText: 'a', newText: '' }] }],
                }),
            ).toBe(true);
        });
    });

    describe('limits', () => {
        const writes = (count: number) => Array.from({ length: count }, (_, index) => write(`src/f${index}.js`, 'x'));
        // Each line matches only its own oldText, so every edit applies.
        const LINES_JS = {
            name: 'src/lines.js',
            format: 'TEXT',
            content: Array.from({ length: 21 }, (_, index) => `line ${index};\n`).join(''),
        };
        const renameLines = (from: number, to: number) =>
            edit(
                'src/lines.js',
                ...Array.from({ length: to - from }, (_, offset) => ({
                    oldText: `line ${from + offset};`,
                    newText: `row ${from + offset};`,
                })),
            );

        it('takes 100 operations', async () => {
            const operations = writes(100);

            expect((updateActorVersion as HelperTool).ajvValidate({ actor: 'a', operations })).toBe(true);
            await callTool({ operations });
            expect(getPutFiles()).toHaveLength(104);
        });

        it('refuses 101 operations without reading or writing the version', async () => {
            const operations = writes(101);

            expect((updateActorVersion as HelperTool).ajvValidate({ actor: 'a', operations })).toBe(false);
            await expect(callTool({ operations })).rejects.toThrow();
            expect(actorGetMock).not.toHaveBeenCalled();
            expect(versionUpdateMock).not.toHaveBeenCalled();
        });

        it('takes 20 edits in total across the edit operations', async () => {
            mockFiles(LINES_JS);

            await callTool({ operations: [renameLines(0, 10), renameLines(10, 20)] });

            const [saved] = getPutFiles() as { content: string }[];
            expect(saved.content).toContain('row 19;\nline 20;\n');
            expect(saved.content).not.toContain('line 19;');
        });

        it('refuses 21 edits in total across the edit operations without reading or writing the version', async () => {
            mockFiles(LINES_JS);

            const text = await callToolExpectingUserError({
                autoBuild: true,
                operations: [renameLines(0, 10), write('src/new.js', 'x'), renameLines(10, 21)],
            });

            expect(text).toBe(
                'Nothing was written: the operations have 21 edits in total, and one call takes at most 20.',
            );
            expect(actorGetMock).not.toHaveBeenCalled();
            expect(buildMock).not.toHaveBeenCalled();
        });

        it('searches a file of almost 3 MiB for a 10,001-character oldText within a second (NO_MATCH)', async () => {
            mockFiles({ name: 'src/big.txt', format: 'TEXT', content: 'a'.repeat(3 * 1024 * 1024 - 20_000) });
            const oldText = `${'a'.repeat(5000)}b${'a'.repeat(5000)}`;

            const startedAt = performance.now();
            const text = await callToolExpectingUserError({
                operations: [edit('src/big.txt', { oldText, newText: '' })],
            });

            expect(performance.now() - startedAt).toBeLessThan(1000);
            expect(text).toBe(
                `${failedWith(0, 'edit', 'src/big.txt', 'NO_MATCH')} oldText of edits[0] is not in the file.`,
            );
        });

        it('applies 20 edits with an oldText over 250 characters to a file of almost 3 MiB within 6 seconds', async () => {
            // Each oldText is 300 a's and its own suffix, so it matches once, and the search reads the whole file: over
            // the runs of a it keeps 300 characters matched and steps back one on every character.
            const oldTexts = Array.from({ length: 20 }, (_, index) => `${'a'.repeat(300)}#${index};`);
            const tail = oldTexts.join('');
            const content = `${'a'.repeat(3 * 1024 * 1024 - 20_000 - tail.length)}${tail}`;
            mockFiles({ name: 'src/big.txt', format: 'TEXT', content });

            const startedAt = performance.now();
            await callTool({
                operations: oldTexts.map((oldText) =>
                    edit('src/big.txt', { oldText, newText: oldText.replace('#', '@') }),
                ),
            });

            // Bounds the worst-case search times the cap; the 21-edit test pins the cap itself. About 0.5 s locally, and
            // CI runs this file about 4.5x slower.
            expect(performance.now() - startedAt).toBeLessThan(6000);
            const [saved] = getPutFiles() as { content: string }[];
            expect(saved.content.slice(-tail.length)).toBe(tail.replaceAll('#', '@'));
        });

        describe('length of an edited file', () => {
            const MAX_LENGTH = 3 * 1024 * 1024;
            // 91 UTF-16 code units under the limit.
            const NEAR_LIMIT = {
                name: 'src/big.txt',
                format: 'TEXT',
                content: `${'a'.repeat(MAX_LENGTH - 100)}#0;#1;#2;`,
            };
            const grow = (marker: string, by: number) => ({ oldText: marker, newText: `${marker}${'x'.repeat(by)}` });

            it('takes edits that grow a file to exactly 3 MiB of UTF-16 code units', async () => {
                mockFiles(NEAR_LIMIT);

                await callTool({ operations: [edit('src/big.txt', grow('#0;', 50), grow('#1;', 41))] });

                const [saved] = getPutFiles() as { content: string }[];
                expect(saved.content).toHaveLength(MAX_LENGTH);
            });

            it('refuses the edit that grows a file past 3 MiB of UTF-16 code units, before searching for the next one', async () => {
                mockFiles(NEAR_LIMIT);

                const text = await callToolExpectingUserError({
                    operations: [
                        edit('src/big.txt', grow('#0;', 50)),
                        // #9; is not in the file, so a search for it would fail with NO_MATCH.
                        edit('src/big.txt', grow('#1;', 42), grow('#9;', 1)),
                    ],
                });

                expect(text).toBe(
                    'Nothing was written: edits[0] of operations[1] (edit src/big.txt) can make the file longer than ' +
                        '3145728 UTF-16 code units, the limit for an edited file.',
                );
            });

            it('refuses an edit whose newText grows a file past the limit before searching for its oldText', async () => {
                mockFiles(NEAR_LIMIT);

                // #9; is not in the file, so a search for it would fail with NO_MATCH.
                const text = await callToolExpectingUserError({ operations: [edit('src/big.txt', grow('#9;', 92))] });

                expect(text).toBe(
                    'Nothing was written: edits[0] of operations[0] (edit src/big.txt) can make the file longer than ' +
                        '3145728 UTF-16 code units, the limit for an edited file.',
                );
            });

            describe('with CRLF line breaks', () => {
                // 93 UTF-16 code units under the limit.
                const CRLF_NEAR_LIMIT = {
                    name: 'src/big.txt',
                    format: 'TEXT',
                    content: `${'a'.repeat(MAX_LENGTH - 100)}\r\n#0;\r\n`,
                };

                it.each([
                    ['LFs, each of which becomes CRLF', 'b\n'.repeat(32)],
                    ['CRLFs, which stay as they are', 'b\r\n'.repeat(32)],
                    ['no line break', 'b'.repeat(96)],
                ])('takes an edit that grows the file to exactly 3 MiB with a newText of %s', async (_, newText) => {
                    mockFiles(CRLF_NEAR_LIMIT);

                    await callTool({ operations: [edit('src/big.txt', { oldText: '#0;', newText })] });

                    const [saved] = getPutFiles() as { content: string }[];
                    expect(saved.content).toHaveLength(MAX_LENGTH);
                });

                it('refuses an edit whose newText grows the file past the limit once its LFs become CRLF', async () => {
                    mockFiles(CRLF_NEAR_LIMIT);

                    // 65 code units, and 97 once each LF becomes CRLF.
                    const text = await callToolExpectingUserError({
                        operations: [edit('src/big.txt', { oldText: '#0;', newText: `${'b\n'.repeat(32)}b` })],
                    });

                    expect(text).toBe(
                        'Nothing was written: edits[0] of operations[0] (edit src/big.txt) can make the file longer than ' +
                            '3145728 UTF-16 code units, the limit for an edited file.',
                    );
                });
            });
        });
    });

    describe('logged arguments', () => {
        const SECRET = 'synthetic-secret-4f2a';
        const getLoggedArgs = (args: Record<string, unknown>) =>
            prepareToolCallContext({ tool: updateActorVersion, args, apifyToken: 'test-token' }).toolArgsRedacted;

        it('keep the paths, operation types, and hashes, and replace content and edit texts with a marker', () => {
            const args = {
                actor: 'john/my-actor',
                versionNumber: '0.1',
                expectedRevision: 'abc',
                autoBuild: true,
                operations: [
                    write('src/config.js', `export const key = '${SECRET}';\n`, { encoding: 'utf8' }),
                    {
                        ...edit('src/main.js', { oldText: `'${SECRET}'`, newText: `process.env.KEY ?? '${SECRET}'` }),
                        expectedHash: MAIN_JS_HASH,
                    },
                    remove('src/old.js', MAIN_JS_HASH),
                ],
                undeclared: SECRET,
            };
            const argsBefore = structuredClone(args);

            const logged = getLoggedArgs(args);

            expect(JSON.stringify(logged)).not.toContain(SECRET);
            expect(logged).toStrictEqual({
                actor: 'john/my-actor',
                versionNumber: '0.1',
                expectedRevision: 'abc',
                autoBuild: true,
                operations: [
                    { type: 'write', path: 'src/config.js', encoding: 'utf8', content: '[REDACTED]' },
                    {
                        type: 'edit',
                        path: 'src/main.js',
                        expectedHash: MAIN_JS_HASH,
                        edits: [{ oldText: '[REDACTED]', newText: '[REDACTED]' }],
                    },
                    { type: 'delete', path: 'src/old.js', expectedHash: MAIN_JS_HASH },
                ],
            });
            expect(args).toStrictEqual(argsBefore);
        });

        it.each<[string, Record<string, unknown>]>([
            ['no arguments', {}],
            ['operations that are not a list', { operations: SECRET }],
            ['operations that are not objects', { operations: [SECRET, null, 1, [SECRET]] }],
            ['edits that are not a list', { operations: [{ type: 'edit', path: 'a.js', edits: SECRET }] }],
            ['edits that are not objects', { operations: [{ type: 'edit', path: 'a.js', edits: [SECRET, null] }] }],
            ['a path that is not a string', { operations: [{ type: 'write', path: { text: SECRET } }] }],
            ['content that is not a string', { operations: [{ type: 'write', path: 'a.js', content: [SECRET] }] }],
            ['an actor that is not a string', { actor: { name: SECRET }, operations: [] }],
        ])('accept %s without throwing or logging their values', (_, args) => {
            const argsBefore = structuredClone(args);

            expect(JSON.stringify(getLoggedArgs(args))).not.toContain(SECRET);
            expect(args).toStrictEqual(argsBefore);
        });
    });

    it('reports the revision get-actor-version returns after the write', async () => {
        const revisionBefore = await readRevision();
        const result = await callTool({
            expectedRevision: revisionBefore,
            operations: [{ type: 'delete', path: 'src/main.js', expectedHash: MAIN_JS_HASH }],
        });
        mockFiles(...getPutFiles());

        expect(result.structuredContent.revision).not.toBe(revisionBefore);
        expect(result.structuredContent.revision).toBe(await readRevision());
    });

    it('returns the hashes and revision get-actor-version lists for the saved files', async () => {
        const icon = Buffer.from([0, 1, 2, 255]);
        const result = await callTool({
            operations: [
                edit('src/main.js', { oldText: 'const a = 1;', newText: 'const a = 2;' }),
                write('assets/icon.png', icon.toString('base64')),
                write('README.md', Buffer.from('héllo\n').toString('base64'), { encoding: 'base64' }),
                remove('.actor/actor.json', sha256Prefix(ACTOR_JSON.content)),
            ],
        });
        mockFiles(...getPutFiles());
        const read = await readVersion({ paths: ['assets/icon.png', 'README.md'] });

        expect(result.structuredContent.revision).toBe(read.revision);
        const listedHashes = new Map(read.files.map(({ path, hash }) => [path, hash]));
        for (const change of result.structuredContent.changes) {
            expect(change.hash, change.path).toBe(listedHashes.get(change.path));
        }
        expect(result.structuredContent.changes.map(({ path, action }) => `${action} ${path}`)).toEqual([
            'deleted .actor/actor.json',
            'created README.md',
            'created assets/icon.png',
            'updated src/main.js',
        ]);
        // The base64 content decodes to exactly the bytes sent.
        expect(read.contents).toEqual([
            { path: 'assets/icon.png', content: icon.toString('base64'), encoding: 'base64' },
            { path: 'README.md', content: 'héllo\n', encoding: 'utf8' },
        ]);
    });

    describe('files left alone', () => {
        const readmeAsBase64 = {
            name: 'README.md',
            format: 'BASE64',
            content: Buffer.from('# Hi\n').toString('base64'),
        };
        // Stored without format, which the build worker reads as TEXT.
        const noFormat = { name: 'src/z.js', content: 'z();\n' };
        const nestedFolder = { name: 'src/empty', folder: true };

        it('sends every file it leaves alone back exactly as stored, before and after the changed one', async () => {
            mockFiles(
                MAIN_JS,
                FOLDER,
                readmeAsBase64,
                noFormat,
                EMPTY_INIT,
                ACTOR_JSON,
                NO_CONTENT,
                LOGO,
                nestedFolder,
            );

            const result = await callTool({
                operations: [edit('.actor/actor.json', { oldText: '1', newText: '2' })],
            });

            const actorJson = { name: '.actor/actor.json', format: 'TEXT', content: '{"actorSpecification": 2}' };
            expect(versionUpdateMock.mock.calls).toStrictEqual([
                [
                    {
                        sourceType: 'SOURCE_FILES',
                        sourceFiles: [
                            FOLDER,
                            nestedFolder,
                            actorJson,
                            readmeAsBase64,
                            LOGO,
                            EMPTY_INIT,
                            NO_CONTENT,
                            MAIN_JS,
                            noFormat,
                        ],
                    },
                ],
            ]);
            expect(result.structuredContent.changes).toEqual([
                { path: '.actor/actor.json', action: 'updated', hash: sha256Prefix(actorJson.content) },
            ]);
        });

        it('sends back an entry stored under an unnormalized name as stored', async () => {
            const unnormalized = { name: './src//util.js', format: 'TEXT', content: 'util();\n' };
            mockFiles(unnormalized, MAIN_JS);

            await callTool({ operations: [remove('src/main.js', MAIN_JS_HASH)] });

            expect(getPutFiles()).toStrictEqual([unnormalized]);
        });

        it('sends a path stored twice back once, as the last entry, the one get-actor-version returns', async () => {
            const first = { name: 'src/a.js', format: 'TEXT', content: 'first();\n' };
            const last = { name: './src/a.js', format: 'TEXT', content: 'last();\n' };
            mockFiles(first, ACTOR_JSON, last);

            await callTool({ operations: [write('src/b.js', 'b();\n')] });

            expect(getPutFiles()).toStrictEqual([
                ACTOR_JSON,
                last,
                { name: 'src/b.js', format: 'TEXT', content: 'b();\n' },
            ]);
        });
    });

    describe('files stored under an unnormalized name or twice', () => {
        const UNNORMALIZED = { name: './src//util.js', format: 'TEXT', content: 'util();\n' };
        const UNNORMALIZED_HASH = sha256Prefix(UNNORMALIZED.content);
        const FIRST = { name: 'src/a.js', format: 'TEXT', content: 'first();\n' };
        const LAST = { name: './src/a.js', format: 'TEXT', content: 'last();\n' };
        const LAST_HASH = sha256Prefix(LAST.content);

        it('refuses a write without expectedHash to the path an unnormalized name stands for (FILE_EXISTS)', async () => {
            mockFiles(UNNORMALIZED, MAIN_JS);

            const text = await callToolExpectingUserError({ operations: [write('src/util.js', 'x')] });

            expect(text).toBe(
                `${failedWith(0, 'write', 'src/util.js', 'FILE_EXISTS')} ` +
                    `src/util.js exists with hash ${UNNORMALIZED_HASH}; a write with that hash as expectedHash replaces it.`,
            );
        });

        it.each([
            [
                'replaces',
                write('src/util.js', 'x', { expectedHash: UNNORMALIZED_HASH }),
                [MAIN_JS, { name: 'src/util.js', format: 'TEXT', content: 'x' }],
            ],
            [
                'edits',
                edit('src/util.js', { oldText: 'util', newText: 'tool' }),
                [MAIN_JS, { name: 'src/util.js', format: 'TEXT', content: 'tool();\n' }],
            ],
            ['deletes', remove('src/util.js', UNNORMALIZED_HASH), [MAIN_JS]],
        ])(
            '%s a file stored under an unnormalized name, with no entry left under that name',
            async (_, operation, sourceFiles) => {
                mockFiles(UNNORMALIZED, MAIN_JS);

                await callTool({ operations: [operation] });

                expect(versionUpdateMock.mock.calls).toStrictEqual([[{ sourceType: 'SOURCE_FILES', sourceFiles }]]);
            },
        );

        it.each([
            [
                'replaces',
                write('src/a.js', 'x', { expectedHash: LAST_HASH }),
                [ACTOR_JSON, { name: 'src/a.js', format: 'TEXT', content: 'x' }],
            ],
            [
                'edits',
                edit('src/a.js', { oldText: 'last', newText: 'new' }),
                [ACTOR_JSON, { name: 'src/a.js', format: 'TEXT', content: 'new();\n' }],
            ],
            ['deletes', remove('src/a.js', LAST_HASH), [ACTOR_JSON]],
        ])(
            '%s a file stored twice by its last entry, with neither stored entry left',
            async (_, operation, sourceFiles) => {
                mockFiles(FIRST, ACTOR_JSON, LAST);

                await callTool({ operations: [operation] });

                expect(versionUpdateMock.mock.calls).toStrictEqual([[{ sourceType: 'SOURCE_FILES', sourceFiles }]]);
            },
        );

        it('compares expectedHash of a file stored twice with its last entry (HASH_MISMATCH)', async () => {
            mockFiles(FIRST, ACTOR_JSON, LAST);

            const text = await callToolExpectingUserError({
                operations: [remove('src/a.js', sha256Prefix(FIRST.content))],
            });

            expect(text).toBe(
                `${failedWith(0, 'delete', 'src/a.js', 'HASH_MISMATCH')} ` +
                    `src/a.js has hash ${LAST_HASH}, not ${sha256Prefix(FIRST.content)}.`,
            );
        });

        it('takes the revision get-actor-version returns for such a version, and sends no PUT when nothing changes', async () => {
            mockFiles(UNNORMALIZED, FIRST, ACTOR_JSON, LAST, EMPTY_INIT, NO_CONTENT, FOLDER);
            const revision = await readRevision();

            const unchanged = await callTool({ expectedRevision: revision, operations: [] });
            const rewritten = await callTool({
                expectedRevision: revision,
                operations: [write('src/util.js', UNNORMALIZED.content, { expectedHash: UNNORMALIZED_HASH })],
            });

            expect(unchanged.structuredContent).toEqual({ revision, changed: false, changes: [] });
            expect(rewritten.structuredContent).toEqual({ revision, changed: false, changes: [] });
            expect(versionUpdateMock).not.toHaveBeenCalled();

            const written = await callTool({ expectedRevision: revision, operations: [write('src/b.js', 'b')] });

            expect(written.structuredContent.changes).toEqual([
                { path: 'src/b.js', action: 'created', hash: sha256Prefix('b') },
            ]);
            expect(versionUpdateMock).toHaveBeenCalledTimes(1);
        });

        it('treats an entry with folder false as a file', async () => {
            mockFiles({ name: 'src/x.js', folder: false, format: 'TEXT', content: 'x();\n' });

            const result = await callTool({ operations: [edit('src/x.js', { oldText: 'x()', newText: 'y()' })] });

            expect(getPutFiles()).toStrictEqual([{ name: 'src/x.js', format: 'TEXT', content: 'y();\n' }]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/x.js', action: 'updated', hash: sha256Prefix('y();\n') },
            ]);
        });
    });

    describe('PUT body', () => {
        it.each([
            ['write', write('src/new.js', 'x')],
            ['edit', edit('src/main.js', { oldText: 'const a = 1;', newText: 'const a = 2;' })],
            ['delete', remove('src/main.js', MAIN_JS_HASH)],
        ])(
            'carries only sourceType and sourceFiles for a %s, whatever else the version holds',
            async (_, operation) => {
                mockVersionRead({
                    applyEnvVarsToBuild: true,
                    gitRepoUrl: 'https://github.com/john/old-repo.git',
                    tarballUrl: 'https://example.com/old-tarball.zip',
                    gitHubGistUrl: 'https://gist.github.com/john/old-gist',
                });

                const result = await callTool({ operations: [operation] });

                expect(versionUpdateMock).toHaveBeenCalledTimes(1);
                expect(versionUpdateMock.mock.calls[0]).toHaveLength(1);
                const [body] = versionUpdateMock.mock.calls[0] as [Record<string, unknown>];
                expect(Object.keys(body).sort()).toEqual(['sourceFiles', 'sourceType']);
                expect(body.sourceType).toBe('SOURCE_FILES');
                expect(JSON.stringify(body)).not.toMatch(/API_KEY|secret-value|latest|old-/);
                expect(JSON.stringify(result)).not.toMatch(/API_KEY|secret-value|old-/);
            },
        );

        it('goes to the resolved Actor ID and only the requested version', async () => {
            const mainV2 = { name: 'src/main.js', format: 'TEXT', content: 'console.log("v2");\n' };
            actorGetMock.mockResolvedValue({
                id: 'actor-7',
                name: 'my-actor',
                username: 'john',
                versions: [
                    mockVersion(),
                    mockVersion({ versionNumber: '0.2', buildTag: 'beta', sourceFiles: [mainV2] }),
                    mockVersion({ versionNumber: '0.3', sourceFiles: [ACTOR_JSON] }),
                ],
            });

            await callTool({
                versionNumber: '0.2',
                autoBuild: true,
                operations: [edit('src/main.js', { oldText: 'v2', newText: 'v2 fixed' })],
            });

            expect(actorMock.mock.calls).toEqual([['john/my-actor'], ['actor-7'], ['actor-7']]);
            expect(versionMock.mock.calls).toEqual([['0.2']]);
            expect(versionUpdateMock.mock.calls).toStrictEqual([
                [
                    {
                        sourceType: 'SOURCE_FILES',
                        sourceFiles: [{ name: 'src/main.js', format: 'TEXT', content: 'console.log("v2 fixed");\n' }],
                    },
                ],
            ]);
            expect(buildMock.mock.calls).toEqual([['0.2', { useCache: true }]]);
        });

        it('matches the version number as a string, so 0.10 is not 0.1', async () => {
            const mainV10 = { name: 'src/main.js', format: 'TEXT', content: 'console.log("v10");\n' };
            actorGetMock.mockResolvedValue({
                id: 'actor-1',
                name: 'my-actor',
                username: 'john',
                versions: [mockVersion(), mockVersion({ versionNumber: '0.10', sourceFiles: [mainV10] })],
            });

            await callTool({
                versionNumber: '0.10',
                operations: [edit('src/main.js', { oldText: 'v10', newText: 'v11' })],
            });

            expect(versionMock.mock.calls).toEqual([['0.10']]);
            expect(versionUpdateMock.mock.calls).toStrictEqual([
                [
                    {
                        sourceType: 'SOURCE_FILES',
                        sourceFiles: [{ name: 'src/main.js', format: 'TEXT', content: 'console.log("v11");\n' }],
                    },
                ],
            ]);
        });
    });

    describe('write', () => {
        it('refuses to replace an existing file without expectedHash (FILE_EXISTS)', async () => {
            const text = await callToolExpectingUserError({ operations: [write('src/main.js', MAIN_JS.content)] });

            expect(text).toBe(
                'Nothing was written: operations[0] (write src/main.js) failed with FILE_EXISTS. ' +
                    `src/main.js exists with hash ${MAIN_JS_HASH}; a write with that hash as expectedHash replaces it.`,
            );
        });

        it('refuses a stale expectedHash (HASH_MISMATCH)', async () => {
            const text = await callToolExpectingUserError({
                operations: [write('src/main.js', 'new\n', { expectedHash: '0000000000000000' })],
            });

            expect(text).toBe(
                'Nothing was written: operations[0] (write src/main.js) failed with HASH_MISMATCH. ' +
                    `src/main.js has hash ${MAIN_JS_HASH}, not 0000000000000000.`,
            );
        });

        it('refuses expectedHash for a path with no file (FILE_NOT_FOUND)', async () => {
            const text = await callToolExpectingUserError({
                operations: [write('src/new.js', 'x', { expectedHash: MAIN_JS_HASH })],
            });

            expect(text).toBe(
                'Nothing was written: operations[0] (write src/new.js) failed with FILE_NOT_FOUND. There is no file at src/new.js.',
            );
        });

        it.each([
            ['lower', MAIN_JS_HASH],
            ['upper', MAIN_JS_HASH.toUpperCase()],
        ])('replaces a file given its current hash in %s case', async (_, expectedHash) => {
            const result = await callTool({ operations: [write('src/main.js', 'new\n', { expectedHash })] });

            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/main.js', format: 'TEXT', content: 'new\n' },
            ]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/main.js', action: 'updated', hash: sha256Prefix('new\n') },
            ]);
        });

        it('needs the hash of the file a path normalizes onto', async () => {
            const text = await callToolExpectingUserError({ operations: [write('./src/main.js', 'x')] });
            await callTool({ operations: [write('./src/main.js', 'x', { expectedHash: MAIN_JS_HASH })] });

            expect(text).toBe(
                `${failedWith(0, 'write', './src/main.js', 'FILE_EXISTS')} ` +
                    `src/main.js exists with hash ${MAIN_JS_HASH}; a write with that hash as expectedHash replaces it.`,
            );
            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/main.js', format: 'TEXT', content: 'x' },
            ]);
        });

        it.each([
            ['assets/icon.png', undefined, 'BASE64'],
            ['assets/ICON.PNG', undefined, 'BASE64'],
            ['fonts/a.woff2', undefined, 'BASE64'],
            ['src/main.ts', undefined, 'TEXT'],
            ['assets/icon.svg', undefined, 'TEXT'],
            ['Dockerfile', undefined, 'TEXT'],
            ['assets/icon.png', 'utf8', 'TEXT'],
            ['README.md', 'base64', 'BASE64'],
        ])('stores a write to %s with encoding %s as %s, with the content as sent', async (path, encoding, format) => {
            const content = 'aGk=';

            await callTool({ operations: [write(path, content, encoding === undefined ? {} : { encoding })] });

            expect(getPutFiles().at(-1)).toStrictEqual({ name: path, format, content });
        });

        it.each([
            ['a data URI', 'assets/a.png', 'data:image/png;base64,iVBORw0KGgo=', {}],
            ['text sent to a binary extension', 'assets/a.png', 'hello world', {}],
            ['text sent with encoding base64', 'README.md', '# Title\n', { encoding: 'base64' }],
            ['base64 with stray characters', 'assets/a.png', 'iVBORw0KGgo!!', {}],
            ['two base64 strings joined', 'assets/a.png', 'aGk=aGk=', {}],
        ])('refuses %s as base64 content, which would be stored corrupted', async (_, path, content, extra) => {
            const text = await callToolExpectingUserError({
                autoBuild: true,
                operations: [write(path, content, extra)],
            });

            expect(text).toBe(
                `operations[0] (write ${path}) has content that is not valid base64; ` +
                    'encoding base64 takes binary content as base64, and text takes encoding utf8.',
            );
            expect(buildMock).not.toHaveBeenCalled();
        });

        it.each([
            ['without padding', 'aGk', [104, 105]],
            ['split into lines', 'aGVs\nbG8=\n', [104, 101, 108, 108, 111]],
            ['in the URL-safe alphabet', '-_8', [251, 255]],
            ['empty', '', []],
        ])('takes base64 %s, stored as sent and hashed by its bytes', async (_, content, bytes) => {
            const result = await callTool({ operations: [write('assets/a.png', content)] });

            expect(getPutFiles().at(-1)).toStrictEqual({ name: 'assets/a.png', format: 'BASE64', content });
            expect(result.structuredContent.changes).toEqual([
                { path: 'assets/a.png', action: 'created', hash: sha256Prefix(Buffer.from(bytes)) },
            ]);
        });

        it('refuses text with a lone UTF-16 surrogate, which UTF-8 cannot store', async () => {
            const text = await callToolExpectingUserError({ operations: [write('src/a.js', 'smile \uD83D')] });

            expect(text).toBe(
                'operations[0] (write src/a.js) has text with a lone UTF-16 surrogate, which UTF-8 cannot store.',
            );
        });

        it('sends no PUT when the content is the same', async () => {
            const result = await callTool({
                operations: [write('assets/logo.png', LOGO.content, { expectedHash: sha256Prefix(LOGO_BYTES) })],
            });

            expect(versionUpdateMock).not.toHaveBeenCalled();
            expect(result.structuredContent).toEqual({
                revision: await readRevision(),
                changed: false,
                changes: [],
            });
            expect(result.content[1].text).toBe(
                'Nothing changed in version 0.1 of john/my-actor, so nothing was written.\nNo build was started.',
            );
        });

        it('stores content for a binary extension as BASE64 by default, and text sent as base64 as BASE64', async () => {
            const icon = Buffer.from([1, 2, 3]).toString('base64');
            const readme = Buffer.from('hello\n').toString('base64');
            const result = await callTool({
                operations: [write('assets/icon.png', icon), write('README.md', readme, { encoding: 'base64' })],
            });

            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                MAIN_JS,
                { name: 'assets/icon.png', format: 'BASE64', content: icon },
                { name: 'README.md', format: 'BASE64', content: readme },
            ]);
            expect(result.structuredContent.changes).toContainEqual({
                path: 'assets/icon.png',
                action: 'created',
                hash: sha256Prefix(Buffer.from([1, 2, 3])),
            });
        });

        it('stores a write with no encoding over a UTF-8 file stored as BASE64 as TEXT, with the content as sent', async () => {
            const readme = { name: 'README.md', format: 'BASE64', content: Buffer.from('# Hi\n').toString('base64') };
            mockFiles(readme, MAIN_JS);

            const result = await callTool({
                operations: [write('README.md', '# Bye\n', { expectedHash: sha256Prefix('# Hi\n') })],
            });

            expect(getPutFiles()).toStrictEqual([{ name: 'README.md', format: 'TEXT', content: '# Bye\n' }, MAIN_JS]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'README.md', action: 'updated', hash: sha256Prefix('# Bye\n') },
            ]);
        });

        it.each([
            ['no encoding', {}],
            ['encoding utf8', { encoding: 'utf8' }],
        ])('stores text sent with %s byte for byte', async (_, extra) => {
            const content = '\uFEFFline one  \r\nn\u00e1zev = "🙂"\n\tend\r';

            const result = await callTool({ operations: [write('src/win.js', content, extra)] });

            expect(getPutFiles().at(-1)).toStrictEqual({ name: 'src/win.js', format: 'TEXT', content });
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/win.js', action: 'created', hash: sha256Prefix(Buffer.from(content)) },
            ]);
        });

        it('stores a non-ASCII path as sent, with the revision get-actor-version reads, and takes its NFD form as another file', async () => {
            const nfcPath = 'src/název.js';
            const nfdPath = 'src/název.js';
            mockFiles(MAIN_JS);

            const result = await callTool({ operations: [write(nfcPath, 'x')] });
            const putFiles = getPutFiles();
            mockFiles(...putFiles);

            expect(putFiles).toStrictEqual([MAIN_JS, { name: nfcPath, format: 'TEXT', content: 'x' }]);
            expect(result.structuredContent.revision).toBe(await readRevision());

            versionUpdateMock.mockClear();
            const nfd = await callTool({ operations: [write(nfdPath, 'y')] });

            expect(getPutFiles()).toStrictEqual([...putFiles, { name: nfdPath, format: 'TEXT', content: 'y' }]);
            expect(nfd.structuredContent.changes).toEqual([
                { path: nfdPath, action: 'created', hash: sha256Prefix('y') },
            ]);
        });

        it('writes the first file of a version with no files', async () => {
            mockFiles();

            const result = await callTool({ operations: [write('a.js', 'a')] });

            expect(versionUpdateMock.mock.calls).toStrictEqual([
                [{ sourceType: 'SOURCE_FILES', sourceFiles: [{ name: 'a.js', format: 'TEXT', content: 'a' }] }],
            ]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'a.js', action: 'created', hash: sha256Prefix('a') },
            ]);
        });

        it('saves an empty file and warns that the build skips it', async () => {
            const result = await callTool({ operations: [write('src/__init__.py', '')] });

            expectSchemaConformingStructuredContent(result, updateActorVersionToolOutputSchema);
            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                MAIN_JS,
                { name: 'src/__init__.py', format: 'TEXT', content: '' },
            ]);
            expect(result.structuredContent.warnings).toEqual([
                'These files are empty, and the build skips empty files, so they will not exist in the build: src/__init__.py.',
            ]);
        });

        it('saves every empty file, and warns about the ones the call leaves empty, not the ones it leaves alone', async () => {
            mockFiles(ACTOR_JSON, MAIN_JS, EMPTY_INIT, NO_CONTENT);

            const result = await callTool({
                operations: [
                    edit('src/main.js', { oldText: MAIN_JS.content, newText: '' }),
                    write('assets/blank.png', ''),
                ],
            });

            expect(getPutFiles()).toStrictEqual([
                ACTOR_JSON,
                EMPTY_INIT,
                NO_CONTENT,
                { name: 'src/main.js', format: 'TEXT', content: '' },
                { name: 'assets/blank.png', format: 'BASE64', content: '' },
            ]);
            expect(result.structuredContent.warnings).toEqual([
                'These files are empty, and the build skips empty files, so they will not exist in the build: assets/blank.png, src/main.js.',
            ]);
        });

        it('gives no warning when no file is left empty', async () => {
            const result = await callTool({ operations: [write('src/b.js', 'b')] });

            expect(result.structuredContent).not.toHaveProperty('warnings');
        });
    });

    describe('edit', () => {
        it('applies edits in order, each to the text the previous one left', async () => {
            const result = await callTool({
                operations: [
                    edit(
                        'src/main.js',
                        { oldText: 'const a = 1;', newText: 'const a = 2;' },
                        { oldText: 'a = 2', newText: 'a = 3' },
                    ),
                ],
            });

            const content = 'const a = 3;\nconsole.log(a);\nexport {};\n';
            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/main.js', format: 'TEXT', content },
            ]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/main.js', action: 'updated', hash: sha256Prefix(content) },
            ]);
        });

        it('keeps every edit of an operation that changes different parts of the file', async () => {
            const result = await callTool({
                operations: [
                    edit(
                        'src/main.js',
                        { oldText: 'const a = 1;', newText: 'const a = 22;' },
                        { oldText: 'export {};', newText: 'export { a };' },
                    ),
                ],
            });

            const content = 'const a = 22;\nconsole.log(a);\nexport { a };\n';
            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/main.js', format: 'TEXT', content },
            ]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/main.js', action: 'updated', hash: sha256Prefix(content) },
            ]);
        });

        it('inserts newText as given, with no replacement patterns', async () => {
            await callTool({
                operations: [edit('src/main.js', { oldText: 'const a = 1;', newText: "$&|$1|$$|$'|$`|$<a>" })],
            });

            expect(getPutFiles()).toContainEqual({
                name: 'src/main.js',
                format: 'TEXT',
                content: "$&|$1|$$|$'|$`|$<a>\nconsole.log(a);\nexport {};\n",
            });
        });

        it.each([
            ['at the start of the file', 'const a', 'let a', 'let a = 1;\nconsole.log(a);\nexport {};\n'],
            [
                'at the end of the file',
                'export {};\n',
                'export { a };\n',
                'const a = 1;\nconsole.log(a);\nexport { a };\n',
            ],
            ['equal to the whole file', MAIN_JS.content, 'x\n', 'x\n'],
        ])('replaces an oldText %s', async (_, oldText, newText, content) => {
            await callTool({ operations: [edit('src/main.js', { oldText, newText })] });

            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/main.js', format: 'TEXT', content },
            ]);
        });

        it('reports the edit of an operation that no longer matches after the edits before it', async () => {
            const text = await callToolExpectingUserError({
                operations: [
                    edit(
                        'src/main.js',
                        { oldText: 'const a = 1;', newText: 'const a = 2;' },
                        { oldText: 'const a = 1;', newText: 'const a = 3;' },
                    ),
                ],
            });

            expect(text).toBe(
                `${failedWith(0, 'edit', 'src/main.js', 'NO_MATCH')} oldText of edits[1] is not in the file.`,
            );
        });

        it.each([
            ['});\n});\n});\n', '});\n});'],
            ['aaa\n', 'aa'],
        ])('reports an oldText whose matches overlap in %j (MULTIPLE_MATCHES)', async (content, oldText) => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content });

            const text = await callToolExpectingUserError({
                operations: [edit('src/main.js', { oldText, newText: '' })],
            });

            expect(text).toBe(
                `${failedWith(0, 'edit', 'src/main.js', 'MULTIPLE_MATCHES')} ` +
                    'oldText of edits[0] matches more than once; surrounding lines in oldText can narrow it to one match.',
            );
        });

        it('reports an oldText longer than 250 characters whose matches overlap (MULTIPLE_MATCHES)', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'x'.repeat(301) });

            const text = await callToolExpectingUserError({
                operations: [edit('src/main.js', { oldText: 'x'.repeat(300), newText: '' })],
            });

            expect(text).toBe(
                `${failedWith(0, 'edit', 'src/main.js', 'MULTIPLE_MATCHES')} ` +
                    'oldText of edits[0] matches more than once; surrounding lines in oldText can narrow it to one match.',
            );
        });

        it('applies an oldText longer than 250 characters that matches once, after partial matches', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: `${'ab'.repeat(500)}c` });

            await callTool({ operations: [edit('src/main.js', { oldText: `${'ab'.repeat(200)}c`, newText: 'X' })] });

            expect(getPutFiles()).toStrictEqual([
                { name: 'src/main.js', format: 'TEXT', content: `${'ab'.repeat(300)}X` },
            ]);
        });

        it('reports an oldText that the edits before it made match twice (MULTIPLE_MATCHES)', async () => {
            const text = await callToolExpectingUserError({
                operations: [
                    edit(
                        'src/main.js',
                        { oldText: 'export {};', newText: 'console.log(a);\nexport {};' },
                        { oldText: 'console.log(a);', newText: 'console.log(b);' },
                    ),
                ],
            });

            expect(text).toBe(
                `${failedWith(0, 'edit', 'src/main.js', 'MULTIPLE_MATCHES')} ` +
                    'oldText of edits[1] matches more than once; surrounding lines in oldText can narrow it to one match.',
            );
        });

        it('applies an oldText that matched twice before the edits before it removed one match', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'a();\nx();\nb();\nx();\n' });

            await callTool({
                operations: [
                    edit(
                        'src/main.js',
                        { oldText: 'b();\nx();\n', newText: 'b();\n' },
                        { oldText: 'x();', newText: 'y();' },
                    ),
                ],
            });

            expect(getPutFiles()).toStrictEqual([
                { name: 'src/main.js', format: 'TEXT', content: 'a();\ny();\nb();\n' },
            ]);
        });

        it('edits a file with a binary extension stored as TEXT', async () => {
            mockFiles({ name: 'data/notes.dat', format: 'TEXT', content: 'a=1\n' });

            await callTool({ operations: [edit('data/notes.dat', { oldText: 'a=1', newText: 'a=2' })] });

            expect(getPutFiles()).toStrictEqual([{ name: 'data/notes.dat', format: 'TEXT', content: 'a=2\n' }]);
        });

        it('refuses to edit a BASE64 file with a binary extension even when its bytes are UTF-8 (NOT_TEXT)', async () => {
            mockFiles({ name: 'assets/x.png', format: 'BASE64', content: Buffer.from('hello').toString('base64') });

            const text = await callToolExpectingUserError({
                operations: [edit('assets/x.png', { oldText: 'hello', newText: 'bye' })],
            });

            expect(text).toBe(
                `${failedWith(0, 'edit', 'assets/x.png', 'NOT_TEXT')} assets/x.png is not UTF-8 text; only a write can replace it.`,
            );
        });

        it('edits a file at a path that normalizes onto it', async () => {
            await callTool({
                operations: [edit('./src//main.js', { oldText: 'const a = 1;', newText: 'const a = 2;' })],
            });

            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/main.js', format: 'TEXT', content: 'const a = 2;\nconsole.log(a);\nexport {};\n' },
            ]);
        });

        it('refuses an edit given a stale expectedHash (HASH_MISMATCH)', async () => {
            const text = await callToolExpectingUserError({
                autoBuild: true,
                operations: [
                    {
                        ...edit('src/main.js', { oldText: 'const a = 1;', newText: 'const a = 2;' }),
                        expectedHash: '0000000000000000',
                    },
                ],
            });

            expect(text).toBe(
                `${failedWith(0, 'edit', 'src/main.js', 'HASH_MISMATCH')} src/main.js has hash ${MAIN_JS_HASH}, not 0000000000000000.`,
            );
            expect(buildMock).not.toHaveBeenCalled();
        });

        it.each([
            ['lower', MAIN_JS_HASH],
            ['upper', MAIN_JS_HASH.toUpperCase()],
        ])('edits a file given its current hash in %s case', async (_, expectedHash) => {
            await callTool({
                operations: [
                    { ...edit('src/main.js', { oldText: 'const a = 1;', newText: 'const a = 2;' }), expectedHash },
                ],
            });

            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/main.js', format: 'TEXT', content: 'const a = 2;\nconsole.log(a);\nexport {};\n' },
            ]);
        });

        it.each([
            ['an oldText that is half of an emoji', { oldText: '\uD83D', newText: 'x' }],
            ['a newText that is half of an emoji', { oldText: 'smile', newText: '\uDE42' }],
        ])('refuses %s, which would store U+FFFD', async (_, textEdit) => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'smile 🙂\n' });

            const text = await callToolExpectingUserError({
                operations: [edit('src/main.js', { oldText: 'smile', newText: 'smile' }, textEdit)],
            });

            expect(text).toBe(
                'operations[0] (edit src/main.js) has a lone UTF-16 surrogate in edits[1], which UTF-8 cannot store.',
            );
        });

        it('reports an oldText that is not in the file (NO_MATCH)', async () => {
            const text = await callToolExpectingUserError({
                operations: [edit('src/main.js', { oldText: 'zzz', newText: 'y' })],
            });

            expect(text).toBe(
                'Nothing was written: operations[0] (edit src/main.js) failed with NO_MATCH. oldText of edits[0] is not in the file.',
            );
        });

        it('reports an oldText longer than the file (NO_MATCH)', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'x'.repeat(300) });

            const text = await callToolExpectingUserError({
                operations: [edit('src/main.js', { oldText: 'x'.repeat(301), newText: '' })],
            });

            expect(text).toBe(
                `${failedWith(0, 'edit', 'src/main.js', 'NO_MATCH')} oldText of edits[0] is not in the file.`,
            );
        });

        it('reports an oldText that matches more than once (MULTIPLE_MATCHES)', async () => {
            const text = await callToolExpectingUserError({
                operations: [edit('src/main.js', { oldText: 'a', newText: 'b' })],
            });

            expect(text).toBe(
                'Nothing was written: operations[0] (edit src/main.js) failed with MULTIPLE_MATCHES. ' +
                    'oldText of edits[0] matches more than once; surrounding lines in oldText can narrow it to one match.',
            );
        });

        it('takes LF in oldText and newText as CRLF in a file with only CRLF line breaks', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'one\r\ntwo\r\nthree\r\n' });

            await callTool({ operations: [edit('src/main.js', { oldText: 'one\ntwo\n', newText: '1\n2\n' })] });

            expect(getPutFiles()).toEqual([{ name: 'src/main.js', format: 'TEXT', content: '1\r\n2\r\nthree\r\n' }]);
        });

        it('converts LF in newText to CRLF, and keeps the CRLF already in it', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'one\r\ntwo\r\nthree\r\n' });

            await callTool({ operations: [edit('src/main.js', { oldText: 'two\nthree', newText: 'a\r\nb\nc' })] });

            expect(getPutFiles()).toEqual([{ name: 'src/main.js', format: 'TEXT', content: 'one\r\na\r\nb\r\nc\r\n' }]);
        });

        it('requires an oldText taken as CRLF to match once', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'a\r\nb\r\na\r\nb\r\n' });

            const text = await callToolExpectingUserError({
                operations: [edit('src/main.js', { oldText: 'a\nb', newText: 'x' })],
            });

            expect(text).toContain(failedWith(0, 'edit', 'src/main.js', 'MULTIPLE_MATCHES'));
        });

        it('takes an oldText that starts with LF as CRLF, so the edit leaves no lone CR', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'one\r\ntwo\r\n' });

            await callTool({ operations: [edit('src/main.js', { oldText: '\ntwo', newText: 'X' })] });

            expect(getPutFiles()).toEqual([{ name: 'src/main.js', format: 'TEXT', content: 'oneX\r\n' }]);
        });

        it('converts LF in newText to CRLF when oldText has no line break, so line endings stay CRLF', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'one\r\ntwo\r\n' });

            await callTool({ operations: [edit('src/main.js', { oldText: 'two', newText: 'two\nmore' })] });

            expect(getPutFiles()).toEqual([{ name: 'src/main.js', format: 'TEXT', content: 'one\r\ntwo\r\nmore\r\n' }]);
        });

        it('takes the LF in an oldText that also has CRLF as CRLF', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'one\r\ntwo\r\n' });

            await callTool({ operations: [edit('src/main.js', { oldText: 'one\r\ntwo\n', newText: 'x' })] });

            expect(getPutFiles()).toEqual([{ name: 'src/main.js', format: 'TEXT', content: 'x' }]);
        });

        it('keeps taking LF as CRLF after an earlier edit of the operation removed every line break', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'a\r\nb\r\n' });

            await callTool({
                operations: [
                    edit('src/main.js', { oldText: 'a\nb\n', newText: 'ab' }, { oldText: 'ab', newText: 'a\nc\n' }),
                ],
            });

            expect(getPutFiles()).toEqual([{ name: 'src/main.js', format: 'TEXT', content: 'a\r\nc\r\n' }]);
        });

        it.each([
            ['no line break', 'one two', 'one two\nthree'],
            ['mixed line endings', 'one\r\ntwo\n', 'one\r\ntwo\nthree\n'],
        ])('keeps LF in newText as LF in a file with %s', async (_, content, edited) => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content });

            await callTool({ operations: [edit('src/main.js', { oldText: 'two', newText: 'two\nthree' })] });

            expect(getPutFiles()).toEqual([{ name: 'src/main.js', format: 'TEXT', content: edited }]);
        });

        it('does not convert line endings in a file with mixed line endings', async () => {
            mockFiles({ name: 'src/main.js', format: 'TEXT', content: 'one\r\ntwo\nthree\r\n' });

            const text = await callToolExpectingUserError({
                operations: [edit('src/main.js', { oldText: 'one\ntwo', newText: 'x' })],
            });

            expect(text).toBe(
                `${failedWith(0, 'edit', 'src/main.js', 'NO_MATCH')} oldText of edits[0] is not in the file.`,
            );
        });

        it('keeps a UTF-8 file stored as BASE64 in BASE64', async () => {
            mockFiles({ name: 'src/data.txt', format: 'BASE64', content: Buffer.from('hello\n').toString('base64') });

            await callTool({ operations: [edit('src/data.txt', { oldText: 'hello', newText: 'bye' })] });

            expect(getPutFiles()).toEqual([
                { name: 'src/data.txt', format: 'BASE64', content: Buffer.from('bye\n').toString('base64') },
            ]);
        });

        it('stores the exact UTF-8 bytes of an edited BASE64 file, byte order mark included', async () => {
            const before = Buffer.from('﻿název = "č"\n');
            mockFiles({ name: 'src/data.txt', format: 'BASE64', content: before.toString('base64') });

            const result = await callTool({ operations: [edit('src/data.txt', { oldText: 'č', newText: '🙂' })] });

            const after = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('název = "🙂"\n')]);
            expect(getPutFiles()).toEqual([
                { name: 'src/data.txt', format: 'BASE64', content: after.toString('base64') },
            ]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/data.txt', action: 'updated', hash: sha256Prefix(after) },
            ]);
        });

        it('refuses to edit a file with a text extension whose bytes are not UTF-8 (NOT_TEXT)', async () => {
            mockFiles({
                name: 'src/data.txt',
                format: 'BASE64',
                content: Buffer.from([0xff, 0xfe, 0x41]).toString('base64'),
            });

            const text = await callToolExpectingUserError({
                operations: [edit('src/data.txt', { oldText: 'A', newText: 'B' })],
            });

            expect(text).toBe(
                `${failedWith(0, 'edit', 'src/data.txt', 'NOT_TEXT')} src/data.txt is not UTF-8 text; only a write can replace it.`,
            );
        });

        it('refuses to edit a binary file (NOT_TEXT)', async () => {
            const text = await callToolExpectingUserError({
                operations: [edit('assets/logo.png', { oldText: 'PNG', newText: 'x' })],
            });

            expect(text).toBe(
                'Nothing was written: operations[0] (edit assets/logo.png) failed with NOT_TEXT. ' +
                    'assets/logo.png is not UTF-8 text; only a write can replace it.',
            );
        });

        it('refuses to edit a missing file (FILE_NOT_FOUND)', async () => {
            const text = await callToolExpectingUserError({
                operations: [edit('src/none.js', { oldText: 'a', newText: 'b' })],
            });

            expect(text).toContain('(edit src/none.js) failed with FILE_NOT_FOUND. There is no file at src/none.js.');
        });
    });

    describe('delete', () => {
        it('deletes a file given its hash', async () => {
            const result = await callTool({
                operations: [{ type: 'delete', path: 'src/main.js', expectedHash: MAIN_JS_HASH }],
            });

            expect(getPutFiles()).toStrictEqual([FOLDER, ACTOR_JSON, LOGO]);
            // No other key: a deleted file is not named as an empty one.
            expect(result.structuredContent).toStrictEqual({
                revision: expect.stringMatching(/^[0-9a-f]{16}$/),
                changed: true,
                changes: [{ path: 'src/main.js', action: 'deleted' }],
            });
            expectSchemaConformingStructuredContent(result, updateActorVersionToolOutputSchema);
        });

        it('names no deleted empty file as empty', async () => {
            mockFiles(MAIN_JS, EMPTY_INIT, NO_CONTENT);

            const result = await callTool({
                operations: [remove('src/__init__.py', sha256Prefix('')), remove('src/blank.js', sha256Prefix(''))],
            });

            expect(getPutFiles()).toStrictEqual([MAIN_JS]);
            expect(result.structuredContent).toStrictEqual({
                revision: buildFilesRevision([{ path: 'src/main.js', hash: MAIN_JS_HASH }]),
                changed: true,
                changes: [
                    { path: 'src/__init__.py', action: 'deleted' },
                    { path: 'src/blank.js', action: 'deleted' },
                ],
            });
        });

        it('deletes the last file, leaving no files and the folder entries', async () => {
            mockFiles(MAIN_JS, FOLDER);

            const result = await callTool({ operations: [remove('src/main.js', MAIN_JS_HASH)] });

            expect(versionUpdateMock.mock.calls).toStrictEqual([
                [{ sourceType: 'SOURCE_FILES', sourceFiles: [FOLDER] }],
            ]);
            expect(result.structuredContent.changes).toEqual([{ path: 'src/main.js', action: 'deleted' }]);

            mockFiles(MAIN_JS);
            versionUpdateMock.mockClear();
            await callTool({ operations: [remove('src/main.js', MAIN_JS_HASH)] });

            expect(versionUpdateMock.mock.calls).toStrictEqual([[{ sourceType: 'SOURCE_FILES', sourceFiles: [] }]]);
        });

        it('refuses a stale hash (HASH_MISMATCH) and a missing file (FILE_NOT_FOUND)', async () => {
            const stale = await callToolExpectingUserError({
                operations: [{ type: 'delete', path: 'src/main.js', expectedHash: 'ffffffffffffffff' }],
            });
            const missing = await callToolExpectingUserError({
                operations: [{ type: 'delete', path: 'src/none.js', expectedHash: MAIN_JS_HASH }],
            });

            expect(stale).toBe(
                `${failedWith(0, 'delete', 'src/main.js', 'HASH_MISMATCH')} src/main.js has hash ${MAIN_JS_HASH}, not ffffffffffffffff.`,
            );
            expect(missing).toBe(
                `${failedWith(0, 'delete', 'src/none.js', 'FILE_NOT_FOUND')} There is no file at src/none.js.`,
            );
        });

        it('deletes a file given its hash in upper case', async () => {
            await callTool({ operations: [remove('src/main.js', MAIN_JS_HASH.toUpperCase())] });

            expect(getPutFiles()).toStrictEqual([FOLDER, ACTOR_JSON, LOGO]);
        });

        it('renames a file with a delete and a write', async () => {
            const result = await callTool({
                operations: [
                    { type: 'delete', path: 'src/main.js', expectedHash: MAIN_JS_HASH },
                    write('src/index.js', MAIN_JS.content),
                ],
            });

            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/index.js', format: 'TEXT', content: MAIN_JS.content },
            ]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/index.js', action: 'created', hash: MAIN_JS_HASH },
                { path: 'src/main.js', action: 'deleted' },
            ]);
        });
    });

    describe('operation order', () => {
        const editedMainJs = 'const a = 2;\nconsole.log(a);\nexport {};\n';
        const editMainJs = edit('src/main.js', { oldText: 'const a = 1;', newText: 'const a = 2;' });

        it('edits a file an earlier write created or replaced, with no hash for the edit', async () => {
            const result = await callTool({
                operations: [
                    write('src/new.js', 'hello\n'),
                    edit('src/new.js', { oldText: 'hello', newText: 'bye' }),
                    write('src/main.js', 'x = 1;\n', { expectedHash: MAIN_JS_HASH }),
                    edit('src/main.js', { oldText: '1', newText: '2' }),
                ],
            });

            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/main.js', format: 'TEXT', content: 'x = 2;\n' },
                { name: 'src/new.js', format: 'TEXT', content: 'bye\n' },
            ]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/main.js', action: 'updated', hash: sha256Prefix('x = 2;\n') },
                { path: 'src/new.js', action: 'created', hash: sha256Prefix('bye\n') },
            ]);
        });

        it('applies an edit operation to the text an earlier edit operation on the file left', async () => {
            const stale = await callToolExpectingUserError({
                operations: [editMainJs, edit('src/main.js', { oldText: 'const a = 1;', newText: 'const a = 3;' })],
            });
            const result = await callTool({
                operations: [editMainJs, edit('src/main.js', { oldText: 'const a = 2;', newText: 'const a = 3;' })],
            });

            const content = 'const a = 3;\nconsole.log(a);\nexport {};\n';
            expect(getPutFiles()).toContainEqual({ name: 'src/main.js', format: 'TEXT', content });
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/main.js', action: 'updated', hash: sha256Prefix(content) },
            ]);
            expect(stale).toBe(
                `${failedWith(1, 'edit', 'src/main.js', 'NO_MATCH')} oldText of edits[0] is not in the file.`,
            );
        });

        it('compares the hash of a delete after an edit with the edited file', async () => {
            const stale = await callToolExpectingUserError({
                operations: [editMainJs, remove('src/main.js', MAIN_JS_HASH)],
            });
            const result = await callTool({
                operations: [editMainJs, remove('src/main.js', sha256Prefix(editedMainJs))],
            });

            expect(stale).toBe(
                `${failedWith(1, 'delete', 'src/main.js', 'HASH_MISMATCH')} ` +
                    `src/main.js has hash ${sha256Prefix(editedMainJs)}, not ${MAIN_JS_HASH}.`,
            );
            expect(getPutFiles()).toStrictEqual([FOLDER, ACTOR_JSON, LOGO]);
            expect(result.structuredContent.changes).toEqual([{ path: 'src/main.js', action: 'deleted' }]);
        });

        it('takes a write after a delete of the same path as a new file, which needs no hash', async () => {
            const withHash = await callToolExpectingUserError({
                operations: [
                    remove('src/main.js', MAIN_JS_HASH),
                    write('src/main.js', 'new\n', { expectedHash: MAIN_JS_HASH }),
                ],
            });
            const result = await callTool({
                operations: [remove('src/main.js', MAIN_JS_HASH), write('src/main.js', 'new\n')],
            });

            expect(withHash).toBe(
                `${failedWith(1, 'write', 'src/main.js', 'FILE_NOT_FOUND')} There is no file at src/main.js.`,
            );
            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                LOGO,
                { name: 'src/main.js', format: 'TEXT', content: 'new\n' },
            ]);
            expect(result.structuredContent.changes).toEqual([
                { path: 'src/main.js', action: 'updated', hash: sha256Prefix('new\n') },
            ]);
        });

        it('compares the hash of a second write with the content of the first', async () => {
            const stale = await callToolExpectingUserError({
                operations: [
                    write('src/main.js', 'v1\n', { expectedHash: MAIN_JS_HASH }),
                    write('src/main.js', 'v2\n', { expectedHash: MAIN_JS_HASH }),
                ],
            });
            const exists = await callToolExpectingUserError({
                operations: [write('src/new.js', 'v1\n'), write('src/new.js', 'v2\n')],
            });
            await callTool({
                operations: [
                    write('src/main.js', 'v1\n', { expectedHash: MAIN_JS_HASH }),
                    write('src/main.js', 'v2\n', { expectedHash: sha256Prefix('v1\n') }),
                ],
            });

            expect(stale).toBe(
                `${failedWith(1, 'write', 'src/main.js', 'HASH_MISMATCH')} ` +
                    `src/main.js has hash ${sha256Prefix('v1\n')}, not ${MAIN_JS_HASH}.`,
            );
            expect(exists).toBe(
                `${failedWith(1, 'write', 'src/new.js', 'FILE_EXISTS')} ` +
                    `src/new.js exists with hash ${sha256Prefix('v1\n')}; a write with that hash as expectedHash replaces it.`,
            );
            expect(getPutFiles()).toContainEqual({ name: 'src/main.js', format: 'TEXT', content: 'v2\n' });
        });
    });

    describe('input', () => {
        it.each(['/src/main.js', '..', '../x.js', 'src/../../x.js', 'a/../..'])(
            'refuses a write to %s, outside the Actor root, which the build refuses',
            async (path) => {
                const text = await callToolExpectingUserError({ autoBuild: true, operations: [write(path, 'x')] });

                expect(text).toBe(
                    `operations[0] (write ${path}) has a path outside the Actor root; paths are relative to it, such as src/main.js.`,
                );
                expect(buildMock).not.toHaveBeenCalled();
            },
        );

        it.each(['src\\main.js', '.\\Dockerfile'])(
            'refuses a write to %s, whose backslash the build takes as part of the file name',
            async (path) => {
                const text = await callToolExpectingUserError({ autoBuild: true, operations: [write(path, 'x')] });

                expect(text).toBe(
                    `operations[0] (write ${path}) has a backslash in its path; paths use / as the separator.`,
                );
                expect(buildMock).not.toHaveBeenCalled();
            },
        );

        it.each([
            ['U+0000', 'src/a\0.js'],
            ['U+000A', 'src/\nmain.js'],
            ['U+0009', 'src/a\tb.js'],
            ['U+001F', 'src/a\u001f.js'],
            ['U+007F', 'src/a\u007f.js'],
        ])(
            'refuses a path with the control character %s in any operation, before any request',
            async (character, path) => {
                const text = await callToolExpectingUserError({
                    autoBuild: true,
                    operations: [
                        write('src/ok.js', 'x'),
                        edit(path, { oldText: 'a', newText: 'b' }),
                        remove(path, MAIN_JS_HASH),
                        write(path, 'x'),
                    ],
                });

                expect(text).toBe(
                    `operations[1] has the control character ${character} in its path; ` +
                        'a path cannot hold characters U+0000 to U+001F or U+007F.',
                );
                expect(actorGetMock).not.toHaveBeenCalled();
                expect(buildMock).not.toHaveBeenCalled();
            },
        );

        it.each([
            ['write', write('src/a\0.js', 'x')],
            ['edit', edit('src/a\0.js', { oldText: 'a', newText: 'b' })],
            ['delete', remove('src/a\0.js', MAIN_JS_HASH)],
        ])('refuses a NUL in the path of a single %s operation, before any request', async (_, operation) => {
            const text = await callToolExpectingUserError({ autoBuild: true, operations: [operation] });

            expect(text).toBe(
                'operations[0] has the control character U+0000 in its path; ' +
                    'a path cannot hold characters U+0000 to U+001F or U+007F.',
            );
            expect(actorGetMock).not.toHaveBeenCalled();
            expect(buildMock).not.toHaveBeenCalled();
        });

        it('refuses a path with a lone UTF-16 surrogate in any operation, before any request', async () => {
            const text = await callToolExpectingUserError({
                autoBuild: true,
                operations: [
                    write('src/ok.js', 'x'),
                    edit('src/a\uD83D.js', { oldText: 'a', newText: 'b' }),
                    write('src/b\uDE42.js', 'x'),
                ],
            });

            expect(text).toBe('operations[1] has a lone UTF-16 surrogate in its path, which UTF-8 cannot store.');
            expect(actorGetMock).not.toHaveBeenCalled();
            expect(buildMock).not.toHaveBeenCalled();
        });

        it('refuses the delete, delete, and write whose file sets once gave one revision, before any request', async () => {
            // Joined as path, NUL, hash, and a line break per file, the files before and after read the same, so the
            // call reported changes and sent no PUT.
            mockFiles({ name: 'a', format: 'TEXT', content: 'A' }, { name: 'b', format: 'TEXT', content: 'B' });
            const path = `a\0${sha256Prefix('A')}\nb`;

            const text = await callToolExpectingUserError({
                operations: [remove('a', sha256Prefix('A')), remove('b', sha256Prefix('B')), write(path, 'B')],
            });

            expect(text).toBe(
                'operations[2] has the control character U+0000 in its path; ' +
                    'a path cannot hold characters U+0000 to U+001F or U+007F.',
            );
            expect(actorGetMock).not.toHaveBeenCalled();
        });

        it.each(['.', './', 'src/', 'src//', 'src/..'])('refuses a write to %s, which names a folder', async (path) => {
            const text = await callToolExpectingUserError({ autoBuild: true, operations: [write(path, 'x')] });

            expect(text).toBe(`operations[0] (write ${path}) has a path that names a folder, not a file.`);
            expect(buildMock).not.toHaveBeenCalled();
        });

        it.each([
            ['storage', 'storage'],
            ['src', 'src/main.js'],
            ['src/main.js/inner.js', 'src/main.js'],
            ['assets/logo.png/x', 'assets/logo.png'],
        ])(
            'refuses a write to %s, which collides with %s, since a path cannot be both a file and a folder',
            async (path, collision) => {
                const text = await callToolExpectingUserError({ autoBuild: true, operations: [write(path, 'x')] });

                expect(text).toBe(
                    `operations[0] (write ${path}) collides with ${collision}; one path cannot be both a file and a folder.`,
                );
                expect(buildMock).not.toHaveBeenCalled();
            },
        );

        it('refuses a write under a file an earlier write created', async () => {
            const text = await callToolExpectingUserError({
                operations: [write('lib', 'x'), write('lib/util.js', 'y')],
            });

            expect(text).toBe(
                'operations[1] (write lib/util.js) collides with lib; one path cannot be both a file and a folder.',
            );
        });

        it('refuses a write to a folder stored with a trailing slash or an unnormalized name, and to a parent of a nested folder', async () => {
            mockFiles(
                { name: 'cache/', folder: true },
                { name: 'data/raw', folder: true },
                { name: './storage', folder: true },
                MAIN_JS,
            );

            const cache = await callToolExpectingUserError({ operations: [write('cache', 'x')] });
            const data = await callToolExpectingUserError({ operations: [write('data', 'x')] });
            const storage = await callToolExpectingUserError({ operations: [write('storage', 'x')] });

            expect(cache).toBe(
                'operations[0] (write cache) collides with cache/; one path cannot be both a file and a folder.',
            );
            expect(data).toBe(
                'operations[0] (write data) collides with data/raw; one path cannot be both a file and a folder.',
            );
            expect(storage).toBe(
                'operations[0] (write storage) collides with storage; one path cannot be both a file and a folder.',
            );
        });

        it('writes a file into a folder entry, and where a file deleted in the same call held a folder', async () => {
            await callTool({
                operations: [
                    write('storage/input.json', '{}'),
                    remove('src/main.js', MAIN_JS_HASH),
                    write('src', 'x'),
                    remove('assets/logo.png', sha256Prefix(LOGO_BYTES)),
                    write('assets/logo.png/readme.txt', 'y'),
                ],
            });

            expect(getPutFiles()).toStrictEqual([
                FOLDER,
                ACTOR_JSON,
                { name: 'storage/input.json', format: 'TEXT', content: '{}' },
                { name: 'src', format: 'TEXT', content: 'x' },
                { name: 'assets/logo.png/readme.txt', format: 'TEXT', content: 'y' },
            ]);
        });

        it('refuses to delete or edit a folder (FILE_NOT_FOUND)', async () => {
            const deleted = await callToolExpectingUserError({ operations: [remove('storage', MAIN_JS_HASH)] });
            const edited = await callToolExpectingUserError({
                operations: [edit('storage', { oldText: 'a', newText: 'b' })],
            });

            expect(deleted).toBe(
                `${failedWith(0, 'delete', 'storage', 'FILE_NOT_FOUND')} There is no file at storage.`,
            );
            expect(edited).toBe(`${failedWith(0, 'edit', 'storage', 'FILE_NOT_FOUND')} There is no file at storage.`);
        });

        it.each([
            ['an edit', edit('/src/main.js', { oldText: 'const a = 1;', newText: 'const a = 2;' })],
            ['a delete', remove('/src/main.js', MAIN_JS_HASH)],
        ])('takes the path of %s with a leading slash as written, so it finds no file', async (_, operation) => {
            const text = await callToolExpectingUserError({ operations: [operation] });

            expect(text).toBe(
                `${failedWith(0, operation.type, '/src/main.js', 'FILE_NOT_FOUND')} There is no file at /src/main.js.`,
            );
        });

        it('deletes a stored file outside the Actor root, so such a file can be removed', async () => {
            const outside = { name: '/src/main.js', format: 'TEXT', content: 'x' };
            mockFiles(outside, MAIN_JS);

            await callTool({ operations: [remove('/src/main.js', sha256Prefix('x'))] });

            expect(getPutFiles()).toStrictEqual([MAIN_JS]);
        });

        it('edits and deletes stored files with a backslash in the path, so such files can be fixed or removed', async () => {
            const util = { name: 'src\\util.js', format: 'TEXT', content: 'x' };
            const dockerfile = { name: '.\\Dockerfile', format: 'TEXT', content: 'FROM node' };
            mockFiles(dockerfile, util, MAIN_JS);

            await callTool({
                operations: [
                    edit('src\\util.js', { oldText: 'x', newText: 'y' }),
                    remove('.\\Dockerfile', sha256Prefix('FROM node')),
                ],
            });

            expect(getPutFiles()).toStrictEqual([MAIN_JS, { name: 'src\\util.js', format: 'TEXT', content: 'y' }]);
        });

        it('matches a path the way get-actor-version lists it', async () => {
            const result = await callTool({
                operations: [{ type: 'delete', path: './src//main.js', expectedHash: MAIN_JS_HASH }],
            });

            expect(getPutFiles()).toStrictEqual([FOLDER, ACTOR_JSON, LOGO]);
            expect(result.structuredContent.changes).toEqual([{ path: 'src/main.js', action: 'deleted' }]);
        });

        it.each([
            [write('a.js', 'a', { content: undefined }), 'content'],
            [{ type: 'delete', path: 'a.js' }, 'expectedHash'],
        ])('refuses %j without the field its type needs', async (operation, field) => {
            const text = await callToolExpectingUserError({ operations: [operation] });

            expect(text).toBe(`operations[0] (${operation.type} a.js) needs ${field}.`);
        });

        it('names the shape of edits when an edit has oldText and newText on the operation itself', async () => {
            const text = await callToolExpectingUserError({
                operations: [{ type: 'edit', path: 'src/main.js', oldText: 'const a = 1;', newText: 'const a = 2;' }],
            });

            expect(text).toContain('operations[0] (edit src/main.js) needs edits: [{ oldText, newText }]');
        });

        it('writes nothing when the third operation fails', async () => {
            const text = await callToolExpectingUserError({
                autoBuild: true,
                operations: [
                    write('src/a.js', 'a'),
                    edit('src/main.js', { oldText: 'const a = 1;', newText: 'const a = 2;' }),
                    { type: 'delete', path: 'src/none.js', expectedHash: MAIN_JS_HASH },
                ],
            });

            expect(text).toContain(
                'Nothing was written: operations[2] (delete src/none.js) failed with FILE_NOT_FOUND.',
            );
            expect(buildMock).not.toHaveBeenCalled();
        });

        const failingOperations = [
            { reason: 'FILE_EXISTS', operation: write('src/main.js', 'x') },
            { reason: 'FILE_NOT_FOUND', operation: remove('src/none.js', MAIN_JS_HASH) },
            { reason: 'HASH_MISMATCH', operation: remove('src/main.js', '0000000000000000') },
            { reason: 'NO_MATCH', operation: edit('src/main.js', { oldText: 'zzz', newText: 'y' }) },
            { reason: 'MULTIPLE_MATCHES', operation: edit('src/main.js', { oldText: 'a', newText: 'b' }) },
            { reason: 'NOT_TEXT', operation: edit('assets/logo.png', { oldText: 'PNG', newText: 'x' }) },
        ];
        it.each(
            failingOperations.flatMap(({ reason, operation }) =>
                ['first', 'middle', 'last'].map((position, index) => ({ reason, operation, position, index })),
            ),
        )(
            'writes nothing and starts no build when the $position operation fails with $reason',
            async ({ reason, operation, index }) => {
                const operations: Record<string, unknown>[] = [
                    write('src/a.js', 'a'),
                    edit('.actor/actor.json', { oldText: '1', newText: '2' }),
                ];
                operations.splice(index, 0, operation);

                const text = await callToolExpectingUserError({ autoBuild: true, operations });

                const prefix = `${failedWith(index, operation.type, operation.path, reason)} `;
                expect(text.startsWith(prefix), text).toBe(true);
                expect(actorGetMock).toHaveBeenCalledTimes(1);
                expect(versionMock).not.toHaveBeenCalled();
                expect(buildMock).not.toHaveBeenCalled();
            },
        );

        it('writes nothing and starts no build when expectedRevision does not match', async () => {
            const text = await callToolExpectingUserError({
                autoBuild: true,
                expectedRevision: 'aaaaaaaaaaaaaaaa',
                operations: [write('b.js', 'b')],
            });

            expect(text).toContain('Nothing was written: expectedRevision failed with REVISION_MISMATCH.');
            expect(versionMock).not.toHaveBeenCalled();
            expect(buildMock).not.toHaveBeenCalled();
        });

        it('reports REVISION_MISMATCH before an operation that would fail', async () => {
            const revision = await readRevision();

            const text = await callToolExpectingUserError({
                expectedRevision: 'aaaaaaaaaaaaaaaa',
                operations: [write('src/main.js', 'x'), remove('src/none.js', MAIN_JS_HASH)],
            });

            expect(text).toBe(
                'Nothing was written: expectedRevision failed with REVISION_MISMATCH. ' +
                    `The version's revision is ${revision}, not aaaaaaaaaaaaaaaa.`,
            );
        });

        it('sends no PUT for no operations', async () => {
            const result = await callTool({ operations: [] });

            expect(versionUpdateMock).not.toHaveBeenCalled();
            expect(result.structuredContent).toEqual({ revision: await readRevision(), changed: false, changes: [] });
            // Nothing about runs: the stored files may already be in the build they use.
            expect(result.content[1].text).toBe(
                'Nothing changed in version 0.1 of john/my-actor, so nothing was written.\nNo build was started.',
            );
        });

        it.each([
            [
                'edits that undo each other',
                [
                    edit('src/main.js', { oldText: 'const a = 1;', newText: 'const a = 2;' }),
                    edit('src/main.js', { oldText: 'const a = 2;', newText: 'const a = 1;' }),
                ],
            ],
            [
                'a delete and a write of the same content',
                [remove('src/main.js', MAIN_JS_HASH), write('src/main.js', MAIN_JS.content)],
            ],
            ['a write and a delete of a new file', [write('src/tmp.js', 'x'), remove('src/tmp.js', sha256Prefix('x'))]],
        ])('sends no PUT for %s', async (_, operations) => {
            const result = await callTool({ operations });

            expect(versionUpdateMock).not.toHaveBeenCalled();
            expect(result.structuredContent).toEqual({ revision: await readRevision(), changed: false, changes: [] });
        });

        it('refuses a stale expectedRevision (REVISION_MISMATCH) and takes a current one in either case', async () => {
            const revision = await readRevision();
            const text = await callToolExpectingUserError({
                expectedRevision: 'aaaaaaaaaaaaaaaa',
                operations: [write('b.js', 'b')],
            });
            await callTool({ expectedRevision: revision.toUpperCase(), operations: [write('b.js', 'b')] });

            expect(text).toBe(
                'Nothing was written: expectedRevision failed with REVISION_MISMATCH. ' +
                    `The version's revision is ${revision}, not aaaaaaaaaaaaaaaa.`,
            );
            expect(versionUpdateMock).toHaveBeenCalledTimes(1);
        });

        it('refuses the first 8 characters of the revision, since it must match the whole revision (REVISION_MISMATCH)', async () => {
            const revision = await readRevision();
            const expectedRevision = revision.slice(0, 8);

            const text = await callToolExpectingUserError({
                autoBuild: true,
                expectedRevision,
                operations: [write('b.js', 'b')],
            });

            expect(text).toBe(
                'Nothing was written: expectedRevision failed with REVISION_MISMATCH. ' +
                    `The version's revision is ${revision}, not ${expectedRevision}.`,
            );
            expect(buildMock).not.toHaveBeenCalled();
        });

        const hashPrefix = MAIN_JS_HASH.slice(0, 8);
        it.each([
            ['write', write('src/main.js', 'x', { expectedHash: hashPrefix })],
            ['delete', remove('src/main.js', hashPrefix)],
        ])(
            "refuses a %s given the first 8 characters of the file's hash, since it must match the whole hash (HASH_MISMATCH)",
            async (type, operation) => {
                const text = await callToolExpectingUserError({ autoBuild: true, operations: [operation] });

                expect(text).toBe(
                    `${failedWith(0, type, 'src/main.js', 'HASH_MISMATCH')} ` +
                        `src/main.js has hash ${MAIN_JS_HASH}, not ${hashPrefix}.`,
                );
                expect(buildMock).not.toHaveBeenCalled();
            },
        );

        it('takes a null versionNumber, expectedRevision, and expectedHash as not given', async () => {
            const args = {
                actor: 'john/my-actor',
                versionNumber: null,
                expectedRevision: null,
                operations: [write('b.js', 'b', { expectedHash: null })],
            };

            expect((updateActorVersion as HelperTool).ajvValidate(args)).toBe(true);
            const result = await callTool(args);

            expect(versionMock).toHaveBeenCalledWith('0.1');
            expect(result.structuredContent.changes).toEqual([
                { path: 'b.js', action: 'created', hash: sha256Prefix('b') },
            ]);
        });

        it.each([
            [
                'write',
                write('src/main.js', 'x', { expectedHash: null }),
                `${failedWith(0, 'write', 'src/main.js', 'FILE_EXISTS')} ` +
                    `src/main.js exists with hash ${MAIN_JS_HASH}; a write with that hash as expectedHash replaces it.`,
            ],
            [
                'delete',
                { type: 'delete', path: 'src/main.js', expectedHash: null },
                'operations[0] (delete src/main.js) needs expectedHash.',
            ],
        ])(
            'refuses a %s of an existing file with a null expectedHash as one without it',
            async (_, operation, message) => {
                const args = { actor: 'john/my-actor', operations: [operation] };

                expect((updateActorVersion as HelperTool).ajvValidate(args)).toBe(true);
                const text = await callToolExpectingUserError(args);

                expect(text).toBe(message);
            },
        );

        it('computes the revision over the files only', async () => {
            const result = await callTool({ operations: [] });

            expect(result.structuredContent.revision).toBe(
                buildFilesRevision([
                    { path: '.actor/actor.json', hash: sha256Prefix(ACTOR_JSON.content) },
                    { path: 'src/main.js', hash: MAIN_JS_HASH },
                    { path: 'assets/logo.png', hash: sha256Prefix(LOGO_BYTES) },
                ]),
            );
        });
    });

    describe('Actor and version', () => {
        it('needs versionNumber when the Actor has several versions', async () => {
            actorGetMock.mockResolvedValue({
                id: 'actor-1',
                name: 'my-actor',
                username: 'john',
                versions: [mockVersion(), mockVersion({ versionNumber: '0.2', buildTag: 'beta' })],
            });

            const text = await callToolExpectingUserError({ operations: [write('a.js', 'a')] });

            expect(text).toBe(
                'Specify versionNumber; this Actor has versions: 0.1 (SOURCE_FILES, build tag latest), 0.2 (SOURCE_FILES, build tag beta).',
            );
        });

        it('lists only the versions that have a number when versionNumber is needed', async () => {
            actorGetMock.mockResolvedValue({
                id: 'actor-1',
                name: 'my-actor',
                username: 'john',
                versions: [
                    mockVersion(),
                    { sourceType: 'SOURCE_FILES', sourceFiles: [MAIN_JS] },
                    mockVersion({ versionNumber: '0.2', sourceType: 'GIT_REPO', buildTag: undefined }),
                ],
            });

            const text = await callToolExpectingUserError({ operations: [write('a.js', 'a')] });

            expect(text).toBe(
                'Specify versionNumber; this Actor has versions: 0.1 (SOURCE_FILES, build tag latest), 0.2 (GIT_REPO).',
            );
        });

        it.each([
            ['no versions', []],
            ['only a version without a number', [{ sourceType: 'SOURCE_FILES', sourceFiles: [MAIN_JS] }]],
        ])('needs versionNumber when the Actor has %s', async (_, versions) => {
            actorGetMock.mockResolvedValue({ id: 'actor-1', name: 'my-actor', username: 'john', versions });

            const text = await callToolExpectingUserError({ autoBuild: true, operations: [write('a.js', 'a')] });

            expect(text).toBe('Specify versionNumber; this Actor has versions: .');
            expect(versionMock).not.toHaveBeenCalled();
            expect(buildMock).not.toHaveBeenCalled();
        });

        it.each(['qGXMy0NAkWsIIb9LZ', 'john~my-actor'])(
            'names the Actor by the full name in its document when given as %s',
            async (actor) => {
                const result = await callTool({ actor, operations: [write('a.js', 'a')] });

                expect(actorMock.mock.calls).toEqual([[actor], ['actor-1']]);
                expect(result.content[1].text).toBe(
                    'Updated version 0.1 of john/my-actor.\nNo build was started; runs use these files only after the version is built.',
                );
            },
        );

        it('refuses a version the Actor does not have', async () => {
            const text = await callToolExpectingUserError({ versionNumber: '0.2', operations: [write('a.js', 'a')] });

            expect(text).toBe("Actor 'john/my-actor' has no version 0.2; available versions: 0.1.");
        });

        it('reports a missing Actor', async () => {
            actorGetMock.mockResolvedValue(undefined);

            const text = await callToolExpectingUserError({ actor: 'my-actor', operations: [write('a.js', 'a')] });

            expect(actorMock.mock.calls).toEqual([['~my-actor']]);
            expect(text).toBe(
                "Actor 'my-actor' not found. The actor argument takes an ID, a name (resolved against your own Actors), or a full name as username/name.",
            );
        });

        it.each([
            ['a version', 'john/my-actor/versions/0.1', mockVersion()],
            // Has a name but no username.
            ['an env var', 'john/my-actor/versions/0.1/env-vars/API_KEY', { name: 'API_KEY', value: 'secret-value' }],
            // Has a username but no name, as a run's default storage does.
            ["a run's key-value store", 'john/my-actor/runs/last/key-value-store', { id: 'kvs-1', username: 'john' }],
        ])(
            'reports %s, reached by extra path segments, as a missing Actor and writes nothing',
            async (_, actor, document) => {
                actorGetMock.mockResolvedValue(document);

                const result = await callTool({ actor, autoBuild: true, operations: [write('a.js', 'a')] });

                expectSoftFailInvalidInput(result);
                expect(result.content[0].text).toBe(
                    `Actor '${actor}' not found. The actor argument takes an ID, a name (resolved against your own Actors), or a full name as username/name.`,
                );
                expect(versionMock).not.toHaveBeenCalled();
                expect(buildMock).not.toHaveBeenCalled();
                expect(JSON.stringify(result)).not.toContain('secret-value');
            },
        );

        it.each([
            ['https://user:secret@github.com/john/repo.git', 'https://github.com/john/repo.git'],
            ['http://john:secret-password@git.example.com/repo.git', 'http://git.example.com/repo.git'],
            [
                'ssh://deploy:secret@github.com/john/repo.git?x=secret#main',
                'ssh://deploy@github.com/john/repo.git#main',
            ],
            ['git@github.com:john/repo.git', 'git@github.com:john/repo.git'],
            ['git@github.com:john/repo.git?token=secret', 'git@github.com:john/repo.git'],
            ['git@github.com:john/repo.git?token=secret#main:src', 'git@github.com:john/repo.git#main:src'],
        ])('refuses a GIT_REPO version at %s, naming its URL as %s', async (gitRepoUrl, cleanUrl) => {
            mockVersionRead({ sourceType: 'GIT_REPO', gitRepoUrl });

            const result = await callTool({ autoBuild: true, operations: [write('a.js', 'a')] });

            expectSoftFailInvalidInput(result);
            expect(result.content[0].text).toBe(
                `Version 0.1 of john/my-actor has its files in the Git repository ${cleanUrl}, not stored on Apify, so this tool cannot work on them; use the repository.`,
            );
            expect(JSON.stringify(result)).not.toMatch(/secret/);
            expect(versionMock).not.toHaveBeenCalled();
            expect(buildMock).not.toHaveBeenCalled();
        });

        it.each<{ outcome: string; version: Record<string, unknown>; text: string }>([
            {
                outcome: 'a GITHUB_GIST version, naming its URL without credentials',
                version: {
                    sourceType: 'GITHUB_GIST',
                    gitHubGistUrl: 'https://gist.github.com/john/abc123?secret=x',
                    gitRepoUrl: 'https://github.com/old.git',
                },
                text: 'Version 0.1 of john/my-actor has its files in the GitHub gist https://gist.github.com/john/abc123, not stored on Apify, so this tool cannot work on them; use the gist.',
            },
            {
                outcome: 'a TARBALL version without naming its URL',
                version: {
                    sourceType: 'TARBALL',
                    tarballUrl:
                        'https://api.example.test/v2/key-value-stores/s/records/version-0.1.zip?signature=secret',
                },
                text: 'Version 0.1 of john/my-actor is stored as a zip archive (apify push does this for sources over 3 MiB), and this tool cannot work on zip-stored versions yet.',
            },
        ])('refuses $outcome', async ({ version, text }) => {
            mockVersionRead(version);

            const result = await callTool({ autoBuild: true, operations: [write('a.js', 'a')] });

            expectSoftFailInvalidInput(result);
            expect(result.content[0].text).toBe(text);
            expect(JSON.stringify(result)).not.toMatch(/secret|example|old\.git|key-value-stores/);
            expect(versionMock).not.toHaveBeenCalled();
            expect(buildMock).not.toHaveBeenCalled();
        });

        it.each(['SOURCE_CODE', 'SOMETHING_NEW'])(
            'refuses a %s version without naming a URL left over from another source type',
            async (sourceType) => {
                mockVersionRead({
                    sourceType,
                    gitRepoUrl: 'https://github.com/john/old-repo.git',
                    tarballUrl: 'https://example.com/old-tarball.zip',
                    gitHubGistUrl: 'https://gist.github.com/john/old-gist',
                });

                const text = await callToolExpectingUserError({ autoBuild: true, operations: [write('a.js', 'a')] });

                expect(text).toBe(
                    `Version 0.1 of john/my-actor has source type ${sourceType}, which this tool cannot work on; only versions stored as files are supported.`,
                );
                expect(buildMock).not.toHaveBeenCalled();
            },
        );

        it('refuses a version whose source the API hides', async () => {
            mockVersionRead({ sourceFiles: undefined });

            const text = await callToolExpectingUserError({ autoBuild: true, operations: [write('a.js', 'a')] });

            expect(text).toBe(
                "Version 0.1 of john/my-actor came back without its source: the API hides it from accounts that cannot modify the Actor. Ask the Actor's owner for the source.",
            );
            expect(buildMock).not.toHaveBeenCalled();
        });

        it.each<[string, () => void, Record<string, unknown>]>([
            ['a write', () => {}, { operations: [write('a.js', 'a')] }],
            ['a failed operation', () => {}, { operations: [write('src/main.js', 'x')] }],
            ['a build', () => {}, { autoBuild: true, operations: [write('a.js', 'a')] }],
            ['a refused version', () => mockVersionRead({ sourceType: 'GIT_REPO' }), { operations: [] }],
        ])('returns no env var name or value after %s', async (_, setup, args) => {
            setup();

            const result = await callTool(args);

            expect(JSON.stringify(result)).not.toMatch(/API_KEY|secret-value/);
        });

        it('reports the platform refusing the PUT with versions-size-exceeded', async () => {
            const message =
                'The limit on the combined size of all versions has been exceeded. Delete unused versions to free up ' +
                'space or use another source type. See https://docs.apify.com/platform/actors/development/deployment/source-types.';
            versionUpdateMock.mockRejectedValue(apiError(403, message, 'versions-size-exceeded'));

            const result = await callTool({ autoBuild: true, operations: [write('b.js', 'b')] });

            // The platform's reason, without the token-access hint the engine adds to a 403.
            expectSoftFailInvalidInput(result);
            expect(result.toolTelemetry).toEqual(expect.objectContaining({ failureHttpStatus: 403 }));
            expect(result.content).toStrictEqual([
                { type: 'text', text: `${message} (API error type: versions-size-exceeded)` },
            ]);
            expect(result.structuredContent).toBeUndefined();
            expect(versionUpdateMock).toHaveBeenCalledTimes(1);
            expect(buildMock).not.toHaveBeenCalled();
        });

        it('lets a 4xx API error from the first attempt of the PUT through unchanged', async () => {
            const error = apiError(400, 'Source files are too large.');
            versionUpdateMock.mockRejectedValue(error);

            await expect(callTool({ operations: [write('b.js', 'b')] })).rejects.toBe(error);
        });

        it('lets a 5xx API error from the read through unchanged, since nothing was sent', async () => {
            const error = apiError(503, 'Service unavailable');
            actorGetMock.mockRejectedValue(error);

            await expect(callTool({ operations: [write('b.js', 'b')] })).rejects.toBe(error);
            expect(versionUpdateMock).not.toHaveBeenCalled();
        });
    });

    describe('a PUT that failed with a 5xx, without an HTTP response, or after a retry', () => {
        // apify-client retries such a PUT, and the platform may have saved an attempt it did not answer.
        const failures: [string, () => Error, string, Record<string, unknown>][] = [
            [
                'a 5xx',
                () => apiError(503, 'Service unavailable', 'service-unavailable'),
                'with HTTP 503: Service unavailable (API error type: service-unavailable)',
                { failureHttpStatus: 503, failureDetail: 'Service unavailable' },
            ],
            [
                'a 429 on a retry',
                () => apiError(429, 'Rate limit exceeded', 'rate-limit-exceeded', 2),
                'with HTTP 429: Rate limit exceeded (API error type: rate-limit-exceeded)',
                {
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                    failureHttpStatus: 429,
                    failureDetail: 'Rate limit exceeded',
                },
            ],
            [
                'a network error',
                () => Object.assign(new Error('socket hang up'), { request: {}, config: {}, code: 'ECONNRESET' }),
                'without an HTTP response: socket hang up',
                { failureDetail: 'socket hang up' },
            ],
        ];

        it.each(failures)(
            'says after %s that the platform may have saved the change, which revision shows whether it did, and that no build was started',
            async (_, buildError, failure, telemetry) => {
                const previousRevision = await readRevision();
                versionUpdateMock.mockRejectedValue(buildError());

                const result = await callTool({ autoBuild: true, operations: [write('b.js', 'b')] });
                // What get-actor-version returns once the platform stored the PUT.
                mockFiles(...getPutFiles());
                const savedRevision = await readRevision();

                expect(result.isError).toBe(true);
                expect(result.toolTelemetry).toStrictEqual({
                    toolStatus: TOOL_STATUS.FAILED,
                    failureCategory: FAILURE_CATEGORY.INTERNAL_ERROR,
                    ...telemetry,
                });
                expect(result.structuredContent).toBeUndefined();
                expect(result.content).toStrictEqual([
                    {
                        type: 'text',
                        text:
                            `Saving version 0.1 of john/my-actor failed ${failure}. The platform may still have saved the change. ` +
                            `If the version's revision is ${savedRevision}, this call saved it, and if it is ${previousRevision}, ` +
                            'it saved nothing; get-actor-version reads the revision. No build was started.',
                    },
                ]);
                expect(savedRevision).not.toBe(previousRevision);
                expect(buildMock).not.toHaveBeenCalled();
            },
        );

        it.each(failures)('names get-actor-version after %s only when the session has it', async (_, buildError) => {
            versionUpdateMock.mockRejectedValue(buildError());
            const loadedToolNames = Object.values(HELPER_TOOLS).filter(
                (name) => name !== HELPER_TOOLS.ACTOR_VERSION_GET,
            );
            const context = stubToolCallContext(
                { actor: 'john/my-actor', operations: [write('b.js', 'b')] },
                stubClient,
                { loadedToolNames },
            );

            const result = (await (updateActorVersion as HelperTool).call(context)) as UpdateResult;

            expect(result.isError).toBe(true);
            expect(result.content[0].text).toMatch(/, and if it is [0-9a-f]+, it saved nothing\.$/);
            expect(result.content[0].text).not.toContain(HELPER_TOOLS.ACTOR_VERSION_GET);
        });
    });

    describe('cancellation', () => {
        it('writes nothing when the request is cancelled during the read', async () => {
            const controller = new AbortController();
            actorGetMock.mockImplementation(async () => {
                controller.abort();
                return { id: 'actor-1', name: 'my-actor', username: 'john', versions: [mockVersion()] };
            });

            const result = await callTool({ autoBuild: true, operations: [write('b.js', 'b')] }, controller.signal);

            expect(result).toEqual(respondAborted());
            expect(versionUpdateMock).not.toHaveBeenCalled();
            expect(buildMock).not.toHaveBeenCalled();
        });

        it('starts no build when the request is cancelled during the write', async () => {
            const controller = new AbortController();
            versionUpdateMock.mockImplementation(async () => controller.abort());

            const result = await callTool({ autoBuild: true, operations: [write('b.js', 'b')] }, controller.signal);

            expect(result).toEqual(respondAborted());
            expect(versionUpdateMock).toHaveBeenCalledTimes(1);
            expect(buildMock).not.toHaveBeenCalled();
        });

        it('keeps the write and starts no build when the request is cancelled during the Console link lookup', async () => {
            const controller = new AbortController();
            vi.mocked(getUserInfoCached).mockImplementationOnce(async () => {
                controller.abort();
                return mockUserInfo();
            });

            const result = await callToolInConsole(
                { autoBuild: true, operations: [write('b.js', 'b')] },
                controller.signal,
            );

            expect(result).toEqual(respondAborted());
            expect(getUserInfoCached).toHaveBeenCalledTimes(1);
            expect(versionUpdateMock).toHaveBeenCalledTimes(1);
            expect(buildMock).not.toHaveBeenCalled();
        });

        it('keeps the build it started when the request is cancelled during the build start', async () => {
            const controller = new AbortController();
            buildMock.mockImplementation(async () => {
                controller.abort();
                return {
                    id: 'build-1',
                    actId: 'actor-1',
                    buildNumber: '0.1.5',
                    status: 'RUNNING',
                    startedAt: new Date('2026-09-01T10:00:00.000Z'),
                };
            });
            // The build client is what aborts a build.
            const abortMock = vi.fn(async () => ({}));
            buildClientMock.mockReturnValueOnce({ abort: abortMock });

            const result = await callTool({ autoBuild: true, operations: [write('b.js', 'b')] }, controller.signal);

            expect(versionUpdateMock).toHaveBeenCalledTimes(1);
            expect(buildMock).toHaveBeenCalledTimes(1);
            expect(buildClientMock).not.toHaveBeenCalled();
            expect(abortMock).not.toHaveBeenCalled();
            expect(result.structuredContent.build).toEqual({
                id: 'build-1',
                actorId: 'actor-1',
                buildNumber: '0.1.5',
                status: 'RUNNING',
                startedAt: '2026-09-01T10:00:00.000Z',
                finishedAt: null,
            });
        });
    });

    describe('autoBuild', () => {
        it('starts a build without waiting', async () => {
            const result = await callTool({ autoBuild: true, operations: [write('b.js', 'b')] });

            expectSchemaConformingStructuredContent(result, updateActorVersionToolOutputSchema);
            expect(buildMock).toHaveBeenCalledWith('0.1', { useCache: true });
            expect(result.structuredContent.build).toEqual({
                id: 'build-1',
                actorId: 'actor-1',
                buildNumber: '0.1.5',
                status: 'READY',
                startedAt: '2026-09-01T10:00:00.000Z',
                finishedAt: null,
            });
            expect(result.content[1].text).toContain(`Check progress with ${HELPER_TOOLS.ACTOR_BUILD_GET}`);
            expect(result.content).toHaveLength(2);
            expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
        });

        it('says the build is still running without naming get-actor-build when the session lacks it', async () => {
            const loadedToolNames = Object.values(HELPER_TOOLS).filter((name) => name !== HELPER_TOOLS.ACTOR_BUILD_GET);
            const context = stubToolCallContext(
                { actor: 'john/my-actor', autoBuild: true, operations: [write('b.js', 'b')] },
                stubClient,
                { loadedToolNames },
            );

            const result = (await (updateActorVersion as HelperTool).call(context)) as UpdateResult;

            expect(buildMock).toHaveBeenCalledWith('0.1', { useCache: true });
            expect(result.content[1].text).toBe(
                'Updated version 0.1 of john/my-actor.\nThe build is still running; check its status again in a few seconds.',
            );
        });

        it('adds the build Console link for an Apify Console session', async () => {
            vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());

            const result = await callToolInConsole({ autoBuild: true, operations: [write('b.js', 'b')] });

            const consoleUrl = 'https://console.apify.com/actors/actor-1/builds/0.1.5';
            expectSchemaConformingStructuredContent(result, updateActorVersionToolOutputSchema);
            expect(getUserInfoCached).toHaveBeenCalledWith('apify_ui_test', stubClient);
            expect(result.structuredContent.build?.apifyConsoleUrl).toBe(consoleUrl);
            expect(result.content).toHaveLength(3);
            expect(JSON.parse(result.content[0].text)).toEqual(result.structuredContent);
            expect(result.content[2].text).toBe(`Apify Console: ${consoleUrl}\n${VERBATIM_LINKS_NUDGE}`);
        });

        it.each([
            ['no operations', []],
            [
                'a write that leaves the content as it was',
                [write('src/main.js', MAIN_JS.content, { expectedHash: MAIN_JS_HASH })],
            ],
        ])('starts no build for %s, and says nothing changed', async (_, operations) => {
            vi.mocked(getUserInfoCached).mockResolvedValue(mockUserInfo());

            const result = await callToolInConsole({ autoBuild: true, operations });

            expectSchemaConformingStructuredContent(result, updateActorVersionToolOutputSchema);
            expect(versionUpdateMock).not.toHaveBeenCalled();
            expect(buildMock).not.toHaveBeenCalled();
            expect(getUserInfoCached).not.toHaveBeenCalled();
            expect(result.structuredContent).toEqual({ revision: await readRevision(), changed: false, changes: [] });
            expect(result.content).toHaveLength(2);
            expect(result.content[1].text).toBe(
                'Nothing changed in version 0.1 of john/my-actor, so nothing was written.\nNo build was started.',
            );
        });

        it('returns a build that is still running without waiting for it', async () => {
            buildMock.mockResolvedValue({ id: 'build-2', actId: 'actor-1', buildNumber: '0.1.6', status: 'RUNNING' });

            const result = await callTool({ autoBuild: true, operations: [write('b.js', 'b')] });

            expect(result.structuredContent.build).toEqual(
                expect.objectContaining({ id: 'build-2', status: 'RUNNING' }),
            );
            expect(buildClientMock).not.toHaveBeenCalled();
        });

        it('reports a build that failed to start with the write still done', async () => {
            buildMock.mockRejectedValue(apiError(402, 'Not enough credit'));

            const result = await callTool({ autoBuild: true, operations: [write('b.js', 'b')] });

            expectSchemaConformingStructuredContent(result, updateActorVersionToolOutputSchema);
            expect(versionUpdateMock).toHaveBeenCalledTimes(1);
            expect(result.structuredContent.buildError).toBe('Not enough credit');
            expect(result.structuredContent).not.toHaveProperty('build');
            expect(result.content[1].text).toContain(
                'The build could not be started; runs use these files only after the version is built.',
            );
        });

        it.each([
            [
                'a network failure after the retries',
                Object.assign(new Error('socket hang up'), { request: {}, config: {}, code: 'ECONNRESET' }),
            ],
            ['a failure that is not an API error', new TypeError('Cannot read properties of undefined')],
        ])('reports %s of the build start as buildError, with the write still done', async (_, error) => {
            buildMock.mockRejectedValue(error);

            const result = await callTool({ autoBuild: true, operations: [write('b.js', 'b')] });

            expectSchemaConformingStructuredContent(result, updateActorVersionToolOutputSchema);
            expect(versionUpdateMock).toHaveBeenCalledTimes(1);
            expect(result.structuredContent).toEqual({
                revision: expect.stringMatching(/^[0-9a-f]{16}$/),
                changed: true,
                changes: [{ path: 'b.js', action: 'created', hash: sha256Prefix('b') }],
                buildError: error.message,
            });
            expect(result.content[1].text).toBe(
                'Updated version 0.1 of john/my-actor.\nThe build could not be started; runs use these files only after the version is built.',
            );
        });

        it('reports a failed Console link lookup as buildError before any build starts, with the write still done', async () => {
            vi.mocked(getUserInfoCached).mockRejectedValue(new Error('users/me failed'));

            const result = await callToolInConsole({ autoBuild: true, operations: [write('b.js', 'b')] });

            expect(versionUpdateMock).toHaveBeenCalledTimes(1);
            expect(buildMock).not.toHaveBeenCalled();
            expect(result.structuredContent.buildError).toBe('users/me failed');
            expect(result.structuredContent.changes).toEqual([
                { path: 'b.js', action: 'created', hash: sha256Prefix('b') },
            ]);
        });
    });
});
