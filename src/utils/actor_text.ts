import { ACTOR_MAX_DESCRIPTION_LENGTH } from '../const.js';

const LINE_BREAK_REGEX = /[\n\r\v\f\u0085\u2028\u2029]/;

/** Cut at the last complete sentence in the cap, or the last complete word if there is none. */
export function truncateActorText(text: string): string {
    // Never ends on the first half of a surrogate pair.
    const truncated = text.slice(0, ACTOR_MAX_DESCRIPTION_LENGTH).replace(/[\uD800-\uDBFF]$/, '');
    const remainder = text.slice(ACTOR_MAX_DESCRIPTION_LENGTH);
    const sentenceEnd =
        [...truncated.matchAll(/[.!?](?=\s)/g)].at(-1)?.index ??
        (/[.!?]$/.test(truncated) && /^\s/.test(remainder) ? truncated.length - 1 : undefined);
    return sentenceEnd === undefined
        ? `${/^\s/.test(remainder) ? truncated.trimEnd() : truncated.replace(/\s+\S*$/, '')}…`
        : truncated.slice(0, sentenceEnd + 1);
}

/** Each whitespace run that holds a line break becomes one space; other whitespace stays as it is. */
export function joinActorTextLines(text: string): string {
    return text.replace(/[\s\u0085]+/g, (whitespace) => (LINE_BREAK_REGEX.test(whitespace) ? ' ' : whitespace));
}

/**
 * Actor text printed within a line of a tool description or result: on one line (`joinActorTextLines`), and text
 * over `ACTOR_MAX_DESCRIPTION_LENGTH` cut as input property descriptions are, ending with `…`.
 * API data can hold null where the client types say string; a missing text is empty.
 */
export function formatInlineActorText(text: string | null | undefined): string {
    if (!text) return '';
    const inline = joinActorTextLines(text);
    if (inline.length <= ACTOR_MAX_DESCRIPTION_LENGTH) return inline;
    const truncated = truncateActorText(inline);
    return truncated.endsWith('…') ? truncated : `${truncated}…`;
}
