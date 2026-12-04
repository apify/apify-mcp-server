<!-- agents-scope: src/mcp -->
# src/mcp: MCP protocol core

↑ [root](../../AGENTS.md)

Two protocol revisions are served: the 2025-era stateful protocol by `legacy_server.ts` (v1 SDK) and the 2026-07-28 stateless revision by `stateless_server.ts` (v2 SDK, a `_meta` envelope on every request). `server.ts` holds the `ActorsMcpServer` facade both adapters read from. Import boundaries between them are linted in `oxlint.config.ts`.

- **Per-request state lives in a snapshot, never on the facade.** The stateless adapter resolves `'auto'` mode and report-problem visibility from that request's `_meta` through `createRequestSnapshot`. Writing request state to the shared facade lets concurrent requests contaminate each other.
- **Client data has two forms.** Keep `options.initializeRequestData` unchanged for hosted session recovery. Use the `McpClientContext` snapshot for client gating, request origin, telemetry, resources and scheduled tasks. Don't export the context from the package root or `./internals`.
