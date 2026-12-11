# The code cleanups (G14) — Design

Owner's decisions, 2026-12-11. Fix group G14 of the IB issue triage: the code cleanups. `main` is at f7d97c1 (G1 to G12 and G15, MR waves 1
and 2a). The triage never listed G14's items; they were rebuilt from the items tagged G14 in the specs and issues (#171, #161, #238, #225) and
checked against `main`, plus untagged pure cleanups from the other leftover issues.

## Intent and why

Fifteen fix groups left the IB code with copies of one thing (the day plan's input built at eight sites, five copies of the web confirm step,
four `isDuplicateKey`, three deadlock retry loops), values computed several times per read, a dead reference type, comments that no longer hold,
test-only methods on production interfaces and small test gaps. G14 removes them so that the next features change one place, not several.

## The owner's decisions (binding)

1. **Scope C: same behaviour.** Only changes that leave what the owner sees and receives unchanged. Items that change a message, a screen or a
   reply go back to their issues (web ones to #260). The existing tests and the smoke prove the behaviour is unchanged.
2. **Two groups, built in order.** G14a (no risk: dead code, shared helpers, comments, tests, ticks) and G14b (structural: the `last-close`
   removal with its migration, the day-plan helper, `assumption()` computed once and the other double reads, the shared confirm step). Each has its
   own plan, branch and merge. G14a is planned, built and merged first; G14b's plan is written after, on `main` with G14a in it (G14b builds
   on G14a's moves, such as the merged `cycleAssumes` and the shared reach logic).

## Approaches (decision 2)

- **One branch, six tasks by area.** One finish; a large diff whose structural part hides among small items.
- **Two groups (chosen).** The risky part is reviewed and merged on its own; the cost is a second finish.
- **Item by item, one PR each.** Rejected: about 60 items, most a few lines.

## My calls (each with its cost if wrong)

- **K1: typed Telegram catalog keys are out.** About 55 calls build a catalog key with a template string because `t(code: string)` takes any string
  (161.38 is one of them). Making keys checkable is its own change; it gets an issue at G14a's finish. *Cost:* 161.38 stays open until then.
- **K2: the smoke stories #161 asks for are out** (161.59: a pending split, a provider's split replacing the owner's, the wait of a cycle that ended
  on an assumption). They stay on #161. *Cost:* none now.
- **K3: one behaviour change is allowed in G14b.** The shared confirm step waits for the page's reload before it clears its busy flag, as the split
  banners already do (161.42). `IbCorrectionsPanel`'s take-back clears it early today, so a quick second click can post twice. *Cost if wrong:* the
  take-back button stays disabled for the length of a reload.
- **K4: an item touching an error path or a refusal is out** (143-c2 `.ignore()` hiding a truncation, 143-e unguarded `JSON.parse` of log columns,
  143-h the status list outside the per-run guard and `checkCycleEnd` swallowing `RangeError`, 171.6 `firstFailure`'s unreachable prefix, 197-a the
  one raw `db.execute`, 197-b the logged expected split's shape). *Cost:* they stay open on their issues.
- **K5: each item is re-checked on `main` by its builder before it is changed**; an item found fixed or moot is ticked, not rebuilt.

## G14a: no risk

Ids are `<issue>.<checkbox number in body order>`; lettered ids are the recon's for untagged items (`<issue>-<letter>`).

**Code**
- 171.1: `assume()` (`packages/strategies/src/ib/assume.ts`) handles `limit` by fall-through; make the switch exhaustive (a fourth type is a compile
  error).
- 171.5: `/status` (`onStatus`, `apps/server/src/wire/capture.ts`) reads the clock once and passes it down (today 2 + one per MR run).
- 171.7: `priceHistoryRepo.upsertMany` has no production caller: move it off the production repository type into the test fixtures that use it.
- 236-a: `priceSplitRepo.record` likewise (test-only on the production interface).
- 236-b: `announced` (`apps/server/src/market/split-group.ts`) repeats `cycleAssumes` (`apps/server/src/wire/split-cycles.ts`): one function.
- 240-a: the start-up chain in `apps/server/src/main.ts` (`.then(() => runIbStartupResend(...))`) as one awaited sequence.
- 244-d: Telegram `ib-cycle-end-why-rows-waiting` is unreachable: remove it if no code path reaches it (re-check; it was reworded by G12).
- 247-a: `updateIbSettings`'s `asOfDay` clamp is unreachable after `refuseClosed` (`apps/server/src/domain/ib/runs.ts`): remove.
- 255-a: the reach logic of `apps/server/src/domain/hold-adjusted.ts` duplicates `inReach` (`apps/server/src/domain/split-decisions.ts`): one.
- 255-b, 255-c, 255-d: the 171-character chain line in `hold-adjusted.ts`; the `today: '' as ISODate` placeholder in
  `apps/server/src/pipeline/price-bars.ts`; the `retry` alias and the shadowing local `retryDeadlocks` in `apps/server/src/db/repos-price-bars.ts`.
- 143-a: `IbTrace` exported from `packages/strategies/src/infinite-buying.ts` with no user outside: unexport.
- 143-b: `epochToEtMinutes` (`packages/market-data/src/yahoo.ts`) builds an `Intl.DateTimeFormat` per call: build it once.
- 143-c and NEW-1: one `isDuplicateKey` (today in `repos-vr.ts`, `repos-ib.ts`, `repos-mr-runs.ts`, `repos-bars.ts`) and one deadlock retry loop
  (`repos-bars.ts`, `repos-price-splits.ts`, `retry-deadlocks.ts`), in `apps/server/src/db/`.
- 143-d: `apps/server/src/domain/ib/` imports `RUN_TRANSITIONS` from `http/routes/runs` and `isInt32` from `domain/vr/runs`: move both to a neutral
  module.
- 143-f: `split-check.ts` tests `kind !== 'cash'`: name the kinds it means (re-check what it guards).
- 148-a: settings read twice per capture (`apps/server/src/main.ts`): once.
- 148-b: the vision timeout range is mirrored as literals in `apps/web/src/pages/Settings.tsx` (`min={5} max={240}`): read the shared bounds.
- 187-a: `isIbEdited`'s dead branch (re-check).
- 228-b: `ReplaceEnv.notify` widened beyond its use; tests that inject `today` without `now` (re-check both).
- noticeOnce (#238): the once-a-day memory (`apps/server/src/pipeline/ib-morning-state.ts`) prunes days before today.

**Comments that no longer hold**
- 161.22: the comment in `planRun` (`apps/server/src/pipeline/ib-day.ts`) that nothing is read or stored while a split is pending.
- 161.24: `fetchCloseOutcome`'s doc comment says it never throws (its callers rely on it; the code guards every await).
- 230-a: `addIbCorrection`'s doc comment (which answers are refused); 230-b: `apps/web/src/api.splitcalendar.ts`'s sort order (day, then id).
- 161.56: the comment in `apps/server/test/ib-day-fixture.ts` points at `broadcast.test.ts`, which pins the difference.

**Tests**
- 171.8: the fake's `settle` repeats `insert` (`apps/server/test/ib-fakes-settle.ts`).
- 171.12 and 240-b: files over 300 lines split by responsibility: `apps/server/test/http-ib-runs.test.ts`, `apps/web/src/pages/Dashboard.test.tsx`,
  `scripts/e2e.ts`, `apps/server/test/http-fakes.ts`, `apps/web/src/pages/IbRun.test.tsx`, `apps/server/test/ib-fakes.ts`,
  `apps/server/test/boot-sweeps.test.ts` (each re-measured; only those over 300).
- 161.47: a split-parsing test for an `events` block with no `splits` key.
- 161.48: one `quietly` helper; the header of `bars-fakes.ts` names its users or none; the `0022` test reads the journal through `journalOf`.
- 161.49: the concurrent test of `db-price-splits.test.ts` asserts that the retry ran (or forces it).
- 161.50: the bar cache with a transport failure of the newest request while older gaps are uncached.
- 161.51, 161.52: the corrections and cycles test gaps listed in #161 (re-check each).
- 161.53: an owner's split on a run with a lower-case ticker.
- 161.54: the paused cases of `http-ib-log.test.ts` assert the pause; `IbLogEntry.test.tsx` asserts the absent button by name; the cycles panel
  test's name says what it pins.
- 161.58: `day-close-catchup.test.ts` silences the expected log line (#150 item 2).
- 148-c: one `hangs` helper; 244-c: one `SEEN_AS_EXPECTED_MAIN` fixture and `cycleSeqOf` reading `loggedSeq`.

**Ticks** (fixed or moot on `main`, from the recon): 171.9, 171.10; #161: 4, 6, 7, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 26, 28, 29, 30, 32,
36, 37, 39, 42, 44, 55, 61, 64 (each with the commit or reason in the followups); #225's recorder rewrite (G3).

## G14b: structural

### B1. The `last-close` reference type and the `ref-fallback` warning
- Since G1 the only writer of `ib_reference_prices` stores `premarket`, and the owner's query at G3 found no `last-close` row. A migration narrows
  `ib_reference_prices.source` to `enum('premarket')`; a statement edited by hand is pinned in a `migration-sql*` test. The migration refuses
  (fails loudly) rather than truncating if a `last-close` row exists.
- `IbRefPriceRow.source`, `IbRef.source` (`packages/strategies/src/ib/orders.ts`) and the engine's `ref-fallback` path and warning go.
- **Stays:** old `ib_day_logs` rows carry `ref.source: 'last-close'` and `warnings: ['ref-fallback']`, and the cycle view shows them: the web and
  `log-light.ts` labels stay as a legacy read (a `## Removed or legacy` line). `loggedRef` maps a logged `last-close` to the stored-close reading it
  replays today, so the log check of an old row reads as it does now. The simulator's own `last-close` (`ib_sims.ref_source`,
  `apps/server/src/sim/ib-sim-day.ts`) is a live value of another table and stays.
- Tests that insert `last-close` reference rows change to `premarket`.

### B2. One builder for the day plan's input (#238, NEW-4)
- `planView` gets its input built at eight sites: `pipeline/ib-day.ts` `planRun`, `pipeline/ib-day-skip.ts` `skippedDay`, `domain/ib/resend.ts`
  `orderDayPlan`, `domain/ib/view.ts`, `domain/ib/split-hold.ts` `logPaused`, `domain/ib/log-check.ts`, `domain/ib/plan-blocked.ts` `blockedNow`,
  `sim/ib-sim-day.ts`. Five build the same full input (assumed splits, `assumedForPlan(assumption(...))`, split mismatches); `log-check` cuts the
  assumption at the row's day; `blockedNow` and the simulator pass no assumptions.
- One helper builds the full input from the run's parts, cycle and morning plus what differs per site (stored reference or none, the date,
  `waiting`/`waitingClose`, the expected split, the split block, `splitPending`, the assumption to use). `planRun` and `skippedDay` also share the read
  before it (`ensureCycle`, `expectedSplitFor`, `splitBlockFor`). Each site's deliberate difference stays visible at the call: `skippedDay`'s null
  reference and `lastClose: null` while a split is pending, `logPaused`'s missing `waitingClose`, `log-check`'s logged reference, split block and
  expected split.
- The `waiting` count (#238, 161.23): the `[jobs] ib morning` line counts a run still waiting (for example `unsettled`) on a retry pass as `waiting`,
  not `failed`. Log line only; its tests change with it.

### B3. `assumption()` once per read, and the other double reads
- 171.2: `assumption(parts, cycle)` is computed 4 to 6 times per run detail (`sliceOf`, `endsOnAssumption`, the view builders, settle, cycle end):
  compute it once per read and pass it, or memoise it on the parts object for the cycle (the builder's choice; the parts object is per read).
- 171.3: `sliceOf` and `assumedDays` build `bookedSliceOf` twice for a day with fills.
- 171.4 and 161.31: the dashboard reads an IB ticker's closes and recorded splits per ticker and again per run in `loadIbParts`: once.
- 244-a: `GET /pending` (`apps/server/src/http/routes/ib-pending.ts`) loads the parts twice (`openedParts`, then `listIbPending`): once.
- 181-a: `latestForDate` (`apps/server/src/db/repos-ib.ts`) selects the MEDIUMTEXT columns for a presence check: select the id.
- 202-a: `loadIbParts` reads candles for days settled by a fill (re-check).

### B4. One confirm step on the web (161.40, NEW-3)
- `IbSplitBanner`, `IbHoldBanner`, `IbSplitMergeBanner`, `IbCorrectionsPanel` and `IbSettleUndo` (`apps/web/src/components/ib/`) each carry the
  busy flag, the error line, the question `Modal` and the send-then-reload step. One shared piece (a hook or a component) carries them; each
  component keeps its texts and buttons. The busy flag clears after the reload (K3). Accessible names and texts unchanged.

## Goals

- G14a: every item above changed or ticked; no behaviour change; the suites, the DB run and the smoke pass with no test's expectation changed
  except where a test itself is the item.
- G14b: the four parts with the same plans, orders, messages and pages as before (the smoke and the plan, log-check and morning-job tests
  unchanged); the migration pinned; K3's take-back timing tested.
- Issues: the fixed items ticked with their commit; #171 closed if nothing is left; new issue for K1.

## Non-goals and anti-goals

- No behaviour change beyond K3; no wording change; no new feature; `IB_ENGINE_VERSION` unchanged (the engine's output is unchanged).
- Anti-goal: a shared helper that hides a site's deliberate difference (B2). A difference stays an explicit argument at the call.
- Anti-goal: a migration that can lose a row (B1 fails instead).
- Out (K1, K2, K4): typed catalog keys, smoke stories, error-path items, and the behaviour items: 161.25 (an unrecordable split worded as a missing
  close), 161.27 (the log check lists later splits), 161.41 and 161.46 (web, to #260), 228-a (`IbSplitMergeBanner`'s `gone`), 255-e (perf, not
  verified), 230-c (the coverage tool AGENTS.md names).

## Agent docs

Each change updates the topic files whose `Code:` lines name a moved, renamed or removed symbol or file (the checker fails otherwise). Design record:
one line in `docs/agentic_dev/strategies/ib/history.md` per group; followups `docs/superpowers/followups/2026-12-11-code-cleanups-g14a-followups.md`
and `...-g14b-followups.md`. `docs/agentic_dev/strategies/ib/splits.md` is 7 bytes under its cap: split it before adding to it.
