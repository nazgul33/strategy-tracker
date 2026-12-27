# Testing: Design record
Scope: the specs, plans and followups behind the testing folder and the agent docs tree with its checker.
Read with: [README.md](README.md), [tools.md](tools.md).
Main code: none: this file is the design record; each topic file names its code.

## Specs, plans and followups
- The agent docs tree (`docs/agentic_dev/`, this folder included, and the slimmed `AGENTS.md`): `docs/superpowers/specs/2026-12-05-agentic-dev-docs-design.md`, `docs/superpowers/plans/2026-12-05-agentic-dev-docs.md`, `docs/superpowers/followups/2026-12-05-agentic-dev-docs-followups.md` (the ledger of every unit of the old `AGENTS.md`, the disagreements found between docs and code, the dropped tokens, the reviews and the known limits).
- Its tool: the checker `scripts/agentic-docs-check.ts`, run by `scripts/agentic-docs.test.ts` in `bun test` (its rules: "The checker" in `AGENTS.md` and "Keeping it true" in [the root index](../README.md#keeping-it-true)).
- Confirm checked's tests, demo and smoke (the pending demo seed and its uploads, the e2e step 20 with CCVR, CCMR and CCIB, the web press stories): spec `docs/superpowers/specs/2026-12-14-confirm-checked-design.md`, plan `docs/superpowers/plans/2026-12-14-confirm-checked-5-finish.md` under the index `docs/superpowers/plans/2026-12-14-confirm-checked.md`, followups `docs/superpowers/followups/2026-12-14-confirm-checked-followups.md`; the as-built rules are in [e2e-confirm-checked.md](e2e-confirm-checked.md).
- The staging split rehearsal (the `MARKET_FAKE_URL` redirect, the fake market, the seed and the compose override): spec `docs/superpowers/specs/2026-12-19-staging-split-rehearsal-design.md`, plan `docs/superpowers/plans/2026-12-19-staging-split-rehearsal.md`, followups `docs/superpowers/followups/2026-12-19-staging-split-rehearsal-followups.md`.
- The test suite trim of 2026-12-27 (unnecessary and obsolete tests deleted, the staging split rehearsal and the pending demo removed, migration pins kept only until production has run the migration): plan `docs/superpowers/plans/2026-12-27-test-suite-trim.md`.
- The test suite merge of 2026-12-27 (overlapping tests merged, so that a change of behaviour means fixing fewer of them, with no check that matters lost): plan `docs/superpowers/plans/2026-12-27-test-suite-merge.md`.

## Removed or legacy
- The staging split rehearsal (with its `MARKET_FAKE_URL` redirect) and the pending demo: removed on 2026-12-27.
- `agentic-docs-coverage.ts` and its test: the one-off coverage tool of the move of `AGENTS.md` into this tree, removed after it; the 2026-12-05 agent docs plan and followups still name it.
