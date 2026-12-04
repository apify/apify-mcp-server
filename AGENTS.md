# Apify MCP server

TypeScript, ES modules. Entry points: `src/stdio.ts` (stdio) and `src/dev_server.ts` (HTTP). Directory notes: [src/mcp/](./src/mcp/AGENTS.md) (protocol adapters) and [src/web/](./src/web/AGENTS.md) (widgets).

Work from an issue that is assigned or explicitly agreed; if nobody asked for the change, open an issue instead of a PR (docs fixes excepted). Disclose AI use in the PR. Write for a reader who was not there: name the function and say what it does today before what changes.

## Scope discipline

- Implement only what was requested. No speculative features.
- One thing per change: a bug fix fixes only the bug. Mention unrelated problems instead of fixing them. Land a needed refactor as its own PR first.
- A bug fix starts with a failing test that reproduces the bug.
- Prefer adjusting existing code and reusing helpers over adding branches.

## Verification

After every change run `pnpm run type-check`, `pnpm run lint`, `pnpm run test:unit`, `pnpm run format` and `pnpm run check:agents`, and fix every error before moving on. Type-check with `type-check`, not `build`. Don't run integration or conformance tests: they need `APIFY_TOKEN` and are for humans.

## Public package, private consumer

The private `apify-mcp-server-internal` repo builds the hosted server on this package.

- This repo holds the MCP logic with generic types; hosted-only behavior (auth, rate limits, Redis, MongoDB, IAM) lives there.
- Expose a method on `ActorsMcpServer` rather than exporting internals, and ask whether a feature can land in one repo.
- MCP and package-logic tests live here. Never delete one assuming the internal repo covers it.
- Flag PRs that change what the hosted server consumes: `internals.js` exports, `_meta`, `structuredContent`, `clientInfo`-based logic, `?ui=` parsing, notification timing. Coordinate breaking changes.

## Tool text

Descriptions, `.describe()` text, server instructions, result text and errors never instruct a call the user did not ask for, never name a tool the session was not served, and never return a secret. The contract tests in `tests/unit/tools.contract_sweep.test.ts` and `tests/unit/tools.mode_contract.test.ts` hold the checkable rules. Naming and style conventions: [CONTRIBUTING.md](./CONTRIBUTING.md).

## Keep docs current

When your diff changes a fact that a doc in your directory or its parents states, update that doc in the same PR. `pnpm run check:agents` checks the links, paths and identifiers docs name.
