# IB queue cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the open Infinite Buying queue as the approved design lays out: six fix clusters, a few small items, four written principles, and GitHub bookkeeping for every item.

**Architecture:** Four independent PRs, each with its own part plan. A, B and C run in parallel in their own worktrees from `main`; D (docs and the README draft) starts after A and C have merged. This index holds what every part shares.

**Tech Stack:** Bun + TypeScript monorepo; Hono server over MariaDB with Drizzle; React, Vite and Tailwind web app; grammY Telegram bot.

**Spec:** `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md`, with every item's disposition in `docs/superpowers/decisions/2026-12-17-ib-queue-cleanup.md`.

## Parts

| Part | Plan | Tasks | Branch and worktree | Starts |
| --- | --- | --- | --- | --- |
| A, IB pending (server): Clusters 1 and 2, #247.3, #185.5 | `docs/superpowers/plans/2026-12-17-ib-queue-cleanup-a-pending.md` | 12 | `feat/ib-queue-cleanup` (this branch; it carries the spec, the decisions file and these plans) | now |
| B, web: Cluster 3 and the web items | `docs/superpowers/plans/2026-12-17-ib-queue-cleanup-b-web.md` | 8 | a new worktree from `main`, branch `feat/ib-cleanup-web`; the implementers read the plan from this branch's worktree | now |
| C, messages, splits and small server fixes: Clusters 4 and 5 | `docs/superpowers/plans/2026-12-17-ib-queue-cleanup-c-server.md` | 10 | a new worktree from `main`, branch `feat/ib-cleanup-server`; the plan is read as for B | now |
| D, docs: the principles P1 to P4 and the README draft | `docs/superpowers/plans/2026-12-17-ib-queue-cleanup-d-docs.md` | 6 | a new worktree from `main` once A and C have merged, branch `feat/ib-cleanup-docs` | after A and C |

Each PR is landed only on the owner's word. A and B both touch `apps/web/src/i18n/en.json` and `ko.json`, and C's Task 5 adds a key there too: whichever lands later rebases and merges the catalog lines.

## Global Constraints

- Every rule of `AGENTS.md` holds: money in `@st/core/money` bigint myriadths, never floats; all user-facing copy through the en/ko catalogs; no source file over about 300 lines; `packages/*` never import `apps/*`; `fetch` injectable in tests; commit style `feat|fix|docs|test|refactor|chore:`.
- A commit that changes behaviour updates its agent-doc topic file in the same commit, and `bun test scripts/agentic-docs.test.ts` passes after every commit (caps: topic 25600 bytes, index 8192 bytes).
- No Chinese (Hanzi) or Russian (Cyrillic) character anywhere, comments included.
- Implementers write only inside their own worktree (not even `/tmp`), stage explicit paths (never `git add -A`), run no browser, and touch only `st_t_*`, `st_e2e_*` or their own scratch databases on `127.0.0.1:3307`.
- No migration (the design expects none; a task that finds it needs one stops and reports).
- Nothing books, deletes or clears a fill without the owner's tick; no new Telegram question.
- Every new or changed Korean string is listed in the part's report for #295's native read.
- Each part's final task runs `bun test`, `bun run typecheck`, the DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) and, where scripts or server flows change, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. While parts run their DB suites at the same time, the test container's `max_connections` is raised to 400 (`docker exec st-mariadb-test mariadb -uroot -ptest -e "SET GLOBAL max_connections=400"`) and reset to 151 at the end.

## Review Focus

The cross-part failure modes most likely to bite the owner; each part's own Review Focus pins its share with tests.

1. A waiting row that looks like a booked fill while an order price is missing is never booked twice by New and never cleared when it may be a second fill (Part A, rule 4; its tests (a) to (d)).
2. A re-uploaded screenshot is still caught when screenshot fills stop marking later rows: the intake's stored mark and drops are unchanged (Part A, rule 1).
3. Removing IB's single confirm and the web "Filled as assumed" button strands no flow: Telegram's "Filled as assumed" and its Yes still work, and every e2e story moved to the press passes (Part A, Tasks 1 to 4).
4. The Vision review's delete refusal while rows wait applies to MR, VR and IB alike and matches the image rule of `sweepOrphans` (Part A, #185.5).
5. A message built from partial facts says only what is true: some runs served on a closed day, the take-profit shares already booked, a split gone before every run waited (Part C, Tasks 2 to 4).

## Task 0: GitHub bookkeeping (at Part A's landing)

Runs once Part A has merged, so that the comments can point at the decisions file on `main`. No code.

- [ ] **Step 1:** For each open IB issue the decisions file names, post one comment that lists its items by disposition (Drop, Accept or a principle, Manual, an owner check closed or moot) with a link to `docs/superpowers/decisions/2026-12-17-ib-queue-cleanup.md` on `main`, and the PR that builds its cluster or keep items.
- [ ] **Step 2:** Tick each settled box in the issue body. Match a box by the item's text in the decisions file's third column, not by its number (the numbering is off by one in #247, #244 and #240).
- [ ] **Step 3:** Close an issue once every box is ticked or carried by a merged PR; leave the rest open with the comment saying which PR carries them.
- [ ] **Step 4:** Add to #295 the Korean strings the parts list (A: `visionReviewErr.rowsWaiting`, the reworded `ib.blocked.unsettledClose`; B: the five Fills tab keys, with the owner's choice between 주문가 and 주문단가; C: the nine strings of its table) and `ib.splitAssumed.named`.
- [ ] **Step 5:** Report to the owner: issues closed, issues left open and why.

## After all parts

The design record line for the whole cleanup is added by Part A to `docs/agentic_dev/strategies/ib/history.md`. What is left in IB afterwards: the seven owner checks of the decisions file and #295's Korean read.
