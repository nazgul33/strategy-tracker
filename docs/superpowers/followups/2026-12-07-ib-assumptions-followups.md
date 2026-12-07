# IB silent assumption changes (G7): followups

Spec: `docs/superpowers/specs/2026-12-07-ib-assumptions-design.md`.
Plan: `docs/superpowers/plans/2026-12-07-ib-assumptions.md`.
Agent docs: [assumed](../../agentic_dev/strategies/ib/assumed.md), [settles](../../agentic_dev/strategies/ib/settles.md), [web entries](../../agentic_dev/strategies/ib/web-entries.md), [telegram](../../agentic_dev/strategies/ib/telegram.md), [telegram days](../../agentic_dev/strategies/ib/telegram-days.md).

Issues: #165 and #164 close with this work; #200 stays open (the closing list below, with its evidence). #224 (the Korean texts) is referenced, not closed.

## Deploy notes

Read before a deploy on a trading day: replacements may go out.

- **No migration** (the next would be 0042). Server, web, bot and `packages/strategies` change; no `IB_ENGINE_VERSION` change (no stored row is replayed differently; only what an unsettled day assumes changes).
- **A deploy on a trading day between 04:30 and the close runs G6's start-up check.** The take-profit merge (a daily-high take-profit across identical rows now `filled`) and a `no-close` day's early sale now counting can change what an unsettled day assumes, so a run may get "These replace the orders sent earlier today." That is expected.
- **Expect replacements after corrected prices**: a pass, the evening job, the catch-up or a chart read that stores a different close or high for an unsettled day sends the changed orders (replace only). Watch `[ib-after-closes]` in the log (`hook failed:`, `step failed:`, `withdrawal failed:`, `cycle list failed:`).
- **Expect one withdrawn line** when a later candle run lowers today's high below a take-profit already told, or a corrected daily high or close takes back the told take-profit of a past unsettled day (that line names the date).
- **The Korean of every new or changed text goes to the owner's review (#224):** `ib-orders-early-booked`, `ib-orders-early-misfit`, `ib-take-profit-misfit`, `ib-take-profit-withdrawn`, `ib-take-profit-withdrawn-day`, `ib-take-profit-assumed`, `ib-take-profit-assumed-high`, `ib-assumed-flag-no-close-early`, `ib-skipped-provisional`, `ib.assumed.ordersHead`, `ib.assumed.mark.*`, `ib.assumed.dialogHint`, `ib.assumed.dialogHintNoClose`, `ib.assumed.flag.no-close-early`, `ib.settingsNote`, `ib.settingsSaved`, `ib.summary.planBasis`, and the two close-waiting texts re-worded in the final review (they now say "Edit and book" can settle the day before its close is stored): `ib-skipped-unsettled-close`, `ib.blocked.unsettledClose`.

## Where the build departs from the design

The eleven points of the plan's "Where the spec cannot be built as written":

1. **The `highReached` example**: a 09:30 candle at 50.20 would reach the 04:30 row's 50.00 and rule 1 would judge it `filled`; the test uses a candle at 49.80 (high 51.40 gives true, 50.80 false).
2. **The repository test** is `apps/server/test/db-bars-changed.test.ts` (not `repos-bars-changed.test.ts`), named as the DB-gated files are and self-skipping without `TEST_DATABASE_URL`.
3. **`HttpRepoSurface` is not edited**: the hook rides inside the repository object; `getRepos(db, opts)` and `getBarRepos(db, opts)` take it.
4. **`logRow` leaves out** `closePendingDay` and every `assumedDays[].book`; the rows' `highReached` is written with the rows (a mark, not a figure: the log check compares `FIELDS` only).
5. **The web wire shapes**: `IbAssumedRowDto.highReached?`, `IbAssumedDayDto.book?`, `IbPlanDto.closePendingDay?` and `IbPlanDto.takeProfitBooked?` are optional (the log tab reads logged states that never carry them); the dialog reads `day.book ?? day.rows`.
6. **`Told` and the take-profit view**: `IbTakeProfitView.settled: boolean` becomes `kind: 'assumed' | 'settled' | 'misfit'`; the renderer picks `ib-take-profit-${kind}`.
7. **`ibAssumeDay` with a null close**: a limit buy stays `not-filled`; a limit sell that is not the judged take-profit is `uncertain`.
8. **`/orders` and `takeProfitBooked`**: `earlyToday` passes `takeProfitBooked` from the parts' booked take-profit fills dated `today` (the order day after 16:00 is the next trading day).
9. **The withdrawn line when the newest sent row has no placed limit take-profit**: no line, the mark is kept.
10. **`telegram.md` and the 25 KB cap**: Task 3 moved "The take-profit line" to `docs/agentic_dev/strategies/ib/telegram-days.md`.
11. **The smoke's hook**: `scripts/e2e.ts` was at 300 lines; the holder `e2eDaily` (and `spiedHook`) is in `scripts/e2e-ctx.ts`.

The controller's rulings and authorised changes while the plan ran (`.superpowers/sdd/2026-12-07-ib-assumptions/progress.md` is the record):

- **F6 (the 25 KB cap of `assumed.md`)**: Task 8 moved "A fill has a place in its day" and "How each path sets a fill's place" unchanged to `docs/agentic_dev/strategies/ib/settles.md`; the links, the Scope and Main code headers and two rows of the IB index followed.
- **F8**: `README.md` (the owner's document) is not edited; the passages the tasks found stale are listed below under Left open.
- **A null close reads no high** (Task 1's review): `ibAssumeDay` with a null close implies a null high.
- **Re-ticking a likely order restores its prefill**, and ticked close lines keep the order sent (Task 6's review; the controller's call beyond the spec's "at the order's price"). Two of Task 6's own new tests were adjusted to the placement rule.
- **The full mark list** is pinned in `apps/server/test/http-ib-settle-by-hand.test.ts` (Task 5's review: the assertion tightened to the whole list; the older-cycle case named).
- **`HIGH_LINE` in `apps/server/test/ib-after-closes-withdraw.test.ts`** (authorised, Task 7): the twin of the listed day-high literal; "once the day's close is counted." becomes "once the day is over.".
- **A misfit not seen in a candle tells nothing** (Task 7's review): `notifyIbTakeProfit` tells a `misfit` early day only when a candle shows its price.
- **The smoke's 16:30 story** is called from `checkCandlesEnd` (the run is closed there as its last act) and the corrected-close story (`checkCorrectedClose`) runs after `checkAssumedEnd`.
- **`as const` on `kind: 'settled'`** in the two array-literal views of `packages/telegram/test/ib-take-profit.test.ts` (type only, no assertion changed).

## Known limits

The spec's "Left open" list:

- **D1 and other paths.** A changed close of a settled day sends nothing, even when today's orders move by another path (the last close in the message, reverse mode's five-day star price, a provisional reference). The run page shows the orders as differing and "Resend" sends them. If the owner wants those resent, the filter of decision 1 is one condition to drop.
- **An assumption that moves while today's orders do not** is told by nothing but the next orders message's assumed-day block (D1: no separate notice).
- **The marks on the day not counted yet are weak**: with no close, only the take-profit (candles) and a MOC (always fills) can be judged; every LOC reads "Not known".
- **Earlier rows replaced the same day are not listed** in the dialog; an order placed from an earlier message and never cancelled is a free line.
- **`ib-orders-early-booked` does not compare shares**: after a complete take-profit fill it still says "only for shares that order did not sell".

What the plan, its reviews and the execution added:

- **A withdrawn line needs a placed take-profit on the newest sent row** (it names the price); with none, the mark stays.
- **Two withdrawn lines at worst** when a candle run and a close write race on one day.
- **The withdrawn line's reason ("corrected price data") is also sent when rule 3 stops applying**: regular candles stored later for a day first judged by its high alone make the price no longer reached by that rule, and the line still says the price data was corrected.
- **A day-high line told at 17:00 from the close's high can be withdrawn later** when the bar cache writes a slightly lower high for the day (the two data sources differ).
- **The after-closes hook drops the reported dates before the earliest latest-cycle start** of the ticker's active or paused runs before any per-date query (a long bar-cache backfill asks nothing); a cycle list that cannot be read is logged and leaves the dates as they are.
- **A bar-cache write followed by a quote rewrite can send two replacements** (Task 2); **queued after-closes steps are lost on a restart** (F18; the next changed write or "Resend" sends).
- **The day-price writers read, then write, without a lock**: two racing writers can miss one change report (stale orders until the next send).
- **`notifyIbTakeProfit` loads the parts of every active or paused run on every candle run** (once each); a run whose load throws is logged every 30 minutes.
- **A misfit day takes the `take-profit` mark**: if the owner later fixes the fills so the sale fits, the take-profit line is not told again for that day (the resent orders message's early line still covers it).
- **The "Filled as assumed" refusal check (`leftDays`, `apps/server/src/domain/ib/settle.ts`)** compares flags and day fills but not the early sale: a press could turn a no-close day's early sale from assumed to misfit unrefused (the books stay the same).
- **The 15:00 final message (`ib-unsent-final`) does not repeat the provisional-orders reminder** (`ib-skipped-provisional`).
- **The Pending tab's day tables (`IbAssumedDayTable`, `ib.assumed.outcome.uncertain`: "no stored price of the day reached it") and the `assumed-uncertain` explain step stay untrue for a `highReached` row**; the new mark is in the dialog only. A G12 wording item.
- **`ib.fill.settlesOpen`** ("wait for the close and use Edit and book"; ko "종가가 반영될 때까지") is slightly stale now that "Edit and book" opens at the close. A G12 and #224 item.
- **While a split breaks the books (`split-books`)** the assumed days up to the failure still read `misfit` on the Pending tab: a G12 wording note (164.4).
- **200.15, N3, 200.17 and 164.1 to 164.3** are limits kept, one line each in [assumed](../../agentic_dev/strategies/ib/assumed.md#known-limits).
- **The DB suite flaked once** (4 uncaptured failures in one run right after the smoke during Task 3; reruns clean; not attributable to this work, G3 and G6 saw similar unreproduced flakes). The final run below was clean.

## Left open

- **For the owner, `README.md` (the owner's document) is stale in these places and is the owner's to change** (line numbers at 7648c6f; the build did not edit it):
  - Lines 234 to 235 ("**Edit and book** (Pending tab): change the fills to what your broker shows, add or remove lines, then book."): the dialog also lists every order the app sent that day with a mark (Likely filled, Unlikely to have filled, Not known and its reasons) and a tick; likely ones start ticked with their line, ticking any other adds a line at its price.
  - Line 262 ("A take-profit the app shows as "uncertain" (no stored price of the day reached it)…"): in the dialog the word is "Unlikely to have filled: no stored price of the day reached it", or "Not known" with its reason (the day's high reached it but not while the order was live; the close is not stored yet; no high stored). The Orders and day tables still say "uncertain".
  - Lines 296 to 298 (the plan basis line "Today's orders were computed from the position before today's fills: 98 shares, cash $5,131.20, average $60.86."): the text is now "Mode, T, the star figures, the unit or daily budget and this day's orders are worked out from the position before today's fills: 98 shares, …". No README passage names the fee-rate note.
  - Lines 303 to 304 ("The day is not one of the days to settle yet: "Filled as assumed" and "Edit and book" work once the evening's close is stored."): "Edit and book" now works on that day before its close (its own button on the not-counted-yet line); "Filled as assumed" still waits.
  - Lines 307 to 309 (the quoted assumed line ending "…there once the day's close is counted."): it now ends "…once the day is over."
  - Lines 324 to 326 (the booked line "Today's take-profit is already booked as filled. Do not place the take-profit below."): it now reads "Today's take-profit already has a booked fill. Place the take-profit below only for shares that order did not sell."; it also shows with no stored candle at all, and on `/orders`.
  - Lines 325 to 334 ("Nothing is assumed, and no line is sent, when the run's books do not hold with the sale" and "Nothing is said when nothing is assumed (… or a take-profit that does not fit the run's fills)"): a misfit sale now gets a line in the orders message (`ib-orders-early-misfit`) and is told once as `ib-take-profit-misfit` when a candle shows its price. A told take-profit taken back is withdrawn with a line.
  - Lines 337 to 339 ("use **Edit and book** once the day's close is counted. Before that there is no way to say it did not fill; the figures carry the assumed sale until then…"): "Edit and book" on the not-counted-yet day says it before the close is stored, and the early sale stops counting once the day is marked.
- **A search for the largest consistent set of assumed days** (164.1 to 164.3) is not built; reopen on a real case.
- **200.10** (a fill's place shown only in the dialog; the box cannot move an old fill) and the Pending tab's wording items are G12.
- **The Korean particles and review** of the new texts: #224.

## Measured

At 7648c6f (the head of Tasks 1 to 12), `export PATH=$HOME/.bun/bin:$PATH`:

| Run | Baseline (`main` 3937b30 plus the spec) | G7 |
| --- | --- | --- |
| `bun run typecheck` | clean | clean |
| `bun test` | 8320 pass, 420 skip, 0 fail | 8425 pass, 426 skip, 0 fail (8851 tests, 880 files) |
| DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) | 8687 pass, 0 fail | 8797 pass, 0 fail (880 files) |
| Smoke (`scripts/e2e.ts`) | 1480 | 1500 (+9 the corrected-close story of IBAQ, +11 the 16:30 story of IBCN); not rerun by Task 13 |
| Demo seed | 195 checks | 195 checks (the controller at 7648c6f, absent first, dropped after) |

The blast radius, as the plan measured it with a throw-away prototype (see "How the blast radius was measured" in the plan): `bun test` 72 tests in 29 files failed before the listed edits (104 failing assertions counted with a soft `expect`), by cause: `highReached` on the engine's rows 27; the withdrawn lines 1; the server shapes and the logged state (`highReached`, `book`, `closePending`, `takeProfitBookedOn`) 30; `settleByHand` on the not-counted-yet day 2; the dialog's list 7 tests; the early lines and the take-profit line's kind (nine test files, 15 of their assertions only through a type fixture); the `no-close` early sale and one early line per day 3 tests; the web wording 5; the catalog order rule of `apps/web/src/catalog.test.ts`. The DB suite had the same failures and no DB-only failure; the smoke had no assertion change; the demo seed none.

- **Final checks** (after the final review's fixes, `c39d3df`): `bun run typecheck` clean; `bun test` 8426 pass / 426 skip / 0 fail; the DB suite 8798 pass / 0 fail (three clean runs by the controller, one of them right after the smoke; the fix round saw one run with 4 uncaptured failures, the known flake); the smoke `e2e OK — 1500 assertions passed`; the demo seed 195 of 195 checks (scratch database `st_demo_ib_g7` dropped).

## The PR's closing list, with evidence

Every item of #165, #164 and #200 is mapped below to the work that covers it. The items are the issue bodies' own, in order (the triage's numbering).

### #165 closes

- **165.1** (a past day's assumption can move with no word): decision 1. A changed close or high of an unsettled day sends the changed orders through the gained-candles step; a settled day never moves or resends. `apps/server/test/ib-after-closes.test.ts` ("a corrected close of an unsettled assumed day stored after the 04:30 send sends the replacement once", "a corrected close of a day settled by a mark, or by a typed LOC fill, sends nothing", "a booked take-profit fill leaves the day assumed: its LOC buy flips with the new close and resends; the booked fill is untouched", "the same figures stored again send nothing"), `apps/server/test/ib-after-closes-withdraw.test.ts`, `apps/server/test/db-bars-changed.test.ts` (the repository reports), the smoke's IBAQ story (`scripts/e2e-ib-assumed-closes.ts`, `checkCorrectedClose`). The split part ("or a split is recorded later") was G3's. **Covered by the owner's decision, not in full as the issue's "possible direction" reads**: the issue suggests a notice whenever a close or high changes an unsettled day; the owner chose D1 (resend only when today's orders change, no separate notice), so an assumption that moves while today's orders do not is told only by the next orders message (a Known limit above). The owner's decision is the spec's.
- **165.2** (a fee-rate change re-prices unsettled assumed fills): the web note and the saved text say so. `apps/web/src/components/ib/IbSettingsModal.test.tsx` ("says what applies when", "shows the saved view with Close after a successful save").
- **165.3** (a day whose only orders were provisional is never assumed): the run-created-after-04:30 and split-hold cases were G1's (the provisional plan sent from 04:30 is a `resend` row). The case left, a provisional row written before 04:30 on a day the 04:30 pass skips or holds, gets the line `ib-skipped-provisional` on the skip and hold messages (N5). `apps/server/test/ib-day-skip-provisional.test.ts` ("a skip after a pre-04:30 provisional row ends with the provisional line, and the day stays unassumed", "the split hold of the pass (the closes moved like a split) ends with it; without a provisional row it does not", "the jump hold of the pass (a stored pre-market price that moved like a split) ends with it; without a provisional row it does not"), `packages/telegram/test/ib-skipped-provisional.test.ts`.
- **165.4** ("sent" means logged): G6 (`apps/server/test/ib-day-undelivered.test.ts`). **165.5** (`resend` with `send: false` on a final plan): #208.

### #164 closes

- **164.1 to 164.3** (which day gives way is a rule, not a search: the newer day is flagged though an older one was the cause; two fills that fit only together can both be dropped; a wrongly flagged day keeps the run waiting and can refuse "Filled as assumed" with `ib-settle-flagged-first`): accepted as limits, no code change; `daysThatGiveWay` is unchanged and the limit is a line in [assumed](../../agentic_dev/strategies/ib/assumed.md#known-limits). The issue itself says the search is "worth doing only if a real case shows up". No test (nothing built).
- **164.4** (a split recorded by the provider makes the booked entries fail: every assumed day is flagged and every write is refused until the split is answered or fixed): fixed by G2. The plan is blocked `split-books` with the split and the fault named, and every write answers `ib-split-answer-first`, which says what to do: `apps/server/test/ib-split-books.test.ts` ("the plan is blocked split-books and names the split and the fault", "a typed buy is refused ib-split-answer-first", "fix shares and price dated the split day is accepted, and the plan is no longer blocked by the books"). Left, as a note and not a code change: while blocked, the assumed days up to the failure still read `misfit` on the Pending tab (G12 wording).

### #200 stays open

#200's items, in the issue's order, each with its owner:

- **200.1** (`ib-orders-early-booked` too strong after a partial fill): G7, the text. `packages/telegram/test/ib-orders-early.test.ts` ("booked: one line, in both languages").
- **200.2** (no way to say "it did not fill" before the close is counted): G7, decision 2. `apps/server/test/http-ib-settle-by-hand-pending.test.ts` ("books the day not counted yet with lines, and with nothing filled", "its early sale stops counting once marked", "the close stored later changes nothing for that day", "the order day is still refused, and an earlier cycle's day still"), `apps/web/src/components/ib/IbPendingPanelPending.test.tsx` ("has the button in the not-counted-yet line, and it opens the dialog on that day with the no-close hint"), `apps/web/src/components/ib/IbAssumedDialogOrders.test.tsx`, the smoke's IBCN 16:30 story (`scripts/e2e-ib-candles-pending.ts`, `checkClosePendingBook`).
- **200.3** (the "already booked" line needs a stored candle): G7. `apps/server/test/ib-orders-view-early-booked.test.ts` ("no early entry at all: booked", "an assumed or a misfit entry gives way to the booked fill").
- **200.4** (`/orders` says nothing of the take-profit): G6.
- **200.5** (a `misfit` early take-profit is not told): G7. `apps/server/test/ib-take-profit-notice-misfit.test.ts` ("the line is sent with the take-profit mark; a second step sends nothing"), `packages/telegram/test/ib-orders-early-misfit.test.ts`.
- **200.6** (today's candles rewritten take a sale back silently): G7, with no migration. `apps/server/test/ib-take-profit-withdraw.test.ts` ("a lowered candle after a told line sends the withdrawn line once and removes the mark", "a later run that shows the price reached again tells the line again", "a day settled meanwhile with the price still reached sends no withdrawal"), `apps/server/test/ib-after-closes-withdraw.test.ts`, `packages/telegram/test/ib-take-profit-withdrawn.test.ts`.
- **200.7** (a `no-close` day's early take-profit counts as nothing): G7. `apps/server/test/ib-assumed-early-no-close.test.ts` ("a no-close day's candle-seen take-profit is assumed and counts", "it stays when the day stops being the newest finished day, and when the close is stored the day is judged as any day"), `packages/telegram/test/ib-assumed-no-close-early.test.ts`, `apps/web/src/components/ib/IbPendingPanelNoClose.test.tsx` ("says the day's take-profit is assumed filled, with its half hour and session, and has no early line of its own").
- **200.8** (a later entry that contradicts an early sale is accepted): G5. **200.11** (`ib-ref-premarket`) and **200.13** (the log check of a `provisional` row): G1. **200.12** (the waiting message's notices label): G6.
- **200.9** (the summary's basis line says "Today's orders" when none went out): G7. `apps/web/src/components/ib/IbSummaryBasis.test.tsx` ("an early sale counted (books 24 shares, plan 98): the stats are the books' and the line names the plan's figures").
- **200.10** (a booked fill's place shown only in the dialog's box): **open**, G12 (not wording only: it changes what an edit sends and adds a column).
- **200.14** (two true lines for one early day on the Pending tab): G7. `apps/web/src/components/ib/IbPendingPanelEarly.test.tsx` ("has a line only for the order day's early sale", "words the not-counted-yet line with the take-profit when its day is such an early day").
- **200.15** (a price reached in the half hour the orders were written counts) and **200.17** (partial candles, a stopped ticker, the winter 19:00 and 19:30 candles): documented as limits ([assumed](../../agentic_dev/strategies/ib/assumed.md#known-limits)); the candle coverage side of 200.17 is G11.
- **200.16** (a second sent row with the same take-profit switches off the daily-high rule): G7. `packages/strategies/test/ib-take-profit-merge.test.ts` ("two rows with the same take-profit before 09:30 and a price only the day's high shows: filled by the day's high", "a second row with another take-profit keeps the day uncertain", "equal take-profits that are not consecutive (A, B, A) are three parts: a price only the day's high shows stays uncertain").
- **200.18** (a quarter sell typed as a take-profit on a day whose own take-profit did not fill, counted next to the assumed fill; from #163): **open**, its order-day part is #223.7 (G8).

So #200 does not close: open are **200.10** (G12) and the order-day part of **200.18** (#223.7, G8).

### Other notes

- **N2** (a day whose orders never reached the owner is still assumed): decided, no change (D3); the fact is a line in [assumed](../../agentic_dev/strategies/ib/assumed.md#an-assumed-day).
- **N4**: G6's closing list says "167.4 to 167.7: G7"; that is wrong: 167.5 to 167.7 are G8's and 167.4 is G10's. No G7 item.
- **#224** (the Korean review) gets the keys listed under the deploy notes.
