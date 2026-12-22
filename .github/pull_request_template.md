<!-- A PR that is hard to review is not ready for review. One concern per PR, clean diff (no debug logs, formatting noise, commented-out code). -->

<!-- The opener and Proof are required. Every other section is optional: delete it when it doesn't apply, never leave a heading empty. Don't list files, narrate commits or restate the diff. -->

<!-- AI agents: draft only applicable sections. Put long material in the <details> block; delete the block if unused. -->

<!-- Human author: the opener is your promise to the reviewer. Rewrite it in your own words and check every visible claim against the diff. If AI wrote parts you don't fully follow, say which after the opener. -->

<!-- Outside contributors: only submit documentation fixes or work a maintainer invited you to do. Otherwise, open an issue: https://github.com/apify/apify-mcp-server/issues. See CONTRIBUTING.md for the issue-first and AI disclosure rules. -->

<!-- Opener, 1–3 sentences: what changes for the user or agent, and why. "Closes #123". Every PR links an issue, except a documentation fix or, in exceptional cases, a maintainer change labelled `adhoc`; then state the problem in one line, evidence beats adjectives. If a decision needs the reviewer's judgement, or you're unsure about a part, add it as one line after the opener. -->

<!-- If the change depends on behavior the diff does not show, explain it here: what happens today, naming the function; why it matters; what the change does; what stays the same. -->

<!-- Eval cases (evals/cases/): if you added, changed or removed any, say which and why. -->

## Before / after
<!-- A real tool call with its real result text, or a screenshot. -->

## Breaking / unchanged
<!-- State breaking contracts and any impact on apify-mcp-server-internal. Mention unchanged behavior only if a reviewer might reasonably assume it changed. -->

**Proof:** <!-- What you tested and the observed result: a focused regression test, mcpc probe, screenshot, or Actor run. Use mcpc when tool behavior warrants it. Put long output below. -->

<details>
<summary>Details</summary>

<!-- The approach if non-obvious, mcpc transcripts, eval tables, test matrix. -->

</details>
