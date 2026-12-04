<!-- agents-scope: src -->
# src: source map

↑ [Root](../AGENTS.md)

- [`mcp/AGENTS.md`](mcp/AGENTS.md): the MCP protocol core, the published surface.
- [`tools/AGENTS.md`](tools/AGENTS.md): tool implementations.
- [`web/AGENTS.md`](web/AGENTS.md): the widget UI, a separate package.
- `resources/`: MCP resources. The design reasons sit in the docstrings of `api_resources.ts`.
- `index_internals.ts` is the `./internals.js` surface the internal repo imports, and `index_internals_test_kit.ts` serves only `tests/test_kit`. Keep both minimal: each export is a contract with another repo.
- Call the Apify API through `apify_client.ts`, never directly.
