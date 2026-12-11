# Holds on any detected split, and the ratio in "Edit figures" — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mean-reversion and Value Rebalancing runs hold on a listed split whose ratio cannot be read, and every strategy's "Edit figures" dialog takes the ratio as two numbers (After : Before), pre-filled when detected, computing the figures from it.

**Architecture:** The split figures arithmetic moves to `@st/core` (`splitFigures`), used by the server's pre-fill and by the web dialogs. A hold and an answer may carry no ratio (migration: nullable ratio on `run_split_answers`); such a hold offers only "Edit figures" and "No split". The dialogs gain two ratio fields that recompute the figures on blur.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB, React, grammY catalogs; `bun test`.

**Spec:** `docs/superpowers/specs/2026-12-12-seed-pool-and-split-ratio-design.md` (parts B and C)

## Global Constraints

- Ratio notation: two whole numbers >= 1, entered and shown **After : Before**; `numerator` = after, `denominator` = before (as stored today). 7 : 10 turns 50 shares into 35.
- Figures: shares after = floor(shares × after ÷ before); cash in lieu = dropped fraction × price in the new terms (old-terms close × before ÷ after), whole cents, half up (today's `splitPrefill` rule); IB average after = old average × before ÷ after.
- Refusal for a ratio-less hold's Confirm or a ratio-less `edited` answer: 422 `split-ratio-needed`.
- `run_split_answers.numerator` / `denominator` nullable; null only for `none` and `auto` answers of a hold with no ratio. Every reader of an answer's ratio skips a null.
- Telegram no-ratio question (en): "A split of {ticker} is listed for {date}, ratio unknown. Answer it on the run's page, or say there was no split."; ko in G12 terms; only the "No split" button.
- Labels: "After" / "Before" (ko "분할 후" / "분할 전"); hint (en) "7 : 10 turns 50 shares into 35."
- Infinite Buying's hold logic, its "Enter split ratio" dialog and what a `manual` correction stores are unchanged.
- Migrations per AGENTS.md (generate, pin hand edits, record in `docs/agentic_dev/shared/migrations.md`); docs in the same task; files ~300 lines.

## Review Focus

- A calendar entry with an unreadable ratio on an MR or VR run: held from its day; the banner shows Edit figures and No split, no Confirm; `/status` and the run list show the hold. Tests in Tasks 2 and 4.
- A `none` answer to a ratio-less hold stores null and releases the hold; the VR books, the MR state and closes read through answers ignore it. Test in Task 2.
- The ratio fields with a non-integer, 0 or an empty side: no recompute, no crash, save refused with a worded error (MR/VR) or allowed without a ratio (IB). Tests in Tasks 4 and 5.
- The fraction case: 51 shares at 7 : 10 → 35 shares and the cash of 0.7 share at the new-terms price, the same on server and web. Test in Task 1.
- A hold whose close is not stored: the cash pre-fills 0, the shares still compute. Tests in Tasks 1 and 4.

---

### Task 1: `splitFigures` in `@st/core`

**Files:** Create `packages/core/src/split-figures.ts` (export from the core index); Modify `apps/server/src/domain/run-split-prefill.ts` (`splitPrefill` delegates, behavior unchanged); Test `packages/core/test/split-figures.test.ts`.

**Interfaces:** Produces `splitFigures(i: { sharesBefore: number; after: number; before: number; closeOld: bigint | null }): { sharesAfter: number; cashInLieuCents: number }` (closeOld in the old terms; null → cash 0) and `averageAfterSplit(avg: bigint, after: number, before: number): bigint` (myriadths, half up).

- [ ] **Step 1: Failing tests**: 50 sh at 7 : 10 → 35, cash 0; 51 sh at 7 : 10 with closeOld 10.0000 → 35 sh and the cash of 0.7 share at 14.2857… (assert the exact cents `splitPrefill` gives today for the same input); 2 : 1 with 3 sh → 6; closeOld null → cash 0; `averageAfterSplit(10.0000, 7, 10)` → 14.2857 (half up). The existing `splitPrefill` tests stay green unchanged.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement**; `splitPrefill` keeps its signature (its recorded/old-terms conversion stays there) and calls `splitFigures`. **Step 4: Run** `bun test packages/core apps/server/test/run-split*.test.ts` — PASS. **Step 5: Commit** `refactor: the split figures arithmetic in @st/core (#234)`.

### Task 2: MR and VR hold on a ratio-less listed split

**Files:** Modify `apps/server/src/domain/run-split-hold.ts` (`applyingSplits`, `HeldSplit` ratio nullable), `apps/server/src/domain/run-split-types.ts`, `apps/server/src/db/schema-run-splits.ts` + generated migration, `apps/server/src/domain/run-split-answer.ts` (refuse `split-ratio-needed`; store null for `none`/`auto` of a ratio-less hold), `apps/server/src/domain/run-split-view.ts` (pre-fill payload `sharesBefore`, `closeOld`; no `sharesAfter`/cash when no ratio), `apps/server/src/domain/vr/split-read.ts`, `run-split-badge.ts`, `apps/server/src/wire/split-notice*.ts` (skip a null ratio), `apps/server/src/http/routes/run-splits.ts`, docs `docs/agentic_dev/shared/run-split-holds*.md`, `docs/agentic_dev/shared/migrations.md`; Tests `apps/server/test/run-split-hold-unread.test.ts`, a migration-sql pin if hand-edited, DB round trip of a null ratio.

**Interfaces:** Produces `HeldSplit.numerator/denominator: number | null`; the run detail's hold payload `{ ...hold, prefill: { sharesBefore, closeOld: string | null, sharesAfter: number | null, cashInLieuCents: number | null } }` (sharesAfter and cash null when the hold has no ratio).

- [ ] **Step 1: Failing tests**: an open calendar entry with null ratio dated on or before today holds an active MR run and a VR run whose `splitHoldFrom` covers it; Confirm → 422 `split-ratio-needed`; `edited` without a ratio → 422 `split-ratio-needed`; `edited` with 7 : 10 stores it and applies it (MR state 50 → 35); `none` stores null ratio and releases; an `auto` (zero shares) stores null; the VR books and `closeThroughAnswers` ignore a null-ratio answer; the notice lists the held runs.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (generate the migration; a readable entry behaves as today). **Step 4: Run** the new tests, `bun test apps/server/test/*split*`, the DB suite — PASS. **Step 5: Commit** `feat: MR and VR runs hold on a listed split whose ratio cannot be read (#234)`.

### Task 3: The Telegram question for a ratio-less hold

**Files:** Modify `apps/server/src/wire/split-hold-ask.ts`, `apps/server/src/wire/split-hold-text.ts`, `packages/telegram/src/i18n-split-holds.ts` (new key, en + ko), `apps/server/src/wire/split-hold-actions.ts` (a stale Confirm press on a ratio-less hold answers the worded refusal), docs `docs/agentic_dev/shared/run-split-holds-jobs.md`; Tests in the existing split-hold ask/actions test files.

- [ ] **Step 1: Failing tests**: the question for a ratio-less hold uses the new text and has only the "No split" button; a readable hold's question is unchanged; a Confirm press for a ratio-less hold replies with the refusal text.
- [ ] **Step 2–4:** Run (FAIL), implement, run `bun test apps/server/test/*split-hold*` `packages/telegram` (PASS). **Step 5: Commit** `feat: the split question for a ratio-less hold (#234)`.

### Task 4: MR and VR "Edit figures" with the ratio

**Files:** Modify `apps/web/src/components/SplitHoldBanner.tsx` (149 lines; put the edit form in a new `apps/web/src/components/SplitFiguresForm.tsx`), `apps/web/src/api.runsplits.types.ts` (pre-fill fields), en/ko catalogs, docs `docs/agentic_dev/shared/run-split-holds-web.md`; Tests `apps/web/src/components/SplitFiguresForm.test.tsx`, `SplitHoldBanner.test.tsx`.

**Interfaces:** Consumes `splitFigures` (Task 1), the payload (Task 2). The `edited` body gains `numerator` (after) and `denominator` (before).

- [ ] **Step 1: Failing tests**: Edit on a readable hold opens with After/Before pre-filled from the hold and the figures from the pre-fill; on a ratio-less hold the ratio fields are empty and Confirm is absent; typing 7 and 10 and blurring fills 35 shares from 50 and the cash from `closeOld`; a later blur with another ratio overwrites both figures; the figures stay editable; save without a valid ratio shows the worded `split-ratio-needed` text and posts nothing; save posts `{ kind: 'edited', numerator, denominator, sharesAfter, cashInLieuCents }`.
- [ ] **Step 2–4:** Run (FAIL), implement, run `bun test apps/web` (PASS). **Step 5: Commit** `feat: Edit figures takes the ratio as After : Before and computes the figures (#234)`.

### Task 5: IB "Fix shares and price" with the ratio

**Files:** Modify `apps/web/src/components/ib/IbManualDialog.tsx` (128 lines), the IB props that open it (`IbHoldBanner.tsx`, `IbExpectedSplitBanner.tsx`, `IbSplitBanner.tsx` as they pass a known split), en/ko catalogs, docs `docs/agentic_dev/strategies/ib/splits.md` ("fix shares and price" on the web); Test `apps/web/src/components/ib/IbManualDialogRatio.test.tsx`.

**Interfaces:** Consumes `splitFigures`, `averageAfterSplit` (Task 1). New optional props: `ratio?: { after: number; before: number }` (a recorded, expected or suggested split), `booksBefore?: { shares: number; avgPrice: string; closeOld: string | null }` (from the run detail the page already has).

- [ ] **Step 1: Failing tests**: opened with a known split, the ratio is pre-filled and shares, average price and cash are computed from the books; with none, the ratio fields are empty and the figures empty as today; a blur with 7 : 10 fills 35 shares, the average × 10 ÷ 7 and the cash; the figures stay editable; save without a ratio works as today and posts no ratio.
- [ ] **Step 2–4:** Run (FAIL), implement, run `bun test apps/web` (PASS). **Step 5: Commit** `feat: Fix shares and price takes the ratio and fills the figures (#234)`.

### Task 6: Smoke and whole-suite check

**Files:** Modify the MR/VR split smoke (`scripts/e2e-split-holds*.ts`) with one ratio-less calendar entry holding an MR run, answered by an `edited` 7 : 10 through the route; `docs/agentic_dev/testing/e2e-mr-vr.md`; the MR or shared design record line for this spec and plan.

- [ ] **Step 1:** Add the step. **Step 2:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` — `e2e OK` (#258's `checkPriceBars` flake: re-run once). **Step 3:** `bun test`, the DB suite, `bun run typecheck` — pass, pristine. **Step 4: Commit** `test: the smoke holds an MR run on a ratio-less split and answers it with a ratio (#234)`.
