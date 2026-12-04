<!-- agents-scope: src/tools -->
# src/tools: MCP tool implementations

↑ [src/](../AGENTS.md)

Each tool is a Zod-validated entry registered in `registry.ts`. Text rules are in [TOOL_GUIDELINES.md](../../TOOL_GUIDELINES.md); this file covers how the code meets them.

- **Validate once.** AJV and Zod validate the arguments before a tool runs, so don't re-check a constraint in the tool body. The exception is `compileUntrustedSchema` (`actor_input_schema.ts`), which skips AJV for costly Actor schemas.
- **Name only what the session was served.** A description that names another tool goes in `buildDescription(ctx)` behind `ctx.hasTool(...)`. Result text (`summary`, `nextStep`, an error's recovery sentence) is built while the tool runs, where `hasTool` does not reach: gate it on `toolArgs.loadedToolNames`, as `suggestTool` and `resolveSiblingNextStep` in `storage/storage_helpers.ts` do. No sweep covers result text, so each gate needs its own test.
- **When a gated name drops out, never leave a dead end.** If the sentence is the recovery path, replace it (`storage_helpers.ts` says "Inspect the returned items directly") instead of omitting it.
- **Gate in place.** A session that holds every tool gets byte-identical text, so gating a hint is never also a rewording.
- A tool whose arguments can carry secrets sets `redactArgs`; its contract is in the `HelperTool` docstring (`../types.ts`) and tested for every tool.
