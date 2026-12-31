import { posix } from 'node:path';

import dedent from 'dedent';
import { z } from 'zod';

import { HELPER_TOOLS, MAX_INLINE_BYTES } from '../../const.js';
import { UserInputError } from '../../errors.js';
import type { InternalToolArgs, ToolEntry } from '../../types.js';
import { TOOL_TYPE } from '../../types.js';
import { buildZodToolInput } from '../../utils/ajv.js';
import { respondOk, respondUserError } from '../../utils/mcp.js';
import { getActorVersionToolOutputSchema } from '../structured_output_schemas.js';
import type { SourceFile } from './source_files.js';
import { buildFilesManifest, buildFilesRevision } from './source_files.js';
import { extractSourceFiles, fetchActor, resolveVersion, respondToSourceToolError } from './source_helpers.js';

const INLINE_LIMIT_KIB = MAX_INLINE_BYTES / 1024;

const getActorVersionArgs = z.object({
    actor: z
        .string()
        .min(1)
        .describe(
            'The Actor to read: its ID, its name (resolved against your own Actors), or its full name as username/name or username~name.',
        ),
    // Format is not enforced by a regex: the lookup against the Actor's versions rejects anything that is not an
    // existing version with a soft fail.
    versionNumber: z
        .string()
        .optional()
        .describe(
            'Version to read in MAJOR.MINOR form, for example 0.1. Defaults to the only version when the Actor has exactly one.',
        ),
    paths: z
        .array(z.string().min(1))
        .optional()
        .describe(
            `Files to return, relative to the Actor root, for example src/main.js; they fill the ${INLINE_LIMIT_KIB} KiB limit in this order. Omit for the listing only.`,
        ),
    startLine: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe('First line to return, counting from 1. Only with exactly one path in paths.'),
    lineCount: z
        .number()
        .int()
        .min(1)
        .optional()
        .describe(
            'Number of lines to return from startLine; defaults to the rest of the file. Only with exactly one path in paths.',
        ),
});

type LineRange = { startLine: number; lineCount: number | undefined };

type ReturnedContent = {
    path: string;
    content: string;
    encoding: 'utf8' | 'base64';
    startLine?: number;
    endLine?: number;
    totalLines?: number;
};

/** Lines with their line endings kept, so joined back they give the exact text. */
function splitLines(text: string): string[] {
    if (text === '') return [];
    return text.split(/(?<=\n)/);
}

/** Throws `UserInputError` for a base64 file and for a `startLine` past the end. */
function extractLineRange(file: SourceFile, { startLine, lineCount }: LineRange): ReturnedContent {
    if (file.encoding === 'base64') {
        throw new UserInputError(
            `${file.path} is returned as base64, and startLine and lineCount work only on text files.`,
        );
    }
    const lines = splitLines(file.content);
    if (startLine > lines.length) {
        throw new UserInputError(`${file.path} has ${lines.length} lines, so startLine ${startLine} is past its end.`);
    }
    const selectedLines = lines.slice(startLine - 1, startLine - 1 + (lineCount ?? lines.length));
    return {
        path: file.path,
        content: selectedLines.join(''),
        encoding: 'utf8',
        startLine,
        endLine: startLine + selectedLines.length - 1,
        totalLines: lines.length,
    };
}

/**
 * The named files in order while they fit in `MAX_INLINE_BYTES`; a file that does not fit goes to `omittedPaths`, and
 * the files after it still get their turn. Paths are normalized as stored names are; one with no file goes to
 * `notFoundPaths` as written.
 */
function selectContents(files: readonly SourceFile[], paths: readonly string[], lineRange: LineRange | undefined) {
    const filesByPath = new Map(files.map((file) => [file.path, file]));
    const contents: ReturnedContent[] = [];
    const omittedPaths: string[] = [];
    const notFoundPaths: string[] = [];
    const seenPaths = new Set<string>();
    let remainingBytes = MAX_INLINE_BYTES;
    let singleLineOmitted: number | undefined;
    for (const requestedPath of paths) {
        const path = posix.normalize(requestedPath);
        if (seenPaths.has(path)) continue;
        seenPaths.add(path);
        const file = filesByPath.get(path);
        if (!file) {
            notFoundPaths.push(requestedPath);
            continue;
        }
        const range = lineRange && extractLineRange(file, lineRange);
        const bytes = range ? Buffer.byteLength(range.content) : file.contentBytes;
        if (bytes > remainingBytes) {
            omittedPaths.push(path);
            if (range && range.startLine === range.endLine) {
                singleLineOmitted = range.startLine;
            }
            continue;
        }
        contents.push(range ?? { path, content: file.content, encoding: file.encoding });
        remainingBytes -= bytes;
    }
    return {
        contents,
        singleLineOmitted,
        ...(omittedPaths.length > 0 && { omittedPaths }),
        ...(notFoundPaths.length > 0 && { notFoundPaths }),
    };
}

/**
 * The summary's sentences on the files left out. A file over the limit by itself is left out however it is asked for,
 * and one returned as base64 cannot be read in part, so neither gets advice that leads back here.
 */
function formatOmittedSentences(
    files: readonly SourceFile[],
    omittedPaths: readonly string[],
    lineRange: LineRange | undefined,
    singleLineOmitted: number | undefined,
): string {
    const filesByPath = new Map(files.map((file) => [file.path, file]));
    const omittedFiles = omittedPaths.flatMap((path) => filesByPath.get(path) ?? []);
    const isOverLimit = (file: SourceFile) => file.contentBytes > MAX_INLINE_BYTES;
    const isUnreturnable = (file: SourceFile) => file.encoding === 'base64' && isOverLimit(file);
    // What is left fits alone, or is text over the limit by itself, which a line range can still read.
    const returnableFiles = omittedFiles.filter((file) => !isUnreturnable(file));
    const unreturnableFiles = omittedFiles.filter(isUnreturnable);
    const remedies = [
        returnableFiles.some((file) => !isOverLimit(file)) && 'for a file alone',
        returnableFiles.some(isOverLimit) && 'for part of a file with startLine and lineCount',
    ].filter(Boolean);
    const hint =
        singleLineOmitted !== undefined
            ? `line ${singleLineOmitted} is over the ${INLINE_LIMIT_KIB} KiB limit and this tool cannot return it`
            : lineRange
              ? 'ask for fewer lines with lineCount'
              : `ask ${remedies.join(', or ')}`;
    return [
        returnableFiles.length > 0 &&
            `Left out over the ${INLINE_LIMIT_KIB} KiB limit: ${returnableFiles.map(({ path }) => path).join(', ')}; ${hint}.`,
        unreturnableFiles.length > 0 &&
            `Binary files over the ${INLINE_LIMIT_KIB} KiB limit as base64 cannot be returned: ${unreturnableFiles.map(({ path }) => path).join(', ')}.`,
    ]
        .filter(Boolean)
        .join(' ');
}

const { inputSchema, ajvValidate } = buildZodToolInput(getActorVersionArgs);

/**
 * https://docs.apify.com/api/v2/actor-get
 *  /v2/actors/{actorId}
 *
 * The Actor GET returns each version with its source, so one call is enough.
 */
export const getActorVersion: ToolEntry = Object.freeze({
    type: TOOL_TYPE.INTERNAL,
    name: HELPER_TOOLS.ACTOR_VERSION_GET,
    title: 'Get Actor version',
    description: dedent`
        Read an Actor version's files: a listing with each file's size and hash, a revision for the whole set, and the content of the files you name.
        Read-only. The API hides the source of most Actors you cannot modify, and the call then fails with a message saying so.
        - Without paths: the listing only.
        - With paths: those files, in that order, up to ${INLINE_LIMIT_KIB} KiB of content; files that do not fit are named in omittedPaths, and paths with no file in notFoundPaths.
        - For part of a large text file, pass its path alone with startLine and lineCount.
        - Content is raw, with no line numbers: text as utf8, binary files as base64. A binary file over ${INLINE_LIMIT_KIB} KiB of base64 (about ${(INLINE_LIMIT_KIB * 3) / 4} KiB) cannot be returned.
        - hash is the first 16 hex characters of the SHA-256 of the file's bytes, the same as sha256sum <file> | cut -c1-16 (shasum -a 256 on macOS). revision identifies the whole file set and changes when any file changes.
        Only versions stored as files can be read; a version built from a Git repository, a gist, or a zip is refused.
        Omit versionNumber to read the only version; an Actor with several versions needs it.

        USAGE:
        - Use to read an Actor's code before changing it, or to check which files changed since an earlier read.

        USAGE EXAMPLES:
        - user_input: Show me the source code of john/my-scraper
        - user_input: What does src/main.js of my Actor E2jjCZBezvAZnX8Rb do?`,
    inputSchema,
    ajvValidate,
    outputSchema: getActorVersionToolOutputSchema,
    annotations: {
        title: 'Get Actor version',
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
    },
    call: async (toolArgs: InternalToolArgs) => {
        const { args, apifyClient: client } = toolArgs;
        const parsed = getActorVersionArgs.parse(args);
        const { paths = [], startLine, lineCount } = parsed;
        const lineRange =
            startLine !== undefined || lineCount !== undefined ? { startLine: startLine ?? 1, lineCount } : undefined;
        if (lineRange && paths.length !== 1) {
            return respondUserError('startLine and lineCount need exactly one path in paths.');
        }
        try {
            // TODO: The Actor GET returns every file of every version; read only the files asked for once the API can.
            const { actor, fullName } = await fetchActor(client, parsed.actor);
            const version = resolveVersion(actor, parsed.versionNumber, parsed.actor);
            const files = buildFilesManifest(
                extractSourceFiles(version, `Version ${version.versionNumber} of ${fullName}`),
            );
            const { buildTag } = version;
            const { singleLineOmitted, ...selectedContents } = selectContents(files, paths, lineRange);
            const structuredContent = {
                actorId: actor.id,
                fullName,
                versionNumber: version.versionNumber,
                ...(buildTag && { buildTag }),
                revision: buildFilesRevision(files),
                files: files.map(({ path, sizeBytes, hash }) => ({ path, sizeBytes, hash })),
                ...selectedContents,
            };
            const { omittedPaths, notFoundPaths } = structuredContent;
            const tag = buildTag ? ` (build tag ${buildTag})` : '';
            // Names the requested files that did not come back, for a caller that reads only the text.
            const summary = [
                `Read version ${version.versionNumber}${tag} of ${fullName}.`,
                omittedPaths && formatOmittedSentences(files, omittedPaths, lineRange, singleLineOmitted),
                notFoundPaths &&
                    `Not found: ${notFoundPaths.join(', ')}; check the paths against files (folders are not files).`,
            ]
                .filter(Boolean)
                .join(' ');
            return respondOk([JSON.stringify(structuredContent), summary], { structuredContent });
        } catch (error) {
            return respondToSourceToolError(error);
        }
    },
} as const);
