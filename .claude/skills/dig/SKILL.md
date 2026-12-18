---
name: dig
description: >-
  Explore, analyze, plan, or spec features for the Apify MCP server. Adapts to
  what the user asks — from quick code exploration to full GitHub issue specs.
  Use when the user asks to explore code, understand behavior, plan a change,
  design a feature, or create an issue spec.
argument-hint: "<your request>"
allowed-tools: [Read, Glob, Grep, Bash, WebFetch, WebSearch, Agent]
---

# Dig

Flexible skill for exploring, planning, and speccing work on the Apify MCP server. **Do NOT edit source files** — this skill is for understanding and planning only.

## Step 0: Determine intent

`$ARGUMENTS` is the user's request. For SDK code, read the compiled types in `node_modules/` first, then the source on GitHub (see Available resources).

### Determine the intent

Infer the intent from the user's natural language. There are three modes:

| Intent | What you do | Examples |
|--------|-------------|---------|
| **Explore** | Read code, explain findings, answer questions | "how does tool naming work", "look at the widget code", "why is this broken", "what would break if we change X" |
| **Plan** | Design the approach in chat, assess impact | "plan implementing resource links", "figure out how to refactor metadata", "design the simplification" |
| **Spec** | Plan + write or update GitHub issues | "write an issue for X", "create a spec for Y", "spec out resource links" |

**Rules:**
- Default to **Explore**. When in doubt, do less — the user can always ask for more.
- Do not use plan mode: the design is settled in chat, and nothing is implemented until the user says "implement it".
- Only create or edit GitHub issues for **Spec**.

## Step 1: Explore

Read the relevant source files and explain your findings. This is the baseline for all intents.

**What to do:**
1. Read the relevant source files in this repo
2. Check similar existing features as reference
3. Only check the internal repo, MCP SDK/spec, or MCP Apps SDK/spec if the user's question touches those areas
4. If you spot a related open issue, mention it casually — but don't go searching for issues unless it's relevant

**Stop here if the intent is Explore.**

## Step 2: Plan (Plan and Spec only)

Start with the product call and the size of the work: proceed, defer or decline, and a rough
complexity. Stop there if the work is not worth doing or is already fixed. If the request is
genuinely ambiguous (e.g. it maps to two different existing knobs), surface the fork and ask.

**Investigate first:**
1. Assess internal repo impact (`apify-mcp-server-internal`)
2. Check MCP spec/SDK if the feature involves protocol behavior
3. Check MCP Apps spec/SDK if it involves widgets or interactive UIs
4. Use `mcpc @stdio tools-call` to probe current behavior if useful (requires `pnpm run build`)
5. Read the repo's convention docs — follow them, don't reinvent

**Conventions live in the repo, not here.** `AGENTS.md`, `CONTRIBUTING.md`, and `DEVELOPMENT.md`
hold the naming, validation, test-layout, and public/internal-separation rules — read them. Design
**minimally**: reuse and adjust before adding.

**Design output.** Keep it to about a page, so it gets reviewed properly:

1. **Approach** — the recommended design in a few sentences. When there are real alternatives, give each with its pros and cons, then the recommendation.
2. **Files to change** — one line per file: path and what changes. Name code by file and symbol, never by line number.
3. **Interfaces** — only the contracts that change (a tool's input or output, an exported type), named, not written out in full.
4. **Test strategy (the oracle)** — which tests prove it and what each asserts. This is how "done" is judged, so never leave it implicit.
5. **Risks & impact** — edge cases, and `apify-mcp-server-internal` impact.

Leave exact signatures and line-level detail to implementation time; the implementer verifies them against the live code.

**Stop here if the intent is Plan.** The user decides; implementation starts only on an explicit go.

## Step 3: Spec (Spec only)

Write the decided design into GitHub issues.

### Check existing issues

Search for duplicates and related issues:

```
gh issue list -R apify/apify-mcp-server --search "<keywords>" --json number,title,state
gh issue list -R apify/ai-team --search "<keywords>" --json number,title,state
gh issue list -R apify/apify-mcp-server-internal --search "<keywords>" --json number,title,state
```

If a matching issue exists, update it instead of creating a new one, so its evidence and board item stay in one place. Re-fetch the body first, keep the Problem section and any text the user wrote, and replace only the fix section (Change / Tests / Affected).

### Create issues

**One issue per implementation phase.** A phase = one PR-sized unit of work (~50-200 lines changed). Each issue should be independently implementable.

Use the repo's `feature_spec.yml` template. Only the **Problem** and **Proposed solution** fields are required. Include **Plan** and **Alternatives considered** only when they add real value. No fluff, no filler — straight to the point.

```markdown
## Problem
[Concrete evidence: error messages, user reports, issue links. Not "users are confused" — instead "3 users reported X in #channel".]

## Proposed solution
[Short. Reference existing code paths. List files inline if needed.]

## Plan
- [ ] Step 1
- [ ] Step 2

## Alternatives considered
[Only if you actually evaluated other approaches.]
```

**Style** (Explore explanations and Spec issues):
- Plain language, no fluff — see `CLAUDE.md § Communication style`
- Skip any section that would be empty or generic
- As short as the content allows
- Concrete steps > prose

**Self-review before presenting:**
- Is this the minimal design? Could scope be smaller?
- Am I reusing existing patterns or reinventing?
- Could this adjust existing code rather than add new code?
- Does it require refactoring first? If so, that's a separate issue.

Present the issue content to the user and wait for approval before `gh issue create` or `gh issue edit`. New issues get the `t-ai` label.

## Available resources

| Resource               | Path / URL                                                          | Use for                                                     |
|------------------------|---------------------------------------------------------------------|-------------------------------------------------------------|
| **Public repo**        | `.` (this repo root)                                                | Main codebase — tools, widgets, tests                       |
| **Internal repo**      | `apify/apify-mcp-server-internal` on GitHub (private; read with `gh`) | Hosted server — assess impact of changes                    |
| **MCP SDK (types)**    | `node_modules/@modelcontextprotocol/sdk`                            | Protocol types, server/client APIs (compiled only)          |
| **MCP SDK v2 (types)** | `node_modules/@modelcontextprotocol/server`                         | 2026-07-28 stateless adapter (compiled only)                |
| **MCP SDK (source)**   | `https://github.com/modelcontextprotocol/typescript-sdk`            | Examples, tests, full source                                |
| **MCP spec**           | `https://modelcontextprotocol.io/specification/2025-11-25`          | Protocol-level features                                     |
| **MCP spec (stateless)** | `https://modelcontextprotocol.io/specification/2026-07-28`        | 2026-07-28 revision                                         |
| **MCP Apps SDK (types)** | `node_modules/@modelcontextprotocol/ext-apps`                     | MCP Apps types, React hooks, server helpers (compiled only) |
| **MCP Apps SDK (source)** | `https://github.com/modelcontextprotocol/ext-apps`               | Examples, tests, spec, full source                          |
| **MCP Apps spec**      | `https://github.com/modelcontextprotocol/ext-apps/blob/main/specification/2026-01-26/apps.mdx` | MCP Apps extension specification                            |
| **Dev server**         | `pnpm run dev`, then `http://localhost:3001/` (add `?ui=true` for widgets) | Server logs, widget rendering                         |
| **mcpc stdio**         | `mcpc @stdio tools-call ...` (requires `pnpm run build`)             | Test tools — no running server needed                       |
