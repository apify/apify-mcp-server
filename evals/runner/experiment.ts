/** Tasks, evaluators, and run summaries for the Langfuse MCP agent experiment. */

import type { Evaluation } from '@langfuse/client';

import type { AgentRunOptions, AgentRunResult } from '../agent/claude_agent.js';
import { runAgentConversation } from '../agent/claude_agent.js';
import type { TranscriptEntry } from '../agent/conversation_adapter.js';
import type { JudgeClient } from '../judge/client.js';
import type { JudgeResult } from '../judge/judge.js';
import { evaluateConversation, evaluateSteps } from '../judge/judge.js';
import type { McpAgentItem } from '../langfuse/dataset.js';
import { parseMcpAgentItem } from '../langfuse/dataset.js';
import { buildAgentObservations, emitObservations } from '../langfuse/observations.js';
import { buildRunSuffix } from '../run_id.js';
import { restoreCaseId } from './case_files.js';
import { resolveFirstToolMatch } from './tool_call_mode.js';

/** One failed server tool call. `expected` is true when the item's `expectedErrors` names it, or for an outage on a case with `steps`. */
export type ToolError = { tool: string; error: string; expected: boolean };

/**
 * Output produced by the experiment task for a single dataset item, discriminated by
 * `kind` so an agent-only field (the judge result, tool errors) or a tool-call-only field
 * (`firstToolMatch`) can never be read against the wrong kind of result.
 *
 * The SDK writes whatever the task returns to the item's root span, so this stays a
 * summary: the transcript carries narration and tool names, never the tool payloads,
 * which would otherwise be re-uploaded on top of the tool spans that already hold them.
 */
export type McpAgentTaskOutput =
    | {
          kind: 'agent';
          /** Item id, carried here because `ExperimentItemResult.item` is typed as a union without one. */
          id: string;
          /** `--iterations` trial index (1-based). Always set by the runner; `1` on a default run. */
          iteration?: number;
          judgeResult: JudgeResult;
          /** Agent tokens across the conversation; undefined when the provider never reported usage. */
          totalTokens?: number;
          /** Agent narration, thinking, and tool names per turn. Debug view only, never judged. */
          transcript: TranscriptEntry[];
          /** Every failed server tool call, first error line only; `expected` marks `expectedErrors` tools. */
          toolErrors: ToolError[];
      }
    | {
          kind: 'tool-call';
          id: string;
          /** `--iterations` trial index (1-based). Always set by the runner; `1` on a default run. */
          iteration?: number;
          /** Whether the first attempted (non-`ToolSearch`) call matched, and why. */
          firstToolMatch: { isMatch: boolean; comment: string };
      };

/**
 * Score names as they appear in Langfuse.
 *
 * Emitted here and matched by name here, so a typo in either would silently drop an
 * item from the pass count rather than fail.
 */
export const SCORE_NAMES = {
    MCP_AGENT_JUDGE: 'mcp_agent_judge',
    TOTAL_TOKENS: 'total_tokens',
    TOOL_ERRORS: 'tool_errors',
    FIRST_TOOL_MATCH: 'first_tool_match',
} as const;

type McpAgentEvaluator = (params: { output: McpAgentTaskOutput }) => Promise<Evaluation | Evaluation[]>;

/** One line per failed call, shared by the score comment and the run summary. */
function formatToolErrors(toolErrors: ToolError[], separator = '\n'): string {
    return toolErrors
        .map(({ tool, error, expected }) => `${tool}: ${error}${expected ? ' (expected)' : ''}`)
        .join(separator);
}

/** The evaluators attached to each experiment item. */
export const EVALUATORS: McpAgentEvaluator[] = [
    // Judge verdict: agent items only, and no score for a trial that an outage stopped.
    async ({ output }) =>
        output.kind === 'agent' && output.judgeResult.verdict !== 'NOT_COUNTED'
            ? {
                  name: SCORE_NAMES.MCP_AGENT_JUDGE,
                  value: output.judgeResult.verdict === 'PASS' ? 1 : 0,
                  comment: output.judgeResult.reason,
              }
            : [],
    // No score when the provider never reported usage. A 0 would read as a real
    // measurement and skew cross-run model comparisons in Langfuse.
    async ({ output }) =>
        output.kind === 'agent' && output.totalTokens !== undefined
            ? [{ name: SCORE_NAMES.TOTAL_TOKENS, value: output.totalTokens }]
            : [],
    // Value is the count of UNEXPECTED failures (the gate number); the comment lists every
    // failed call, expected ones marked, so a passing item's spans still read as truthful.
    async ({ output }) =>
        output.kind === 'agent'
            ? {
                  name: SCORE_NAMES.TOOL_ERRORS,
                  value: output.toolErrors.filter((error) => !error.expected).length,
                  comment: formatToolErrors(output.toolErrors) || undefined,
              }
            : [],
    // Tool-call items only: nothing executes, so there is no judge and no tool_errors.
    async ({ output }) =>
        output.kind === 'tool-call'
            ? {
                  name: SCORE_NAMES.FIRST_TOOL_MATCH,
                  value: output.firstToolMatch.isMatch ? 1 : 0,
                  comment: output.firstToolMatch.comment,
              }
            : [],
];

/** Minimal view of an ExperimentItemResult: what the run gate reads. */
type ScoredItem = { output: McpAgentTaskOutput; evaluations: { name: string; value?: unknown }[] };

function scoreValue(result: ScoredItem, name: string): unknown {
    return result.evaluations.find((evaluation) => evaluation.name === name)?.value;
}

/** Whether one item passes its gate: `first_tool_match` for tool-call, judge + zero unexpected tool errors for agent. */
function itemPassed(result: ScoredItem): boolean {
    if (result.output.kind === 'tool-call') {
        return scoreValue(result, SCORE_NAMES.FIRST_TOOL_MATCH) === 1;
    }
    return (
        scoreValue(result, SCORE_NAMES.MCP_AGENT_JUDGE) === 1 &&
        result.output.toolErrors.every((error) => error.expected)
    );
}

/** An outage stopped the trial, and the agent made no error of its own before that. */
function isNotCounted(output: McpAgentTaskOutput): boolean {
    return (
        output.kind === 'agent' &&
        output.judgeResult.verdict === 'NOT_COUNTED' &&
        output.toolErrors.every((error) => error.expected)
    );
}

/** Why one item's trial did not pass, for the failure line in the run summary. */
function failureReason(result: ScoredItem): string {
    const { output } = result;
    if (output.kind === 'tool-call') {
        const score = scoreValue(result, SCORE_NAMES.FIRST_TOOL_MATCH);
        if (score === undefined) return `no ${SCORE_NAMES.FIRST_TOOL_MATCH} score (the evaluator threw)`;
        return `${SCORE_NAMES.FIRST_TOOL_MATCH} 0 — ${output.firstToolMatch.comment}`;
    }

    const unexpected = output.toolErrors.filter((error) => !error.expected);
    const toolErrorText = `${unexpected.length} unexpected tool error(s): ${formatToolErrors(unexpected, '; ')}`;
    if (output.judgeResult.verdict === 'NOT_COUNTED') return `stopped by an outage, but ${toolErrorText}`;
    const score = scoreValue(result, SCORE_NAMES.MCP_AGENT_JUDGE);
    // No score means the evaluator itself threw, so judgeResult.reason is stale - it can
    // hold the judge's PASS rationale, printed under a failure marker. Say what happened.
    if (score === undefined) return `no ${SCORE_NAMES.MCP_AGENT_JUDGE} score (the evaluator threw)`;
    if (score === 1) return `judge passed, but ${toolErrorText}`;
    return output.judgeResult.reason;
}

export type RunSummary = {
    items: { id: string; trials: { iteration: number; passed: boolean }[] }[];
    passedTrials: number;
    /** Without the `notCounted` trials. */
    requestedTrials: number;
    /** Undefined when no trial is left to count. */
    passRate: number | undefined;
    failures: { id: string; iteration: number; reason: string }[];
    /** Trials that an outage of an Actor or a website stopped, on cases with `steps`. */
    notCounted: { id: string; iteration: number; reason: string }[];
    droppedTrials: { id: string; iteration: number }[];
};

/**
 * Scores all requested trials. Trials of one item share its dataset id (Langfuse has no per-trial
 * id), hence the keying by `output.iteration`. The denominator is `requestedIds x iterations`, so a
 * task the SDK dropped counts as a failed trial instead of shrinking the rate. Only `notCounted` trials leave it.
 */
export function buildRunSummary(requestedIds: string[], itemResults: ScoredItem[], iterations: number): RunSummary {
    const byId = new Map<string, Map<number, ScoredItem>>();
    for (const result of itemResults) {
        const { id } = result.output;
        const byIteration = byId.get(id) ?? new Map<number, ScoredItem>();
        byIteration.set(result.output.iteration ?? 1, result);
        byId.set(id, byIteration);
    }

    const items: RunSummary['items'] = [];
    const failures: RunSummary['failures'] = [];
    const notCounted: RunSummary['notCounted'] = [];
    const droppedTrials: RunSummary['droppedTrials'] = [];
    let passedTrials = 0;
    for (const id of requestedIds) {
        const byIteration = byId.get(id) ?? new Map<number, ScoredItem>();
        const trials: { iteration: number; passed: boolean }[] = [];

        for (let iteration = 1; iteration <= iterations; iteration++) {
            const result = byIteration.get(iteration);
            if (!result) {
                droppedTrials.push({ id, iteration });
                trials.push({ iteration, passed: false });
                continue;
            }

            if (result.output.kind === 'agent' && isNotCounted(result.output)) {
                notCounted.push({ id, iteration, reason: result.output.judgeResult.reason });
                continue;
            }

            const passed = itemPassed(result);
            trials.push({ iteration, passed });
            if (passed) {
                passedTrials++;
            } else {
                failures.push({ id, iteration, reason: failureReason(result) });
            }
        }

        if (trials.length > 0) items.push({ id, trials });
    }

    const requestedTrials = requestedIds.length * iterations - notCounted.length;
    return {
        items,
        passedTrials,
        requestedTrials,
        passRate: requestedTrials > 0 ? passedTrials / requestedTrials : undefined,
        failures,
        notCounted,
        droppedTrials,
    };
}

/**
 * `blocking 80/83 (0.96), tracked 44/44 (1.00)`: the passed and requested trials of the
 * blocking cases and of all other cases. Report only: the exit code stays `resolveExitCode()`
 * over all cases.
 */
export function formatGateBreakdown(summary: RunSummary, blockingIds: ReadonlySet<string>): string {
    const formatGate = (label: string, isBlocking: boolean) => {
        const trials = summary.items
            .filter((item) => blockingIds.has(item.id) === isBlocking)
            .flatMap((item) => item.trials);
        const passed = trials.filter((trial) => trial.passed).length;
        const rate = trials.length > 0 ? ` (${(passed / trials.length).toFixed(2)})` : '';
        return `${label} ${passed}/${trials.length}${rate}`;
    };
    return `${formatGate('blocking', true)}, ${formatGate('tracked', false)}`;
}

/** The gate: `0` while the aggregate pass rate meets the threshold or no trial is left to count, `1` otherwise. */
export function resolveExitCode(summary: RunSummary, passThreshold: number): number {
    return summary.passRate === undefined || summary.passRate >= passThreshold ? 0 : 1;
}

function withIteration<TItem extends { metadata?: unknown }>(item: TItem, iteration: number): TItem {
    return { ...item, metadata: { ...(item.metadata as Record<string, unknown> | undefined), iteration } };
}

const UNIQ_MARKER_PATTERN = /\{\{uniq\}\}/g;

/**
 * Rewrites every `{{uniq}}` in the agent prompt and the judge reference to `suffix`.
 *
 * Function replacer, as in judge.ts: `$&` and `` $` `` in a reference would otherwise be read as
 * replacement patterns.
 */
export function substituteUniqMarker(item: McpAgentItem, suffix: string): McpAgentItem {
    const substitute = (text: string): string => text.replace(UNIQ_MARKER_PATTERN, () => suffix);
    return {
        ...item,
        input: { ...item.input, query: substitute(item.input.query) },
        ...(item.expectedOutput !== undefined && { expectedOutput: substitute(item.expectedOutput) }),
    };
}

/**
 * Repeats items in one experiment, tagging each copy with its one-based iteration because
 * Langfuse has no native iteration field. `{{uniq}}` is left for `runAgentWithRetry` to resolve
 * per attempt, so the Langfuse item input shows the raw marker and the agent span the resolved prompt.
 */
export function expandIterations<TItem extends { metadata?: unknown }>(items: TItem[], iterations: number): TItem[] {
    return items.flatMap((item) => Array.from({ length: iterations }, (_, index) => withIteration(item, index + 1)));
}

export function validateIterations(value: number): void {
    if (!Number.isInteger(value) || value < 1) {
        throw new Error(`--iterations must be a positive integer, got "${value}"`);
    }
}

export function validatePassThreshold(value: number): void {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new Error(`--pass-threshold must be between 0 and 1, got "${value}"`);
    }
}

/** Langfuse batches items with `i += concurrency`, so 0 loops forever and NaN never starts. */
export function validateConcurrency(value: number): void {
    if (!Number.isInteger(value) || value < 1) {
        throw new Error(`--concurrency must be a positive integer, got "${value}"`);
    }
}

/**
 * Branch name for a run's name. `git rev-parse --abbrev-ref HEAD` prints the literal `HEAD` on
 * a detached checkout (the `actions/checkout` default for a `pull_request` event), so fall back
 * to `GITHUB_HEAD_REF` (the PR's source branch), then `GITHUB_REF_NAME` (e.g. `master` on push).
 */
export function resolveGitBranch(
    rawBranch: string,
    env: { GITHUB_HEAD_REF?: string; GITHUB_REF_NAME?: string },
): string {
    const branch = rawBranch.trim();
    if (branch && branch !== 'HEAD') return branch;
    return env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || 'unknown';
}

/** `31/58 trials passed, 2 not counted`. */
export function formatTrialResult({ passedTrials, requestedTrials, notCounted }: RunSummary): string {
    const suffix = notCounted.length > 0 ? `, ${notCounted.length} not counted` : '';
    return `${passedTrials}/${requestedTrials} trials passed${suffix}`;
}

/** `(pass_rate 0.53, threshold 0.80)`. */
export function formatPassRate({ passRate }: RunSummary, passThreshold: number): string {
    return `(pass_rate ${passRate?.toFixed(2) ?? 'n/a'}, threshold ${passThreshold.toFixed(2)})`;
}

export type RunSummaryLine = { stream: 'log' | 'error'; text: string };

/** Build console lines separately so the CLI does not need side effects in its tests. */
export function formatRunSummary(summary: RunSummary, passThreshold: number, iterations: number): RunSummaryLine[] {
    const lines: RunSummaryLine[] = [];

    if (iterations > 1) {
        for (const item of summary.items) {
            const outcomes = item.trials.map((trial) => (trial.passed ? '✅' : '❌')).join(' ');
            const anyPassed = item.trials.some((trial) => trial.passed);
            const allPassed = item.trials.length === iterations && item.trials.every((trial) => trial.passed);
            lines.push({
                stream: 'log',
                text:
                    `🔁 ${item.id}   ${outcomes}   pass@${iterations} ${anyPassed ? '✅' : '❌'}  ` +
                    `pass^${iterations} ${allPassed ? '✅' : '❌'}`,
            });
        }
    }

    for (const failure of summary.failures) {
        const iterationSuffix = iterations > 1 ? ` (iteration ${failure.iteration})` : '';
        lines.push({ stream: 'log', text: `❌ ${failure.id}${iterationSuffix}: ${failure.reason}` });
    }

    for (const { id, iteration, reason } of summary.notCounted) {
        const iterationSuffix = iterations > 1 ? ` (iteration ${iteration})` : '';
        lines.push({ stream: 'log', text: `⏸️ ${id}${iterationSuffix}: not counted, ${reason}` });
    }

    if (summary.droppedTrials.length > 0) {
        const dropped = summary.droppedTrials.map(
            ({ id, iteration }) => `${id}${iterations > 1 ? ` (iteration ${iteration})` : ''}`,
        );
        lines.push({
            stream: 'error',
            text: `🔥 Never completed (task threw, see errors above): ${dropped.join(', ')}`,
        });
    }

    lines.push({
        stream: 'log',
        text: `📊 ${formatTrialResult(summary)} ${formatPassRate(summary, passThreshold)}`,
    });
    if (iterations > 1) {
        const passedAtLeastOnce = summary.items.filter((item) => item.trials.some((trial) => trial.passed)).length;
        const passedEveryTime = summary.items.filter(
            (item) => item.trials.length === iterations && item.trials.every((trial) => trial.passed),
        ).length;
        lines.push({
            stream: 'log',
            text:
                `📈 pass@${iterations} ${passedAtLeastOnce}/${summary.items.length} items · ` +
                `pass^${iterations} ${passedEveryTime}/${summary.items.length} items`,
        });
    }

    return lines;
}

/**
 * The run's id and the command that deletes the schedules and tasks it created. The runner never deletes them
 * itself: family-specific cleanup does not belong in the runner every family shares.
 */
export function formatTeardownHint(runId: string): string[] {
    return [
        `🧹 Run id ${runId} — delete this run's schedules and tasks:`,
        `   pnpm run evals:mcp-agent:fixtures -- --run-id ${runId}`,
    ];
}

/**
 * Messages of failures worth replaying the agent run for: the network, the provider or the
 * MCP handshake failed, not the agent's own doing.
 *
 * Matched on the message because the SDK surfaces them as plain `Error`s with no code or
 * status. Deliberately narrow: retrying a deterministic failure (a bad prompt, a missing
 * binary, a tool timeout) only doubles the spend and, for a case with fixed-name fixtures,
 * turns the replay itself into a name collision that fails the zero-tool-error gate.
 * An MCP server `pending` or `failed` at init is replayed once; other statuses are configuration errors.
 */
const TRANSIENT_AGENT_ERROR_PATTERNS = [
    /connection error/i,
    /socket hang up/i,
    /fetch failed/i,
    /network/i,
    /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EPIPE|EAI_AGAIN/,
    /\b(408|429|500|502|503|504)\b/,
    /overloaded/i,
    /rate.?limit/i,
    /MCP server ".+" not connected at init \(status: (pending|failed)\)/,
];

/** Whether an agent-run failure is transient, so replaying the prompt could recover it. */
export function isTransientAgentError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    return TRANSIENT_AGENT_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

/** First error line of a tool call that failed because of the Actor or the website, not because of the agent's input. */
const OUTAGE_ERROR_PATTERN =
    /timed out after|got no complete response|but not the whole body|"status":5\d\d|HTTP 5\d\d/;

export type McpAgentTaskOptions = {
    llmClient: JudgeClient;
    apifyToken: string;
    agentModel: string;
    agentEffort: NonNullable<AgentRunOptions['effort']>;
    /** False runs every item against a server that serves no instructions. */
    hasServerInstructions: boolean;
    judgeModel: string;
    toolTimeout: number;
    /** Restrict the agent to MCP tools only, dropping Claude Code's built-in toolset. */
    mcpToolsOnly: boolean;
    /** Requested items x iterations, for the per-item progress line. */
    totalTrials: number;
    /** See `evals/run_id.ts`. */
    runId: string;
};

/**
 * Retries once on a transient failure only. The replay re-runs tool calls that already succeeded,
 * so each attempt resolves `{{uniq}}` to its own suffix and a marked create cannot collide with itself.
 */
async function runAgentWithRetry(
    item: McpAgentItem,
    runId: string,
    runOptions: Omit<AgentRunOptions, 'prompt'>,
): Promise<{ adapted: AgentRunResult; resolved: McpAgentItem }> {
    const runAttempt = async (attempt: number) => {
        const resolved = substituteUniqMarker(item, buildRunSuffix(runId, item.metadata.iteration ?? 1, attempt));
        const startedAt = Date.now();
        const adapted = await runAgentConversation({ ...runOptions, prompt: resolved.input.query });
        emitTrace(item.id, resolved.input.query, runOptions.model, runOptions.mcpToolsOnly, adapted, startedAt);
        return { adapted, resolved };
    };

    try {
        return await runAttempt(1);
    } catch (error) {
        if (!isTransientAgentError(error)) throw error;
        // eslint-disable-next-line no-console
        console.error(
            `⚠️ Item "${item.id}": agent run failed (${error instanceof Error ? error.message : String(error)}), retrying once`,
        );
        return await runAttempt(2);
    }
}

/** Sends the subprocess conversation to Langfuse without affecting the item result if tracing fails. */
function emitTrace(
    itemId: string,
    query: string,
    agentModel: string,
    mcpToolsOnly: boolean,
    adapted: AgentRunResult,
    startedAt: number,
): void {
    try {
        emitObservations(
            buildAgentObservations({
                prompt: query,
                model: agentModel,
                mcpToolsOnly,
                adapted,
                startedAt,
                endedAt: Date.now(),
            }),
        );
    } catch (error) {
        // eslint-disable-next-line no-console
        console.error(
            `⚠️ Item "${itemId}": emitting the agent trace failed: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
}

/**
 * Build the experiment task: per dataset item, a Claude Code agent run against its own
 * freshly spawned MCP server.
 *
 * Errors are prefixed with the item id because the SDK's own log line carries none.
 */
export function createExperimentTask(options: McpAgentTaskOptions) {
    const {
        llmClient,
        apifyToken,
        agentModel,
        agentEffort,
        hasServerInstructions,
        judgeModel,
        toolTimeout,
        mcpToolsOnly,
        totalTrials,
        runId,
    } = options;

    // Progress, one line per finished trial. The scored verdict comes later from the
    // evaluators; this reads the task output, which carries the same pass/fail signal.
    let completedTrials = 0;
    const logProgress = (id: string, marker: string) => {
        completedTrials++;
        // eslint-disable-next-line no-console
        console.log(`[${completedTrials}/${totalTrials}] ${marker} ${id}`);
    };
    const outputPassed = (output: McpAgentTaskOutput) =>
        output.kind === 'tool-call'
            ? output.firstToolMatch.isMatch
            : output.judgeResult.verdict === 'PASS' && output.toolErrors.every((error) => error.expected);

    return async (rawItem: unknown): Promise<McpAgentTaskOutput> => {
        const item = parseMcpAgentItem(restoreCaseId(rawItem));
        const itemMcpToolsOnly = mcpToolsOnly || (item.metadata.mcpToolsOnly ?? false);

        let output: McpAgentTaskOutput;
        try {
            output = await runItem(item, itemMcpToolsOnly);
        } catch (error) {
            logProgress(item.id, '🔥');
            throw new Error(`Item "${item.id}": ${error instanceof Error ? error.message : String(error)}`, {
                cause: error,
            });
        }
        const failedMarker = isNotCounted(output) ? '⏸️' : '❌';
        logProgress(item.id, outputPassed(output) ? '✅' : failedMarker);
        return output;
    };

    async function runItem(item: McpAgentItem, itemMcpToolsOnly: boolean): Promise<McpAgentTaskOutput> {
        if (item.metadata.kind === 'tool-call') {
            return await runToolCallItem(item, {
                agentModel,
                agentEffort,
                hasServerInstructions,
                apifyToken,
                toolTimeout,
                mcpToolsOnly: itemMcpToolsOnly,
                runId,
            });
        }

        return await runAgentItem(item, {
            agentModel,
            agentEffort,
            hasServerInstructions,
            apifyToken,
            toolTimeout,
            mcpToolsOnly: itemMcpToolsOnly,
            judgeModel,
            llmClient,
            runId,
        });
    }
}

/**
 * The agent branch: runs the item's prompt to completion against its own MCP server, then
 * judges the resulting conversation and collects server tool errors.
 */
async function runAgentItem(
    item: McpAgentItem,
    options: {
        agentModel: string;
        agentEffort: NonNullable<AgentRunOptions['effort']>;
        hasServerInstructions: boolean;
        apifyToken: string;
        toolTimeout: number;
        mcpToolsOnly: boolean;
        judgeModel: string;
        llmClient: JudgeClient;
        runId: string;
    },
): Promise<McpAgentTaskOutput> {
    const {
        agentModel,
        agentEffort,
        hasServerInstructions,
        apifyToken,
        toolTimeout,
        mcpToolsOnly,
        judgeModel,
        llmClient,
        runId,
    } = options;

    const { adapted, resolved } = await runAgentWithRetry(item, runId, {
        model: agentModel,
        effort: agentEffort,
        hasServerInstructions,
        apifyToken,
        tools: item.metadata.tools,
        ui: item.metadata.ui,
        failTools: item.metadata.failTools,
        apiFaults: item.metadata.apiFaults,
        maxTurns: item.metadata.maxTurns,
        toolTimeoutSeconds: toolTimeout,
        mcpToolsOnly,
    });

    const { conversation, transcript } = adapted;
    const { steps } = item.metadata;
    // parseMcpAgentItem guarantees that an agent item without `steps` has an `expectedOutput`.
    const judgeResult = steps
        ? await evaluateSteps(steps, conversation, llmClient, judgeModel)
        : await evaluateConversation(resolved.expectedOutput as string, conversation, llmClient, judgeModel);

    // Server tools only: a failed Claude Code built-in (Bash, WebFetch) says nothing
    // about the server under test. Failures of tools the harness force-failed itself
    // are not errors of the run either. First line only: the full text already sits
    // on the tool span. Known blind spot: the adapter drops subagent activity, so a
    // server tool failing inside a Task-spawned subagent never reaches this gate.
    const expectedErrorTools = new Set(item.metadata.expectedErrors ?? []);
    const injected = new Set(item.metadata.failTools ?? []);
    const toolErrors: ToolError[] = adapted.toolInvocations
        .filter((invocation) => invocation.isMcpTool && !invocation.result.success && !injected.has(invocation.name))
        .map((invocation) => {
            const error = invocation.result.error?.split('\n')[0] || 'unknown error';
            const isOutage = steps !== undefined && OUTAGE_ERROR_PATTERN.test(error);
            return { tool: invocation.name, error, expected: isOutage || expectedErrorTools.has(invocation.name) };
        });

    return {
        kind: 'agent',
        id: item.id,
        ...(item.metadata.iteration !== undefined && { iteration: item.metadata.iteration }),
        judgeResult,
        totalTokens: conversation.totalTokens,
        transcript,
        toolErrors,
    };
}

/**
 * The tool-call branch: same agent, run under a deny-all hook via `isToolCallMode`.
 * Nothing executes, no judge runs; the score is `first_tool_match` over the attempted calls
 * the hook recorded.
 */
async function runToolCallItem(
    item: McpAgentItem,
    options: {
        agentModel: string;
        agentEffort: NonNullable<AgentRunOptions['effort']>;
        hasServerInstructions: boolean;
        apifyToken: string;
        toolTimeout: number;
        mcpToolsOnly: boolean;
        runId: string;
    },
): Promise<McpAgentTaskOutput> {
    const { agentModel, agentEffort, hasServerInstructions, apifyToken, toolTimeout, mcpToolsOnly, runId } = options;
    const { adapted } = await runAgentWithRetry(item, runId, {
        model: agentModel,
        effort: agentEffort,
        hasServerInstructions,
        apifyToken,
        tools: item.metadata.tools,
        ui: item.metadata.ui,
        toolTimeoutSeconds: toolTimeout,
        mcpToolsOnly,
        isToolCallMode: true,
    });

    const firstToolMatch = resolveFirstToolMatch(
        adapted.attemptedCalls,
        item.metadata.expectedTools ?? [],
        item.metadata.expectedArgs,
    );

    return {
        kind: 'tool-call',
        id: item.id,
        ...(item.metadata.iteration !== undefined && { iteration: item.metadata.iteration }),
        firstToolMatch,
    };
}
