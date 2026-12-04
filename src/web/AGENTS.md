<!-- agents-scope: src/web -->
# src/web: MCP Apps widget UI

↑ [root](../../AGENTS.md)

A self-contained React package with its own build; the root `tsconfig.json` excludes it, and it never imports server code.

- A widget renders a tool's output. To put data on a widget, change the tool's return value.
- Claude Desktop strips `structuredContent` from the tool-result notification, and `mcp-app-context.tsx` recovers it. Every widget tool needs one recovery path: mirror `structuredContent` as JSON in `content[0]`, or register an idempotent tool in the entry's `refetchToolForArgs`.
- Styling: [DESIGN_SYSTEM_AGENT_INSTRUCTIONS.md](./DESIGN_SYSTEM_AGENT_INSTRUCTIONS.md).
