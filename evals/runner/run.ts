#!/usr/bin/env node
/* eslint-disable no-console */
/* eslint-disable import/extensions */
/**
 * Main CLI entry point for MCP agent evaluations (Langfuse backend).
 *
 * Every run reads its test cases from the JSON files in `evals/cases/<tier>` (or from a Langfuse
 * dataset with `--dataset`) and executes the matching ones as an experiment: a Claude Code agent
 * (Claude Agent SDK) driving its own freshly spawned Apify MCP server, then an LLM judge.
 * Traces and scores live in Langfuse.
 *
 * Usage:
 *   pnpm run evals:mcp-agent                       # the pr cases in evals/cases/pr
 *   pnpm run evals:mcp-agent -- --cases <dir>      # the case files in <dir>
 *   pnpm run evals:mcp-agent -- --category search
 *   pnpm run evals:mcp-agent -- --cases evals/cases/merge --id '^merge/tasks/'  # one family, by its id prefix
 *   pnpm run evals:mcp-agent -- --concurrency 8
 *   pnpm run evals:mcp-agent -- --subscription     # bill the local Claude Code login, not the API
 *   pnpm run evals:mcp-agent -- --cases evals/cases/merge  # the judged agent cases
 *   pnpm run evals:mcp-agent -- --iterations 3      # 3 trials per item, pass@k / pass^k in the summary
 *   pnpm run evals:mcp-agent -- --pass-threshold 0.9 # exit 0 while the aggregate pass rate is >= 0.9
 *   pnpm run evals:mcp-agent -- --run-id ci-42          # name this run's resources after ci-42
 */

// Must be the first import: config modules read process.env at load time.
import 'dotenv/config';

import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { LangfuseClient } from '@langfuse/client';
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

import { readJsonFile } from '../../src/utils/generic.js';
import { assertStdioBinExists } from '../agent/claude_agent.js';
import { AGENT_EFFORT_LEVELS, MODELS } from '../config.js';
import { findMissingEnvVars, LANGFUSE_ENV_VARS, sanitizeProcessEnv } from '../environment.js';
import { ClaudeJudgeClient } from '../judge/claude_client.js';
import { OpenRouterClient } from '../judge/openrouter_client.js';
import { fetchMcpAgentCases } from '../langfuse/dataset.js';
import { initTracing, shutdownTracing } from '../langfuse/tracing.js';
import { createRunId, validateRunId } from '../run_id.js';
import { readCaseFiles } from './case_files.js';
import {
    buildRunSummary,
    createExperimentTask,
    EVALUATORS,
    expandIterations,
    formatGateBreakdown,
    formatRunSummary,
    formatTeardownHint,
    resolveExitCode,
    resolveGitBranch,
    validateConcurrency,
    validateIterations,
    validatePassThreshold,
} from './experiment.js';
import { filterByCategory, filterById } from './filters.js';

// Before any client is constructed below: the Langfuse SDK and the Apify client read
// process.env themselves and pass it to node:http, which throws ERR_INVALID_CHAR on a
// CI secret with a newline. Imported config that reads env at load time (OPENROUTER_CONFIG)
// runs before this and sanitizes its own values.
sanitizeProcessEnv();

/**
 * Maximum time to wait for a single MCP tool call to complete, in seconds.
 * Actor runs that take longer than this will timeout.
 * For long-running Actors, increase this value via CLI: --tool-timeout 600
 */
export const DEFAULT_TOOL_TIMEOUT_SECONDS = 60;

/**
 * Default `--pass-threshold` (passed trials / requested trials) for exit code 0.
 *
 * Below 1.0 because a few tool-call cases in `evals/cases/pr` fail often on Haiku. One local run of
 * three iterations on Haiku 5.5 at low effort on 2026-12-12 scored 0.98 without the server
 * instructions (CI's pr setting) and 0.95 with them; four to eight of the 127 cases failed at
 * least once. CI applies the same 0.9 gate.
 */
export const DEFAULT_PASS_THRESHOLD = 0.9;

/** The pr cases, run when neither `--cases` nor `--dataset` is given. Resolved from this module so cwd cannot change it. */
const DEFAULT_CASES_DIR = path.resolve(import.meta.dirname, '../cases/pr');

type CliArgs = {
    category?: string;
    id?: string;
    cases?: string;
    dataset?: string;
    agentModel: string;
    agentEffort: (typeof AGENT_EFFORT_LEVELS)[number];
    serverInstructions: boolean;
    judgeModel?: string;
    toolTimeout: number;
    concurrency: number;
    mcpToolsOnly: boolean;
    subscription: boolean;
    claudeJudge: boolean;
    iterations: number;
    passThreshold: number;
    runId?: string;
};

/** Current git branch, with `resolveGitBranch()`'s CI env fallbacks when git can't name one. */
function getGitBranch(): string {
    let rawBranch = '';
    try {
        // stderr discarded: outside a checkout git's `fatal:` is noise, not a failure.
        rawBranch = execSync('git rev-parse --abbrev-ref HEAD', {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        });
    } catch {
        // Not a git checkout; the env fallbacks decide.
    }
    return resolveGitBranch(rawBranch, process.env);
}

function getGitCommit(): string {
    try {
        return execSync('git rev-parse HEAD', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch {
        return process.env.GITHUB_SHA || 'unknown';
    }
}

/**
 * Version of the Agent SDK, recorded in run metadata: the harness is a moving target and
 * a release can shift results. Read from the exact pin in package.json.
 */
function resolveAgentSdkVersion(): string {
    const manifest = readJsonFile<{ devDependencies: Record<string, string> }>(import.meta.url, '../../package.json');
    return manifest.devDependencies['@anthropic-ai/claude-agent-sdk'] ?? 'unknown';
}

/** Parsed CLI args, with `judgeModel` resolved to its provider-specific default. */
type ParsedCliArgs = Omit<CliArgs, 'judgeModel'> & { judgeModel: string };

/**
 * Declares the CLI, then validates it: flag sanity checks, required env vars, and the
 * built MCP server binary. Everything here can exit the process before any LLM spend.
 * Under `--subscription` it also removes `ANTHROPIC_API_KEY` from `process.env`.
 */
async function parseCliArgs(): Promise<ParsedCliArgs> {
    // pnpm forwards the `--` itself, and yargs reads it as end-of-options and ignores
    // every flag behind it. Drop it so both call styles work.
    const args = hideBin(process.argv).filter((arg) => arg !== '--');

    // yargs infers the kebab-case key, not the camelCase alias, hence the cast.
    const argv = (await yargs(args)
        .options({
            category: { type: 'string', description: 'Filter by test case category (supports * wildcard)' },
            id: { type: 'string', description: 'Run test cases whose ID matches this regex' },
            cases: {
                type: 'string',
                description: 'Directory of case files (*.json) to run; its name is the tier (default: evals/cases/pr)',
            },
            dataset: {
                type: 'string',
                description: 'Langfuse dataset to run instead of case files',
            },
            'agent-model': { type: 'string', description: 'LLM model for the agent', default: MODELS.agent },
            'agent-effort': {
                choices: AGENT_EFFORT_LEVELS,
                description: 'Reasoning effort for the agent',
                default: MODELS.agentEffort,
            },
            'server-instructions': {
                type: 'boolean',
                description:
                    'Show the MCP server instructions to the agent. With --server-instructions=false ' +
                    'only the tool descriptions guide it; CI runs the pr tier that way.',
                default: true,
            },
            'judge-model': {
                type: 'string',
                description: `LLM model for the judge (default: ${MODELS.judge}, or ${MODELS.claudeJudge} with --claude-judge)`,
            },
            'tool-timeout': {
                type: 'number',
                description: 'Tool call timeout in seconds',
                default: DEFAULT_TOOL_TIMEOUT_SECONDS,
            },
            concurrency: { alias: 'c', type: 'number', description: 'Items to run in parallel', default: 8 },
            'mcp-tools-only': {
                type: 'boolean',
                description: "No effect: the agent never gets Claude Code's built-in tools",
                default: false,
            },
            subscription: {
                type: 'boolean',
                description: 'Run the agent on the local Claude Code login (subscription) instead of ANTHROPIC_API_KEY',
                default: false,
            },
            'claude-judge': {
                type: 'boolean',
                description:
                    'Run the judge on the Claude Agent SDK (local Claude Code login) instead of OpenRouter, ' +
                    'so no OPENROUTER_API_KEY is needed. --judge-model then takes an Anthropic model ID.',
                default: false,
            },
            iterations: {
                type: 'number',
                description: 'Repeat each selected item N times in one run; prints pass@k / pass^k',
                default: 1,
            },
            'pass-threshold': {
                type: 'number',
                description: 'Aggregate pass rate (passed trials / requested trials) required to exit 0',
                default: DEFAULT_PASS_THRESHOLD,
            },
            'run-id': {
                type: 'string',
                description:
                    'Identifier this run names its resources after ([a-z0-9-]); generated when omitted. ' +
                    'CI passes <github.run_id>-<github.run_attempt> so its teardown step matches the same names.',
            },
        })
        .conflicts('cases', 'dataset')
        // Reject a bad run flag up front, before any LLM spend.
        .check((parsed) => {
            validateConcurrency(parsed.concurrency);
            validateIterations(parsed.iterations);
            validatePassThreshold(parsed['pass-threshold']);
            if (parsed['run-id'] !== undefined) validateRunId(parsed['run-id']);
            // yargs reads a bare `--cases` as '', and main() would then run the default dataset instead.
            if (parsed.cases === '') throw new Error('--cases must name a directory');
            return true;
        })
        .help().argv) as CliArgs;

    // Different defaults per judge provider, so an unset --judge-model never sends an
    // OpenRouter slug to the Anthropic API or vice versa.
    const judgeModel = argv.judgeModel ?? (argv.claudeJudge ? MODELS.claudeJudge : MODELS.judge);

    // Fail before any test runs, listing every missing variable at once.
    const missing = findMissingEnvVars([
        ...LANGFUSE_ENV_VARS,
        'APIFY_TOKEN',
        ...(argv.claudeJudge ? [] : ['OPENROUTER_API_KEY']),
        ...(argv.subscription ? [] : ['ANTHROPIC_API_KEY']),
    ]);
    if (missing.length > 0) {
        console.error(`❌ Error: missing environment variable(s): ${missing.join(', ')}`);
        process.exit(1);
    }

    // The Agent SDK's Claude Code subprocess falls back to the local login only when no
    // API key is in its environment, which it inherits from this process.
    if (argv.subscription) {
        delete process.env.ANTHROPIC_API_KEY;
    }

    // The Agent SDK spawns the MCP server from the built binary; fail early with the fix.
    try {
        assertStdioBinExists();
    } catch (error) {
        console.error(`❌ Error: ${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
    }

    return { ...argv, judgeModel };
}

async function main() {
    const argv = await parseCliArgs();
    const { judgeModel } = argv;

    const langfuse = new LangfuseClient();
    // Non-empty: checked in parseCliArgs(). Sanitized at module load.
    const apifyToken = process.env.APIFY_TOKEN as string;
    // Set exactly when `casesDir` is not: a run without --dataset reads case files.
    const datasetName = argv.dataset as string;
    const casesDir = argv.dataset === undefined ? (argv.cases ?? DEFAULT_CASES_DIR) : undefined;
    // `evals/cases/pr` -> `pr`. Undefined for a dataset run.
    const tier = casesDir && path.basename(path.resolve(casesDir));
    const source = casesDir ? `"${casesDir}"` : `dataset "${datasetName}"`;

    let exitCode = 1;
    let runId: string | undefined;
    let hasAgentCases = false;
    try {
        console.log(`📇 Reading cases from ${source}...`);
        const cases = casesDir ? readCaseFiles(casesDir) : await fetchMcpAgentCases(langfuse, datasetName);

        // Shared helpers, so every entry point filters test cases by the same rule.
        let selected = cases;
        if (argv.id) selected = filterById(selected, argv.id);
        if (argv.category) selected = filterByCategory(selected, argv.category);
        if (selected.length === 0) {
            throw new Error(`No case in ${source} (${cases.length} total) matches --id/--category`);
        }
        const requestedIds = selected.map((mcpAgentCase) => mcpAgentCase.id);
        hasAgentCases = selected.some((mcpAgentCase) => mcpAgentCase.kind === 'agent');
        const { iterations } = argv;
        runId = argv.runId ?? createRunId();
        // One experiment.run() call over every requested item x iteration: see
        // expandIterations() for why the Langfuse v4 API forces this shape.
        const data = expandIterations(
            selected.map((mcpAgentCase) => mcpAgentCase.item),
            iterations,
        );

        // Only the link of a run from files needs it. Asked for now, so a failing call costs no LLM spend.
        const projectId = tier && (await langfuse.api.projects.get()).data[0].id;

        initTracing();

        // Traces each judge call as a generation nested under the item's trace.
        const llmClient = argv.claudeJudge ? new ClaudeJudgeClient() : new OpenRouterClient();

        const agentSdkVersion = resolveAgentSdkVersion();
        const branch = getGitBranch();
        const commit = getGitCommit();
        const runName = tier
            ? `${tier}-${branch}-${commit.slice(0, 7)}`
            : `${branch}-${argv.agentModel.split('/').pop()}-${Date.now()}`;
        console.log(
            `▶️  Running experiment "${runName}" over ${requestedIds.length} item(s)` +
                `${iterations > 1 ? ` x ${iterations} iteration(s)` : ''}, concurrency ${argv.concurrency} ` +
                `(agent: ${argv.agentModel}, effort ${argv.agentEffort}, via Claude Agent SDK ${agentSdkVersion}` +
                `${argv.subscription ? ', Claude Code login' : ', ANTHROPIC_API_KEY'}` +
                `${argv.serverInstructions ? '' : ', no server instructions'}` +
                ', MCP tools only' +
                `; judge: ${judgeModel} via ${argv.claudeJudge ? 'Claude Code login' : 'OpenRouter'})`,
        );

        const result = await langfuse.experiment.run({
            name: tier ? `mcp-server-evals-${tier}` : datasetName,
            runName,
            description: 'MCP agent evals for the Apify MCP server (agent + tool-call items).',
            data,
            task: createExperimentTask({
                llmClient,
                apifyToken,
                agentModel: argv.agentModel,
                agentEffort: argv.agentEffort,
                hasServerInstructions: argv.serverInstructions,
                judgeModel,
                toolTimeout: argv.toolTimeout,
                mcpToolsOnly: argv.mcpToolsOnly,
                totalTrials: requestedIds.length * iterations,
                runId,
            }),
            evaluators: EVALUATORS,
            runEvaluators: [
                // passed trials / requested trials: requestedIds.length * iterations, so a
                // dropped trial pulls the rate down instead of vanishing from it.
                async ({ itemResults }) => ({
                    name: 'pass_rate',
                    value: buildRunSummary(requestedIds, itemResults, iterations).passRate,
                }),
            ],
            maxConcurrency: argv.concurrency,
            metadata: {
                agentModel: argv.agentModel,
                agentEffort: argv.agentEffort,
                serverInstructions: argv.serverInstructions,
                judgeModel,
                judgeProvider: argv.claudeJudge ? 'claude-agent-sdk' : 'openrouter',
                toolTimeout: argv.toolTimeout,
                mcpToolsOnly: argv.mcpToolsOnly,
                agentSdkVersion,
                agentAuth: argv.subscription ? 'subscription' : 'api-key',
                iterations,
                passThreshold: argv.passThreshold,
                runId,
                ...(tier && { commit, branch, tier }),
            },
        });

        let experimentUrl = result.datasetRunUrl;
        let experimentPath: string | undefined;
        // The SDK computes the run-level scores, but stores them and returns a URL only for a dataset run.
        if (projectId) {
            for (const evaluation of result.runEvaluations) {
                langfuse.score.create({ datasetRunId: result.experimentId, ...evaluation });
            }
            experimentPath = `/project/${projectId}/experiments/results?baseline=${result.experimentId}`;
            experimentUrl = `${process.env.LANGFUSE_BASE_URL}${experimentPath}`;
        }

        // Compact on purpose: Langfuse holds the full per-item view behind the run link.
        const summary = buildRunSummary(requestedIds, result.itemResults, iterations);

        for (const { stream, text } of formatRunSummary(summary, argv.passThreshold, iterations)) {
            (stream === 'error' ? console.error : console.log)(text);
        }
        const gateBreakdown = formatGateBreakdown(
            summary,
            new Set(selected.filter((mcpAgentCase) => mcpAgentCase.gate === 'blocking').map(({ id }) => id)),
        );
        console.log(`🚦 ${gateBreakdown}`);
        console.log(`🔗 ${experimentUrl ?? `Run "${result.runName}" (view in Langfuse)`}`);
        const trialResult = `${summary.passedTrials}/${summary.requestedTrials} trials passed`;
        if (process.env.GITHUB_STEP_SUMMARY) {
            fs.appendFileSync(
                process.env.GITHUB_STEP_SUMMARY,
                `### MCP agent evals: ${runName}\n\n` +
                    `${trialResult} ` +
                    `(pass_rate ${summary.passRate.toFixed(2)}, threshold ${argv.passThreshold.toFixed(2)})\n\n` +
                    `${gateBreakdown}\n\n` +
                    `${experimentUrl ?? ''}\n`,
            );
        }
        if (process.env.GITHUB_OUTPUT) {
            // The path without the host: GitHub drops an output that contains the LANGFUSE_BASE_URL secret.
            fs.appendFileSync(
                process.env.GITHUB_OUTPUT,
                `trial_result=${trialResult}.\nlangfuse_path=${experimentPath ?? ''}\n`,
            );
        }

        exitCode = resolveExitCode(summary, argv.passThreshold);
    } catch (error) {
        console.error(`❌ Run failed: ${error instanceof Error ? error.message : String(error)}`);
        exitCode = 1;
    } finally {
        // In the finally: a run that crashed may already have created schedules or tasks under this id.
        // Not for tool-call cases alone: nothing executes, so they create nothing.
        if (runId && hasAgentCases) {
            for (const line of formatTeardownHint(runId)) console.log(line);
        }

        // Flush scores and spans before exit or the last batch is lost. Guarded
        // individually: a failed export must not skip the other flush, and an
        // unhandled rejection here would override the run's exit code.
        try {
            await langfuse.flush();
        } catch (error) {
            console.error(`⚠️ Langfuse flush failed: ${error instanceof Error ? error.message : String(error)}`);
        }
        try {
            await shutdownTracing();
        } catch (error) {
            console.error(`⚠️ Span export failed: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    process.exit(exitCode);
}

void main();
