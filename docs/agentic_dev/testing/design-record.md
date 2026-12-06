# Testing: Design record
Scope: the specs, plans and followups behind the testing folder and the agent docs tree with its tools.
Read with: [README.md](README.md), [tools.md](tools.md).
Main code: none: this file is the design record; each topic file names its code.

## Specs, plans and followups
- The agent docs tree (`docs/agentic_dev/`, this folder included, and the slimmed `AGENTS.md`): `docs/superpowers/specs/2026-12-05-agentic-dev-docs-design.md`, `docs/superpowers/plans/2026-12-05-agentic-dev-docs.md`, `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md` (the ledger of every unit of the old `AGENTS.md`, the disagreements found between docs and code, the dropped tokens, the reviews and the known limits).
- Its two tools: the checker `scripts/agentic-docs-check.ts`, run by `scripts/agentic-docs.test.ts` in `bun test` (its rules: "The checker" in `AGENTS.md` and "Keeping it true" in [the root index](../README.md#keeping-it-true)), and the coverage tool `scripts/agentic-docs-coverage.ts` (`list`, `show`, `missing [--with-agents]`; tested by `scripts/agentic-docs-coverage.test.ts`), which checks that every backticked token of the old `AGENTS.md` has a home in the tree.
