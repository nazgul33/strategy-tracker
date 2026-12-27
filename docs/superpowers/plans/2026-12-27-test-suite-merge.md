# Test Suite Merge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Merge the tests that repeat each other, so that a change of behaviour means reading and fixing fewer of them, without losing a check that matters.

**Architecture:** One agent per area, each with files of its own, works through the clusters of overlap the audit found. The controller then measures the whole: classes, coverage and planted bugs, before and after.

**Tech Stack:** Bun, TypeScript, React with happy-dom.

**Spec:** the owner's request of 2026-12-27, after `docs/superpowers/plans/2026-12-27-test-suite-trim.md` was merged (#321): "start merging overlapping tests". The database tests always run before a release (the owner's ruling), so a rule proved on the real database needs no second proof on a fake beyond the shared contract cases.

## Global Constraints

- `AGENTS.md` holds: English only (Korean only in `ko` catalog strings and the tests of them), no source file over about 300 lines, `packages/*` never import `apps/*`, commit style `test:`.
- No product code changes.
- Every rule that a test of class 1 (Critical), 2 (Important) or 3 (Normal) proves is still proved by an assertion as exact as before: figures, ids, statuses, order of writes, refusals.
- A repeat of class 4 (Minor) may go when a remaining test runs the same code path. A class 4 check of something nothing else checks is merged, not dropped, unless it only pins wording, layout or spacing.
- Merging is not wrapping: the gain is fewer repeated setups, fewer repeated scenarios and less code. A table is right when the cases differ in data only. A table or loop names its case in a failure message.
- A test keeps one subject. No test becomes a story of unrelated checks to lower the count.
- `bun run typecheck`, `bun test`, the DB suite and `bun scripts/e2e.ts` pass at the end.

## Review Focus

- A merged table drops the one row that was different.
- A loop inside one test stops at the first failure or runs no case at all, and hides the rest.
- A test on a fake is deleted, and the database test said to cover it does not run that case.
- A shared fixture is changed for one test and weakens another.

---

### Task 1: Merge the overlaps, per area

- [ ] Per area: work through the clusters in the audit's notes, largest first; judge each on the code as it is now.
- [ ] Report per cluster: what was merged, which checks were dropped and what still covers them, or why it was left.

### Task 2: Measure and review

- [ ] By script: every class 1 to 3 test of the audit is there by name, or its area's report says where its check is now.
- [ ] Line coverage of product code: no line lost without a reason.
- [ ] Planted bugs: a new sample, tried against `main` and against this branch; a bug only `main` catches brings its check back.
- [ ] A reviewer per group of areas compares merged tests with the old ones.

### Task 3: Docs and finish

- [ ] Agent docs name the files that are left; `bun test scripts/agentic-docs.test.ts` passes.
- [ ] Typecheck, unit, DB suite and e2e pass; final review of the whole branch.
