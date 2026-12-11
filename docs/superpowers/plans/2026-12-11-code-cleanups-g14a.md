# The code cleanups, part A (G14a) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the no-risk debt the design lists under "G14a": dead code, copies of one helper, comments that no longer hold, test gaps and
hygiene, oversized test files, and tick the items already fixed, with no behaviour change.

**Architecture:** Refactors in place across `packages/`, `apps/server/src/db`, `apps/server/src/domain`, `apps/server/src/wire`, `main.ts` and
the tests. The existing suites and the smoke are the proof that behaviour is unchanged; new tests only where an item adds a shared helper or is itself
a test gap.

**Tech Stack:** Bun + TypeScript, Hono, Drizzle over MariaDB, React (happy-dom tests), grammY, `bun:test`.

**Spec:** `docs/superpowers/specs/2026-12-11-code-cleanups-design.md` (section "G14a: no risk", the calls K1 to K5, "Non-goals and anti-goals").

## Global Constraints

- Same behaviour (owner's decision 1): no message, screen, reply, log wording, refusal or stored value changes. No existing test's expectation changes
  unless the test itself is the item; a test that must change for another reason means the change is not a cleanup: stop and report.
- K5: re-check each item on the branch before changing it (the recon ran on e5736fc; `main` moved to f7d97c1). An item found already fixed or moot
  is not rebuilt: record it with the evidence for the followups.
- K4: error-path and refusal items are out (143-c2, 143-e, 143-h, 171.6, 197-a, 197-b), as are K1 (typed catalog keys) and K2 (smoke stories).
- No source file over ~300 lines; `packages/*` never import `apps/*`; English only in code, comments and docs; no Hanzi or Cyrillic.
- Agent docs: a moved, renamed or removed symbol or file named in a `Code:` line is updated in the same commit; `bun test
  scripts/agentic-docs.test.ts` passes. `docs/agentic_dev/strategies/ib/splits.md` is 7 bytes under its 25,600-byte cap: split it (with its index row)
  before adding to it.
- Commit style `refactor:` / `test:` / `docs:`; at least one commit per task.

## Review Focus

1. **A shared helper that quietly changes one caller.** The merged retry loop must keep each caller's attempts (5), backoff
   (`deadlockBackoffMs`) and transaction ownership (`barCoverageRepo.add` owns its transaction); the merged reach logic must keep
   `hold-adjusted.ts`'s and `split-decisions.ts`'s exact boundaries. Each merge gets a unit test pinning the shared behaviour (Tasks 1, 2).
2. **A removed "unreachable" branch that is reachable.** 244-d, 247-a and 187-a are removed only with a written reason (no caller, or a guard before
   it), quoted in the report.
3. **`noticeOnce` pruning dropping today's memory.** Pruning keeps today's entries: a second notice on the same day is still suppressed (Task 3).
4. **Test-only methods moved out of production types still reachable by a production caller.** After the move, `bun run typecheck` proves no `src`
   caller remains.
5. **A file split that loses a test.** Each split reports the test count before and after per file (Task 5).

---

### Task 1: The database layer: one retry loop, test-only methods off production types

**Files:**
- Modify: `apps/server/src/db/retry-deadlocks.ts`, `apps/server/src/db/repos-bars.ts` (`barCoverageRepo.add`'s loop), `apps/server/src/db/repos-price-splits.ts`
  (`retrying`), `apps/server/src/db/repos-price-bars.ts` (the `retry` alias and the shadowing local, 255-d)
- Modify: the repository types that carry `priceHistoryRepo.upsertMany` (171.7) and `priceSplitRepo.record` (236-a)
  (`apps/server/src/domain/repo-types*.ts`, `apps/server/src/http/app.ts`) and the test fixtures that call them
- Check: `isDuplicateKey` (143-c) now lives once in `apps/server/src/db/duplicate-key.ts`: confirm no other definition remains; record it.
- Test: `apps/server/test/retry-deadlocks.test.ts` (create or extend)

**Interfaces:**
- Produces: `retryDeadlocks<T>(run: () => Promise<T>, sleep: (ms: number) => Promise<void>, random: () => number): Promise<T>` (existing signature)
  as the only deadlock retry loop; `upsertMany` and `record` reachable only from test helpers (for example `apps/server/test/price-history-seed.ts`
  exporting `seedPriceHistory(db, rows)`; the builder names the file).

- [ ] **Step 1: Re-check** 143-c, NEW-1, 255-d, 171.7, 236-a on the branch (K5).
- [ ] **Step 2: Write the failing test** `retryDeadlocks: retries a deadlock four times with deadlockBackoffMs waits, then throws the fifth` and
  `retryDeadlocks: rethrows a non-deadlock error at once` (a fake `run` that throws a deadlock-shaped error; assert the `sleep` arguments equal
  `deadlockBackoffMs(1..4, random)`). If these pass already against the existing function, they pin it before the callers move; say so.
- [ ] **Step 3: Implement**: `barCoverageRepo.add` and `priceSplitRepo`'s `retrying` call `retryDeadlocks` (keep `add` owning its transaction, and its
  comments); remove the alias in `repos-price-bars.ts`; move `upsertMany` and `record` off the production types into test helpers.
- [ ] **Step 4: Run** `bun test apps/server/test` and `bun run typecheck`, then the DB run
  `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`. Expected: 0 fail; no expectation changed.
- [ ] **Step 5: Commit** `refactor: G14a one deadlock retry loop, test-only repo methods out of production types`

### Task 2: Packages and domain: dead code and copies

**Files:**
- Modify: `packages/strategies/src/ib/assume.ts` (171.1), `packages/strategies/src/infinite-buying.ts` (143-a), `packages/market-data/src/yahoo.ts`
  (143-b), `apps/server/src/domain/ib/split-check.ts` (143-f), `apps/server/src/market/split-group.ts` and `apps/server/src/wire/split-cycles.ts`
  (236-b), `apps/server/src/domain/hold-adjusted.ts` and `apps/server/src/domain/split-decisions.ts` (255-a, 255-b),
  `apps/server/src/pipeline/price-bars.ts` (255-c), `apps/server/src/domain/ib/runs.ts` (247-a), `packages/telegram/src/i18n-ib-assumed.ts` (244-d),
  the file holding `isIbEdited` (187-a), `ReplaceEnv` and its tests (228-b)
- Modify (143-d): `apps/server/src/domain/ib/runs.ts`, `booking.ts`, `corrections.ts`: `RUN_TRANSITIONS` moves from `apps/server/src/http/routes/runs.ts` to
  `apps/server/src/domain/run-transitions.ts`; `isInt32` moves from `apps/server/src/domain/vr/runs.ts` to `apps/server/src/domain/int32.ts` (both
  re-imported by their old users)
- Test: `apps/server/test/split-reach.test.ts` (create) for 255-a; the existing suites for the rest

**Interfaces:**
- Produces: one reach function (keep the name `inReach` from `split-decisions.ts`, exported, with the signature it has there) used by `hold-adjusted.ts`;
  one function for `announced`/`cycleAssumes` (keep `cycleAssumes`); `RUN_TRANSITIONS` from `apps/server/src/domain/run-transitions.ts`; `isInt32` from
  `apps/server/src/domain/int32.ts`.

- [ ] **Step 1: Re-check** every item of this task (K5); for 244-d, 247-a, 187-a write down why the code is unreachable (Review Focus 2).
- [ ] **Step 2: Write the failing test** for 255-a: `inReach` pinned on the boundary days both callers use today (the day before, the first, the last
  and the day after the reach), with values read from the two current implementations; run it against `split-decisions.ts`'s `inReach` (it passes) and
  assert `hold-adjusted.ts`'s current logic gives the same answers on the same cases before replacing it. If they differ on any case, stop: it is
  not a cleanup.
- [ ] **Step 3: 171.1**: make `assume()`'s switch on the order type exhaustive (a `never` check), so a fourth order type fails `bun run typecheck`.
- [ ] **Step 4: Implement** the other items: unexport `IbTrace` if nothing outside uses it; one `Intl.DateTimeFormat` per module in `yahoo.ts`; name
  the kinds in `split-check.ts`; one `cycleAssumes`; `hold-adjusted.ts` calls `inReach` and its long line is wrapped; the `today: '' as ISODate`
  placeholder replaced by the value it stands for or a type that does not need it; the unreachable clamp, key and branch removed; `ReplaceEnv.notify`
  narrowed to its use; the 143-d moves.
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, the DB run. Expected: 0 fail; no expectation changed.
- [ ] **Step 6: Docs**: update `Code:` lines naming moved or removed symbols; `bun test scripts/agentic-docs.test.ts`.
- [ ] **Step 7: Commit** `refactor: G14a dead code and copies in packages and domain`

### Task 3: Wiring, small reads and comments

**Files:**
- Modify: `apps/server/src/wire/capture.ts` (`onStatus`, 171.5), `apps/server/src/main.ts` (148-a, 240-a), `apps/web/src/pages/Settings.tsx` (148-b),
  `apps/server/src/pipeline/ib-morning-state.ts` (`noticeOnce` pruning)
- Modify (comments): `apps/server/src/pipeline/ib-day.ts` (161.22), `apps/server/src/pipeline/close.ts` (161.24), `apps/server/src/domain/ib/corrections.ts`
  (230-a), `apps/web/src/api.splitcalendar.ts` (230-b), `apps/server/test/ib-day-fixture.ts` (161.56)
- Test: `apps/server/test/ib-morning-state.test.ts` (create or extend)

**Interfaces:**
- Produces: `noticeOnce` keeps only today's keys after a call on a new day (its signature unchanged); the vision timeout bounds exported once
  (from wherever the server validates them, re-used by `Settings.tsx` through the web's shared constants; the builder picks the module that both may
  import without `apps/web` importing `apps/server`: if none exists, keep the literals and record it as moot).

- [ ] **Step 1: Re-check** each item (K5). 171.5 now includes the per-MR-run `deps.today()` read added by MR wave 1.
- [ ] **Step 2: Write the failing test** `noticeOnce: a key of yesterday is forgotten once today's first notice is asked` (the memory size drops) and
  `noticeOnce: a second notice of the same key today is still suppressed`.
- [ ] **Step 3: Implement** the pruning; `onStatus` reads `today` and the New York time once and passes them; settings read once per capture; the
  start-up chain as one awaited sequence with the same order and the same error handling; the timeout bounds; the five comments rewritten to what the
  code does.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the DB run, and the smoke
  `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`. Expected: 0 fail; smoke OK.
- [ ] **Step 5: Commit** `refactor: G14a wiring reads once, noticeOnce pruned, comments that hold`

### Task 4: Test hygiene and the small test gaps

**Files:**
- Modify: `apps/server/test/ib-fakes-settle.ts` (171.8), the `quietly` users (`apps/server/test/close-splits.test.ts`,
  `apps/server/test/split-recorder-fixture.ts` and the local variants) and `bars-fakes.ts`'s header, `apps/server/test/migration-sql.test.ts`'s `0022`
  test (161.48), the `hangs` helper users (`wire-capture-queue-failures.test.ts`, `wire-capture-queue-timeout.test.ts`, 148-c), the
  `SEEN_AS_EXPECTED_MAIN` users and `cycleSeqOf` in `apps/server/test/ib-fakes.ts` (244-c)
- Test (new cases): `packages/market-data/test/splits.test.ts` (161.47), `apps/server/test/db-price-splits.test.ts` (161.49), the bar cache tests
  (161.50), the corrections and cycles tests (161.51, 161.52 as #161 lists them), `http-ib-owner-split*.test.ts` (161.53), `http-ib-log.test.ts`,
  `IbLogEntry.test.tsx` and the cycles panel test (161.54), `day-close-catchup.test.ts` (161.58)

- [ ] **Step 1: Re-check** each item against #161's text (`gh issue view 161 --json body -q .body`; ids count checkboxes in body order) (K5).
- [ ] **Step 2: Add** the gap tests named in the spec; each must pass against the current code (they pin behaviour). A gap test that fails has found
  a bug: stop and report it, do not fix it here.
- [ ] **Step 3: Implement** the helper merges (one `quietly`, one `hangs`, one `SEEN_AS_EXPECTED_MAIN` fixture, `cycleSeqOf` calling `loggedSeq`, the
  fake `settle` calling `insert`); silence the expected log line of `day-close-catchup.test.ts` as the other tests of the file's kind do.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the DB run. Expected: 0 fail; `day-close-catchup.test.ts` prints nothing.
- [ ] **Step 5: Commit** `test: G14a helper hygiene and the small test gaps`

### Task 5: Test files over 300 lines

**Files:**
- Split by responsibility (each re-measured; only those over 300): `apps/server/test/http-ib-runs.test.ts`, `apps/web/src/pages/Dashboard.test.tsx`,
  `apps/web/src/pages/IbRun.test.tsx`, `apps/server/test/http-fakes.ts`, `apps/server/test/ib-fakes.ts`, `apps/server/test/boot-sweeps.test.ts`,
  `scripts/e2e.ts`

- [ ] **Step 1: Measure** `wc -l` of each and record the `bun test <file>` pass count of each test file before.
- [ ] **Step 2: Split** each over 300 lines into files named by what they test (for example `http-ib-runs-create.test.ts`); `scripts/e2e.ts` moves a
  story group into a `scripts/e2e-*.ts` module as the existing ones do.
- [ ] **Step 3: Run** each new file and compare the pass counts (Review Focus 5); `bun test`, `bun run typecheck`, the smoke. Expected: the same
  total per original file; smoke OK.
- [ ] **Step 4: Docs**: paths named in `docs/agentic_dev/` (`Tests:` lines, the testing index) follow the split; the checker passes.
- [ ] **Step 5: Commit** `test: G14a split the test files over 300 lines`

### Task 6: The record and the full verification

**Files:**
- Create: `docs/superpowers/followups/2026-12-11-code-cleanups-g14a-followups.md`: per item done, its commit and the test that proves it; the items
  found fixed or moot by K5 with their evidence; the spec's tick list (171.9, 171.10; #161: 4, 6, 7, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 26, 28, 29,
  30, 32, 36, 37, 39, 42, 44, 55, 61, 64; #225's recorder rewrite) each with its commit or reason; the issue edits to make at merge (ticks on #171,
  #161, #236, #240, #244, #247, #255, #228, #143, #148, #187, #230, #238 (`noticeOnce`), #150 item 2); the body of the K1 issue ("Telegram catalog keys
  are not checked: about 55 calls build a key with a template string") ready to paste; anything a task stopped on; verification lines.
- Modify: `docs/agentic_dev/strategies/ib/history.md` (one line: spec, plan, followups)

- [ ] **Step 1: Write** the followups and the history line.
- [ ] **Step 2: Full verification** from the repo root: `bun test`, `bun run typecheck`, the DB run, the smoke. Paste the summary lines.
- [ ] **Step 3: Commit** `docs: G14a followups and the design record`
