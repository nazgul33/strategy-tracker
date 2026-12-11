# The code cleanups, part A (G14a): followups

Spec: `docs/superpowers/specs/2026-12-11-code-cleanups-design.md`. Plan: `docs/superpowers/plans/2026-12-11-code-cleanups-g14a.md`. Branch `g14a-cleanups` from `main` f7d97c1; commits `a81ce328..` (the plan) to the Task 6 commit.
Ids are `<issue>.<checkbox number in body order>`; lettered ids are the recon's. No behaviour changed: no message, screen, reply, log wording, refusal or stored value; no existing test's expectation changed except where the test is the item (named below).

## Items done: commit and proof

| Item | Commit | What changed | Proof |
| --- | --- | --- | --- |
| NEW-1 one deadlock retry loop | `1ef4d290` | `retryDeadlocks` (`apps/server/src/db/retry-deadlocks.ts`) owns `isDeadlock`, `deadlockBackoffMs`; `barCoverageRepo.add` (keeps its transaction) and the split writer use it, each with its own `sleep`/`random`; attempts stay 5 | `apps/server/test/retry-deadlocks.test.ts` (four deadlocks then a value; the fifth rejects after four sleeps; another error at once; a `cause` deadlock), `db-bar-coverage-lock.test.ts` |
| 255-d (#255) | `1ef4d290` | `retry` alias and the shadowing local gone in `repos-price-bars.ts` | typecheck, bar-job tests |
| 171.7 (#171) `priceHistoryRepo.upsertMany` | `1ef4d290` | off the production repo and `HttpRepoSurface`; the write is `seedPriceHistory` in `apps/server/test/price-seed.ts` | `apps/server/test/repo-surface-types.test.ts` (the item itself: one `@ts-expect-error` added), `bun run typecheck` finds no `src` caller |
| 236-a (#236) `priceSplitRepo.record` | `1ef4d290` | off `PriceSplitRepo`; writer in `apps/server/src/db/split-writer.ts` (`makeSplitWriter`), test helper `recordSplit` in `price-seed.ts` | `repo-surface-types.test.ts` (two `@ts-expect-error` lines, the item itself), the shared split contract cases |
| 171.1 `assume()` exhaustive | `bfee5803` | `switch` on `order.type` with `satisfies never` | typecheck (a fourth type fails), the unchanged assume tests |
| 143-a `IbTrace` | `bfee5803` | unexported from the barrel | typecheck |
| 143-b `Intl.DateTimeFormat` | `bfee5803` | `ET_MINUTES_FORMAT` built once (`packages/market-data/src/yahoo.ts`) | the yahoo intraday tests |
| 143-d `RUN_TRANSITIONS`, `isInt32` | `bfee5803` | `apps/server/src/domain/run-transitions.ts`, `apps/server/src/domain/int32.ts`; `domain/` no longer imports `http/routes` | typecheck, the run tests |
| 143-f `ANSWER_KINDS` | `bfee5803` | `split-check.ts` names `split`, `manual`, `none` | the split-check tests |
| 255-a one `inReach` | `bfee5803` | `inReach(kept, day)` exported from `split-decisions.ts`; `hold-adjusted.ts` calls it | new `apps/server/test/split-reach.test.ts` (written first, green on the old code: boundary days, exhaustive agreement with a verbatim copy of the old walk for days -20..+20, `adjustedHoldSplit`) |
| 255-b, 255-c | `bfee5803` | chain line wrapped; `Tally` exists from the start, `RunState` built after `nyNow` (no `'' as ISODate`) | price-bars pipeline tests |
| 236-b `announced` uses `cycleAssumes` | `bfee5803`, `c9e4fa65` | one function, now in `apps/server/src/domain/ib/split-cycles-rule.ts` (moved in Task 3 so `market/` does not import `wire/`; `wire/split-cycles.ts` keeps `cycleStartsOf`) | `split-recorder-announce`, `split-recorder-alone`, `split-cycles` tests (import updated) |
| 247-a `asOfDay` clamp | `bfee5803` | `refuseClosed(run)` then `orderDay(deps.now)`; `asOfDay` differs from its day only when `closedOnOf(run)` is non-null, which needs `status === 'closed'` | the ib settings tests, unchanged |
| 171.5 `/status` clock | `c9e4fa65` | one `today` in `onStatus` (the per-run `today()` reads are now one read; `today` and `nyNowOf` are still two) | the capture and status tests, unchanged |
| 148-b vision timeout bounds | `c9e4fa65` | `packages/core/src/vision-timeout.ts`; `deps.ts` re-exports; `Settings.tsx` reads them | the settings tests |
| 240-a start-up chain | `c9e4fa65` | one `void (async () => { await runIbStartupPass; await runIbStartupResend })()` after `startJobs(` | `apps/server/test/main-boot-order.test.ts` (its two source-shape pins rewritten: the item itself) |
| noticeOnce (#238) | `c9e4fa65` | `noticeOnce(repos, key, day?)` drops keys of an earlier day when called with a day; `ib-day.ts`, `evening-closes.ts`, `ib-market-closed.ts` pass `today` | new `apps/server/test/ib-morning-state.test.ts` (same-day second notice suppressed; yesterday's key forgotten; a key with no day kept; separate repos separate memories) |
| 161.24, 230-a, 230-b, 161.56 comments | `c9e4fa65` | `fetchCloseOutcome` never throws; `addIbCorrection` lists its three refusals; `api.splitcalendar.ts` sort order; `ib-day-fixture.ts` points to `broadcast.test.ts` | docs checker |
| 171.8 (#171) | `ac70cd15` | `makeIbSettleFake` takes `addFill`, the one body in `ib-fakes.ts` | the fake's tests, unchanged |
| 161.48 | `ac70cd15` | one `quietly` (`split-recorder-fixture.ts`); `bars-fakes.ts` header; `journalOf` file-level | the suites that use them |
| 148-c `hangs` | `ac70cd15` | one, in `wire-capture-question-fixture.ts` | both queue tests |
| 244-c | `ac70cd15` | `SEEN_AS_EXPECTED_MAIN` in 7 web test files; `cycleSeqOf` removed (`loggedSeq`) | the web tests; `ib-fakes.ts` 300 to 291 lines |
| 161.58 | `ac70cd15` | `day-close-catchup.test.ts` silences and asserts the one line | `bun test` prints nothing from it |
| 161.47 | `ac70cd15` | `packages/market-data/test/splits.test.ts`: an events block without `splits` | itself |
| 161.49 | `ac70cd15` | `apps/server/test/split-writer-retry.test.ts` (4 tests) drives `recordGroup` over a fake db whose `transaction` throws; a comment in `db-price-splits.test.ts` points to it (a real deadlock cannot be forced) | itself |
| 161.50 | `ac70cd15` | `bars.test.ts`: a transport failure of the newest request propagates, nothing covered | itself |
| 161.51 | `ac70cd15`, `e4a82cd9` | `http-ib-split-answers-denial.test.ts`: dateless "no split" denies the older split (201), the take-back from a cycle with only that marker, the `ib-cycle-ends` refusal, `ib-cycle-closed` take-back; Task 5 added the `landing` take-back after a settle ended the cycle (`http-ib-split-cycle-end.test.ts`, 422 `ib-cycle-closed`, nothing written) | itself |
| 161.52 | `ac70cd15` | `ib-cycles.test.ts`: an unanswered split before the end morning that met no shares holds the next cycle | itself |
| 161.53 | `ac70cd15` | `http-ib-owner-split-ticker.test.ts`: lower-case ticker runs | itself |
| 161.54 | `ac70cd15` | `http-ib-log.test.ts` asserts the PATCH answers 200; `IbLogEntry.test.tsx` asserts the named button's absence; the cycles panel test asserts the request | itself |
| Test files over 300 lines (171.12, 240-b) | `f2a2d991` | 17 files split by responsibility (list and counts in the Task 5 report; passes equal before and after per file; smoke 1701 assertions before and after); `scripts/e2e.ts` 308 to 281 with `scripts/e2e-order-cancel.ts` | per-file counts |
| `fetch` leak in `IbRunCyclesPanel.test.tsx` | `e4a82cd9` | `restoreFetch()` before the second `installFetchStub` | 7 pass |

## Found fixed, moot or kept by the K5 re-check

- **143-c `isDuplicateKey`**: fixed already. One definition in `apps/server/src/db/duplicate-key.ts`; `grep` finds no second `function isDuplicateKey`. Nothing rebuilt. (143-c2 `INSERT IGNORE` hiding truncation is K4.)
- **228-b `ReplaceEnv.notify`**: moot. `tellSplitFraction` calls `broadcastNotice(env.notify, null, ...)` and `httpNotify` gives `BroadcastDeps<number>`, so the widening is needed; the three env-building tests (`ib-split-fraction`, `ib-day-split-jump`, `ib-day-skip-provisional`) pass both `today` and `now`.
- **161.22** `planRun` comment: the `planRun` retry comment was accurate; the comment at the split-pending skip said nothing is read or stored, but `skippedDay` calls `ensureCycle`, may insert a hold and inserts a `skipped` log row. Reworded in G14a (final-review fix); ticked as done in G14a.
- **161.54's first-day test**: exists (`ib-cycle-days-seq.test.ts`: `cycleOfLog(..., { tradeDate: M })` is cycle 2 and `logStanding` checkable).
- **244-d `ib-cycle-end-why-rows-waiting`**: kept. `renderIbCycleEndBlocked` builds ``ib-cycle-end-why-${d.why}`` and its view type allows `'rows-waiting'`; `packages/telegram/test/ib-cycle-end.test.ts` pins its en and ko text, so removing the key changes a test. No Telegram press raises it today (`rows-waiting` is created only in `settleFirstEnd`, called from `guardWrite` and `settleByHand`; presses use `settleAsAssumed` and `addIbCorrection`). Reachable through `d.why`. To remove it: the key, the renderer test, narrow `IbCycleEndBlockedView.why`.
- **187-a `isIbEdited`**: kept. One guard, `detectedAt === null`, live for rows written before migration 0026 (`detected_at` added with no backfill); `reviewOf` shares it; `ib-pending-review.test.ts` pins it.
- **148-a settings read twice per capture**: deferred. Reading once changes the `CaptureRouteDeps` shape (12 test files build it) and `main-boot-order.test.ts`, which pins both getters as "read on every capture". Two cheap reads in one tick; not worth changing pinned tests.
- **171.7's "high normalised twice"**: the second half was fixed by G9.
- **161.48's other `quietly` variants** (`ib-pending.test.ts` returns `string[]`, `ib-day-assumed-split.test.ts` returns `T`, `split-calendar-refusal-fixture.ts` `quiet`): kept; merging changes what their tests read.
- **`noticeOnce` close-catchup keys**: `closes-gave-up|<ticker>|<since>` pass no day and are never pruned (`since` is the newest stored close; a date parsed from the key would drop it early and re-notify). One small key per gap.

## The tick list (spec), each with its reason

| Id | Reason |
| --- | --- |
| 171.9 | all logged sends go through `sendIbOrders`/`sendIbOrdersFrom` (recon) |
| 171.10 | no reopen since G5 (recon) |
| 161.4 | the retry comment of the split writer points at `barCoverageRepo.add`'s (`repos-price-splits.ts`; now one `retryDeadlocks`, `1ef4d290`) |
| 161.6, 161.7, 161.9, 161.61 | G3 (the recorder rewrite) |
| 161.11 | `corrections.ts` freezes before `answersSplit` (recon `corrections.ts:138-146`) |
| 161.12 | G3/G12 |
| 161.14, 161.15 | G2 |
| 161.16 | `ibStillAssuming` in `wire/split-notice.ts` |
| 161.17 | G2 |
| 161.18, 161.19 | moot: no reopen; the take-back is refused `ib-cycle-closed` (pinned by `http-ib-split-cycle-end.test.ts`, plus the `landing` case of `e4a82cd9`) |
| 161.20 | the `landing` doc comment is current |
| 161.26 | G8 |
| 161.28 | moot: the paged log route is 404 |
| 161.29 | `splitsAfter` drops denied splits (`view-cycles.ts`) |
| 161.30 | `view.ts` uses `ibCloseAt` |
| 161.32 | moot (recon) |
| 161.36 | `ibOrderButtons` filters `effectiveOn <= plan.date` |
| 161.37 | `wire/ib-actions.ts` reads before booking |
| 161.39 | the renderer is outside the `try` (`split-notice.ts`) |
| 161.42 | the banners await `onChanged` |
| 161.44 | G10 sends `laterSplits` with `afterClose` |
| 161.55 | `market/known-splits.ts` removed by G3 |
| 161.64 | the `AGENTS.md` text is gone |
| #225 recorder rewrite | G3 Task 16 (the "Cleanup for later groups" bullet: the recorder's rewrite of a `last-close` row; the type value and the `ref-fallback` warning are G14b's B1) |

Verification of the ticks is the recon's (`g14-scope.md`, on e5736fc, re-read on f7d97c1 by the controller); G14a added no code for them.

## Issue edits to make at merge

Replace `<sha>` with the merge's squash commit. A tick is the checkbox changed to `[x]`; #143 and #148 have plain bullets with no checkboxes, so append ` (done in <sha>)` or strike the bullet through, as #148 already does for its fixed line.

**#171** (not closed: 2, 3, 4, 5, 6 stay open; 2, 3, 4 are G14b's B3, 5 is partly done, 6 is K4)
- [x] `limit` is handled by fall-through in `ibAssumeDay` ... a fourth order type should be a compile error there. (171.1)
- Not ticked: `/status` reads the clock twice (`wire/capture.ts`). (171.5) Comment: "the per-run `today()` reads are now one read (G14a); `today` and `nyNowOf` are still two reads."
- [x] `priceHistoryRepo.upsertMany` has no production caller left; the high is normalised to null twice ... (171.7; the normalisation half was G9)
- [x] The fake's `settle` repeats the body of its `insert` ... (171.8)
- [x] `pipeline/ib-day.ts` and `wire/ib-orders.ts`: check that every orders send goes through `sendIbOrders`. (171.9, found fixed)
- [x] When a write reopens the cycle before the latest, `after.sent` was loaded from the removed cycle's start ... (171.10, moot)
- [x] `apps/server/test/http-ib-runs.test.ts` (339 lines, 386 before #162), `apps/web/src/pages/Dashboard.test.tsx` (344), `scripts/e2e.ts` (300), `apps/server/test/http-fakes.ts` (294), `apps/web/src/pages/IbRun.test.tsx` (300). (171.12; `http-fakes.ts` and `IbRun.test.tsx` were at or under 300, not touched)
- Left open: "`assumption()` is computed several times per read", "`sliceOf` builds `bookedSliceOf` twice", "The dashboard's repository type extends the IB load repos", "`firstFailure` ... judges each prefix".

**#161** (not closed). Tick: 4, 6, 7, 9, 11, 12, 14, 15, 16, 17, 18, 19, 20, 26, 28, 29, 30, 32, 36, 37, 39, 42, 44, 55, 61, 64 (the ticks above) and, done in G14a: 22, 24, 47, 48, 49, 50, 51, 52, 53, 54, 56, 58. Exact texts, in body order:
- 4 `The retry comment in \`priceSplitRepo.record\` could point at the same comment in \`barCoverageRepo.add\`.`
- 6 `A split the refresh answer lists that cannot be written after the reported split of that refresh was recorded ...`
- 7 `A recorded ratio is compared with the reported one only for the splits the request itself reports ...`
- 9 `The recorder awaits the owner notice inside the price request ...`
- 11 `\`GET /corrections\` computes \`answersSplit\` without first freezing an ended cycle ...`
- 12 `A "no split" answer to a hold, dated on the day of a recorded split from before the latest cycle ...`
- 14 `Removing an owner's split checks the other runs' answers without holding their locks ...`
- 15 `Entering a split by hand is refused with \`ib-split-breaks-run\` whenever another live run's books fail ...`
- 16 `The split notice lists an IB run whose latest cycle started after the split day as assuming the split ...`
- 17 `\`IbCorrectionDto.recordedRatio\` was added next to \`ratioMismatch\` ...`
- 18 `On a write that reopens the previous cycle, the lookup of which split a correction answers ...`
- 19 `Taking back the answer a cycle ended on removes the cycle row and the answer in two writes ...`
- 20 `The doc comment of \`landing\` (\`domain/ib/entry.ts\`) does not mention that \`belongs\` is also used when an answer is taken back.`
- 22 `A comment in \`planRun\` (\`pipeline/ib-day.ts\`) says nothing is read or stored for a run whose split is pending ...`
- 24 `\`askForSplits\` relies on \`fetchCloseOutcome\` never throwing, which its doc comment does not promise.`
- 26 `A log row is assigned to a cycle by its date although it stores its own cycle number ...`
- 28 `The log list route loads the stored closes although it shows nothing from them.`
- 29 `\`laterSplits\` includes splits the run denied.`
- 30 `\`IbRunDetail.lastClose\` is the close as stored, while the valuation next to it is converted.`
- 32 `In the upgrade step (\`market/known-splits.ts\`): a throw of the recorder is worded as "the price request failed" ...`
- 36 `Every assumed split gets a button, also one dated after today ...`
- 37 `The button's handler reads the booked ratio back after booking the answer ...`
- 39 `The \`try\` in \`wire/split-notice.ts\` that guards the run lists also covers the renderer.`
- 42 `\`IbSplitBanner\` and \`IbHoldBanner\` clear their busy flag before the page has reloaded ...`
- 44 `\`IbCyclesPanel\` shows the later-split remark for any cycle that carries the list ...`
- 47 `Market data: one split-parsing test asserts only the number of events; no test for an events block without splits.`
- 48 `The \`quietly\` helper is written twice ...`
- 49 `\`db-price-splits.test.ts\`: the concurrent test reaches the retry only some of the time.`
- 50 `Bar cache: no test of its own for a transport failure of the newest request while older gaps are uncached.`
- 51 `Corrections: no success test for a dateless "no split" that denies a recorded split on a held run ...`
- 52 `Cycles: no test pins that an unanswered split dated before the end morning that met no shares still holds the next cycle.`
- 53 `Owner's split: every test uses the ticker \`TQQQ\` ...`
- 54 `Log: the paused cases of \`http-ib-log.test.ts\` do not assert that the pause succeeded ...`
- 55 `Upgrade step: two branches are untested ...`
- 56 `\`ib-day-fixture.ts\` cannot tell a send without the third argument from one that passes \`undefined\` ...`
- 58 `\`day-close-catchup.test.ts\` prints an expected error line (issue #150, older than this branch).`
- 61 `The recorder's count of pending splits can count one split twice within a pass ...`
- 64 `\`AGENTS.md\` says that when one split of a refresh cannot be written "the reported split included" stays unrecorded ...`
- Left open: 21, 23 and 31 (G14b B2, B3), 25, 27, 33, 38 (K1), 40 and 41 (B4/#260), 45, 46, 59 (K2). Comment to post: "G14a (`<sha>`) ticked the items fixed or moot; 22, 24, 47 to 54, 56, 58 were done there. 38 waits for the typed catalog keys issue (K1); 40 for G14b."
- 161.51, 161.54: ticked in full (all clauses covered; see the table).

**#236** (not closed)
- [x] `priceSplitRepo.record` stays in the production interface as the tests' single-row write ... (236-a)
- [x] `announced` (`apps/server/src/market/split-group.ts`) repeats `cycleAssumes` ... (236-b; the shared function lives in `apps/server/src/domain/ib/split-cycles-rule.ts`)

**#240** (not closed)
- [x] `apps/server/test/boot-sweeps.test.ts` (304 lines) and `apps/server/test/ib-fakes.ts` (~303) are past the ~300-line limit.
- Not ticked: "The start-up chain relies on `runIbStartupPass` never rejecting (`.then(check)`); use `.then(check, check)`". Comment to post: "G14a made the chain one awaited sequence (`c9e4fa65`); it still relies on `runIbStartupPass` never rejecting, as before; the `.then(check, check)` change stays open."

**#244** (not closed)
- [x] `SEEN_AS_EXPECTED_MAIN`'s literal remains in four more test files; `cycleSeqOf` in `ib-fakes.ts` duplicates `loggedSeq`.
- Not ticked: "The Telegram `ib-cycle-end-why-rows-waiting` text is not reachable yet". Comment: "Kept in G14a: reachable through `d.why`, pinned by `packages/telegram/test/ib-cycle-end.test.ts`; no Telegram press raises it. Removal needs that test to change."
- `GET /pending` loads the parts twice: G14b (244-a).

**#247** (not closed)
- [x] `updateIbSettings` keeps an `asOfDay` clamp that `refuseClosed` makes unreachable (kept as defence in depth).

**#255** (not closed)
- [x] The reach logic (the 14-day cut and `tradingDaysBetween` 1 to 5) is duplicated between `apps/server/src/domain/hold-adjusted.ts` and `apps/server/src/domain/split-decisions.ts` ...
- [x] The filter, sort and find chain in `hold-adjusted.ts` sits on one line of about 190 characters.
- [x] The `run` initialiser in `apps/server/src/pipeline/price-bars.ts` uses a `today: '' as ISODate` placeholder ...
- [x] The `retry` alias beside a local closure named `retryDeadlocks` in `apps/server/src/db/repos-price-bars.ts` shadows the export.

**#228** (not closed)
- Not ticked: "Other tests that inject `today` without `now` may still read the real New York clock (only the gate test was fixed)". Comment: "re-checked the three `ReplaceEnv` tests (moot); `wire-ib-status` `/status` tests still read the real hour (#240)."
- Left open: "Deferred review minors: lock tests use 5 ms timers ... `ReplaceEnv.notify` widened ... the merge banner's `gone` note ..." (a compound bullet; `notify` part found necessary, the rest is 228-a and other items). Comment: "`ReplaceEnv.notify` kept: `tellSplitFraction` passes `null`; `<sha>`."

**#143** (plain bullets, not closed; mark done in `<sha>`)
- `packages/strategies/src/infinite-buying.ts` exports `IbTrace` ... (143-a)
- `packages/market-data/src/yahoo.ts`: two `Intl.DateTimeFormat` objects are built per bar. (143-b)
- `isDuplicateKey` is copied from `repos-vr.ts` (the first half of the `apps/server/src/db/repos-ib.ts` bullet; already one definition on `main`; the `INSERT IGNORE` truncation half, 143-c2, stays: K4)
- `apps/server/src/domain/ib/runs.ts` imports `RUN_TRANSITIONS` from `http/routes/runs`; IB imports `isInt32` from `domain/vr/runs`. (143-d)
- `apps/server/src/domain/ib/split-check.ts` tests `kind !== 'cash'` ... (143-f)

**#148** (plain bullets, not closed)
- `apps/web/src/pages/Settings.tsx`, `apps/web/src/i18n/{en,ko}.json`: the time limit's range is mirrored as literals ... (148-b, partly done: the bounds are `packages/core/src/vision-timeout.ts`, but the catalog text in `apps/web/src/i18n/en.json` and `ko.json` still says "5 to 240" and no pin test was added; do not strike it)
- `apps/server/test/wire-capture-queue-timeout.test.ts`: its `hangs` helper is a copy ... (148-c)
- Left open with the reason: `apps/server/src/main.ts`: each capture reads the settings table twice ... (148-a, deferred: `CaptureRouteDeps` shape in 12 tests and `main-boot-order.test.ts` pins both reads).

**#187** (nothing ticked)
- Left open: `isIbEdited` calls a row with `detected_at` set and a null read side ... edited. Comment: "G14a re-checked: the only guard, `detectedAt === null`, is live for rows written before migration 0026 and pinned by `ib-pending-review.test.ts`; no dead branch. Open as a note on those rows, no code change."

**#230** (not closed)
- [x] `apps/server/src/domain/ib/corrections.ts`, the `addIbCorrection` docstring (about :113), says an answer the hold would not release is refused ...
- [x] `apps/web/src/api.splitcalendar.ts`: the comment says the board's entries come by day, then ticker; the server sorts by day, then id.

**#238** (not closed)
- Compound bullet, tick only the pruning part: edit the issue to split it, tick "The once-a-day run-error memory (`noticeOnce`) is never pruned" and leave open "a run the final pass itself pauses can still get the unsent message" and the listing of paused runs.
- `planRun` and `skippedDay` two near-copies, the `waiting` count: G14b B2.

**#150** (nothing left open: close it)
- [x] `bun test` is not silent. `apps/server/test/day-close-catchup.test.ts` lets one `console.log` ... through (item 2; item 1 was ticked by #256). Close #150 after merge.

Issues that end with nothing open: **#150** only. #171 keeps 5, #161 keeps 12, #236, #240, #244, #247, #255, #228, #143, #148, #187, #230, #238 keep other items.

## K1 issue (to open at merge)

Title: `Telegram catalog keys are not checked`

```
`t(code: string, lang, params?)` in `packages/telegram/src/i18n.ts` takes any string, so a key that is not in the catalog is found at run time, not by `bun run typecheck`. About 55 calls build their key with a template string (for example ``ib-cycle-end-why-${d.why}``, `renderIbSkipped`), so the keys cannot be found by searching for them either. #161 item 38 (`renderIbSkipped`) is one of them.

Why: a renamed or removed catalog key, or a new value of an enum that feeds a template key, breaks only when that message is first rendered.

Candidate: type the catalog keys (a union of the key strings, or a generated type) so `t` takes a key, and give each template-built key a union of its suffixes (`satisfies Record<Why, string>`), so a new value fails the typecheck. The en and ko catalogs stay as they are. Keep it behaviour-neutral: no wording change.

Found by the code cleanups design (G14, decision K1: out of G14a and G14b). Spec: `docs/superpowers/specs/2026-12-11-code-cleanups-design.md`.
```

## Anything a task stopped on

No task stopped. One item was found already done (143-c), two kept (244-d, 187-a), one moot (228-b), one deferred (148-a). Five rulings by the controller: `split-writer.ts`'s single-row mode accepted (the test helper uses it, two branches, no repo method); close-catchup keys unpruned accepted; `cycleAssumes` moved to `domain/ib/`; the extra `landing` take-back test and the fetch restore fix folded into Task 5.

## Deferred minors (for G14b or later)

- Task 3: a comment at `apps/server/src/pipeline/close-catchup.ts` that its `closes-gave-up` keys are never pruned; the boot-order pin in `main-boot-order.test.ts` is string-based.
- Task 5: `apps/web/src/pages/RunDetail.tsx` is 304 lines (source, MR); `docs/agentic_dev/strategies/ib/web.md` is 58 bytes under its cap, so `IbOrdersPanelActions.test.tsx` is not on its `Tests:` line (split the file at the next change; #247 notes the same); the split React test pairs repeat the describe preamble (container, root, `beforeEach`).
- Task 1 concern: `makeSplitWriter`'s single-row mode is used only by the test helper (accepted). Closed by the final review: the `WriteMode` comment, the jitter comment, the `seedingRepos` shallow copy (safe), the `repos-bars.ts` re-export (dropped; its two test importers use `retry-deadlocks.ts`).
- Over 300 lines, left for later: `packages/core/test/fills.test.ts` (387), `packages/strategies/test/mean-reversion.test.ts` (336), `apps/web/src/pages/RunDetail.tsx` (304, source).

## What G14b takes over (spec, "G14b: structural")

B1 the `last-close` reference type and `ref-fallback` (with its migration; also #225's "type value `last-close`" bullet); B2 one builder for the day plan's input and the `waiting` count (#238, 161.21 and 161.23 touch it); B3 `assumption()` once per read (171.2), `sliceOf` (171.3), the dashboard's double reads (171.4, 161.31), `GET /pending` (244-a), `latestForDate` (181-a), `loadIbParts` candles (202-a); B4 the shared confirm step on the web (161.40, K3). Out of both: K1 (the issue above), K2 (161.59), K4 (143-c2, 143-e, 143-h, 171.6, 197-a, 197-b), 161.25, 161.27, 161.41, 161.46, 228-a, 255-e, 230-c. G14b builds on G14a's moves (`inReach`, `retryDeadlocks`, `cycleAssumes` in `domain/ib/split-cycles-rule.ts`, `RUN_TRANSITIONS` in `domain/run-transitions.ts`).

## Verification

Each run from the repo root on the Task 6 head (Step 2 of the plan):

- `bun test`: 9454 pass, 474 skip, 0 fail (9928 tests, 1074 files).
- `bun run typecheck`: clean (`tsc -b`, web, scripts).
- `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`: 9861 pass, 0 fail (1074 files).
- `TEST_DATABASE_URL=... bun scripts/e2e.ts`: `e2e OK — 1701 assertions passed`.
- `bun test scripts/agentic-docs.test.ts`: 28 pass, 0 fail (after the history line; `ib/history.md` is 16,772 bytes, cap 25,600).

After the final-review fixes (head of the `docs:` commit after the `refactor:` one): `bun test` 9454 pass, 474 skip, 0 fail; `bun run typecheck` clean; `TEST_DATABASE_URL=... bun test` 9861 pass, 0 fail; `bun test scripts/agentic-docs.test.ts` 28 pass, 0 fail.
