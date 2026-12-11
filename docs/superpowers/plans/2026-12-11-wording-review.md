# The wording review (G12) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the misleading Telegram and web texts true and consistent (en and ko), with four small conditions, and apply the owner's
Korean terms.

**Architecture:** Catalog edits in `packages/telegram/src/i18n*.ts` and `apps/web/src/i18n/en.json` / `ko.json`; four small conditions in the
web text helpers, one Telegram handler and one notice helper; no server data, no migration.

**Tech Stack:** Bun + TypeScript, React (happy-dom tests), grammY catalogs, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-11-wording-review-design.md` (the texts are there verbatim: copy them exactly).

## Global Constraints

- English only in code, comments and docs; Korean only inside the ko catalog strings. No Hanzi or Cyrillic anywhere.
- Every changed key keeps the same `{placeholders}` in en and ko; `apps/web/src/i18n/en.json` and `ko.json` keep the same keys in `localeCompare`
  order (`apps/web/src/catalog.test.ts`); the Telegram catalog test (`packages/telegram/test/i18n.test.ts`) passes.
- No layout change, no new UI element, no server data field, no migration; `IB_ENGINE_VERSION` untouched.
- Tests that pin an old text change with it (search the old string in `apps/`, `packages/` and `scripts/` before changing a key).
- Agent docs quoting a changed text change in the same commit; `bun test scripts/agentic-docs.test.ts` passes.
- Commit style `fix:`/`docs:`; one commit per task at least.

## Review Focus

1. **A text with a placeholder the code does not pass** (a reworded key that gained or lost `{x}`): the render shows a raw `{x}`. Every changed key
   keeps its placeholders (the spec's texts do); a test renders each conditional key once.
2. **The Korean sweep changing a word of another meaning** ("반영" as "taken into account", "거부" as the calendar's "refuse", "확인" as "check"):
   Task 2's report lists every changed key with its before and after for the reviewer.

---

### Task 1: The English texts and the four conditions (spec items 1 to 11)

**Files:**
- Modify: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (items 1 to 4, 8 to 11: the spec's en and ko), `packages/telegram/src/i18n-ib-assumed.ts`
  (items 1, 7, 8), `packages/telegram/src/i18n-ib.ts` (item 5's new key), `packages/telegram/src/i18n-split-calendar.ts` (item 6: remove
  `calendar-no-run`), `packages/telegram/src/i18n-ib-capture.ts` (item 10)
- Modify (conditions): `apps/web/src/components/ib/IbPendingPanel.tsx` (item 2), `apps/web/src/components/ib/ibEntryText.ts` (`splitAnswerText`,
  `correctionSetText`: item 4), `apps/server/src/wire/ib-actions.ts` (`answerSplit`'s `catch`: item 5), `apps/server/src/wire/split-calendar-notice.ts`
  (`runsText`: item 6)
- Test: the existing tests of those components and helpers, extended (below)

**Interfaces:**
- New keys: web `ib.assumed.flag.misfitSplit`, `ib.corrManualCashOnly`, `ib.corrManualNoShares`; Telegram `ib-split-answer-first`
  (`{name}`, `{ticker}`, `{num}`, `{den}`, `{date}`). Removed: Telegram `calendar-no-run`.

- [ ] **Step 1: Write the failing tests.** Item 2: the Pending panel shows `ib.assumed.flag.misfitSplit`'s text for a `misfit` day while
  `plan.blocked === 'split-books'`, and `ib.assumed.flag.misfit`'s otherwise. Item 4: `splitAnswerText` for an answer with `amountCents` 1234 names
  "cash $12.34"; `correctionSetText` and `splitAnswerText` for 0 shares with cash read "0 shares, cash $12.34", for 0 shares and no cash "no
  shares". Item 5: an `ib:s:` press whose correction throws `DomainError('ib-split-answer-first')` replies the new key's text with the run's name,
  ticker, ratio and day, not `ib-action-failed`. Item 6: the advance notice for a ticker with no active or paused run ends with "No active or
  paused run trades it.". Items 1, 3, 7, 8, 9, 10, 11: the tests that pin the old strings now expect the spec's strings.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement** the catalog changes (verbatim from the spec, en and ko) and the four conditions.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, and
  `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (update a smoke assertion only where it pinned a changed text).
  Expected: 0 fail, every smoke check passes.
- [ ] **Step 5: Docs** that quote a changed text or describe a changed condition (search `docs/agentic_dev` for each old English string). Run
  `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 6: Commit** `fix: G12 texts that mislead, with four small conditions`

### Task 2: The Korean terms (the spec's terms table)

**Files:**
- Modify: `apps/web/src/i18n/ko.json`, `packages/telegram/src/i18n*.ts` (ko strings only; en unchanged except the two `simErr.market-data:*` keys,
  whose English becomes "the price provider" as the spec says)

- [ ] **Step 1: List** every ko string containing 확정, 거부, 반영, 시세 데이터 제공처, 가격 제공자 or 보유 주식 (web and Telegram). For each, decide by its
  meaning against the spec's table whether it changes; strings whose word carries another meaning stay (C2).
- [ ] **Step 2: Apply** the changes. Write the before and after of every changed key into the report (this list goes to the followups for the
  owner's #224 review).
- [ ] **Step 3: Run** `bun test` (the catalog tests and every test that pins a Korean string), `bun run typecheck`. Expected: 0 fail.
- [ ] **Step 4: Commit** `fix: G12 Korean terms (confirm, settle, reject, booked, provider, holding)`

### Task 3: The record and the full verification

**Files:**
- Create: `docs/superpowers/followups/2026-12-11-wording-review-followups.md` (what changed per item with its test; the Korean keys changed in
  Tasks 1 and 2 with before and after; the issue edits to make at merge: #168 (168.2), #177 (177.1, 177.6 done; 177.2 to 177.4 already fixed),
  #161 ((a), (b), (h) done; (c), (f) already fixed), #185 (the duplicate reply), #142 (the take-profit hint); the new UX group's item list (spec
  decision 1); the keys added from G2 to G11c for #224 (the list in the research notes: recompute it by diffing the key sets of
  `packages/telegram/src/i18n*.ts` and `apps/web/src/i18n/ko.json` between `83c8643b` and `1ce0576` and `7ea71b0`); verification lines)
- Modify: `docs/agentic_dev/strategies/ib/history.md` (one line: spec, plan, followups)

- [ ] **Step 1: Write** the followups and the history line.
- [ ] **Step 2: Full verification** from the repo root: `bun test`, `bun run typecheck`, the DB run, the smoke. Paste the summary lines.
- [ ] **Step 3: Commit** `docs: G12 followups and the design record`
