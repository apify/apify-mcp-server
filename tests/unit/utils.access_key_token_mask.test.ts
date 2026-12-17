import { describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import {
    maskAccessKeyTokens,
    maskAccessKeyTokensDeep,
    maskAccessKeyTokensInLogs,
} from '../../src/utils/access_key_token_mask.js';

const TOKEN_SECRET = 'a1B2'.repeat(9);

describe('access tokens are masked in text', () => {
    it('masks a token', () => {
        expect(maskAccessKeyTokens(`Bearer apify_api_${TOKEN_SECRET} failed`)).toBe('Bearer apify_api_*** failed');
    });

    // The token types are not listed, so any `apify_<type>_<secret>` value is masked.
    it('masks a token whose type has several words', () => {
        expect(maskAccessKeyTokens(`apify_some_other_type_${TOKEN_SECRET}`)).toBe('apify_some_other_type_***');
    });

    // The token an OAuth client holds is the one type without the `apify_` prefix.
    it('masks an OAuth access token', () => {
        expect(maskAccessKeyTokens(`integration_api_token_${TOKEN_SECRET}`)).toBe('integration_api_token_***');
    });

    // Stack traces in log lines name files such as `src/tools/api/apify_api_request.ts`.
    it('keeps a file name that starts like a token', () => {
        const stack = 'at callApi (/app/dist/tools/api/apify_api_request.js:42:7)';
        expect(maskAccessKeyTokens(stack)).toBe(stack);
    });

    it('masks two tokens joined with no separator', () => {
        const token = `apify_api_${TOKEN_SECRET}`;
        expect(maskAccessKeyTokens(`${token}${token}`)).toBe('apify_api_***apify_api_***');
    });

    // A cut-off token is too short to match alone; the match must not start there and run into the next prefix.
    it('masks a token that directly follows a cut-off token', () => {
        const cutOffToken = `apify_api_${'x'.repeat(15)}`;
        expect(maskAccessKeyTokens(`${cutOffToken}apify_api_${TOKEN_SECRET}`)).toBe(`${cutOffToken}apify_api_***`);
    });

    // The API also takes the token as `?token=`, and a token without a prefix cannot be told by its format.
    it('masks the value of a token URL parameter, whatever its format', () => {
        expect(maskAccessKeyTokens('GET /v2/acts?token=abcdefghijklmnopqrstuvwxy&limit=1')).toBe(
            'GET /v2/acts?token=[REDACTED]&limit=1',
        );
        expect(maskAccessKeyTokens('https://example.com/cb#access_token=secret')).toBe(
            'https://example.com/cb#access_token=[REDACTED]',
        );
        expect(maskAccessKeyTokens('/v2/datasets?pageToken=abc')).toBe('/v2/datasets?pageToken=abc');
    });

    // Telemetry, Sentry and error responses mask the JSON text of a value, where a quote inside a string is `\"`.
    it('keeps JSON escapes after a masked token URL parameter', () => {
        const value = { body: '<a href="/x?token=abc">', log: 'GET /v2/acts?token=abc\nRun ID' };
        expect(maskAccessKeyTokensDeep(value)).toEqual({
            body: '<a href="/x?token=[REDACTED]">',
            log: 'GET /v2/acts?token=[REDACTED]\nRun ID',
        });
    });
});

describe('access tokens are masked in log lines', () => {
    it('masks a token in the message and in the data of a line written after the call', () => {
        const token = `apify_api_${'a1B2'.repeat(9)}`;
        const lines: string[] = [];
        const spies = (['log', 'error'] as const).map((method) =>
            vi.spyOn(console, method).mockImplementation((line) => void lines.push(String(line))),
        );
        const { logger } = log.getOptions();
        const writeLine = logger._outputWithConsole;
        maskAccessKeyTokensInLogs();

        log.error(`Actor '${token}' was not found`, { actorName: token });

        logger._outputWithConsole = writeLine;
        for (const spy of spies) spy.mockRestore();
        expect(lines).toHaveLength(1);
        expect(lines[0]).not.toContain(token);
        expect(lines[0].split('apify_api_***')).toHaveLength(3);
    });
});
