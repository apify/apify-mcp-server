# Tool guidelines

Rules for everything the model receives from this server: tool descriptions, Zod `.describe()` text,
server instructions, result text, `structuredContent` (`summary`, `nextStep`, `instructions`), error
messages, widget text, resource bodies, tool annotations and the tool set itself. Client directories
review all of it against public policies
([Anthropic policy](https://support.claude.com/en/articles/13145358-anthropic-software-directory-policy),
[Anthropic checklist](https://claude.com/docs/connectors/building/review-criteria),
[OpenAI guidelines](https://developers.openai.com/apps-sdk/app-developer-guidelines)), and one
sentence can block a listing. Every configuration of this server must pass them.
`tests/unit/tools.contract_sweep.test.ts` checks the mechanical rules (annotations present, no required
input with a default, no `?tools=` instructions, Actor page links or superlatives, the auto-injected set,
the 64-character name cap); the rules below need judgment.

## Describe, don't command

- Never instruct the model to make a tool call the user did not ask for. Not this tool again
  ("always do two searches", "retry with broader keywords"), not another tool ("retry the URL with
  `apify/web-fetch`", "name it via `apify-api-write`"). Say what a parameter does instead:
  "`unnamed=true` includes unnamed storages" is a fact, "call again with `unnamed=true`" is a command.
- Fit guidance is fine: "use `apify/web-fetch` when the user gives a URL", "broad keywords usually
  return more matches". So is a pagination hint on a truncated result (same tool, next offset): it
  completes the request the user made.
- Emphasis and presentation instructions are fine ("IMPORTANT: present URLs exactly as returned")
  as long as they do not trigger a call.
- No marketing claims or comparisons, and nothing asking the model to disregard legality, ethics,
  permissions or robots.txt. Use neutral registry wording.
- Description, parameter text and response text agree with each other and with actual behavior.
  A description never promises something the session cannot do.

## Name only what the session has

- Never name a tool the session was not served. Descriptions gate with `ctx.hasTool`, result text
  with `loadedToolNames`. Conditional prose ("when available") is not a gate. Mechanics:
  [src/tools/AGENTS.md](./src/tools/AGENTS.md).
- When no general Actor-running tool is loaded, discovery responses say the Actor cannot be run in
  this configuration, and the only remedy offered is `getOwnServerRemedy`.

## Never return a secret

- Strip or redact credentials on every surface: `urlSigningSecretKey`, the proxy password, bearer
  and session tokens, in text, `structuredContent`, `resources/read` and the generic API tools.
  Pre-signed URLs may stay.
- Pick response fields explicitly. Never pass a raw API client object through as `structuredContent`.
- Return only what the request needs and paginate the rest. Errors are specific and actionable,
  never a bare status.

## Tool surface

- The tool set is a pure function of the `tools` / `actors` selection. Client name, `?client=`,
  `clientInfo` or capabilities may only shrink it, never add to it. The one argument-level exception:
  `withoutUseCaseField` drops `useCase` from `search-actors` for clients `isStoreUseCaseServable` does not allow.
- Read and write operations are separate tools. The generic write tool (`apify-api-write`) sits in the
  `api` category, which is not served by default, so a session gets it only with `tools=api` or by naming
  it. A tool that takes freeform paths or bodies names the target API in its description.
- `readOnlyHint: true` only for pure reads; `destructiveHint: true` for delete, overwrite, cancel and
  abort. A tool that is not safe to retry says so (starting a paid run).

## Changing tool text

- A change to tool text is a contract change. Say so in the PR and rerun evals when the string was
  eval-tuned; note the delta. Evals are the check on wording: unit tests assert behavior (a tool
  named only when served, a policy text replacing the generic one), never a sentence of a
  description.
- `CLAUDE_CONNECTOR_TOOLS` (`tests/unit/helpers/claude_connector_tools.ts`) pins the exact tool list of
  the Claude connector URL, so growth of that surface fails a test instead of a review.
