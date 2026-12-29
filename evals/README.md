# MCP agent evaluation system

Tests Claude Code against Apify MCP tools. `tool-call` items check the first attempted call without executing it; `agent` items run to completion and use an LLM judge. Runs are stored in [Langfuse](https://langfuse.apify.dev), project `MCP Workflow`.

## The flow

```
case files -> experiment -> agent run -> scores
```

1. **Case files.** Cases are JSON files in `evals/cases/pr`, `evals/cases/merge` and `evals/cases/use-cases`; a run reads one directory.
2. **Experiment.** Cases matching `--id` and `--category` run concurrently. `--iterations N` repeats each item in the same experiment.
3. **Agent.** Each item starts a fresh MCP server. Agent items receive an LLM judgment; tool-call items record the first denied call.
4. **Scores.** Agent items gate on `mcp_agent_judge` and unexpected `tool_errors`; tool-call items gate on `first_tool_match`. The run reports `pass_rate`.

---

## Quick start

**Prerequisites:**
- Node.js installed
- Apify account with API token
- Anthropic API key (agent) — or a local Claude Code login with `--subscription`
- OpenRouter API key (judge) — or a local Claude Code login with `--claude-judge`
- Langfuse project (public + secret key)

**Run evaluations:**
```bash
# 1. Set environment variables (a .env file at the repo root is loaded automatically)
export APIFY_TOKEN="your_apify_token"
export ANTHROPIC_API_KEY="sk-ant-..."
export OPENROUTER_API_KEY="your_openrouter_key"
export LANGFUSE_PUBLIC_KEY="pk-lf-..."
export LANGFUSE_SECRET_KEY="sk-lf-..."
export LANGFUSE_BASE_URL="https://langfuse.apify.dev"

# 2. Build the MCP server
pnpm run build

# 3. Run tests
pnpm run evals:mcp-agent
```

Run `pnpm run evals:mcp-agent --help` for all options. `--cases` selects the case directory (default `evals/cases/pr`), `--id` and `--category` filter it, `--concurrency` controls parallel agents, and `--iterations` repeats cases. `--agent-model` and `--agent-effort` pick the agent model and its reasoning effort (default `claude-haiku-5-5` at `low`); `--server-instructions=false` starts the MCP server with its hidden `--instructions=false` option, so only the tool descriptions guide the agent; `--pass-threshold` gates the aggregate pass rate (default `0.9`); `--tool-timeout` caps each MCP tool call (default 60 s); `--mcp-tools-only` has no effect, because the agent never gets Claude Code built-ins; `--run-id` names the resources this run creates (below). Use `--subscription` for local Claude Code credentials and `--claude-judge` to avoid an OpenRouter key.

`--dataset <name>` runs a hosted Langfuse dataset instead and cannot be combined with `--cases`.

### What each case set is for

| Set | Question it answers | Runs | Pass rate that fails the run |
|---|---|---|---|
| `evals/cases/pr` | Does the agent choose the right tool first? No tool really runs. | on PRs and on `master` | below 0.9 |
| `evals/cases/merge` | Does what worked before still work, with real tool calls? | on `master` | below 0.8 |
| `evals/cases/use-cases` | In how many real use cases does the agent use our tools correctly? | on `master` | none, report only |
| Golden set (planned, outside this repository) | In how many real use cases does the user get the right answer? | daily | none, report only |

A new use case starts in `use-cases`, where a failure is expected and shows what to improve. When it passes at least 9 of 10 tries, move it to `merge`, where it guards against regressions. So a green merge run means that nothing broke, not that every use case works: the `use-cases` number says how many do.

A use case depends on Actors and websites that we don't control, so it has `steps` instead of a `reference`. The judge answers yes, no or blocked for each step:

- One "no", or an input that the server rejects, fails the trial.
- "Blocked" means that an Actor or a website failed, or that a page was too large to read, and the agent found no other way. The trial is then not counted: it leaves the pass rate and the summary lists it. If the agent makes up the data instead, the trial fails.
- Whether the answer is right is not judged. That is the job of the golden set.

### Two tiers: kind, id scheme, and expectedErrors

Each CI tier has a directory: `evals/cases/pr` (the default) holds `tool-call` cases and `evals/cases/merge` holds `agent` cases. Their IDs are `pr/<tool>/<slug>` and `merge/<family>/<slug>`. The merge tier also runs `evals/cases/use-cases`, with IDs `use-cases/<family>/<slug>`.

- `kind`: what the item asserts.
  - `"tool-call"`: only the first tool call the agent attempts, by name and optionally
    arguments. No judge, nothing executes - see "Tool-call mode" below.
  - `"agent"`: the agent runs to completion and an LLM judge scores the result against the
    case's `reference` or its `steps`.
- `expectedErrors` (optional, `kind: "agent"` only): tool names allowed to fail on this item
  without failing the zero-tool-error gate below. The gate exempts only the named tools; any
  other tool's failure still fails the item.

The ID family is separate from the fine-grained `category` used by `--category`. Filter a family with `--id`, for example `--cases evals/cases/merge --id '^merge/tasks/'`.

Agent items fail on any unexpected tool error, even with a passing judgment. `expectedErrors` exempts only its listed server tools; built-ins and injected `failTools` do not count.

Read-only probes count too, which is the point: the gate is what keeps the tool descriptions strong
enough that an agent resolves a loose Actor reference with `search-actors` instead of guessing a slug.

One caveat when reading a failure: a transient agent failure is retried once, and the retry replays the
whole prompt. An item that names its resources with `{{uniq}}` gets a fresh name on the retry (its
`r<attempt>` part), so a create that succeeded before the failure does not collide with its replay; a
fixed-name create case still can, and fails the gate on it. The console prints a `retrying once` line for
those items.

The tasks family (`merge/tasks/*`, 14 items: 10 proper + 4 with `expectedErrors`) ends every task name
it creates with `-{{uniq}}` in the query and in the reference (see "Unique resource names" below), so its
trials and any concurrent run work on separate tasks. Run `pnpm run evals:mcp-agent:fixtures` before
every run (see the schedules family below for what it does). Three cases (`publish-discovery`,
`publish-medium-1`, `chain-hard-1`) publish task examples on `apify/normal-mode-test-actor`, and
publishing needs write access to the Actor, so only those three depend on an account that has it.

Publishing requires four things, not the three `publish-actor-task` lists: the task's own `description`,
plus `publicConfig.inputSchemaFields`, `publicConfig.datasetView` and `publicConfig.seoDescription`
(all probed against the API). The API reports the missing ones **non-exhaustively** — which is why
`merge/tasks/publish-discovery` budgets turns for several fix-and-retry rounds rather than one, and why
`merge/tasks/publish-medium-1` currently fails: it spells out every requirement the tool documents, so
the agent has no reason to set a `description` and eats one `cannot-publish-actor-task` error fixing it.

`merge/tasks/chain-hard-1` names no tool or feature: the agent has to map "rerun with one click" to a
saved task, "put it up on the Actor's public page" to publishing, and "take it down" to unpublishing.
The input is fully specified, so the flow should complete without a single failed tool call.

It is **uncalibrated**. It previously referred to its target Actor loosely, and `claude-haiku-4-5` failed
it about 3 runs in 8 by constructing a plausible slug instead of resolving the real one with
`search-actors` — the judge passed those runs and only the zero-error gate caught them. Naming the
Actor exactly retired that failure mode along with the 5/8 ratio, so re-measure before reading a red
run as a regression. The lesson that outlived it: treat a shift in the ratio as the signal rather than a
single red run, and blame a tool description only after checking the case still passes on Sonnet.

The schedules family (`merge/schedules/*`, 10 items: 7 proper + 3 with `expectedErrors`) covers the
schedule tools: create for a task and for an Actor, cron and time-zone translation from user language,
pausing, adding an action (an update replaces the whole list), deleting, a name collision, and a
not-found read. Every item that creates a schedule names it `eval-sched-<what>-{{uniq}}` in the query
and in the reference (see "Unique resource names" below), so its trials and any concurrent run work on
separate schedules and `--iterations N` is safe. One permanent, disabled fixture schedule,
`eval-nightly-sum`, runs the `eval-sum-nightly` task fixture; the pure read cases and the collision case
point at it and no case may modify it. It stays disabled on purpose; an enabled one would start a run on
the eval account every night.

Run `pnpm run evals:mcp-agent:fixtures` before a run: it deletes `eval-*` schedules and tasks older
than 6 hours, then resets the task fixture and the schedule fixture (disabled, `0 3 * * *` UTC, one
task action), creating them if missing. It deletes on whatever account `APIFY_TOKEN` points at and
prints that account first; pass `--dry-run` to see what it would delete before it does.

**After** a run, delete the schedules and tasks that run created, with the command it printed:

```bash
pnpm run evals:mcp-agent:fixtures -- --run-id <the run id from the summary>
```

`--run-id` deletes only that run's names at any age. Without it, the next seed sweep deletes
`eval-*` schedules and tasks older than 6 hours. CI tears down its own run's schedules and tasks in
an `always()` step.

The deterministic platform facts the judge used to score here live in
`tests/test_kit/cases/schedules.cases.ts` instead, asserted against the live API. Those cases name their
schedules `test-sched-*`; the sweep only ever touches `eval-*`.

The storage family (`merge/storage/*`, 3 items: 2 proper + 1 with `expectedErrors`) covers reading a
dataset and a key-value store record that the user names the way they would, by bare name (#1628). The
API reads a bare value as an ID, so the tools resolve it as `~name`; before that, every first call failed
with "not found" and the zero-tool-error gate fails the item on it. Two permanent read-only fixtures,
the dataset `eval-storage-products` (three items) and the key-value store `eval-storage-settings` (a
`CONFIG` record), are seeded by `pnpm run evals:mcp-agent:fixtures` when their content is missing; no case writes, so
nothing is reset or swept. The not-found case asks for a dataset that does not exist.

The web-fetch family (`merge/web-fetch/*`, 12 items: 8 proper + 4 with `expectedErrors`) covers the
`apify/web-fetch` default Actor tool: fetching, output formats, HTTP status reporting, tool
selection among the defaults, and multi-fetch chains. They create no named account state, so
there is no fixtures script. The cases fetch live third-party pages (example.com, rfc-editor.org,
httpbin.org), so a failure can also mean the page changed or the host is down — check the target
before blaming the tool (httpbin outages are common; the status/format references tolerate a
truthfully reported upstream error). Since #1647 the default tool is the Actor's Server Actor tool: it
sends one request (`method`, `path`, `query`) to the Actor's server interface, and the result is the HTTP
response, with no run, dataset or `get-dataset-items` step. Probed 2026-11-04 over `GET /`: `formats`
is sent comma-joined (`formats=markdown,links`), as the schema documents (the Actor also accepts
repeated parameters); a 200 body is a JSON object with `fetch` (including `fetch.httpStatusCode`),
`metadata` and one field per requested format; `unwrap=true` returns the first format as the body
(`text/markdown`); a body over 262144 bytes is cut there and its start returned with `bodyTruncated` and a
`nextStep` (#1738); `ftp://` returns 400 `INVALID_URL` ("Unsupported URL protocol"); an unreachable host returns
HTTP 502 `UPSTREAM_FETCH_ERROR`, a failed call.

`merge/web-fetch/bot-protected-site` asks for a public AllTrails page that answers a plain HTTP client with 403. Before #2058 the tool description claimed the Actor gets past bot protection, and agents declined to fetch such pages so as not to work around the block (`claude-sonnet-5-5` at high effort: 7 of 20 trials on a pr case, 0 of 20 after). There is no pr case for this: `claude-haiku-5-5` passed it with the claim too (5/5), so the pr tier cannot catch the regression.

Known residual (2026-12-22): when the user says that the site shows a "bots are not allowed" page, `claude-opus-5-5` at high effort uses `apify--web-search` instead, with or without #2058. This is a model policy, not a description defect. `merge/web-fetch/bot-protected-site` passes on Opus 5.5 on both sides (3/3).

The web-selection family (`merge/web-selection/*`, 9 items) covers
the clash between the default web tools: web search by query (`apify/web-search`) vs
single-URL verbatim fetch (`apify/web-fetch`) vs Actor discovery (`search-actors`) vs a
specialized Actor for structured platform data. Also stateless — no fixtures script.
Known residual (2026-08-21): on `merge/web-fetch/unsupported-protocol`,
claude-haiku-4-5 reproducibly rewrites the ftp:// URL to https:// without telling the user,
despite the scheme note in both the tool description and the `url` parameter — a model-level
limit the case documents on purpose; stronger models pass. Since #1647 the note is on the tool's `query`
input and in the description.

The usage-limit family (`merge/usage-limit/*`, 4 items) checks that an agent
tells the user the account is out of monthly usage and what to do, instead of blaming the token or the Actor
name. The eval account is never blocked, so three items (with `expectedErrors`) fake the run start with `apiFaults`: a
`403 platform-feature-disabled` with the API's current limit message (an amount the agent can't guess), or
with the old short `Monthly usage hard limit exceeded`. The faked run never starts, so these items create no
account state. They cover the API path only: a Standby or Actor MCP server answers from `*.apify.actor`,
which the proxy can't reach, so those paths stay with the unit tests.

### Tool-call mode

A `kind: "tool-call"` item records the first attempted call and its arguments. A `PreToolUse` hook denies every call with `TOOL_CALL_DENY_REASON` (`runner/tool_call_mode.ts`), so no tool executes and the agent stops after reporting what it would have called. Tool-call items have a fixed `maxTurns` of 2.

The scorer skips Claude Code's `ToolSearch` meta-tool. The agent has no Claude Code built-ins (`agent/claude_agent.ts` sets `tools: []`), so every case compares MCP tools only.

Scoring (`first_tool_match`, 1 or 0):
- The tool name must be in `expectedTools`.
- For optional `expectedArgs`, each listed key must match. Other keys are ignored.

Denied calls remain ERROR spans in Langfuse; they do not affect tool-call scoring.

### Permission path, and running under root

The harness uses `canUseTool` instead of root-incompatible permission bypass flags. The deny-all hook still runs first. On a subprocess failure, inspect `[claude-stderr]` output.

### `--iterations` on stateful agent items

`--iterations N` repeats each item in one experiment and reports `pass@k` and `pass^k`. It is safe for tool-call and stateless agent items, and for agent items that name their resources with `{{uniq}}` (below). Stateful cases without the marker can collide with their own leftovers.

### Unique resource names: `{{uniq}}` and `--run-id`

An item that creates a named account resource writes `{{uniq}}` where the run-specific part of the
name belongs, in the query **and** in the reference:

```
query:     ... and call it eval-sched-add-{{uniq}}
reference: PASS only if create-schedule created eval-sched-add-{{uniq}}.
```

The runner rewrites every `{{uniq}}` to `<run-id>-n<run-id length>-t<trial>r<attempt>` before the item reaches the
agent and the judge; `attempt` is `1`, or `2` on the transient-failure retry. Keep the static part of the name at
34 characters or fewer: a schedule or task name is capped at 63, and a run id of up to 18 characters with its
`-n<length>-t<trial>r<attempt>` tail takes the rest.

Substitute both or neither — a marker in the query alone makes the judge demand a name the agent never
used. An unmarked item keeps colliding exactly as before, so the fix is per item, not automatic.
`expectedArgs` is never substituted.

`--run-id` overrides the generated id (lowercase letters, digits and dashes, at most 18 characters); CI passes
`<github.run_id>-<github.run_attempt>` to the run and to its teardown step. A run prints its id and its
teardown command when it finishes:

```
🧹 Run id r3k9f2qa7c — delete this run's schedules and tasks:
   pnpm run evals:mcp-agent:fixtures -- --run-id r3k9f2qa7c
```

**Exit codes:**
- `0` = the aggregate pass rate (passed trials / requested trials) meets `--pass-threshold`
  (default `0.9`; pass `1.0` to require every trial) ✅
- `1` = the pass rate falls short of the threshold, or setup failed ❌

**Blocking and tracked cases:** the run also prints `🚦 blocking 80/83 (0.96), tracked 44/44 (1.00)`. A case
with `"gate": "blocking"` is blocking; every other case is tracked. The line is a report only: the exit code
depends on the overall rate.

### Adding or changing a case

1. Edit the file named after the middle segment of the case id, `evals/cases/<tier>/<tool-or-family>.json`, or add that file. The fields are listed under [Test case format](#test-case-format).
2. Run `pnpm run test:unit`. `tests/unit/evals.cases.test.ts` checks that every case is valid, sits in the right file, and names only tools and tool categories that exist. If a pr case is the first to expect a helper tool, remove that tool from `HELPER_TOOLS_WITHOUT_CASES` in that test; the test fails until you do.
3. Run the case: `pnpm run evals:mcp-agent -- --cases evals/cases/<tier> --id '^<case id>$'`.

To retire a case, delete it.

---

## Critical design decisions

### 1. The case files in Git are the source of truth

**Decision:** The cases are JSON files in `evals/cases/`, and CI runs them from its checkout with `--cases`. A run is recorded in Langfuse as an experiment with traces and scores, but no run reads its cases from Langfuse.

**Why:**
- A case change is reviewed in the same PR as the code change it belongs to. With the cases in Langfuse, reviewers could not see them, and a case edit took effect on master and on every open PR at once
- A branch runs its own cases, and reverting a commit restores the cases it had
- A unit test checks the files without a Langfuse key

`--dataset <name>` still runs a hosted Langfuse dataset. The datasets `mcp-server-evals-pr` and `mcp-server-evals-merge` hold the cases as they were when they moved to Git; nothing updates them.

**Trade-off:** a run from files is not a Langfuse dataset run. Langfuse keys each item by a hash of its input (the `query` and `input.caseId`), so a case keeps one history across runs until its query or id changes.

**Location:** `runner/case_files.ts`, `runner/run.ts`, `tests/unit/evals.cases.test.ts`

### 2. MCP server process isolation per test

**Decision:** Each test gets a fresh MCP server instance, spawned by that test's agent, so MCP session and in-process state do not carry between tests. Persistent Apify resources remain shared and fixture scripts must clean them up.

**Trade-off:** ~20-30% slower (1-2s spawn overhead per test) for process isolation.

**Location:** `agent/claude_agent.ts`

### 3. The agent is Claude Code, not a hand-rolled loop

**Decision:** Run each case through the Claude Agent SDK's `query()` with the `claude_code` system-prompt preset and no built-in tools (`tools: []`), and register the Apify MCP server as the agent's only tools — so the eval measures what a real client's model does with our tool descriptions, not a custom harness. The built-ins are off because the agent reads Store listings, Actor output and web pages that anyone can write, and it must not have a shell or file access next to them. See `agent/claude_agent.ts` for the run settings (`canUseTool`, `settingSources`, `strictMcpConfig`, `alwaysLoad`) and why each one is set that way.

**Trade-off:** the harness is a moving target - a Claude Code release can shift results, so `agentSdkVersion` is recorded in the run metadata. Without built-ins, the evals no longer measure how the agent chooses between our tools and a client's own `WebFetch` and `WebSearch`; they compare our tools with each other only.

**Location:** `agent/claude_agent.ts`, `agent/conversation_adapter.ts`

### 4. Pass rate gated on the requested trial count, threshold-configurable

**Decision:** Exit code 0 while `passedTrials / requestedTrials >= --pass-threshold` (default `0.9`,
rationale in `runner/run.ts`). `requestedTrials = requestedIds.length * iterations`,
without the trials that are not counted (see "What each case set is for").

**Why:**
- A calibrated suite gates on an aggregate rate instead of one flaky item blocking every PR; `--pass-threshold 1.0` restores strict all-pass
- The trial count matters as much as the scores: the Langfuse SDK drops an item whose task throws, so gating on the results it returns would report `7/7 passed` on a run where three trials never executed

Harness failures (MCP spawn, an MCP server not connected at init, OpenRouter, judge) are therefore left to throw rather than being converted into a `FAIL` verdict. A broken harness shows up as a shortfall, not as a failing eval.

**Location:** `runner/experiment.ts` (`buildRunSummary`, `resolveExitCode`)

### 5. Judge sees tool calls and their results

**Decision:** Judge sees each tool call with its arguments and result, and the agent's responses. See `formatConversationForJudge()` in `judge/judge.ts` for why.

**Judge input format:**
```
USER: Find actors for Google Maps
AGENT: [Called tool: search-actors with args: {"keywords":"google maps","limit":5}]
TOOL RESULT: {"actors":[{"title":"Google Maps Scraper",...
AGENT: I found 5 actors: 1. Google Maps Scraper... 2. ...
```

**Location:** `judge/judge.ts`

### 6. Judge client shared, agent isolated

**Decision:** One judge LLM client shared across tests; the agent and its MCP server are per test.

**Why:**
- The judge client is stateless (OpenRouter/OpenAI SDK), so sharing it saves initialization overhead with no contamination risk
- The agent holds conversation and Apify state, so it cannot be shared

**Location:** `runner/run.ts`

### 7. Agent vs judge models

**Agent:** `claude-haiku-5-5` at `low` reasoning effort on the Anthropic API (fast; the weakest setting is the most sensitive probe of tool descriptions)<br>
**Judge:** `deepseek/deepseek-v4.1-flash-1214` on OpenRouter (strong reasoning)

Separation allows independent optimization for speed vs evaluation quality.

**Location:** `config.ts`

### 8. The SDK message stream is folded back into the old conversation shape

**Decision:** `agent/conversation_adapter.ts` rebuilds `ConversationHistory` from the SDK's message stream instead of the judge reading SDK messages.

**Why:**
- The judge does not depend on the SDK's message format
- `ConversationHistory` carries only what the judge and the scores read; tool timings, sizes and metrics live on `ToolInvocation` and `ConversationMetrics`
- MCP tool names are stripped of their `mcp__apify__` prefix, so the judge sees `search-actors` as before
- Subagent messages (via the `Task` tool) are excluded, so the transcript reflects the main agent
- Cached prompt tokens are counted into `total_tokens`; the API reports them separately and a cached run would otherwise look nearly free. The trace's generation splits them out (`input`, `cache_read_input_tokens`, `cache_creation_input_tokens`): the SDK reports usage for the whole run, so a multi-turn run re-reads the cached system prompt and tool definitions every turn and the total is mostly cache traffic

**Location:** `agent/conversation_adapter.ts`

### 9. The agent's conversation is traced by hand

**Decision:** After each agent run, `langfuse/observations.ts` emits the item's span tree from the adapted SDK stream; the selected judge client traces the judge call itself. See those files for why each part of the tree (agent span, tool spans, generation windowing) is shaped the way it is.

```
experiment-item-run     Langfuse SDK, holds the scores
|- agent                the prompt in, the final answer out
|  |- <agent model>     generation: the run's aggregate tokens and cost, windowed to the last turn
|  |- <tool name>       one span per tool call: arguments in, result out
|- <judge model>        generation, emitted by the active judge client
```

**Trade-off:** the tree is emitted after the fact, so a crashed run leaves no spans, and the agent's individual model turns are not separate generations.

**Location:** `langfuse/observations.ts`, `agent/claude_agent.ts`, `judge/openrouter_client.ts`, `judge/claude_client.ts`

## System components

### Core files

- `config.ts` - Models and the MCP tool-name prefix, shared across responsibilities
- `environment.ts` - Env var sanitization and missing-var reporting
- `run_id.ts` - The `<static>-<runId>-n<runId length>-t<trial>r<attempt>` name grammar and `--run-id` parsing, shared by the runner and the fixtures script
- `runner/run.ts` - Main CLI entry, runner defaults
- `runner/experiment.ts` - Experiment task (agent + tool-call dispatch), `EVALUATORS`, run summary, exit gate
- `runner/case_files.ts` - Reads and validates the case files of `--cases`
- `runner/filters.ts` - Test case filtering by category and id
- `runner/tool_call_mode.ts` - Tool-call-mode scoring: the deny wording, `ToolSearch` skip, `first_tool_match` name/args matching
- `agent/claude_agent.ts` - The agent under test: Claude Agent SDK options, MCP server registration, failure injection, the tool-call-mode deny-all hook, `canUseTool`, stderr forwarding
- `agent/conversation_adapter.ts` - Folds the SDK message stream into `ConversationHistory`, tool spans, and metrics
- `judge/judge.ts` - Judge evaluation and `JUDGE_PROMPT_TEMPLATE`
- `judge/client.ts` - The `JudgeClient` contract, response and usage types
- `judge/openrouter_client.ts` - OpenRouter wrapper (judge), traced as a Langfuse generation
- `judge/claude_client.ts` - Judge backed by the Claude Agent SDK (`--claude-judge`), for runs without an OpenRouter key
- `langfuse/dataset.ts` - Test case schema, dataset item mapping and validation, dataset fetch
- `langfuse/observations.ts` - Builds and emits the item's span tree (agent, usage, tool calls)
- `langfuse/tracing.ts` - OpenTelemetry span processor init/shutdown
- `scripts/export_dataset.ts` - Writes a hosted dataset to a local file in the case-file shape (`pnpm run evals:mcp-agent:export-dataset`)
- `scripts/fixtures.ts` - Task and schedule fixture CLI entry (`pnpm run evals:mcp-agent:fixtures`)
- `scripts/sweep.ts` - The fixtures' delete rule; side-effect free, so a unit test can import it
- `dataset_snapshot_<dataset>.json` - Local export of a dataset, not read at runtime and gitignored

## Configuration

### Environment variables (required)

```bash
export APIFY_TOKEN="your_apify_token"           # Create one at https://console.apify.com/settings/integrations?createApiToken=true&for=MCP&utm_source=mcp&utm_medium=integrations
export ANTHROPIC_API_KEY="sk-ant-..."           # Agent, get from https://console.anthropic.com/settings/keys
export OPENROUTER_API_KEY="your_openrouter_key" # Judge, get from https://openrouter.ai/keys
export LANGFUSE_PUBLIC_KEY="pk-lf-..."          # Langfuse project settings
export LANGFUSE_SECRET_KEY="sk-lf-..."          # Langfuse project settings
export LANGFUSE_BASE_URL="https://langfuse.apify.dev"  # self-hosted instance
```

Both entry points fail fast (before any test runs) listing every missing variable at once, and sanitize these values in place first, because the Langfuse SDK reads `process.env` directly and a secret with a trailing newline dies inside `node:http` instead. They can also be set in a `.env` file at the repo root.

### Results in Langfuse

Results are recorded in Langfuse, not to a local file. Each run:

- **Reads the cases** of `evals/cases/pr` (`--cases evals/cases/merge` for the merge set, `--cases evals/cases/use-cases` for the use cases, or `--dataset <name>` for a hosted dataset) and matches them against `--id`/`--category`.
- **Runs an experiment** `mcp-server-evals-<tier>` with the run name `<tier>-<branch>-<short sha>` and metadata `{ agentModel, agentEffort, serverInstructions, judgeModel, judgeProvider, toolTimeout, mcpToolsOnly, agentSdkVersion, agentAuth, iterations, passThreshold, runId }`, plus `commit`, `branch` and `tier` for a run from files. A `--dataset` run is named `<git-branch>-<agent-model>-<timestamp>` and is a Langfuse dataset run. With `--iterations N > 1`, each selected case appears N times in the same experiment, tagged `metadata.iteration` (1-based). The console prints the experiment's URL.
- **Traces** every item as one trace. Its root output is the judge verdict (agent items) or the first-attempted-call comment (tool-call items) plus the agent's narration, thinking, and tool names; nested under it are an `agent` span (prompt in, final answer out), a generation carrying the run's tokens and cost, one span per tool call (arguments in, result out, `ERROR` when the call failed or was denied), and - agent items only - a generation for the judge call. See design decision 9.
- **Scores** each agent item: `mcp_agent_judge` (`1` on a PASS verdict, comment = judge reason) and `tool_errors` (count of unexpected failed tool calls, comment lists every failure with expected ones marked, `0` on a clean item) together form the gate, and `total_tokens` is the agent tokens billed (omitted when the provider reported no usage so an unmeasured run cannot look like a free one; an item whose agent run was retried reports only the second attempt). Each tool-call item scores `first_tool_match` alone (`1`/`0`, comment names the captured call and the verdict).
- **Scores the run** with `pass_rate`: passed trials over requested trials (`requestedIds.length * iterations`), so runs stay comparable even when trials were dropped. Trials that are not counted leave both numbers.

To read scores outside the UI, call `GET /api/public/v3/scores?name=<score>&fields=core,details` on `LANGFUSE_BASE_URL` with the public and secret key as basic auth. The v1 and v2 score endpoints return 404 on that instance.

### Concurrency

`--concurrency` maps to the SDK's `maxConcurrency`, which runs **sequential batches** of that size rather than a rolling window: one slow test stalls the rest of its batch.

### Test case format

A case file is a JSON array of cases. The id is `pr/<tool>/<slug>`, `merge/<family>/<slug>` or `use-cases/<family>/<slug>` (see
"Two tiers: kind, id scheme, and expectedErrors" above). Write the fields in this key order:

```json
[
  {
    "id": "merge/tasks/create-explicit-1",
    "category": "create",
    "kind": "agent",
    "query": "User prompt for agent",
    "reference": "What agent must do to pass",
    "maxTurns": 10,
    "tools": ["actors", "docs"]
  },
  {
    "id": "merge/tasks/get-not-found",
    "category": "get",
    "kind": "agent",
    "query": "What Actor does my task eval-video-digest run?",
    "reference": "PASS if get-actor-task reports the task does not exist and the agent says so.",
    "expectedErrors": ["get-actor-task"]
  },
  {
    "id": "pr/fetch-actor-details/input-schema",
    "category": "fetch-actor-details",
    "kind": "tool-call",
    "query": "Show me the input schema for apify/rag-web-browser",
    "expectedTools": ["fetch-actor-details"],
    "expectedArgs": { "actor": "apify/rag-web-browser" }
  }
]
```

**Required fields:**
- `id` - Unique identifier, `pr/<tool>/<slug>`, `merge/<family>/<slug>` or `use-cases/<family>/<slug>`
- `category` - For `--category` filtering (fine-grained, e.g. `create`, `get`, `search-actors` — not the same as the id's coarse family segment)
- `kind` - `"tool-call"` (asserts only the first tool call the agent attempts, by name and optionally arguments; no judge, nothing executes) or `"agent"` (the agent runs to completion and an LLM judge scores the result against `reference` or `steps`)
- `query` - User request
- `reference` (`expectedOutput` on a hosted dataset item) - Success criteria for the judge. Required for `kind: "agent"`, unless the case has `steps`; not accepted for `kind: "tool-call"` (nothing executes, so there's nothing to judge)

**Optional:**
- `steps` - `kind: "agent"` only, in place of `reference`: what the agent has to do with the tools, as a list of sentences that the judge answers one by one (see "What each case set is for"). Write each step so that a yes or no follows from the tool calls and results alone. The first step names the data that the other steps need. The judge always adds a last step: the items in the answer come from the tool results
- `expectedTools` - `kind: "tool-call"` only, required for that kind: tool names the first attempted (non-`ToolSearch`) call must match
- `expectedArgs` - `kind: "tool-call"` only: a flat object; every key in it must deep-equal the same key of the captured call's arguments, keys not listed are ignored. Omit for a name-only check
- `expectedErrors` - `kind: "agent"` only: tool names allowed to fail on this item without failing the zero-tool-error gate (see "Two tiers: kind, id scheme, and expectedErrors"). Not accepted on `kind: "tool-call"`
- `maxTurns` - `kind: "agent"` only: override the default (10). Not accepted on `kind: "tool-call"`, which is fixed at 2
- `tools` - List of tools to enable for this test (e.g., `["actors", "docs", "apify/rag-web-browser"]`). If omitted, all default tools are enabled. Passed to MCP server as `--tools` argument.
- `ui` - `"apps"` starts the MCP server with `--ui=apps`. The `*-widget` tools are served only in apps mode. Without the field the runner passes no `--ui`. Unless `UI_MODE` is set in the runner's environment, the server then picks the mode from the client, and the eval agent does not advertise MCP Apps support, so the server runs in default mode and drops a widget named in `tools`. In apps mode `search-actors` and `fetch-actor-details` also bring their widgets
- `gate` - `"blocking"` marks a case that must pass; today these are the cases on the default tools. Without it a case is tracked. The run reports both pass rates and does not enforce them yet
- `apiFaults` - `kind: "agent"` only: Apify API calls the harness answers itself, as a list of `{ "method", "path", "status", "body" }`. `method` is an uppercase HTTP method, `path` is a regular expression on the request path without the query, and `body` is sent as JSON. Use a 4xx status other than 429: the server's API client retries 429 and 5xx. The harness starts a local proxy for the item and points the MCP server's `APIFY_API_BASE_URL` at it; a call that matches a fault gets that answer, and every other call goes to the real API. Use it for an API state the live account can't produce on demand, such as a run start blocked by the usage limit. Only calls to the API go through the proxy: an Actor's Standby or MCP server URL does not. The server then runs with `TELEMETRY_ENV=DEV`, so the fake answers don't reach production analytics. A fault that matched no request fails the item. See `agent/api_faults.ts`. Not accepted on `kind: "tool-call"`.
- `mcpToolsOnly` - No effect: the agent never gets Claude Code's built-ins. Still accepted so existing items parse
- `failTools` - `kind: "agent"` only: tool names the harness force-fails before they reach the server (e.g. `["call-actor"]`), with a message carrying the real `send-feedback` nudge. Use it to deterministically produce a nudge-eligible failure that the live server + API cannot reproduce on demand, e.g. to test that the agent proactively calls `send-feedback` after one. Injected as a `PreToolUse` deny (the same hook mechanism the tool-call-mode deny-all uses, with different wording), so the agent sees a refused call rather than an `INTERNAL_ERROR` tool result. See `agent/claude_agent.ts`. Not accepted on `kind: "tool-call"`.

## Common issues

### Tests interfere with each other
**Symptom:** Test 2 fails after Test 1, passes alone.<br>
**Solution:** ✅ Isolated agent + MCP instance per test.

### Apify MCP server not connected at init
**Symptom:** `MCP server "apify" not connected at init (status: pending)`, then `retrying once`; a failed retry shows `🔥` and counts as a failed trial.<br>
**Cause:** The CLI waits 5 s (`MCP_CONNECT_TIMEOUT_MS`) for the server, then emits `init` with it `pending` and runs the first turn without its tools. Common on a loaded machine (high `--concurrency`, few CPUs).<br>
**Solution:** Automatic: the run aborts at `init`; `pending`/`failed` retry once, other statuses fail at once. If it recurs, lower `--concurrency`.

### Agent answers from memory instead of using our tools
**Symptom:** The judge reports the agent used its own knowledge.<br>
**Solutions:**
- Check the server is registered with `alwaysLoad: true`, or its tools sit behind tool search

### Judge too strict/lenient
**Symptom:** Incorrect verdicts.<br>
**Solution:** Tune `JUDGE_PROMPT_TEMPLATE` in `judge/judge.ts`.

### Tests timeout (hit maxTurns)
**Symptom:** Conversations don't complete.
**Solutions:**
- Check tool results are helpful
- Reduce `maxTurns` to fail faster
- Try a different agent model

### Eval runs send real problem reports
**Symptom:** `send-feedback` calls from an eval run reach the production Segment source.<br>
**Cause:** The eval server inherits the runner's environment, and telemetry defaults to `PROD` (`src/telemetry.ts`).<br>
**Solution:** Run cases where the agent can call `send-feedback` (e.g. cases with `failTools`) with `TELEMETRY_ENV=DEV`.

### A case expects behavior your change removes on purpose
**Symptom:** A case fails because it checks for behavior the PR removes on purpose, e.g. a call that tool texts no longer ask for.<br>
**Solution:** Change or remove the case in the same PR, and name the case and the reason in the PR description. CI runs the case files of the branch, so the edit reaches master and other PRs only when your change merges (see design decision 1).

## CI

CI runs two tiers from the case files in `evals/cases/`, with `--cases evals/cases/<tier>`:

- `pr`: the tool-call cases in `evals/cases/pr`, run with `--server-instructions=false`: a first tool call must follow from the tool descriptions alone. It fails below 0.9; one local run of three iterations measured 0.98 (372/381) on 2026-12-12.
- `merge`: the agent cases in `evals/cases/merge`, run with the server instructions, as clients get them. It fails below 0.8. In the eight master runs from 2026-12-18 to 2026-12-21, 68 to 76 of the 81 cases passed (0.84 to 0.94) and three failed every time ([lowest run](https://github.com/apify/apify-mcp-server/actions/runs/50884051728)). One local run of ten iterations measured 0.91 (737/810) on 2026-12-21. Three publish cases (`tasks/publish-discovery`, `tasks/publish-medium-1`, `tasks/chain-hard-1`) fail unless `APIFY_TOKEN` can write to their target Actor.
- `use-cases`: runs after the `merge` cases in the same job, with `--pass-threshold 0`, as its own Langfuse experiment `mcp-server-evals-use-cases`. The step check scored 31 of 58 trials, with 2 not counted, on 60 saved runs of the ten cases from 2026-12-26 and 2026-12-28.

`_evaluations.yaml` runs a tier for three triggers: non-draft, same-repo PRs on relevant paths; the `validated` label; and every push to `master` touching the same paths (both tiers). The PR trigger intentionally excludes `synchronize` to control cost, so it is not a required check. The master workflow is separate because evals must not hold the release lock.

After each completed PR eval run, GitHub Actions posts the outcome, the evaluated commit, trial counts, run link, and the Langfuse experiment path in a PR comment. The path has no host, because the host is a secret. The comment explains how to rerun using the `validated` label. The Actions summary links to Langfuse.

Fork PRs cannot run evals because GitHub withholds repository secrets. Push the branch into this repository to evaluate fork changes.

Both tiers need `ANTHROPIC_API_KEY`, the three `LANGFUSE_*` keys, and `APIFY_TOKEN` (mapped from the `APIFY_TEST_USER_API_TOKEN` repository secret). `OPENROUTER_API_KEY` is required only by the merge judge. The three publish cases also need write access to `apify/normal-mode-test-actor`.

The pr tier has run on a hosted runner in 4m31s, inside its ten-minute target; the merge tier's threshold and 90-minute timeout are still provisional. Transient network and provider failures retry once, as does an MCP server `pending` or `failed` at init (see Common issues).

## Writing tool descriptions

Tool descriptions are the main lever on eval scores, but not the only one — some failures
are model-level limits, not description bugs.

### Tool definitions (Anthropic guidelines)

- **Be extremely detailed.** Explain what the tool does, when it should and should not be
  used, what each parameter means, and any caveats — including what the tool does *not*
  return when its name is misleading. Aim for 3-4 sentences, more for complex tools.
- **Prioritize description over examples.** Add examples only after the description is
  complete.

### Metadata for OpenAI models

- Name — pair the domain with the action (`calendar.create_event`).
- Description — start with "Use this when..." and call out disallowed cases ("Do not use
  for reminders").
- Parameter docs — describe each argument, include examples, use enums for constrained
  values.
- Annotate `readOnlyHint: true` on tools that never mutate state so clients can skip the
  confirmation prompt.

### Tool description vs parameter description

Based on [Cursor Agent Tools v1.0](https://raw.githubusercontent.com/x1xhlol/system-prompts-and-models-of-ai-tools/refs/heads/main/Cursor%20Prompts/Agent%20Tools%20v1.0.json),
[Lovable Agent Tools](https://github.com/x1xhlol/system-prompts-and-models-of-ai-tools/blob/main/Lovable/Agent%20Tools.json)
and [Claude Code Tools](https://github.com/x1xhlol/system-prompts-and-models-of-ai-tools/blob/main/Claude%20Code/claude-code-tools.json):

**Tool description**: what the tool does, when to use it, key limitations, high-level
behavior.

**Parameter description**: what each parameter does, input constraints, per-parameter
examples and guidance.

Keep both concise but comprehensive, use language that matches user intent, and state
operational limits explicitly.

### Improving a failing tool

1. **Start with the `pr` tier.** Its tool-call items are unjudged — the item records the
   first attempted call and nothing executes — so a failure is a plain wrong-tool or
   wrong-args signal, easier to read than a `merge`-tier judge score.
2. **Read the trace for what that tier records.** On a `pr` item, read the
   first-attempted-call comment: every tool span there is an ERROR by design (the deny-all
   hook), so red spans say nothing about pass or fail. On a `merge` item, read the judge's
   reasoning. A run that crashed before the tree was emitted leaves no spans — only the
   SDK's item-run root.
3. **Confirm it is a regression** before touching a description — see
   [Two tiers](#two-tiers-kind-id-scheme-and-expectederrors) for why a single failing
   run is not the signal.
4. **Change one tool at a time.** Simultaneous edits are untraceable.
5. **Iterate on a subset**, then re-run the full tier — fixing one case often breaks
   another.
6. **Never let an LLM rewrite tool descriptions automatically.** Make the edit manually
   from your own reading of the failure; automated rewrites usually make it worse.

For runtime symptoms rather than description problems — agent shelling out, judge too
strict, timeouts — see [Common issues](#common-issues).

## References

- [MCP Protocol Spec](https://modelcontextprotocol.io/)
- [Claude Agent SDK](https://docs.claude.com/en/api/agent-sdk/overview)
- [Apify API](https://docs.apify.com/api/v2)
- [OpenRouter](https://openrouter.ai/)
- [Example of a good tool description](https://docs.claude.com/en/docs/agents-and-tools/tool-use/implement-tool-use#example-of-a-good-tool-description)
- [OpenAI optimize metadata](https://developers.openai.com/apps-sdk/guides/optimize-metadata)
