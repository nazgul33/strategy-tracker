# A new T for Infinite Buying, a price trigger for reverse mode, and the bundled issues — Design

Owner's decisions, 2026-12-03 and 2026-12-04; issues #217, #219, #205, #206 and #207. The method: `docs/superpowers/specs/2026-11-28-ib-v4-method.md`
(§§ 3–4, § 10, § 11; decisions D8, D19–D23, D29, D31–D33, D41, D45, D48). Earlier designs this one builds on:
`docs/superpowers/specs/2026-12-03-ib-reverse-threshold-design.md` and `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md`
(and their followups files).

## Intent and why

Today T is worked out fresh each morning from the holding: `T = shares × average / (pool / N)` (D8, `ibT` in
`packages/strategies/src/ib/math.ts`), the normal daily budget is fixed at `pool / N` (D21, D33), and reverse mode is entered by T or by a
cash trigger (`cash < pool / N`, D4/D21) that is switched off after a return (the `returned` flag, D23).

The owner wants T to say how much of the cycle's money has been put to work, in the author's spirit (`B = cash / (N − T)` [P1 p4 §4]),
but driven by money, not by the kind of fill:

- A buy moves T towards N by the share of the cash it used; a sell takes T down in proportion to the shares sold. Fees count (they are
  cash used), sells at a loss cost turns (the cash they return is worth fewer turns than it cost), and nothing about the holding's
  average enters T.
- The daily budget follows: `B = cash / (N − T)`. For a cycle that has only bought, T is exactly `N × (cash spent / starting cash)` and
  `B` stays exactly `pool / N`, fee or no fee: buy-only histories size their orders as before.
- The cash trigger and its `returned` flag go. In their place an optional **price trigger** (#217): a run may also enter reverse mode when
  the last close falls below `average × (1 − accepted volatility range)`, the line the exit test already uses.
- Reverse mode stays on while the price is under that line, the cash cannot buy one share, or T is above the threshold.
- A cash adjustment mid-cycle and a "fix shares and price" that answers no split would make T meaningless, so both are narrowed.

Four small issues of the IB simulator and the reverse threshold are fixed in the same branch (#219, #205, #206, #207).

## Goals

1. T is a running figure of the cycle's fills, kept in the books walk (`ibBooks` / `ibBooksStepper`), so every reader gets the same T.
2. The normal daily budget is `cash / (N − T)`, at most the cash.
3. Reverse mode: entry by T above the threshold or, with the price trigger on, by the close below the line; stay while the close is below
   the line, the cash cannot buy one share or T is above the threshold; reverse buy `cash / 4` at most `cash / (N − T)`.
4. The price trigger is a run setting on the create form, the settings modal and the simulator's form, stored and changed exactly like
   the reverse threshold (run value, cycle opening value, dated change rows, check route, "now / next trading day" question, take-back,
   carry-over, log check, simulator).
5. Cash adjustments only while the latest cycle has no buy (whatever the run's status; never while a cycle waits to be settled), dated
   by the server; a run that ended with no funds is closed by the owner; "fix shares and price" only as the answer to a split.
6. `IB_ENGINE_VERSION` 4 → 5; rows of an older engine are not checkable. Nothing is migrated for T.
7. The method document gets decision D52 and the amended §§ 3, 4, 10, 11, 13 and 14.
8. #219 (each minor decided), #205, #206, #207.

## Non-goals

- No change to the star price, the halves (`T < N/2`), the ladder, the big number, the sells of either mode, the take-profit, the
  reverse star price, the first-day market-on-close sell or D41's "no buy, market-on-close sell" day.
- No change to how the assumed fills are worked out, judged or settled; no change to the early take-profit.
- No data migration of T, no seed, no stored T, no stored morning. Old log rows are shown as logged.
- No history list of reverse-setting changes (one pending change, as today).
- No mid-run change of either reverse setting inside a simulation.

## Anti-goals

- No float anywhere: T stays an exact `IbFrac` in bigint; money stays bigint myriadths and cents.
- T never grows without bound in size: a 730-day cycle must replay in the time it does today (see "Keeping T's fraction small").
- No test is skipped, loosened or weakened. A test whose expected value the new rule changes is rewritten to the new rule with its
  intent kept, and the plan lists every changed assertion under the task that changes it.
- A reverse-setting change never rewrites a morning before the day it applies from; a closed cycle never changes; orders are never sent
  by themselves except on "now" (all as in the threshold design).
- An existing cash or manual correction stored in the database keeps working as it does in the books (only new ones are refused).

## Constraints

- Files under about 300 lines; `packages/*` never import `apps/*`. Near the limit today: `apps/server/src/db/repos-ib.ts` (282),
  `apps/web/src/components/ib/IbSettingsModal.tsx` (248), `apps/server/src/domain/ib/view.ts` (238): the builder splits before adding.
- Every user-facing string in English and Korean (`apps/web/src/i18n/en.json` / `ko.json`, `packages/telegram/src/i18n-ib*.ts`).
- One migration, plain `drizzle-kit generate --name ib_reverse_price` output (`0037_ib_reverse_price.sql`), pinned whole in a new
  `apps/server/test/migration-sql-ib-reverse-price.test.ts`; `0036` and earlier are not edited.
- The fakes (`apps/server/test/ib-fakes.ts`, `ib-fakes-reverse-repo.ts`) do what the repositories do; the shared cases
  (`ib-reverse-repo-cases.ts`) run against both.

## Approaches considered (the owner's picks)

**Where T lives**

- **1A. In the books walk (chosen).** `IbBooks` gains `t: IbFrac`, applied event by event by the walk that builds shares, average and
  cash (`apply` in `packages/strategies/src/ib/books.ts`), in the same order (corrections of a day first, then fills by place, then id).
  Every reader of the books (replay, plan, log check, simulator, cycle view, write checks, dashboard) gets T without a second walk.
- 1B. A separate walk over the same events. Rejected: two walks can drift apart in order or in what they count.

**How the price trigger is stored**

- **2A. Exactly like the threshold (chosen).** The run's current value, each cycle's opening value and a dated change row, each row a
  snapshot of both reverse settings.
- 2B. A plain run setting applied to the whole cycle. Rejected: it would rewrite the mode of earlier mornings.

**How T's fraction is kept small (decided here, see below)**

- A. Exact rational, reduced by gcd. Rejected after a measurement: denominators grow by a factor at every fill; the simulator's
  480-day scale test (`apps/server/test/ib-sim-scale.test.ts`) took 217 s instead of about 2 s.
- B. A fixed denominator (billionths) rounded at every fill. Rejected: rounding at buys breaks the exact "buy-only = `pool / N`"
  property, and ladder prices that sit exactly on a cent (5000 ÷ 8 = 6.25) would drop a cent.
- **C. Turns per cent, rounded only at sells (chosen).** See "Keeping T's fraction small". Measured on a prototype: the scale test ran in
  2.6 s (the bar there is 60 s), and buy-only histories are exact.

## The owner's decisions (as decided)

### 1. The T rule

- T = 0 when a cycle opens (the walk starts at 0 with the cycle's pool as cash).
- Every **buy** fill, in either mode, planned or typed, booked or assumed: `T ← T + (N − T) × used / before`, where `used` is the cash
  the fill took (cost plus fee, exactly what the walk takes off the cash: `roundDiv(price × shares, 100) + feeCents`) and `before` is the
  cycle cash just before the fill. With compounding off the surplus is not cycle cash (the walk's cash never includes it: `start` in
  `books.ts` begins at `cycle.poolCents`). When `before ≤ 0` or `used ≥ before`, T becomes N.
- Every **sell** fill: `T ← T × remaining / (remaining + sold)`, `remaining` the shares after the sell. When the shares before the sell
  are 0 or fewer, or `remaining ≤ 0`, T becomes 0.
- T is at most N and at least 0.
- A split (provider's, owner's or assumed), a "fix shares and price" (`manual`) and a "no split" (`none`) correction leave T unchanged.
- A cash correction leaves T unchanged too (its cash moves the budget, not T). New ones only happen at T = 0 (decision 5); this rule
  says what stored ones do.
- A fee-rate change does not touch T directly. Booked fills keep their stored fee. The fee of an assumed fill is worked out on every read
  at the cycle's rate (as today), so after a rate change the assumed fills' cash used, and with it T, follow the new rate.
- **The fee rate stays the cycle's one value (decided after the builder check).** A fee-rate change re-judges every morning of the
  current cycle with the new rate: the assumed fills' fees (and so cash and T), the order sizing on `B / (1 + fee rate)` (D36) and
  stay-condition 2. So an earlier engine-5 log row of the cycle may check `same: false` after a fee change. This is today's behaviour
  (today's log check already re-sizes an earlier row's orders and assumed fees by the cycle's current rate); there is no dated fee-rate
  history, and the log check does not fix a recorded fee rate. A known limit in the followups file, pinned by one test (a fee change
  that flips an earlier morning through stay-condition 2 changes that morning's replayed mode).
- The early take-profit counts as a sell fill like any other counted fill; nothing about it changes.
- A day's fills apply in the order the books already apply them (`events` and `PLACE_RANK` in `books.ts`).

### 2. The normal-mode budget

`B = cash / (N − T)`, capped at the cash (when `N − T ≤ 1`, `B = cash`). It replaces `pool / N` and D33. How `B` is split among the
day's rows (star and average rows, ladder, the big number) is unchanged, and so is the fee sizing on `B / (1 + fee rate)` (D36).

### 3. Reverse mode

- **Entry**, checked before each day's orders while shares are held, as today: T above the reverse threshold that applies to the morning
  (`reverseAboveOn`), or, only when the price trigger applies to the morning, the last close below
  `average × (1 − accepted volatility range)` (`reverseExitAbove`, compared exactly as the exit test compares it, strictly below).
- **Stays on** while at least one holds: (1) the last close is below that line; (2) the cash cannot buy one share at the last close, fee
  included: `lastClose × (1 000 000 + costPpm) > cashCents × 100 × 1 000 000` (cycle cash only); (3) T is above the threshold.
  With no last close the run stays (as today's exit needs a close).
- **Leaves** when all three are false. Entry and exit take effect with the next day's orders, as today.
- The cash trigger and the `returned` flag are removed; the price trigger works every morning (no rule after a return).
- `reverseReason` becomes `'t' | 'price'` (`'t'` when both fire on the same morning).
- Sells unchanged. Reverse buy: `cash / 4`, at most the normal budget `cash / (N − T)` (whichever trigger fired). D41's day (no buy and
  a market-on-close sell when the buy cannot buy one share at the star price − 0.01) reads the capped amount.

### 4. The price-trigger checkbox (#217)

A run setting, off by default, on the create form, the settings modal and the simulator's form; stored and changed exactly like the
threshold (section "Storage of the two reverse settings").

### 5. Cash adjustments and "fix shares and price"

- A `cash` correction is accepted only while the latest cycle has no buy: no booked buy fill of the cycle (`cycleFillRows`) and no buy
  among the assumed fills that count (`countedFillsOf(assumption(parts, latest))`). It belongs to the latest cycle: the server dates it
  the cycle's `startDate`; a body's `effectiveOn` is not read for `cash` (and so is never "in the future": a cycle opened after 16:00
  can start on the next trading day). Any other time: 422 `ib-cash-after-buy`.
- **The rule does not depend on the run's status (decided after the plan review).** An active and a paused run alike accept a `cash`
  correction while the latest cycle has no buy: a new run before its first buy, and a next cycle just opened after a cycle finished. A
  closed run is not refused for being closed: the correction route has no status check today and keeps none, so the same rule applies.
- **Refused while a cycle waits to be settled (decided after the plan review).** While the latest cycle looks ended and waits to be
  settled (`ensureCycle`'s `waiting`, the plan's `unsettled`), a `cash` correction is refused with 422 `ib-cash-after-buy` and
  `cashAdjustable` is false. The owner settles the day first: if the sale filled, the next cycle opens with no buy and the adjustment is
  allowed; if not, the old cycle goes on (with its buys) and it stays refused. `ib-cash-after-buy` is chosen over `ib-settle-first`
  because it is true in every waiting case (the waiting cycle has bought), while `ibErr.ib-settle-first` speaks of assumed days on the
  Pending tab, which is wrong when the wait rests on an unanswered split.
- **No cash adjustment for a run that ended with no funds (decided after the plan review).** A run whose cycle ended with too little
  cash for a new one (the plan's `no-funds`; it holds no shares) is closed by the owner, who starts a new run; the app does not close it
  by itself. Its latest cycle has bought, so a `cash` correction is refused with `ib-cash-after-buy` and `cashAdjustable` is false. The
  texts say what to do: `ib.blocked.noFunds` on the web and `ib-skipped-no-funds` on Telegram end with "Close this run and start a new
  one."
- `cashAdjustable` (run detail) is exactly this rule: true while the latest cycle has no buy and does not wait to be settled.
- Tests: accepted on a paused run whose latest cycle has no buy (dated the cycle's start); refused (`ib-cash-after-buy`) while the
  cycle waits to be settled, `cashAdjustable` false, and accepted once "Filled as assumed" opens the next cycle; refused on a `no-funds`
  run with `cashAdjustable` false; refused on a cycle that ended with funds but whose next cycle has a buy.
- A `manual` correction is accepted only as an answer to a split, in this order:
  (a) a recorded split of the latest cycle dated `effectiveOn` with no answer (`splitStates` and `isSplitAnswerOn`, as today; an answered
  one stays `ib-split-answered`);
  (b) the run is held by a split hold (`run.holdReason === 'split-suspected'`), any date the dialog allows;
  (c) the plan is blocked by an expected split (`expectedSplitFor(parts, deps.repos, target)` not null) and `effectiveOn` is on or after
  the entry's day (the rule by which a `manual` covers an entry in `expectedSplitOf`).
  Anything else: 422 `ib-manual-not-split`, checked right after the date checks and before any books check.
- Stored cash and manual corrections stay as they are and count in the books as today.

### 6. Switch-over

- Everything is recomputed with the new rule from the fills on every read; nothing stored changes, no seed, no migration of T.
- `IB_ENGINE_VERSION` 4 → 5 (`packages/strategies/src/ib/types.ts`).
- A log row whose `engineVersion` is not `IB_ENGINE_VERSION` is not checkable: `logStanding` (`domain/ib/day-log.ts`) adds that
  condition, so the row's `checkable` is false and `GET /api/ib/runs/:id/log/:logId/check` answers 409 `ib-log-not-checkable`, the
  answer a closed cycle's row gets: the row was written under rules that no longer exist, which is the same reason a closed row is not
  replayed. No new code.
- Past days in the cycle view show what was logged (the head row's light fields: T, kind, reverse day), as today.
- The owner has only test runs. On the deploy day the order day's plan may differ from the 04:30 row (`sent: 'differs'`), and the next
  settle, confirm or resend sends the new orders as a replacement: a deploy note.

### 7. The method document

New decision D52 (exact text in Appendix A).

## How it works

### Keeping T's fraction small (decided here)

The walk keeps `K`, the unused turns per cent of cash: `K = (N − T) / cash`, an exact fraction `kn / kd` of bigints, and works T out
from it: `T = N − K × cash` (N when `cash ≤ 0`; clamped to 0..N).

- **A buy leaves K unchanged.** From the rule, `(N − T') / (C − used) = (N − T)(1 − used / C) / (C − used) = (N − T) / C`. So a buy only
  lowers the cash; T rises exactly, with no arithmetic on K and no growth of its denominator.
- **At a cycle's start** `K = N / pool` (`kn = N`, `kd = pool`), so after any number of buys `T = N × (pool − cash) / pool` exactly, and
  `B = cash / (N − T) = 1 / K = pool / N` exactly: the owner's insight, now exact with fees too.
- **A sell** computes `T' = T × remaining / (remaining + sold)` exactly, rounds it half up to billionths (`roundDiv(num × 10⁹, den)`,
  `@st/core/money`), clamps it to 0..N, and sets `K = (N − T') / cash'` from the cash after the sell: `kn = N × 10⁹ − T'num`,
  `kd = 10⁹ × cash'` (`K = 0` when `cash' ≤ 0`).
- **A cash correction** rounds the T before it the same way and sets K from the new cash.
- Splits, manual and none corrections change neither K nor the cash.
- T's denominator is therefore at most `10⁹ × cash` (about 2 × 10¹⁸), whatever the cycle's length. Rounding happens only at sells and cash
  corrections, half up to 10⁻⁹ of a turn: far below the three decimals shown and the tenths the threshold is compared in.
- `formatT`, `cmpFrac`, `cmpTenths`, `starPpm` and `starPrice` take the `IbFrac` as today.
- Measured on a prototype (not committed): `ib-sim-scale.test.ts` 480 days in 2.6 s.

### The engine (`packages/strategies/src/ib/`)

| Place | Today | Becomes |
| --- | --- | --- |
| `types.ts` `IbBooks` | shares, avg, cash, fees, realized, buys, sells | adds `t: IbFrac` |
| `types.ts` `IbCycleParams` | no fee rate | adds `costPpm: number` (required: a replay that forgot it would judge stay-condition 2 wrongly); `paramsOf` in `domain/ib/load.ts` and the simulator's rows set it |
| `types.ts` `IbMorning` | `reverseReason: 't' \| 'cash' \| null`, `returned` | `reverseReason: 't' \| 'price' \| null`; `returned` deleted; adds `reverseOnPrice: boolean` (the value that applied to the morning) |
| `types.ts` `IbSettings` | `reverseAboveTenths?` | adds `reverseOnPrice?: boolean` (absent: off) |
| `types.ts` `IB_ENGINE_VERSION` | 4 | 5 |
| `math.ts` `ibT` | the holding formula | deleted (and its export in `infinite-buying.ts`) |
| `books.ts` `apply`, `start`, `summary` | no T | K and the T rule above; `summary` answers `t` |
| `replay.ts` `ibReplay` | `ibT(...)`, `byCash`, `returned`, exit test | `books.t`; entry, stay and leave as decided; reads `reverseOnPriceOn` |
| `reverse.ts` | `IbReverseSchedule { openTenths, changes: { from, tenths } }`, `reverseAboveOn`, `scheduleFixedOn(s, morning, tenths)` | schedule adds `openOnPrice: boolean` and each change `onPrice: boolean`; `reverseOnPriceOn(cycle, morning)` beside `reverseAboveOn`; `scheduleFixedOn(s, morning, tenths, onPrice)` |
| `orders.ts` `budget` | `pool / N`, or all the cash below it; reverse `cash / 4` | `cash / (N − T)` from `m.t` and `m.books.cashCents` (all the cash when `N − T ≤ 1`); reverse `min(cash / 4, cash / (N − T))`; sources `budget`, `all-cash`, `quarter-cash`, `quarter-capped`, worked out exactly as `bnNum / bnDen` with T's denominator folded in (no rounding before the share counts) |
| `explain.ts` | steps `t` (holding formula), `returned`, `reverse-exit-test`, `cash` with `unit` | new step `t-running` (`{ t, n }`) in place of `t`; `reverse-stay-test` (`{ lastClose, line, oneShare, t, tMax }`) in place of `reverse-exit-test`; no `returned`; `cash` without `unit`; `reverse-entered` reason `price` |

The plan reads T from the morning (`m.t`, which is `books.t`), never from a fresh walk; hand-built mornings in tests keep working.

### The server

| Place | Today | Becomes |
| --- | --- | --- |
| `domain/ib/load.ts` `paramsOf` | no fee rate | `costPpm: c.costPpm` |
| `domain/ib/view.ts` `IbPlanView` | `reverseReason` with `'cash'`, `returned`, `unitCents` (`pool / N`) | `'t' \| 'price'`; no `returned`; `budgetCents` (the normal budget of the plan's morning, `cash / (N − T)` capped at the cash, rounded half up to the cent for display; on a first-buy day `cash / N`); adds `reverseOnPrice: boolean` (logged with the state) |
| `domain/ib/view.ts` `IbRunDetail` | — | adds `cashAdjustable: boolean` (decision 5's test, for the Corrections tab) |
| `domain/ib/day-log.ts` `ordersViewOf` | `reverseReason` | `'t' \| 'price'` |
| `domain/ib/day-log.ts` `logStanding` | latest cycle, run not closed | also `engineVersion === IB_ENGINE_VERSION` (takes `Pick<IbDayLogRow, 'tradeDate' \| 'engineVersion'>`) |
| `domain/ib/log-check.ts` `checkLog` | recorded `reverseAboveTenths` fixed for the morning | the recorded `reverseOnPrice` too (`scheduleFixedOn` with both); a row without the field is not checkable anyway (engine 4) |
| `domain/ib/cycles.ts` `nextCycle` | copies the run's threshold | also the run's price trigger |
| `domain/ib/reverse-change.ts` | `reverseScheduleOf`, `rawReverseOn`, `changeToWrite`, `withChange`, `carryReverseChanges` | both values (see "Storage") |
| `domain/ib/reverse-view.ts` `reverseView` | threshold and pending threshold | adds `onPrice` and `pending.onPrice`; one `resolveTenths` helper (#219) |
| `domain/ib/reverse-take-back.ts` | writes the run's threshold | writes both raw values of the schedule without the row; reads the run once (#219) |
| `domain/ib/runs.ts` `parseIbSettings` | `reverseAboveTenths` | also `reverseOnPrice` (boolean when present, else 400 `invalid reverseOnPrice`; carried only when present) |
| `domain/ib/runs.ts` `updateIbSettings` | one key | a change row when either key is carried |
| `domain/ib/settings-check.ts` `checkIbSettings` | one key | both; see "The check and the question" |
| `domain/ib/corrections.ts` `addIbCorrection` | any cash or manual correction | decision 5 |
| `sim/ib-sim-parts.ts` `firstCycleRow` | the threshold | also the price trigger |
| `sim/ib-sim-run.ts`, `sim/ib-sim-figures.ts` | — | #206, #207 |

No other server reader uses T, `returned`, the cash trigger or `pool / N` (grep of `ibT`, `returned`, `reverseReason`, `'cash'`,
`unitCents`, `poolCents / ` and `quarter-cash` in `packages/`, `apps/` and `scripts/`). The dashboard, the assumed-fill checks
(`assumed-fit.ts`, `entry.ts`), the cycle view (`cycle-days.ts`) and the simulator read the books and the plan, which carry the new T.

### Telegram

- `packages/telegram/src/ib.ts` `IbOrdersView.reverseReason`: `'t' | 'price' | null`; `modeLine` words `price` with a new key.
- `packages/telegram/src/i18n-ib.ts`: `ib-why-cash` is removed; `ib-why-price` is added:
  ", because the last close fell below average × (1 − accepted volatility range)" /
  ", 직전 종가가 평단가 × (1 − 허용 변동폭) 아래로 내려갔기 때문". `ib-why-t` and `ib-why-t-above` stay.
- Telegram never renders an old logged row, so no old key is kept there.
- `ib-skipped-no-funds` keeps its sentences and ends with "Close this run and start a new one." / "이 런을 종료하고 새 런을 시작하세요."
  (`packages/telegram/test/ib-skipped.test.ts` checks only that it contains "cash": no assertion changes).

### The web

- Types (`api.ib.types.ts`): `reverseReason: 't' | 'cash' | 'price' | null` (a logged state of engine 4 may say `cash`); `returned`
  removed; `budgetCents?` added beside `unitCents?` (both optional: a logged state has one or the other); `reverseOnPrice?: boolean`;
  `IbExplainCode` gains `t-running` and `reverse-stay-test`; the detail's `reverse` gains `onPrice` and `pending.onPrice`;
  `cashAdjustable`.
- **Old logged rows are shown as logged**, so the catalog keeps every key an engine-4 row can name: `ib.explain.t`,
  `ib.explain.returned`, `ib.explain.reverse-exit-test`, `ib.reason.cash`, `ib.budgetSource.unit`, `ib.budgetSource.cash`,
  `ib.statUnit`. Their text does not change. `ib.explain.cash` is reworded without `{unit}`, which reads right for old rows too
  (the unused parameter is ignored).
- New keys (English / Korean):
  - `ib.explain.t-running` "T = {t} of {n} splits: each buy adds (splits − T) × the cash it used ÷ the cash before it, and each sell keeps the share of T the remaining shares hold." / "T = {t} (분할 {n}): 매수할 때마다 (분할 수 − T) × 쓴 현금 ÷ 매수 전 현금만큼 늘고, 매도할 때마다 남은 주식의 비율만큼 줄어듭니다."
  - `ib.explain.reverse-stay-test` "Reverse mode stays on while the last close ({lastClose}) is below average × (1 − accepted volatility range) = {line}, the cash cannot buy one share at the last close with the fee ({oneShare}), or T ({t}) is above {tMax}." / "직전 종가({lastClose})가 평단가 × (1 − 허용 변동폭) = {line}보다 낮거나, 현금으로 직전 종가에 수수료 포함 1주({oneShare})를 살 수 없거나, T({t})가 {tMax}를 넘는 동안 리버스 모드가 이어집니다."
  - `ib.explain.cash` (reworded) "Cash {cash}; surplus set aside {surplus}." / "현금 {cash}, 따로 둔 잉여금 {surplus}."
  - `ib.budgetSource.budget` "cash ÷ (splits − T)" / "현금 ÷ (분할 수 − T)"
  - `ib.budgetSource.allCash` "all the cash (splits − T is 1 or less)" / "전체 현금 (분할 수 − T가 1 이하)"
  - `ib.budgetSource.quarterCapped` "cash ÷ (splits − T), which is less than a quarter of the cash (reverse mode)" / "현금 ÷ (분할 수 − T), 현금의 4분의 1보다 적음 (리버스 모드)"
  - `ib.reason.price` "the last close fell below average × (1 − accepted volatility range)" / "직전 종가가 평단가 × (1 − 허용 변동폭) 아래로 내려감"
  - `ib.statBudget` "Daily budget" / "1회 매수금" (the summary and `IbLogState.tsx` show it when `budgetCents` is there, else "Unit" from `unitCents`)
  - `ib.reverseOnPriceLabel` "Also enter reverse mode when the last close falls below average × (1 − accepted volatility range)" / "직전 종가가 평단가 × (1 − 허용 변동폭) 아래로 내려가도 리버스 모드에 들어가기"
  - `ib.summary.reversePrice` "or on a close below average × (1 − accepted volatility range)" / "또는 종가가 평단가 × (1 − 허용 변동폭) 아래일 때"
  - `ib.summary.reversePriceOn` "price trigger on" / "가격 조건 켜짐"; `ib.summary.reversePriceOff` "price trigger off" / "가격 조건 꺼짐"
  - `ib.sim.reversePrice` "Reverse mode also starts on a close below average × (1 − accepted volatility range)." / "종가가 평단가 × (1 − 허용 변동폭) 아래이면 리버스 모드에도 들어갑니다."
  - `ib.cash.hint` (reworded) "+ adds cash, − takes it out. It counts from the start of the current cycle ({date}), and only before the cycle's first buy." / "+는 현금을 더하고 -는 뺍니다. 현재 사이클의 시작일({date})부터 반영되며, 사이클의 첫 매수 전에만 할 수 있습니다."
  - `ib.blocked.noFunds` (reworded) "This cycle has ended and the cash left (with the surplus) is too little to start a new cycle, so no orders are placed. Close this run and start a new one." / "이번 사이클이 끝났고 남은 현금(잉여금 포함)이 새 사이클을 시작하기에 부족해 주문을 내지 않습니다. 이 런을 종료하고 새 런을 시작하세요." (the two tests that pin its text, `IbOrdersPanel.test.tsx`, read it from the catalog, and its Korean test's substring "새 사이클을 시작하기에 부족" stays: no assertion changes)
  - `ibErr.ib-cash-after-buy` "A cash adjustment is allowed only before the current cycle's first buy." / "현금 조정은 현재 사이클의 첫 매수 전에만 할 수 있습니다."
  - `ibErr.ib-manual-not-split` "Shares and price can be fixed only as the answer to a split: a recorded split, a split hold or a split the calendar expects." / "주식 수와 가격은 분할에 대한 답으로만 고칠 수 있습니다: 기록된 분할, 분할 보류, 또는 캘린더가 예고한 분할."
- `IbCashDialog.tsx` loses its date field (`ibCashDateInput`) and shows the hint with the cycle's start; it posts no `effectiveOn`.
- `IbCorrectionsPanel.tsx`: the cash button shows only when `detail.cashAdjustable`; the "Fix shares and price" button (`ibCorrManual`)
  is removed from the tab, because the three places that answer a split keep it (`IbHoldBanner`, `IbSplitBanner`,
  `IbExpectedSplitBanner`).
- The checkbox is one component beside `ReverseAboveField` (builder's name, e.g. `ReverseOnPriceField.tsx`), used by
  `IbSettingsFields.tsx` (create form and simulator's form) and `IbSettingsModal.tsx`; `IbSimRun.tsx` shows `ib.sim.reversePrice` for a
  sim with the box on.
- `IbReverseLine.tsx` appends `ib.summary.reversePrice` while `onPrice`, and a pending change names the box state
  (`reversePriceOn` / `reversePriceOff`) only when it differs from today's.

### Storage of the two reverse settings (decided here)

- Migration `0037_ib_reverse_price.sql`: `reverse_on_price` BOOLEAN NOT NULL DEFAULT false on `ib_runs`, `ib_cycles` and
  `ib_reverse_changes`. Existing rows read false, which is right: the box did not exist when they were written.
- A change row is a snapshot of both values from its day: `reverse_above_tenths` (raw, null = N − 1) and `reverse_on_price`.
- **A save that carries one key** (`reverseAboveTenths` or `reverseOnPrice`; the other absent): the row of day d takes the carried value
  and, for the other key, the raw value that applies on d in the cycle's schedule. Rows of the cycle dated after d get the carried key
  overwritten with the new value and keep their other key; a later row that then equals the row before it in both values is dropped.
  So a pending "next day" threshold change survives a checkbox change made today, and a threshold-only save behaves exactly as today
  (later rows become equal and are dropped: the smoke's "a save of 185 deletes the day-5 row" still holds).
- A save that carries both keys overwrites both in later rows, which all drop: today's rule.
- One pure helper decides the cycle's rows from d on (`withChange` in `domain/ib/reverse-change.ts`, reworked: it answers the rows dated
  on or after d, or null when nothing changes); the repository replaces the cycle's rows dated on or after d with them in the save's
  transaction (`ibRunRepo.updateSettings`), and the fake does the same through the same helper.
- The run's stored values are the cycle's last row's (or the carried values when the cycle has ended with no funds, as today).
- **Take back** deletes the row and writes both run values as the raw values the schedule without the row gives on the order day
  (`ibReverseChangeRepo.takeBack(runId, cycleId, effectiveOn, runTenths, runOnPrice)`).
- **Carry-over** (`moveReverseChangesOnDelete`, `carryReverseChanges`) moves rows with both columns; nothing else changes.

### The check and the question

- `POST /api/ib/runs/:id/settings/check` and the save carry both keys; "carried" means either key is present.
- `deferrable` keeps its definition: the same proposal with the reverse-settings row dated the next trading day gives no flip.
- With no cash trigger, a fee-rate change can flip the order day's mode only through stay-condition 2 (and, at the margin, through the
  fee of the assumed fills that count, which moves their cash used and so T). Such a flip is not deferrable.
- **Wording (decided here, no new field).** The modal (`IbReverseChoice.tsx`) uses the threshold wording (`ib.reverseChoice.enters` /
  `leaves`, "With {value}, …") only when `deferrable` is true **and** the body does not carry `reverseOnPrice`; otherwise the settings
  wording (`entersSettings` / `leavesSettings`, "With the new settings, …"): a flip caused by the checkbox, the fee rate or several
  settings together. "Start from the next trading day" still shows only with `deferrable: true`.
- The modal sends `reverseOnPrice` only when the box differs from the run's stored value, as it does for the threshold.

### #219: the deferred minors of #218

| Item | Decision |
| --- | --- |
| `reverse-view.ts` repeats `(splits - 1) * 10` | Fixed: one `resolveTenths` helper (the view is reworked anyway). |
| The take-back reads the run twice under the lock | Fixed: the closed check reads the run that `readLocked` read. |
| `let saved` in `ib-settings.ts` has no type | Fixed: annotated. |
| No domain test pins `honoured: true` for `'order-day'` | Added (`ib-reverse-save.test.ts`). |
| No page test that the "no longer pending" note survives the reload after a 404 | Added (`IbRunReverse.test.tsx` or a sibling). |
| The Take back button's size is set inline | Fixed: the button takes the size the other inline buttons use. |
| The splits message compares the untrimmed field text | Fixed: trimmed. |
| `IbReverseChoice` picks its wording by a nested ternary | Moot: the wording rule changes (above); written as a small function. |
| The `landing` test dates its change rows in 2027 | Fixed: dated inside its cycles. |
| A moved value is not re-checked against the reopened cycle's splits | Stays a known limit (unchanged; the log check already ignores a recorded value that does not fit). |
| No message when a move drops the reopened cycle's later rows | Stays open (no message). |
| A run with many resend rows a day was not measured | Stays open; the builder re-runs `scripts/measure-ib-routes.ts` after this change (the walk does a little more per fill) and records the numbers. |

#219 is closed by the branch; the three items that stay go to this branch's followups file.

### #205: the popup and `ready.held`; Escape

- `IbSimPrepare.tsx` reads `ready.held`: when it is true the popup starts no request and shows the `ticker-held` reason
  (`ibSimFailure`) on the first line that would need one, with Close only.
- Escape stays off (`closeOnEscape={false}`): a stray key must not cancel a 730-day fetch; Cancel, the X and the backdrop close it.
  A comment at the prop says why. #205 is closed.

### #206: a failing sim and the 60-day clock

- **Decided: `useForSim` is written after the sim is stored** (`runIbSim` in `sim/ib-sim-run.ts`): a sim that fails with 422
  `not-enough-bars` or 502 `market-data:*` writes nothing. A stored sim is the use.
- Why no candle is lost: a ticker passes `barReady` only when its candles are fresh (collected by the job, which collects a ticker
  for 60 days after its last use, or by the popup's collect routes, which call `useForSim` themselves). The one window left: a sim run on
  the very day a told ticker's removal comes due (the 09:45 check) could have its candles removed between `barReady` and `simBars`.
  Known limit in the followups file.
- `http-ib-sims.test.ts`: the 502 and 422 cases gain `simUsedOn` null; the success case keeps today's. AGENTS.md's sentence
  "and does so also when the sim then fails" changes. #206 is closed.

### #207: a cycle that sells out on `to`

As the issue proposes, in `cycleRecord` of `sim/ib-sim-figures.ts`: the last cycle counts as ended when its books (all its fills) hold no
shares and it has sold (`books.shares === 0 && books.sells > 0`), with its last day as `endDate` and its realized amount as its result;
`figures.cyclesEnded` follows. A new case in `ib-sim-figures.test.ts`. #207 is closed.

## Tests and the smoke: the measured blast radius

Measured on a throw-away prototype of the engine change (the T walk with K, the budget, entry / stay / leave, the price trigger off,
`returned` always false, `costPpm` on the params), on a worktree outside the repo, not committed:

| Area | Measured |
| --- | --- |
| Unit suites (`bun test`, 7524 tests) | 20 failing tests in 7 files |
| — `packages/strategies/test` | `ib-replay.test.ts` 5 (entry by cash, a cash correction moves the trigger, exit needs both tests, after a return, over a split), `ib-replay-reverse.test.ts` 1 (`returned`), `ib-orders.test.ts` 6 (the author's tables and the fee case: hand-built mornings whose cash and T disagree with `B = cash / (N − T)`), `ib-orders-reverse.test.ts` 1 (the capped quarter buy), `ib-explain.test.ts` 4 |
| — `apps/server/test` | `ib-view.test.ts` 1 (T 0.945 → 0.946: the fee now counts), `ib-sim-parity.test.ts` 2 (both stop at "a day logs `returned`") |
| — `apps/web`, `packages/telegram` | 0 at runtime in the prototype (it kept the old types); by grep, web 5 files (`explainReverse`, `explainAssumed`, `IbExplain`, `IbCashDialog`, `IbCorrectionsPanel`) and telegram 2 (`ib.test.ts`, `ib-reverse.test.ts`: the cash reason) |
| Type check | `IbBooks.t` required: 4 strategies test files build books literals; `IbCycleParams.costPpm` required: about 15 typed literals and the cycle factories of the test fixtures (mechanical); `ibT` deleted: `ib-math.test.ts` (its cases move to a books test) and the two smoke kits |
| DB suites (`apps/server/test/db*.test.ts`) | 0 of 320 |
| Smoke (`scripts/e2e.ts`, 1334 assertions) | 16 failing: `e2e-ib.ts` 4 (day 6 "returned" and its orders after a sell, the doubled position's orders twice), `e2e-ib-assumed.ts` 11 (the kit's expected T comes from `ibT`: rewritten to `ibBooks(...).t`), `e2e-ib-reverse.ts` 1 (day 4 `returned`) |
| Demo seed (`scripts/demo-seed.ts --at 2026-11-30T10:00:00-05:00`) | 195 of 195 checks pass |

Not in the prototype, found by grep, to add to the radius:

- Decision 5 (cash and manual corrections through the route): `http-ib-corrections.test.ts`, `http-ib-split-answers.test.ts`,
  `http-ib-split-cycle-end.test.ts`, `ib-booking-cycle-end.test.ts`, `ib-booking-cycles.test.ts` (about 15 assertions that post a cash
  correction mid-cycle, or a manual one on a day with no split, as a convenient write: rewritten to a write that is still allowed, with
  the refusal they test kept); the smoke posts no cash correction and its one manual correction answers a split (`e2e-ib-splits.ts`).
- The price trigger, the snapshot rows and the wording: new tests only; the existing reverse tests (`ib-reverse-*`, `ib-settings-check`,
  `IbReverseChoice`, `IbSettingsModalReverse*`, `IbReverseLine`) run with the box off and keep their assertions, except the
  `IbReverseChoice` wording cases that send `reverseOnPrice` (none today).

The radius is small enough that the work needs no special staging: the engine first (strategies, then server readers), each task keeping
the whole suite green, as usual.

**Rule for the plan:** every assertion the new rule changes is listed by the task that changes it, with the old and the new expected
value and the intent it keeps; no test is deleted except the ones whose subject is removed (the cash trigger, `returned`, `ibT`), each
replaced by a test of what took its place (the price trigger, stay-condition 2, the T walk).

## New tests (minimum)

- The T walk (`packages/strategies/test`): a buy-only history equals `N × spent / pool` exactly and its budget is `pool / N` exactly,
  with and without fees; a sell's factor; a loss sell then a buy; T at N when a buy takes all the cash; a cash correction keeps T; splits
  and manual keep T; a day's order of places; `ibBooksStepper` equals `ibBooks` on every morning with T; 730 days of fills keep the
  denominator at most `10⁹ × cash`.
- Reverse: entry by price only with the box on; stay by each of the three conditions alone; leave when none holds; the reverse buy cap
  binding and not binding; equality at the line (leaves); reason `price`; a change of the box from a day.
- Storage: the snapshot rules (one key, both keys, a later row kept, a later row dropped), take-back of a box change, carry-over with the
  box, the migration pin, the log check of a row with the box recorded, an engine-4 row not checkable (409).
- Corrections: cash before and after the first buy (booked and assumed), its date; manual for (a), (b), (c) and refused otherwise.
- The check: a box flip (`deferrable` true, settings wording), a fee flip through condition 2 (not deferrable).
- Sim: the box in the parity test (a story that enters by price), #205, #206, #207.
- Smoke: `e2e-ib-reverse.ts` (or a sibling) enters reverse mode by the price trigger on a run with the box on, and a cash adjustment is
  refused after the first buy; the counts before and after go to the followups file.

## Calls made in this design (the owner checks these while reading)

1. **T's representation**: K, the unused turns per cent, rounded half up to 10⁻⁹ of a turn only at sells and cash corrections; exact for
   every buy. Measured: the 480-day sim in 2.6 s.
2. **The line is strict both ways**: entry and stay-condition 1 need the close strictly below `average × (1 − c)`, as the owner worded
   both ("below that line"). A close exactly on the line therefore lets reverse mode end, where today's exit needed a close strictly
   above it. One comparison and its tests if it should be "at or below".
3. **D52 also retires D4, D20, D22 and D42** (the cash trigger and the holding formula), beyond the four the owner named.
4. **`IbCycleParams.costPpm` is required**, at the cost of mechanical test edits.
5. **The cash correction is dated the cycle's start** and its body's date is not read; the future-date check does not apply to it.
6. **The Corrections tab loses "Fix shares and price"**; the split banners keep it.
7. **Engine-4 rows answer the existing 409 `ib-log-not-checkable`**.
8. **Old logged rows keep their wording**: the old catalog keys stay, new steps get new codes.
9. **The checkbox wording rule** is worked out by the modal from its own body (no new field on the check).
10. **#206: written after the stored sim**, with the removal-day window as a known limit.
11. **#205: Escape stays off.**
12. **The fee rate stays the cycle's one value**: a fee-rate change re-judges the current cycle's earlier mornings, as today; no dated
    fee history (decision 1, last bullet).
13. **A run whose cycle ended with no funds is closed by the owner** (decided after the plan review): no cash adjustment funds it; the
    texts say to close it and start a new run. The cash rule does not depend on the run's status and refuses while a cycle waits to be
    settled (`ib-cash-after-buy`).

## Questions only the owner can answer

None left. The builder check raised two (the fee rate on earlier mornings, and a run that ended with no funds); both are settled above
as calls 12 and 13 (call 13 as the plan review decided it: the owner closes such a run; the cash rule ignores the run's status and
refuses while a cycle waits to be settled).

## Left to the builder

- Names marked as examples above (the checkbox component, `reverseOnPriceOn`, the source names), within the meaning given.
- How `withChange` and the repository share the "rows from d on" rule, as long as the fake and the real one run the shared cases.
- The layout of the checkbox and of the summary line.
- Whether `IbLogState.tsx` shows "Unit" or "Daily budget" by the presence of `unitCents` / `budgetCents`.
- The split of `repos-ib.ts`, `IbSettingsModal.tsx` and `view.ts` before they pass about 300 lines.

## Also part of the work

- AGENTS.md: the overview sentence on Infinite Buying (the new T, the price trigger, the narrowed corrections, D52), the Conventions
  bullets that state the old rules (the IB replay bullet, the reverse-threshold bullet, the cash trigger wording, the simulator bullet's
  `useForSim` sentence and its cycle-end wording), the migrations list (`0037`), the repo map (new files and tests), the smoke lines of
  `e2e-ib.ts`, `e2e-ib-assumed.ts` and `e2e-ib-reverse.ts`.
- A followups file `docs/superpowers/followups/2026-12-04-ib-t-rework-followups.md`: deploy notes (migration 0037; every IB figure is
  recomputed; old log rows not checkable; the first day's `sent: 'differs'`), where the build departs from this design, known limits
  (#206's window, the moved value, rounding at sells, a fee-rate change re-judging the cycle's earlier mornings), what is left open
  (#219's three items), the measured route times and the smoke's assertion counts.

---

## Appendix A: the method document (`docs/superpowers/specs/2026-11-28-ib-v4-method.md`)

**§0.** After the fourth-round table add:

> Fifth round (2026-12-04):
>
> | # | Decision | Relation to earlier decisions |
> | --- | --- | --- |
> | D52 | **T is a running figure of the cycle's fills.** T = 0 when a cycle opens. Each buy fill: `T + (N − T) x cash used / cash before` (cash used = cost + fee; cash before = the cycle cash just before the fill; surplus excluded). Each sell fill: `T x remaining shares / (remaining + sold)`. Splits, share-and-price fixes and fee-rate changes leave T unchanged; T is capped at N. **Normal buy amount `B = cash / (N − T)`**, at most the cash. **Reverse mode** is entered, before each day's orders while shares are held, when T is above the run's reverse threshold (default N − 1) or, when the run's price trigger is on, when the last close is below `A x (1 − c)`. It stays on while the last close is below `A x (1 − c)`, or the cash cannot buy one share at the last close with the fee, or T is above the threshold, and ends when none holds. Reverse buy: `cash / 4`, at most `cash / (N − T)`. A cash adjustment is allowed only before a cycle's first buy; a share-and-price fix only as the answer to a split. | Replaces D8, D21, D23 and D33, and with them D4, D20, D22 and D42 (the cash trigger and the holding formula). Amends D14, D32 and D45 (the threshold and the stay conditions). Restores the author's `B = cash / (N − T)` [P1 p4 §4]; T is driven by money, not by the kind of fill. For a cycle that has only bought, `T = N x spent / starting cash` and `B = pool / N`, fee or no fee. |

In the `#` column, mark D4, D8, D20, D21, D22, D23, D33 and D42 "(replaced by D52)" and D14, D32, D45 "(amended by D52)", as earlier
replaced decisions are marked.

**§3 box** becomes:

> **Decided (D27, D36, D52)**: in normal mode `B = cash / (N − T)`, at most the cash, sized on `B / (1 + fee rate)`. For a cycle that has only bought it equals `pool / N` exactly. The fee comes out of `B`, and fees are taken from cash. In reverse mode `B = cash / 4`, at most `cash / (N − T)`.

**§4 box** becomes:

> **Decided (D12, D52)**: none of the update rules in this section are used. T = 0 when a cycle opens; a buy fill adds `(N − T) x cash used / cash before` (fee included); a sell fill multiplies T by `remaining / (remaining + sold)`; splits, share-and-price fixes and fee-rate changes leave it; capped at N; no rounding in the rule (3 decimals for display).
>
> How it relates to the author's rules: a buy that uses exactly the day's `B = cash / (N − T)` adds exactly 1, and one that uses half of it 0.5; a sell of a quarter of the shares gives x 0.75. So the author's table is what D52 produces when every order fills for its full amount.

**§10 box** becomes:

> **Decided (D14-D17, D29, D41, D48, D49, D52)**:
> - Entry, checked before each day's orders while shares are held: T above the run's reverse threshold (default N − 1), or, when the run's price trigger is on, the last close below `average x (1 − accepted volatility range)`.
> - Day 1: market-on-close sell only, no buy.
> - Sell quantity = floor(shares / (N/2)), at least 1.
> - Buy: `cash / 4`, at most `cash / (N − T)`, at the star price − 0.01. If that amount, fee included, cannot buy one share at the star price − 0.01 (D41): no buy, and that day's sell is market-on-close instead of LOC.
> - Reverse mode stays on while the last close is below `average x (1 − accepted volatility range)`, or the cash cannot buy one share at the last close with the fee, or T is above the threshold; it ends when none of the three holds.
> - Star price = mean of the previous 5 closes, rounded to the cent.
> - T is not stepped by the §10.6 formulas; it follows D52.
> - Entry and exit both take effect with the next day's orders.

In §10.1, after "**Decision D4 added a cash trigger** …" add one line: "D52 removed the cash trigger again; the price trigger is optional per run."

**§11.2**: "Stored:" loses the "returned from reverse mode" flag. "**Unit** `u = pool / N`" is deleted. "**T** …" becomes: "**T**: 0 at a cycle's start; each buy adds `(N − T) x cash used / cash before`, each sell multiplies by `remaining / (remaining + sold)`; capped at N; unchanged by splits, fixes and fee-rate changes (D52). Shown with 3 decimals."

**§11.1** gains two rows: "Reverse threshold | T above which reverse mode starts; default N − 1, from N/2 to N − 0.1" and "Price trigger | Off by default; when on, a close below `A x (1 − c)` also enters reverse mode".

**§11.3** step 2 becomes "**T** as of the morning (D52)."; step 3's two mode lines become:
"- Mode is reverse -> if the last close is not below `A x (1 − c)`, the cash can buy one share at `L` with the fee, and T is not above the threshold: leave reverse mode and place normal orders (§11.5, §11.6); otherwise reverse orders (§11.7)." and
"- Mode is normal -> enter reverse mode (day 1) if T is above the threshold, or if the price trigger is on and `L < A x (1 − c)`; otherwise normal orders."
The last bullet ends "… Reverse mode never ends while any of its three conditions holds."

**§11.4**: "`B = u`" becomes "`B = cash / N` (T = 0)". "The cash test is not applied on a first-buy day." is deleted.

**§11.5**: "`B = u`; if cash is below `u` (possible only after a return from reverse mode), `B = cash`." becomes "`B = cash / (N − T)`, at most the cash."

**§11.7**: "Buy amount `Bq = cash / 4` (cycle cash; surplus excluded)" becomes "Buy amount `Bq = min(cash / 4, cash / (N − T))` (cycle cash; surplus excluded)".

**§11.8**: "Partial fills need no special handling: T follows the holding." becomes "Partial fills need no special handling: T follows the cash each fill used (D52)." "The next cycle starts with mode normal and the "returned" flag cleared." becomes "The next cycle starts with mode normal and T = 0." Add: "A cash adjustment is allowed only before a cycle's first buy and counts from the cycle's start. A run whose cycle ended with too little cash for a new one is closed by the owner."

**§13**: the overlap row "D21 vs short cash after a return" is deleted; the point "Late in a cycle the cash trigger usually fires a little before `T > N − 1` …" is replaced by "With D52 a loss-making sell lowers T by the share of shares sold while the cash it returns buys fewer turns, so the budget `cash / (N − T)` shrinks after losses."

**§14**: the rows on "T: 7 -> 8, 7.5, 5.25" and "Second buy amount 19,522 / 39" say "**Approximately**: D52 adds (cash used) x (N − T) / cash before; 478 of 500 gives T = 0.956 and `B = 19,522 / 39.044 = 500.00`"; the row "Buy amounts 617.89, 539.23, 568.50" says "**Can arise** after sells: `B = cash / (N − T)` (D52); a cycle that has only bought keeps `pool / N`"; the row "Reverse T: 37.525 -> 38.14375 after a quarter buy" says "**Matches** when the buy uses exactly a quarter of the cash: D52 adds `(N − T) x 1/4`".
