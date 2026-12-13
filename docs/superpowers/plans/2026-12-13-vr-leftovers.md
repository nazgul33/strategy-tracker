# VR leftovers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the remaining items of #122, #123, #124 and #280: screenshot matching that neither drops a real fill nor books a copy, replies that say what was dropped and what a mark cites, undo of a reject, and the small leftovers.

**Architecture:** Four tasks in two waves, one worktree each, branching from `fix/vr-leftovers`. One migration (0051, task N1).

**Spec:** `docs/superpowers/decisions/2026-12-13-vr-leftovers.md` (rulings 1–14, R1–R3). The audits' details (scenarios with numbers, files, tests) are quoted in each task brief's addendum.

## Global Constraints

- English only in code, comments and docs. Korean only in the ko catalogs; every new user-facing string needs en and ko. No Hanzi or Cyrillic.
- Money is bigint myriadths or integer cents, never floats. No source file over about 300 lines; a doc topic over 25600 bytes must be split (README row, relinks).
- A behavior change updates its `docs/agentic_dev/...` topic file in the same commit; `Code:` symbols move with code. `bun test` (incl. the docs checker) must pass on every commit.
- Writes to a run's books take its run lock. Commit style: `feat|fix|docs|test|refactor: ...`.

## Review Focus

1. Ruling 1: typed fill `3 @ 42.00` with no order price; a screenshot of another rung `3 @ 42.00` (order price 43.66, full identity) is kept and marked, not dropped.
2. Ruling 4: one screenshot with the same full-identity row twice books 3 shares, not 6.
3. Ruling 6: a near-day-marked copy of 12-09's fills read as 12-10 does not replace 12-10's real fill in Confirm all.
4. Ruling 10: a restored row is waiting again and Confirm all treats it like any waiting row.

## Waves

| Wave | Tasks (parallel) |
| --- | --- |
| 1 | M1 matcher · R1 Rejected list, `web.md` split, web leftovers · S1 server leftovers |
| 2 | N1 drop names, mark kinds (migration 0051), Confirm all skip, mark re-check (after M1) |
| 3 | Z1 docs and followups, then the whole-branch review |

---

### Task M1: The matcher (rulings 1–5, 7)

**Files:** `apps/server/src/domain/vr/capture-match.ts` (`matchVrFillsUsing`: pass 2 skips booked typed entries without an order price — mark instead; mark C′), `apps/server/src/domain/vr/capture-identity.ts` (`identity` with price-or-`none` for market orders; the near-identity mark; one screenshot's full-identity copies dropped; the 280.3 comment), `apps/server/src/domain/vr/capture.ts` (entries carry `source`), `apps/server/src/domain/vr/pending-dups.ts` (`orderOf`), `apps/server/src/domain/vr/pending-updates.ts` (identity with `none`), the 123.i stale header comment; tests in `apps/server/test/vr-capture-match*.test.ts`, `vr-capture-identity.test.ts`, `vr-pending-all*.test.ts` (incl. #280 items 280.14 and 280.16a); docs `docs/agentic_dev/strategies/vr/capture.md` (matching table, identity, Known limits incl. ruling 7).

**Tests:** each ruling's scenario (numbers in the brief addendum) and the flipped pinned "known limit" test; a market order re-read recognised and another not dropped; Confirm all books one of two full-identity copies.

Commit: `fix: VR matching neither drops a real fill nor books a copy (#122, #123)`.

### Task R1: The Rejected list, the `web.md` split, web leftovers (ruling 10; R2; #280 lane C)

**Files:** first split `docs/agentic_dev/strategies/vr/web.md` (Pending tab sections → new `web-pending.md`, README row, relinks). Then `apps/server/src/db/repos-vr.ts` (`vrPendingRepo.restore`, a guarded update; `listRejected`), `apps/server/src/domain/vr/repo-types.ts`, `apps/server/test/vr-fakes.ts`, `apps/server/src/domain/vr/pending.ts` (restore under the run lock; closed run refused), `apps/server/src/http/routes/vr-pending.ts` (`GET .../pending/rejected`, `POST .../pending/:pid/restore`), `apps/web/src/api.vr.ts`, `apps/web/src/api.vr.types.ts`, `apps/web/src/components/vr/VrPendingPanel.tsx`, a new `VrRejectedList.tsx`, en/ko; docs `states.md`, `capture-rows.md`, `api.md`, `web-pending.md`. Also #280 items 280.11 (drop the `readPriceUsd` re-export) and 280.17 (two web test gaps).

**Tests:** restore works and the row is waiting; restoring a non-rejected row 409; closed run refused; DB test of the guarded update; the web list and its button; 280.11/280.17 tests.

Commit: `feat: VR Pending tab lists rejected rows and can bring one back (#124)`.

### Task S1: Server leftovers of #280 (rulings 12–14; lanes A, B, D minus the matcher tests)

Items 280.1, 280.2, 280.4 (ruling 12), 280.5, 280.6 (a, b), 280.7 (ruling 13, doc), 280.9 (the split-hold stale-press text), 280.13, 280.15, 280.16 (b, d), 280.18, 280.19, 280.20, 280.24, 280.26 — each as the audit addendum lists it.

Commit: `fix: VR small leftovers from the #278 reviews (#280)`.

### Task N1: Say what was dropped and what a mark cites (rulings 6, 8, 9; R1; after M1)

**Files:** migration 0051 (`vr_pending_fills`: `dup_kind`, `dup_on`, `dup_shares`, `dup_order_price`), `apps/server/src/db/schema-vr.ts`, repos and fakes, the matcher output (what each mark cites; each drop tagged `identity` or `match`), `apps/server/src/domain/vr/capture.ts` (outcome gains `droppedFills` only when there are heuristic drops), `apps/server/src/domain/vr/pending-dups.ts` (`vrShownMarks` same shape), `apps/server/src/domain/vr/pending-support.ts` (DTO `dupOf`), `apps/server/src/domain/vr/pending.ts` (`editVrPending` re-runs the matcher for the row), `apps/server/src/domain/vr/pending-plan.ts` / `pending-all.ts` (ruling 6 skip, `skippedMarked`), `apps/server/src/wire/vr-capture-message.ts`, `packages/telegram/src/i18n-capture.ts`, `apps/web/src/api.captures.types.ts`, `apps/web/src/uploadlines.ts`, `VrPendingRowTable.tsx`, `VrConfirmAllDialog.tsx`, en/ko; docs `capture.md`, `capture-rows.md`, `confirm-all.md`, `web-pending.md`, `telegram.md`, `docs/agentic_dev/shared/migrations-2.md`.

**Tests:** each kind cited by the matcher and by `vrShownMarks`; old rows keep today's badge; the near-day skip scenario; an edit that fixes the misread clears the mark; drop names in the Telegram message and the upload lines (5 then "and N more"); identity drops stay a count.

Commit: `feat: VR says which fills a screenshot dropped and what a duplicate mark points at (#122, #123, #124)`.

### Task Z1: Docs and followups

`docs/superpowers/followups/2026-12-13-vr-leftovers-followups.md` (built, deploy notes for 0051, deferred incl. 122.e with #186, Korean texts), the VR design-record line, amendments, and a comment on #280 closing the fixed and moot items with citations.

Commit: `docs: VR leftovers design record and followups`.
