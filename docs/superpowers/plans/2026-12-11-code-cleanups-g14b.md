# The code cleanups, part B (G14b) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The structural part of G14: remove the dead `last-close` reference type (with a migration), build the day plan's input in one
place, compute `assumption()` and the other doubled reads once, and share the web confirm step, with the same behaviour (one allowed change, K3).

**Architecture:** B1 narrows a DB enum and two engine types while the stored logs keep their legacy labels. B2 adds one domain helper that every
plan site but the simulator calls, each site's difference an explicit argument. B3 reuses values within one read. B4 adds one React hook used by
five components.

**Tech Stack:** Bun + TypeScript, Drizzle over MariaDB 11, React (happy-dom tests), grammY, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-11-code-cleanups-design.md` (section "G14b: structural", calls K3 and K5, "Non-goals and anti-goals").
G14a's record: `docs/superpowers/followups/2026-12-11-code-cleanups-g14a-followups.md` ("What G14b takes over", "Deferred minors").

## Global Constraints

- Same behaviour: the same plans, orders, Telegram messages, pages, refusals and stored values. No existing test's expectation changes except
  where the test is the item (the `waiting` count's log line; K3's take-back timing; tests that insert a `last-close` reference row). Any other test
  that must change means the change is not a cleanup: stop and report.
- `IB_ENGINE_VERSION` unchanged; the engine's output for every input it can still receive is unchanged.
- K5: re-check each item on the branch before changing it; an item found fixed or moot is recorded, not rebuilt.
- Anti-goals: a helper argument that hides a site's deliberate difference; a migration that can lose a row.
- Migrations: edit `apps/server/src/db/schema-ib.ts`, run `bun run --cwd apps/server db:generate`; a statement edited by hand is pinned in a
  `apps/server/test/migration-sql*.test.ts` test (AGENTS.md "Commands").
- No source file over ~300 lines; English only; agent docs `Code:` lines follow moved, renamed or removed symbols in the same commit;
  `docs/agentic_dev/strategies/ib/splits.md` and `docs/agentic_dev/strategies/ib/web.md` are near their caps: split before adding.
- Commit style `refactor:` / `test:` / `docs:`; one commit per task at least.

## Review Focus

1. **An old log row reads differently after B1.** The cycle view and the log check of a row logged before G1 (`ref.source: 'last-close'`,
   `warnings: ['ref-fallback']`) show the same labels and give the same check result as before (Task 1 pins both with such a row).
2. **A plan site whose difference got lost in B2.** `skippedDay`'s null reference and `lastClose: null` while a split is pending, `logPaused`'s missing
   `waitingClose`, `log-check`'s row-day cut, logged reference, logged split block and logged expected split, and `blockedNow`'s empty assumptions are
   each still visible at the call and still give the same plan (the existing suites plus Task 2's per-site argument test).
3. **A stale memo in B3.** A memoised `assumption()` read after the parts changed within one request (a write flow that adds a fill and reads again)
   must give the new answer (Task 3 test).
4. **The take-back double post (K3).** A second click on the take-back's confirm while the reload runs posts nothing (Task 4 test).
5. **A migration on a database holding a `last-close` reference row.** It fails and leaves the row (Task 1 DB test).

---

### Task 1: Remove the `last-close` reference type and the `ref-fallback` warning (B1)

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts` (`ib_reference_prices.source`), a new migration from `db:generate` in `apps/server/db/migrations/`
  (and its snapshot)
- Modify: `apps/server/src/domain/ib/repo-types.ts` (`IbRefPriceRow`), `packages/strategies/src/ib/orders.ts` (`IbRef`, the `ref-fallback` line),
  `packages/strategies/src/ib/types.ts` (`IbWarning`), `apps/server/src/domain/ib/log-check.ts` (`loggedRef`), `apps/server/src/domain/ib/log-light.ts`
  (`REF_SOURCES`), `packages/telegram/src/ib.ts` and `packages/telegram/src/i18n-ib.ts` (`ib-ref-last-close`, `ib-warn-ref-fallback`: see Step 1)
- Keep: the web labels (`apps/web/src/components/ib/ibText.ts` `ib.refSource.lastClose`, `ib.warning.refFallback`; `apps/web/src/api.ib.types.ts`
  `IbRefSource`, `IbWarning`), `log-light.ts`'s reading of a logged `last-close`, and everything about the simulator's own `last-close`
  (`ib_sims.ref_source`, `apps/server/src/sim/`)
- Test: `apps/server/test/migration-sql*.test.ts` (pin), a DB test in the style of `apps/server/test/db-migration-0042.test.ts` (scratch DB), the log
  check and cycle view tests

**Interfaces:**
- Produces: `IbRef['source']` is `'premarket' | 'provisional-close'`; `IbRefPriceRow['source']` is `'premarket'`; `IbWarning` without
  `'ref-fallback'`; a logged-row type for what old rows may hold (for example `type IbLoggedRefSource = IbRef['source'] | 'last-close'` in
  `log-light.ts`).

- [ ] **Step 1: Re-check (K5)**: confirm no `src` writer stores `last-close` in `ib_reference_prices`; find whether any path renders a *stored* plan
  to Telegram (for example `sendIbOrdersFrom` rendering a logged row). If one does, the Telegram keys `ib-ref-last-close` and `ib-warn-ref-fallback`
  stay as legacy reads like the web's; if none does, remove them. Find whether a row logged with `last-close` can still be log-checked (the check's
  engine-version and latest-cycle conditions); record the answer.
- [ ] **Step 2: Write the failing tests**:
  - `migration 00NN narrows ib_reference_prices.source to premarket` (the `migration-sql*` pin of the generated or hand-edited statement).
  - DB: `the migration refuses a database holding a last-close reference row and keeps the row` (scratch DB: migrate to the previous migration, insert
    a `last-close` row, run the new migration, expect an error and the row unchanged). If MariaDB 11 in the test container truncates instead of
    failing, stop and report (the migration then needs an explicit guard).
  - `an old log row with ref.source last-close and warnings [ref-fallback] reads as before` in the cycle view (same `refSource` and warning labels)
    and, if Step 1 found such rows checkable, in the log check (same `same`, `fields`, `ordersChanged`): `loggedRef` maps a logged `last-close` to a
    reference of the same price, so the replayed orders equal today's.
- [ ] **Step 3: Run** them. Expected: the pin and the narrowing fail; the old-row tests pass (they pin today).
- [ ] **Step 4: Implement**: the schema change and `db:generate`; the type narrowing; remove the engine's `ref-fallback` line; `loggedRef` and
  `log-light.ts` read the legacy value; change the tests that insert `last-close` reference rows to `premarket` (they are the item).
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`, and the smoke
  `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: 0 fail; smoke OK.
- [ ] **Step 6: Docs**: the migration's notes in `docs/agentic_dev/shared/migrations.md`; the IB topic that describes the reference price gets a
  `## Removed or legacy` line (`last-close` and `ref-fallback`: old log rows still show them); `Code:` lines. Checker passes.
- [ ] **Step 7: Commit** `refactor: G14b remove the last-close reference type and the ref-fallback warning`

### Task 2: One builder for the day plan's input, and the `waiting` count (B2)

**Files:**
- Create: `apps/server/src/domain/ib/plan-input.ts`
- Modify: `apps/server/src/pipeline/ib-day.ts` (`planRun`), `apps/server/src/pipeline/ib-day-skip.ts` (`skippedDay`), `apps/server/src/domain/ib/resend.ts`
  (`orderDayPlan`), `apps/server/src/domain/ib/view.ts`, `apps/server/src/domain/ib/split-hold.ts` (`logPaused`), `apps/server/src/domain/ib/log-check.ts`,
  `apps/server/src/domain/ib/plan-blocked.ts` (`blockedNow`); the `[jobs] ib morning` line (`Counts` in `ib-day.ts`, `ibMorningLine`)
- Keep: `apps/server/src/sim/ib-sim-day.ts` calls `planView` directly (it has no run parts)
- Test: `apps/server/test/ib-plan-input.test.ts` (create); the morning-line tests

**Interfaces:**
- Produces, in `plan-input.ts`:
  - `interface IbPlanSite { run?: IbRunRow; storedRef: IbRefPriceRow | null; date?: ISODate; waiting?: boolean; waitingClose?: ISODate | null;
    expectedSplit: IbExpectedSplit | null; splitBlock: IbSplitBlock | null; splitPending?: boolean; assumed: { days: IbAssumption; on: ISODate } | null }`
    (`run` overrides `parts.run`, as `log-check` does with `status: 'active'`; `assumed: null` means no assumed days and no assumed splits; the type
    of `days` is what `assumption()` returns)
  - `planFor(parts: IbParts, cycle: IbCycleRow, morning: IbMorning, site: IbPlanSite): IbPlanView`: fills `assumedSplits` (`assumedSplitViews`),
    `assumedForPlan(site.assumed.days, site.assumed.on)` and `splitMismatches` (`splitMismatchViews`) and calls `planView`.
  - `planRun` and `skippedDay` also share the read before the plan (`ensureCycle`, `assumption`, `expectedSplitFor`): reuse `readForPlan`
    (`domain/ib/resend.ts`) if it reads the same, otherwise one helper in `plan-input.ts` (the builder names it).
- Produces: `Counts` gains `waiting`; `ibMorningLine` prints it.

- [ ] **Step 1: Re-check (K5)** the eight sites; write down each site's arguments that differ from the full input (Review Focus 2).
- [ ] **Step 2: Write the failing tests** in `ib-plan-input.test.ts`: `planFor with assumed null equals planView with empty assumptions and the
  site's split mismatches`; `planFor with assumed days cut at a date equals planView with assumedForPlan of that cut`; `planFor's run overrides the
  parts' run`. And the morning line: `a retry pass counts a run still waiting on its skipped day as waiting, not failed` (the line's test changes: it
  is the item); a run whose plan throws still counts `failed`.
- [ ] **Step 3: Run** them. Expected: FAIL (no `planFor`, no `waiting`).
- [ ] **Step 4: Implement** `planFor` and the shared read; switch the seven sites; the `waiting` count (a run whose day already has its skipped row
  and is still blocked).
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, the DB run, the smoke. Expected: 0 fail, no other expectation changed; smoke OK.
- [ ] **Step 6: Docs**: `Code:` lines naming the sites and `planFor`; the job log line's description (`waiting`). Checker passes.
- [ ] **Step 7: Commit** `refactor: G14b one builder for the day plan's input, and the waiting count`

### Task 3: `assumption()` once per read, and the other doubled reads (B3)

**Files:**
- Modify: the `assumption` callers in one read (`domain/ib/view.ts`, `cycles.ts`, `slice.ts`, `cycle-end.ts`, `settle.ts`, `dashboard.ts`, `assumed.ts`,
  `plan-input.ts` from Task 2), `apps/server/src/domain/ib/slice.ts` (171.3), `apps/server/src/domain/dashboard.ts` and `domain/ib/load.ts` (171.4,
  161.31), `apps/server/src/http/routes/ib-pending.ts` (244-a), `apps/server/src/db/repos-ib.ts` (`latestForDate`, 181-a), `domain/ib/load.ts` (202-a)
- Test: `apps/server/test/ib-assumption-once.test.ts` (create)

**Interfaces:**
- Produces: either `assumption(parts, cycle)` memoised per parts object and cycle (only if parts are never changed in place after load: Step 1), or
  the value passed down from the read's entry point. The builder chooses by Step 1's finding and says why.

- [ ] **Step 1: Re-check (K5)** each item; find whether any flow changes a parts object in place after `loadIbParts` (grep assignments and
  `push` into parts fields); that decides memo or pass-down.
- [ ] **Step 2: Write the failing tests**: `one run detail read computes the assumption once` (a counting spy on the engine call `assumption` wraps);
  `a read after a write in the same flow sees the new fill` (Review Focus 3); `GET /pending loads the parts once`; `the dashboard reads an IB
  ticker's closes and recorded splits once per ticker`; `latestForDate selects no MEDIUMTEXT column` (the query's selected columns).
- [ ] **Step 3: Run** them. Expected: FAIL on the counts.
- [ ] **Step 4: Implement** the reuse and the single reads.
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, the DB run, the smoke. Expected: 0 fail; smoke OK.
- [ ] **Step 6: Commit** `refactor: G14b assumption once per read, and the doubled reads`

### Task 4: One confirm step on the web (B4, K3)

**Files:**
- Create: `apps/web/src/components/ib/useConfirmAction.ts`
- Modify: `apps/web/src/components/ib/IbSplitBanner.tsx`, `IbHoldBanner.tsx`, `IbSplitMergeBanner.tsx`, `IbCorrectionsPanel.tsx` (its `onChanged`
  becomes `() => Promise<void>`, and its parents pass the reload's promise), `IbSettleUndo.tsx`
- Test: `apps/web/src/components/ib/useConfirmAction.test.tsx` (create); `IbCorrectionsPanel` tests

**Interfaces:**
- Produces: `useConfirmAction<K>(onChanged: () => Promise<void>, errorText: (err: unknown) => string): { open: K | null; ask: (k: K | null) => void;
  busy: boolean; error: string | null; run: (send: () => Promise<boolean | void>) => Promise<void> }`: `run` sets busy, clears the error, awaits
  `send`; unless `send` answers `false` (nothing written), awaits `onChanged`, then closes and clears busy; on a throw sets `error` from `errorText`
  and clears busy. Each component keeps its texts, buttons, `Modal`s and its own error mapping. (Adjust the shape to what all five need; keep one
  hook.)

- [ ] **Step 1: Re-check (K5)** the five copies; note any copy whose order of steps differs (busy, error, close, reload) and keep that order unless it
  is K3's early clear.
- [ ] **Step 2: Write the failing tests**: `useConfirmAction stays busy until onChanged resolves`; `a throw shows the error and clears busy`;
  `IbCorrectionsPanel: a second click on the take-back's confirm while the reload runs posts nothing` (Review Focus 4).
- [ ] **Step 3: Run** them. Expected: FAIL.
- [ ] **Step 4: Implement** the hook and switch the five components; texts and accessible names unchanged.
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`. Expected: 0 fail; no other web test expectation changed.
- [ ] **Step 6: Commit** `refactor: G14b one confirm step on the web`

### Task 5: The record and the full verification

**Files:**
- Create: `docs/superpowers/followups/2026-12-11-code-cleanups-g14b-followups.md`: per item its commit and test; K5 findings; the issue edits to make
  at merge, with the exact checkbox texts (#225's `last-close` cleanup, #236-c (moot with B1), #238's near-copies and `waiting` count, #161 21, 23, 31,
  40, #171 171.2, 171.3, 171.4, #244-a, #181-a, #202-a, and the issues of the deferred items); anything a task stopped on; verification lines.
- Modify: `docs/agentic_dev/strategies/ib/history.md` (one line)

- [ ] **Step 1: Write** the followups and the history line.
- [ ] **Step 2: Full verification** from the repo root: `bun test`, `bun run typecheck`, the DB run, the smoke. Paste the summary lines.
- [ ] **Step 3: Commit** `docs: G14b followups and the design record`
