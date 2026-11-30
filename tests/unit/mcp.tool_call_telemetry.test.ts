import { afterEach, describe, expect, it, vi } from 'vitest';

import log from '@apify/log';

import { FAILURE_CATEGORY, HELPER_TOOLS, TOOL_STATUS } from '../../src/const.js';
import { logToolCallAndTelemetry } from '../../src/mcp/tool_call_telemetry.js';
import * as telemetry from '../../src/telemetry.js';
import type { FailureCategory, ToolCallTelemetryProperties } from '../../src/types.js';

const TOOL_CALL: ToolCallTelemetryProperties = {
    app: 'mcp',
    app_version: '0.5.6',
    mcp_client_name: 'claude-code',
    mcp_client_version: '1.0.0',
    mcp_protocol_version: '2025-11-25',
    mcp_client_capabilities: {},
    mcp_session_id: 'session-123',
    transport_type: 'http',
    mcp_url_client: '',
    tool_name: HELPER_TOOLS.ACTOR_CALL,
    tool_status: TOOL_STATUS.SUCCEEDED,
    tool_exec_time_ms: 0,
};

function logFailedCall(failureCategory: FailureCategory) {
    logToolCallAndTelemetry({
        toolName: HELPER_TOOLS.ACTOR_CALL,
        mcpSessionId: 'session-123',
        toolStatus: TOOL_STATUS.SOFT_FAIL,
        startTime: Date.now(),
        telemetryData: TOOL_CALL,
        userId: 'user-1',
        callDiagnostics: { failure_category: failureCategory },
        telemetryEnv: 'DEV',
    });
}

describe('usage limit hit event', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('is sent for a tool call the usage limit blocked', () => {
        vi.spyOn(log, 'info').mockImplementation(() => log);
        vi.spyOn(telemetry, 'trackToolCall').mockImplementation(() => {});
        const trackUsageLimitHit = vi.spyOn(telemetry, 'trackUsageLimitHit').mockImplementation(() => {});

        logFailedCall(FAILURE_CATEGORY.USAGE_LIMIT);

        expect(trackUsageLimitHit).toHaveBeenCalledWith(
            'user-1',
            'DEV',
            expect.objectContaining({
                tool_name: HELPER_TOOLS.ACTOR_CALL,
                failure_category: FAILURE_CATEGORY.USAGE_LIMIT,
            }),
        );
    });

    it('is not sent for another failure', () => {
        vi.spyOn(log, 'info').mockImplementation(() => log);
        vi.spyOn(telemetry, 'trackToolCall').mockImplementation(() => {});
        const trackUsageLimitHit = vi.spyOn(telemetry, 'trackUsageLimitHit').mockImplementation(() => {});

        logFailedCall(FAILURE_CATEGORY.AUTH);

        expect(trackUsageLimitHit).not.toHaveBeenCalled();
    });
});
