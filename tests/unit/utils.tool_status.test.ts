import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js';
import { type ActorRun, ApifyApiError } from 'apify-client';
import type { AxiosResponse } from 'axios';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { FAILURE_CATEGORY, RESOURCE_ID_OR_NAME_MAX_LENGTH, TOOL_STATUS } from '../../src/const.js';
import { INVALID_REQUEST_PATH_DETAIL, InvalidRequestPathError } from '../../src/errors.js';
import { buildToolCallErrorResult, TOOL_CALL_ERROR_KIND } from '../../src/mcp/tool_call_error_mapper.js';
import { buildStartRunResponse } from '../../src/tools/actors/actor_run_response.js';
import {
    applyToolTelemetry,
    buildExecutionDiagnostics,
    classifyFailureCategory,
    deriveResourceIds,
    extractAjvErrorDetails,
    extractToolTelemetry,
    formatZodIssues,
    getToolStatusFromError,
} from '../../src/utils/tool_status.js';

const USAGE_LIMIT_MESSAGE =
    "You've reached your monthly usage limit of $49.00, so Actor runs and other Apify services are blocked until your monthly usage cycle resets.";
const USAGE_LIMIT_403 = new ApifyApiError(
    {
        data: { error: { type: 'platform-feature-disabled', message: USAGE_LIMIT_MESSAGE } },
        status: 403,
    } as AxiosResponse,
    1,
);
const USAGE_LIMIT_WRAPPED_500 = Object.assign(
    new Error(
        'Streamable HTTP error: Error POSTing to endpoint: {"error":{"type":"cannot-start-actor-runs",' +
            `"message":"Cannot start new Actor runs. Underlying error: ${USAGE_LIMIT_MESSAGE}"}}`,
    ),
    { statusCode: 500 },
);

describe('getToolStatusFromError', () => {
    it('returns aborted when isAborted is true', () => {
        const status = getToolStatusFromError(new Error('any'), true);
        expect(status).toBe(TOOL_STATUS.ABORTED);
    });

    it('classifies HTTP 4xx errors as soft_fail', () => {
        const error = Object.assign(new Error('Bad Request'), { statusCode: 400 });
        const status = getToolStatusFromError(error, false);
        expect(status).toBe(TOOL_STATUS.SOFT_FAIL);
    });

    it('classifies an Algolia 4xx error, which carries `status`, as soft_fail', () => {
        const error = Object.assign(new Error('Invalid value for "query" parameter'), { status: 400 });
        const status = getToolStatusFromError(error, false);
        expect(status).toBe(TOOL_STATUS.SOFT_FAIL);
    });

    it('classifies HTTP 5xx errors as failed', () => {
        const error = Object.assign(new Error('Internal Error'), { statusCode: 500 });
        const status = getToolStatusFromError(error, false);
        expect(status).toBe(TOOL_STATUS.FAILED);
    });

    it('classifies McpError InvalidParams as soft_fail', () => {
        const error = new McpError(ErrorCode.InvalidParams, 'invalid', undefined);
        const status = getToolStatusFromError(error, false);
        expect(status).toBe(TOOL_STATUS.SOFT_FAIL);
    });

    it('classifies the concurrent-run limit as soft_fail even when wrapped as a 5xx', () => {
        const error = Object.assign(new Error('Streamable HTTP error: cannot-start-actor-runs'), { statusCode: 500 });
        expect(getToolStatusFromError(error, false)).toBe(TOOL_STATUS.SOFT_FAIL);
    });

    it('classifies a usage-limit block as soft_fail even when wrapped as a 5xx', () => {
        expect(getToolStatusFromError(USAGE_LIMIT_WRAPPED_500, false)).toBe(TOOL_STATUS.SOFT_FAIL);
    });

    it('classifies unknown errors without status code as failed', () => {
        const status = getToolStatusFromError(new Error('unknown'), false);
        expect(status).toBe(TOOL_STATUS.FAILED);
    });
});

describe('classifyFailureCategory', () => {
    it('classifies invalid params as INVALID_INPUT', () => {
        const category = classifyFailureCategory(new McpError(ErrorCode.InvalidParams, 'invalid', undefined));
        expect(category).toBe(FAILURE_CATEGORY.INVALID_INPUT);
    });

    it('classifies 401 as AUTH', () => {
        const category = classifyFailureCategory(Object.assign(new Error('Unauthorized'), { statusCode: 401 }));
        expect(category).toBe(FAILURE_CATEGORY.AUTH);
    });

    it('classifies 403 as AUTH', () => {
        const category = classifyFailureCategory(Object.assign(new Error('Forbidden'), { statusCode: 403 }));
        expect(category).toBe(FAILURE_CATEGORY.AUTH);
    });

    it('classifies 404 as INVALID_INPUT', () => {
        const category = classifyFailureCategory(Object.assign(new Error('Not found'), { statusCode: 404 }));
        expect(category).toBe(FAILURE_CATEGORY.INVALID_INPUT);
    });

    it('classifies generic 4xx as INVALID_INPUT', () => {
        const category = classifyFailureCategory(Object.assign(new Error('Bad request'), { statusCode: 402 }));
        expect(category).toBe(FAILURE_CATEGORY.INVALID_INPUT);
    });

    it('classifies 5xx as INTERNAL_ERROR', () => {
        const category = classifyFailureCategory(Object.assign(new Error('Internal'), { statusCode: 500 }));
        expect(category).toBe(FAILURE_CATEGORY.INTERNAL_ERROR);
    });

    it('classifies unexpected errors as INTERNAL_ERROR', () => {
        const category = classifyFailureCategory(new Error('connect ECONNREFUSED 127.0.0.1'));
        expect(category).toBe(FAILURE_CATEGORY.INTERNAL_ERROR);
    });

    it('classifies the concurrent-run limit as INVALID_INPUT even when wrapped as a 5xx', () => {
        const error = Object.assign(new Error('Streamable HTTP error: cannot-start-actor-runs'), { statusCode: 500 });
        expect(classifyFailureCategory(error)).toBe(FAILURE_CATEGORY.INVALID_INPUT);
    });

    it.each([
        ['a direct 403', USAGE_LIMIT_403],
        ['a Standby run start wrapped as a 5xx', USAGE_LIMIT_WRAPPED_500],
    ])('classifies a usage-limit block arriving as %s as USAGE_LIMIT', (_label, error) => {
        expect(classifyFailureCategory(error)).toBe(FAILURE_CATEGORY.USAGE_LIMIT);
    });

    it.each([
        ['unknown-build-tag', 'Build with tag "no-such-tag" was not found.'],
        ['build-not-found', 'Build with number "99.99.99999" was not found.'],
    ])('classifies a 403 %s error as INVALID_INPUT rather than AUTH', (type, message) => {
        const error = new ApifyApiError({ data: { error: { type, message } }, status: 403 } as AxiosResponse, 1);
        expect(classifyFailureCategory(error)).toBe(FAILURE_CATEGORY.INVALID_INPUT);
    });
});

describe('buildExecutionDiagnostics', () => {
    const ACTOR_NAME = 'apify/web-scraper';
    const ACTOR_ID = 'abc123';

    it('includes failure_http_status for an HTTP-range-status error', () => {
        const error = Object.assign(new Error('server exploded'), { statusCode: 500 });
        const { toolStatus, callDiagnostics } = buildExecutionDiagnostics({
            error,
            isAborted: false,
            actorName: ACTOR_NAME,
            actorId: ACTOR_ID,
        });

        expect(toolStatus).toBe(TOOL_STATUS.FAILED);
        expect(callDiagnostics.failure_http_status).toBe(500);
        expect(callDiagnostics.failure_detail).toBe('server exploded');
    });

    // The message of this error quotes the identifier the caller sent, which can be a pasted secret.
    it('records a fixed failure_detail for an invalid identifier or request path', () => {
        const { callDiagnostics } = buildExecutionDiagnostics({
            error: new InvalidRequestPathError('Invalid Actor ID or name "Bearer secret-value"'),
            isAborted: false,
            actorName: undefined,
            actorId: undefined,
        });

        expect(callDiagnostics.failure_detail).toBe(INVALID_REQUEST_PATH_DETAIL);
        expect(callDiagnostics.failure_http_status).toBe(400);
    });

    it('omits failure_http_status when the error carries no HTTP status', () => {
        const { callDiagnostics } = buildExecutionDiagnostics({
            error: new Error('no status'),
            isAborted: false,
            actorName: ACTOR_NAME,
            actorId: ACTOR_ID,
        });
        expect(callDiagnostics).not.toHaveProperty('failure_http_status');
        expect(callDiagnostics.failure_detail).toBe('no status');
    });

    it('truncates failure_detail to 200 chars', () => {
        const { callDiagnostics } = buildExecutionDiagnostics({
            error: new Error('x'.repeat(300)),
            isAborted: false,
            actorName: undefined,
            actorId: undefined,
        });
        expect(callDiagnostics.failure_detail).toHaveLength(200);
    });

    it('yields callDiagnostics identical to the mapper execution arm for the same error', () => {
        // Both the ACTOR_MCP catch and the generic mapper now share this builder, so their execution
        // diagnostics must be identical for the same input (the whole point of the extraction).
        const error = Object.assign(new Error('server exploded'), { statusCode: 500 });
        const fromBuilder = buildExecutionDiagnostics({
            error,
            isAborted: false,
            actorName: ACTOR_NAME,
            actorId: ACTOR_ID,
        }).callDiagnostics;
        const fromMapper = buildToolCallErrorResult(error, {
            toolName: 'test-tool',
            actorName: ACTOR_NAME,
            actorId: ACTOR_ID,
            isAborted: false,
        });

        expect(fromMapper.kind).toBe(TOOL_CALL_ERROR_KIND.EXECUTION);
        expect(fromBuilder).toEqual(fromMapper.callDiagnostics);
    });
});

describe('extractAjvErrorDetails', () => {
    it('extracts required-property diagnostics', () => {
        const diagnostics = extractAjvErrorDetails([
            {
                keyword: 'required',
                instancePath: '',
                schemaPath: '#/required',
                params: { missingProperty: 'query' },
                message: 'must have required property',
            },
        ]);

        expect(diagnostics).toEqual({
            validation_keyword: 'required',
            validation_path: undefined,
            validation_missing_property: 'query',
            validation_error_count: 1,
        });
    });

    it('extracts additional-property diagnostics', () => {
        const diagnostics = extractAjvErrorDetails([
            {
                keyword: 'additionalProperties',
                instancePath: '/output',
                schemaPath: '#/additionalProperties',
                params: { additionalProperty: 'docSource' },
                message: 'must NOT have additional properties',
            },
        ]);

        expect(diagnostics.validation_additional_property).toBe('docSource');
        expect(diagnostics.validation_path).toBe('/output');
        expect(diagnostics.validation_error_count).toBe(1);
    });

    it('reports error count for multiple validation errors', () => {
        const diagnostics = extractAjvErrorDetails([
            {
                keyword: 'required',
                instancePath: '',
                schemaPath: '#/required',
                params: { missingProperty: 'query' },
                message: '',
            },
            {
                keyword: 'required',
                instancePath: '',
                schemaPath: '#/required',
                params: { missingProperty: 'url' },
                message: '',
            },
            { keyword: 'type', instancePath: '/limit', schemaPath: '#/type', params: { type: 'number' }, message: '' },
        ]);

        // First error is the canonical summary
        expect(diagnostics.validation_keyword).toBe('required');
        expect(diagnostics.validation_missing_property).toBe('query');
        // Count reflects all errors
        expect(diagnostics.validation_error_count).toBe(3);
    });

    it('returns empty for null/undefined errors', () => {
        expect(extractAjvErrorDetails(null)).toEqual({});
        expect(extractAjvErrorDetails(undefined)).toEqual({});
        expect(extractAjvErrorDetails([])).toEqual({});
    });
});

describe('formatting Zod issues as argument clauses', () => {
    // Real Zod errors: the formatter reads Zod's issue shape and its default "received <type>" text.
    function issuesOf(schema: z.ZodType, input: unknown) {
        return schema.safeParse(input).error!.issues;
    }

    it('lists the union branch types at a nested array path with the received type', () => {
        const schema = z.object({ items: z.array(z.union([z.boolean(), z.string()])) });

        expect(formatZodIssues(issuesOf(schema, { items: [true, 5] }))).toBe(
            'items.1: expected boolean or string, got number',
        );
    });

    it('does not describe an object union using the types of its invalid child fields', () => {
        const schema = z.object({
            output: z.union([z.object({ name: z.string() }), z.object({ count: z.number() })]),
        });
        const issues = issuesOf(schema, { output: { name: 1, count: 'invalid' } });

        expect(formatZodIssues(issues)).toBe(`output: ${issues[0].message}`);
    });

    it('reports a missing required argument as received undefined', () => {
        expect(formatZodIssues(issuesOf(z.object({ actor: z.string() }), {}))).toBe(
            'actor: expected string, got undefined',
        );
    });

    it('joins one clause per issue with a semicolon', () => {
        const schema = z.object({ actor: z.string(), limit: z.number() });

        expect(formatZodIssues(issuesOf(schema, { actor: 1, limit: 'x' }))).toBe(
            'actor: expected string, got number; limit: expected number, got string',
        );
    });

    it('names the root value arguments', () => {
        expect(formatZodIssues(issuesOf(z.object({}), 'x'))).toBe('arguments: expected object, got string');
    });
});

describe('extractToolTelemetry', () => {
    it('reads toolTelemetry, strips it, and maps to callDiagnostics', () => {
        const res: Record<string, unknown> = {
            content: 'ok',
            toolTelemetry: {
                toolStatus: TOOL_STATUS.SOFT_FAIL,
                failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                failureHttpStatus: 404,
            },
        };

        const { toolStatus, callDiagnostics } = extractToolTelemetry(res, 'apify/web-scraper', 'abc123');

        expect(toolStatus).toBe(TOOL_STATUS.SOFT_FAIL);
        expect(callDiagnostics).toMatchObject({
            failure_category: FAILURE_CATEGORY.INVALID_INPUT,
            failure_http_status: 404,
            actor_name: 'apify/web-scraper',
            actor_id: 'abc123',
        });
        expect(res.toolTelemetry).toBeUndefined();
        expect(res.content).toBe('ok');
    });

    it('defaults to FAILED when isError without toolTelemetry', () => {
        const { toolStatus, callDiagnostics } = extractToolTelemetry({ isError: true }, undefined, undefined);
        expect(toolStatus).toBe(TOOL_STATUS.FAILED);
        expect(callDiagnostics.failure_category).toBe(FAILURE_CATEGORY.INTERNAL_ERROR);
    });

    it('keeps explicit telemetry when isError is true', () => {
        const { toolStatus, callDiagnostics } = extractToolTelemetry(
            {
                isError: true,
                toolTelemetry: {
                    toolStatus: TOOL_STATUS.SOFT_FAIL,
                    failureCategory: FAILURE_CATEGORY.INVALID_INPUT,
                },
            },
            undefined,
            undefined,
        );

        expect(toolStatus).toBe(TOOL_STATUS.SOFT_FAIL);
        expect(callDiagnostics.failure_category).toBe(FAILURE_CATEGORY.INVALID_INPUT);
    });

    it('returns SUCCEEDED when no error signals', () => {
        const { toolStatus, callDiagnostics } = extractToolTelemetry({ content: 'ok' }, undefined, undefined);
        expect(toolStatus).toBe(TOOL_STATUS.SUCCEEDED);
        expect(callDiagnostics).toEqual({});
    });
});

describe('applyToolTelemetry', () => {
    it('merges extracted diagnostics onto the prior diagnostics', () => {
        const res: Record<string, unknown> = {
            isError: true,
            toolTelemetry: { toolStatus: TOOL_STATUS.SOFT_FAIL, failureCategory: FAILURE_CATEGORY.INVALID_INPUT },
        };

        const { toolStatus, callDiagnostics } = applyToolTelemetry(res, 'apify/web-scraper', 'abc123', {
            validation_keyword: 'required',
        });

        expect(toolStatus).toBe(TOOL_STATUS.SOFT_FAIL);
        // Prior keys are preserved; extracted keys are folded in.
        expect(callDiagnostics).toMatchObject({
            validation_keyword: 'required',
            failure_category: FAILURE_CATEGORY.INVALID_INPUT,
            actor_name: 'apify/web-scraper',
        });
        expect(res.toolTelemetry).toBeUndefined();
    });
});

describe('deriveResourceIds', () => {
    it('reads run_id/run_status off the public RunResponse structuredContent', () => {
        const result = { structuredContent: { runId: 'run123', status: 'RUNNING' } };
        expect(deriveResourceIds({}, result)).toEqual({ run_id: 'run123', run_status: 'RUNNING' });
    });

    it('quote-strips storage ids and reads runId raw from validated args', () => {
        const ids = deriveResourceIds({ datasetId: '"ds456"', keyValueStoreId: "'kv789'", runId: 'run123' }, {});
        expect(ids).toEqual({ dataset_id: 'ds456', key_value_store_id: 'kv789', run_id: 'run123' });
    });

    it('prefers the structuredContent runId over the arg-derived one', () => {
        const result = { structuredContent: { runId: 'fromRun', status: 'SUCCEEDED' } };
        expect(deriveResourceIds({ runId: 'fromArgs' }, result).run_id).toBe('fromRun');
    });

    it('covers not-found / text responses via args (no structuredContent)', () => {
        expect(deriveResourceIds({ datasetId: 'ds1' }, { isError: true })).toEqual({ dataset_id: 'ds1' });
        expect(deriveResourceIds({ runId: 'run1' }, { content: [] })).toEqual({ run_id: 'run1' });
    });

    // The args reach telemetry even when validation rejected them.
    it('skips an arg-derived id longer than the argument limit', () => {
        const tooLong = 'a'.repeat(RESOURCE_ID_OR_NAME_MAX_LENGTH + 1);

        expect(deriveResourceIds({ datasetId: tooLong, keyValueStoreId: tooLong, runId: tooLong }, {})).toEqual({});
    });

    it('returns nothing for a tool with no resource args or run output', () => {
        expect(deriveResourceIds({ query: 'web scraper' }, { structuredContent: { items: [] } })).toEqual({});
    });

    it('reads tip_recommended_actor_id off structuredContent.tip', () => {
        const result = {
            structuredContent: { runId: 'run1', status: 'SUCCEEDED', tip: { recommendedActorId: 'shu8hvrXbJbY3Eb9W' } },
        };
        expect(deriveResourceIds({}, result).tip_recommended_actor_id).toBe('shu8hvrXbJbY3Eb9W');
    });

    it('omits tip_recommended_actor_id when the tip names no Actor', () => {
        const result = { structuredContent: { runId: 'run1', status: 'SUCCEEDED', tip: { message: 'x' } } };
        expect(deriveResourceIds({}, result)).not.toHaveProperty('tip_recommended_actor_id');
    });

    // Regression guard: ties deriveResourceIds to the REAL run-response shape. If a run builder ever
    // stops emitting runId/status in structuredContent, this goes red (the runtime drift a type can't catch).
    it('extracts run_id/run_status from a real buildStartRunResponse output', () => {
        const actorRun = {
            id: 'run-abc',
            actId: 'actor-xyz',
            status: 'RUNNING',
            startedAt: new Date(),
        } as unknown as ActorRun;
        const response = buildStartRunResponse({ actorName: 'apify/rag-web-browser', actorRun });
        expect(deriveResourceIds({}, response)).toMatchObject({ run_id: 'run-abc', run_status: 'RUNNING' });
    });
});
