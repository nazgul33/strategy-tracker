# The run page's cycle view (IB sim, stage 3) and "Try fetching the current price" (issue #203) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Infinite Buying run page shows its cycles and days in the view the simulator's result page has (newest cycle first, the running cycle open, its days newest first, ten at a time, a day opening into what was sent and what filled); the Daily log tab, the paged log route and "Save to log" go; and a button on the Orders tab turns today's provisional orders into final ones by fetching a pre-market price after asking the provider for splits, as a pass of the 04:30 job does.

**Architecture:** One new light read of the daily log (`ibDayLogRepo.listLight`: a few fields of each row's state extracted in SQL, as `listSent` does) and one read of a day's rows (`listForDate`) feed pure domain functions (`cycleList`, `cycleDays`, `cycleDayDetail`) that group a cycle's rows and fills by trade date and compute each day's books with `ibBooksStepper` from the cycle's own records (an ended cycle never reads `price_history`). Three routes serve them (`GET /cycles` extended, `GET /cycles/:seq/days`, `GET /cycles/:seq/days/:date`). On the web the stage-2 sim tables are generalised into `IbCycleTable` and `IbCycleDayTable` (the sim's components become thin wrappers with unchanged test ids), and the run page's Cycles tab renders them with a Sent column and a real run's day detail. Issue #203 is a route of its own (`POST /api/ib/runs/:id/reference`) that waits for a running 04:30 pass, asks for splits through the pass's own step (`askTickerSplits`, factored out of `pipeline/ib-day.ts`), stores a pre-market reference under the run lock with `referencePrice(..., null)` and sends changed orders with `sendChangedOrders({ onlyReplace: true })`.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle on MariaDB, React + Tailwind (web), `bun:test` with happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-02-ib-sim-design.md`, section "Stage 3: the run page", with the owner's decisions 8 and 10, the Anti-goals, Constraints and "Left to the builder"; the accepted mockup `docs/superpowers/specs/2026-12-02-ib-sim-mockup.html`, view B. And `docs/superpowers/specs/2026-12-03-ib-fetch-reference-design.md` (issue #203, approved 2026-12-03). What stage 2 built and left open: `docs/superpowers/plans/2026-12-02-ib-sim.md`, `docs/superpowers/followups/2026-12-02-ib-sim-followups.md`.

## Questions for the owner

None. The owner's answer of 2026-12-02 (an opened cycle shows 10 days, a button loads 10 more at a time, newest first for a real run) is built in Tasks 3 and 5.

## Where the design and the code disagree, and how this plan resolves it

- The stage-2 tables are sim-typed (`IbSimCycleTable` takes an `IbSimApi`; `IbSimDayTable` takes `IbSimDayDto` and words the Filled cell with `simFilledText`). Task 4 extracts generic `IbCycleTable` and `IbCycleDayTable` (cycles, a day loader, a detail renderer and the page's differences as props, as `VisionReview` takes a `source`) and keeps the sim's two components as wrappers whose test ids and props do not change, so the sim's existing tests prove the extraction.
- The design says highest T and reverse days are read "without loading each row's whole state (as `listSent` reads its few fields in SQL)": no such read exists. Task 1 adds `ibDayLogRepo.listLight(runId)` (`id`, `tradeDate`, `kind`, `at`, and `kind`, `reverseDay`, `t`, `ref.price`, `ref.source`, `lastClose` of the state, each extracted by `JSON_VALUE` under `JSON_VALID` and type guards, null when absent or of another type).
- A log row's `createdAt` is a database string, not an instant the web can put in New York time. The new reads answer `at` (epoch seconds by `unix_timestamp`, as `sentRows` reads `sentAt`) and the routes send it as an ISO instant.
- `filledOf` (what an assumed day's rows come to) lives in `sim/ib-sim-day.ts`; the domain must not import the sim. Task 2 moves it unchanged to `domain/ib/day-filled.ts` (with its type, `IbDayFilled`, of which `IbSimFilled` becomes an alias) and the sim imports it from there.
- `logContext` (the cycles and the closed flag a log row's standing is judged with) is private to `http/routes/ib-log.ts`; Task 3 moves it to `domain/ib/day-log.ts` as `logContextOf(parts)`. `wholeIn` (the sim routes' offset and limit reader) is private to `http/routes/ib-sim.ts`; Task 3 moves it to `http/params.ts`.
- `orderDayPlan` in `domain/ib/resend.ts` is private; #203 needs the plan exactly as `resendIfChanged` reads it, so Task 7 exports it unchanged.
- `fetchCloseOutcome` takes `DayDeps`, which the HTTP app does not have. Task 7 factors the pass's per-ticker split step out as `askTickerSplits(deps: DayDeps, ticker, today)` (used by `askForSplits`) and hands the HTTP app a closure over `dayDeps` (`HttpDeps.askSplits`), wired in `main.ts`; `HttpDeps.fetchPreMarketPrice` is wired the same way.
- The smoke's IB kit reads the whole log through the paged route (`k.log()` with `limit=50`), and so does the demo seed. Task 6 re-reads the same rows (newest first, at most 50) through the new routes in a shared `scripts/ib-run-log.ts`, so that no assertion that uses `k.log()` changes.

## Builder's calls (each one line, for the owner to see)

- A cycle's days are the trade dates of the log rows that `cycleOfLog` puts in it (the rule that already decides a row's standing) and the dates of the cycle's own fills (by `bookedSliceOf`'s rule); the day detail route is per cycle (`/cycles/:seq/days/:date`), so a date that is in two cycles is never ambiguous.
- The day detail is a route of its own, not a filter on the log route; the paged `GET /api/ib/runs/:id/log` and `ibDayLogRepo.listBefore` are removed (Task 6).
- A day's head row is its newest `morning` or `resend` row, else its newest row; a day with fills and no row has no head and shows "—" for Mode, T and Reference.
- The Close of a day of the latest cycle is the stored close read in the day's own share basis (`dayPrices`); of an ended cycle, the `lastClose` of the head row of the next trading day when that day has a row in the run, else empty.
- Shares, Average and Cash of a day are the books of the next trading morning: `sliceOf` for the latest cycle (assumed fills counted, as the summary), `bookedSliceOf` for an ended one.
- The Sent column lists each `morning` or `resend` row of the day as its New York time (`04:30 · resent 11:00`); a day with no sent row shows its head row's kind (`ib.logKind.*`), or "—" with no row.
- The Filled cell joins, in this order: booked fills ("booked bought 6"), an open assumed day's rows ("assumed bought 6", or its flag), the early take-profit, "not counted yet"; a day with a sent row and nothing else reads "nothing filled", any other day "—".
- The cycle line under an opened cycle is the sim's (`ib.sim.cycleLine`: surplus, splits, volatility, fee) plus the later-splits remarks of an ended cycle; the table's columns are the mockup's (Surplus, Splits, Volatility and Fee rate leave the row for that line).
- The shared column headers keep their `ib.sim.col.*` keys; the new keys are under `ib.cycles.*`.
- The running cycle's Result and % are "—"; its Highest T and Reverse days are shown (the mockup draws them).
- The light read counts in Highest T and Reverse days only a day's head row; a head whose `t` is not of the form `\d+\.\d{3}` is skipped (compared as thousandths, as the sim compares them).
- "Try fetching the current price" sends changed orders only for the outcome `stored`; for `final` (a reference was stored meanwhile, also by the page's own 07:30 reading) the page re-reads and shows "differ from the sent ones" with "Resend", as today.
- The reference route asks for splits whatever the run's status (the plan check under the lock then answers `blocked`); without `HttpDeps.askSplits` it answers 503 `off`; the 409 code is `ib-split-pending`.
- `POST /api/ib/runs/:id/resend` no longer reads a body: it always sends. `ib.logKind.resend` is reworded "Sent again" (nothing saves a row from the page any more).
- No Telegram text is new; no migration is needed.

## Global Constraints

- Money in bigint myriadths (prices) and integer cents, cost in integer ppm; no float, not even for a percent on the web (integer arithmetic, one decimal; `simPercentText`).
- New York days as `YYYY-MM-DD` strings; day arithmetic with `addDays`, `prevTradingDay`, `nextTradingDay`, `isTradingDay` of `@st/calendar`.
- "Nothing shown for an ended cycle of a real run reads `price_history` (the existing rule). The Close of a day in an ended cycle comes from the run's own records (the next logged morning's `lastClose`) or is left empty."
- "The lists are light: the cycle list ships no day, and a cycle's day list ships no state, orders or explanation. A real run's highest T and reverse days are read without loading each row's whole state (as `listSent` reads its few fields in SQL)."
- Anti-goal: "The run page's cycle view loading every day's state and explanation at once." Only an opened day's detail reads full rows.
- Days page: 10 a page (`limit` 1 to 100, default 10, `offset` from 0; 400 `invalid offset` / `invalid limit`), newest first for a real run.
- #203 anti-goals, verbatim: "Never replace a stored reference price." "Never store a reference while a split the provider reported is still pending." "Never store the last close as the reference from the button." "Never unblock a plan blocked by an expected split, a pending split, a hold, a pause or a wait to be settled." "Never send orders by themselves when no orders were sent for the day."
- Every provider request stays behind the 15-second limit and the injectable `fetch` (the button uses `fetchLastClose` through `fetchCloseOutcome` and `fetchPreMarketPrice` only).
- No source file over about 300 lines; `packages/*` never import `apps/*`; the domain never imports `apps/server/src/sim/`.
- All web copy in `apps/web/src/i18n/en.json` and `ko.json` (English fixed below; Korean in the style of the neighbouring entries). No Chinese or Russian characters anywhere.
- No migration in this stage.
- Commit style `feat|fix|docs|test|refactor|chore:`. `export PATH=$HOME/.bun/bin:$PATH`; run `bun run typecheck` and `bun test` before each commit; the DB-gated tests with `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`.

## Review Focus

1. **A day with fills and no log row** (a fill typed for a day the job never served, or the run's first day before its first morning): expected, the day is listed in its cycle with Mode, T, Reference and Sent "—", its booked fills in the Filled cell and its books; its detail lists the fills and no row. Tests in Task 2 (`cycleDays`) and Task 3 (detail route).
2. **A log row whose state is unreadable or lacks a field** (not JSON, an older engine's row, a `skipped` row with no `ref`): expected, `listLight` answers nulls for those fields, the day is listed, Highest T and Reverse days skip it, nothing throws. Tests in Task 1 (fake and DB) and Task 2.
3. **An ended cycle after the stored closes were rewritten** (a split recorded after the cycle ended refreshes `price_history`): expected, the ended cycle's days answer the same Close, Shares, Average and Cash before and after. Test in Task 3.
4. **Several rows on one day** (the 04:30 morning, a resend at 11:00, a provisional row written after it): expected, the head is the 11:00 resend (the newest sent row, not the later provisional one), Sent is `04:30 · resent 11:00`, and the detail lists all three rows. Tests in Task 2 and Task 5.
5. **"Try fetching" pressed while a 04:30 pass runs, or after another reading stored the reference**: expected, the press waits for the pass, then answers `final`, stores nothing, replaces nothing and sends nothing. Test in Task 7.

---

### Task 1: Light rows and a day's rows of the daily log

**Files:**
- Modify: `apps/server/src/domain/ib/repo-types.ts` (types and `IbDayLogRepo`), `apps/server/src/db/repos-ib.ts`, `apps/server/test/ib-fakes.ts`
- Test: `apps/server/test/ib-fakes-log-light.test.ts`, `apps/server/test/db-ib-log-light.test.ts`

**Interfaces:**
- Produces:

```ts
// domain/ib/repo-types.ts
/** A log row's few fields, its state's read in SQL: each null when the state is not JSON, lacks the field or holds another type. `at`: epoch seconds of created_at. */
export interface IbLogLight {
  id: number; tradeDate: ISODate; kind: IbLogKind; at: number
  stateKind: IbDayKind | null; reverseDay: number | null; t: string | null
  refPrice: bigint | null; refSource: 'premarket' | 'last-close' | 'provisional-close' | null; lastClose: bigint | null
}
export type IbDayLogRowAt = IbDayLogRow & { at: number }
// IbDayLogRepo gains
  /** Every row of the run, ascending id. */
  listLight(runId: number): Promise<IbLogLight[]>
  /** Every row of the run dated `tradeDate`, whole, ascending id. */
  listForDate(runId: number, tradeDate: ISODate): Promise<IbDayLogRowAt[]>
```

- [ ] **Step 1: Failing tests.** One case list run on the fake (`ib-fakes-log-light.test.ts`) and, gated by `TEST_DATABASE_URL`, on the database (`db-ib-log-light.test.ts`, in the form of `db-ib-sent.test.ts`):

```ts
test('listLight reads kind, reverseDay, t, ref and lastClose of the state', ...)
// a row whose stateJson is wire({ kind: 'reverse', reverseDay: 3, t: '12.345', ref: { price: '384000', source: 'premarket' }, lastClose: '381000', cycleSeq: 1 })
// -> { stateKind: 'reverse', reverseDay: 3, t: '12.345', refPrice: 384000n, refSource: 'premarket', lastClose: 381000n }
test('listLight answers nulls for a state that is not JSON, and for fields of another type or absent', ...)
// stateJson 'not json' -> all six null; { kind: 7, reverseDay: '3', t: 12.3, ref: null, lastClose: 5 } -> all six null; a kind outside IbDayKind -> stateKind null
test('listLight: ascending id, every kind, the run\'s rows only, at = the insert\'s at', ...) // insert with at: 1796290200 -> at 1796290200
test('listForDate answers the whole rows of that day, ascending id, with at', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-fakes-log-light.test.ts`; expected FAIL (no `listLight`).
- [ ] **Step 3: Implement.** In `repos-ib.ts`, beside `sentRows`: each field is `CASE WHEN JSON_VALID(state_json) AND JSON_TYPE(JSON_EXTRACT(state_json, '$.x')) = '<TYPE>' THEN JSON_VALUE(state_json, '$.x') END` (`STRING` for `kind`, `t`, `ref.price`, `ref.source`, `lastClose`; `INTEGER` for `reverseDay`, cast `AS SIGNED`), `at` = `unix_timestamp(created_at)`; in JS a price is kept only when it matches `/^\d+$/` (else null) and read with `BigInt`, `stateKind` and `refSource` only when in their lists. The fake parses `stateJson` with the same rules and reads `at` as `sentAtOf` does. Run both files (the DB one with `TEST_DATABASE_URL`); expected PASS.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: light rows of an IB run's daily log, read in SQL, and a day's rows"`.

---

### Task 2: A real run's cycles and days, computed

**Files:**
- Create: `apps/server/src/domain/ib/day-filled.ts`, `apps/server/src/domain/ib/cycle-days.ts`, `apps/server/src/domain/ib/cycle-day-detail.ts`
- Modify: `apps/server/src/sim/ib-sim-day.ts`, `apps/server/src/sim/ib-sim-types.ts` (import `filledOf` and alias the type), `apps/server/src/domain/ib/day-log.ts` (`logContextOf`)
- Test: `apps/server/test/ib-cycle-days.test.ts`, `apps/server/test/ib-cycle-day-detail.test.ts`

**Interfaces:**
- Consumes: `IbLogLight`, `IbDayLogRowAt` (Task 1); `IbParts`, `bookedSliceOf` (`load.ts`), `sliceOf` (`slice.ts`), `assumption`, `IbAssumedFlag` (`assumed.ts`), `assumedDayViews`, `earlyViews`, `IbSeenView`, `IbAssumedDayView` (`assumed-views.ts`), `cycleViews`, `IbCycleView` (`view.ts`), `cycleOfLog`, `logDto`, `IbLogDto` (`day-log.ts`), `fillDto`, `IbFillDto` (`entry-views.ts`), `dayPrices` (`day-judgement.ts`), `ibBooksStepper` (`@st/strategies/infinite-buying`), `SENT_KINDS`.
- Produces:

```ts
// domain/ib/day-filled.ts (moved from sim/ib-sim-day.ts, body unchanged)
export type IbDayTakeProfit = { outcome: 'filled'; shares: number; place: 'before-close' | 'after-close'; seen: IbSeenView | null } | { outcome: 'uncertain' }
export interface IbDayFilled { bought: number; sold: number; takeProfit: IbDayTakeProfit | null }
export function filledOf(view: IbAssumedDayView | undefined): IbDayFilled
// sim/ib-sim-types.ts: export type IbSimTakeProfit = IbDayTakeProfit; export type IbSimFilled = IbDayFilled

// domain/ib/day-log.ts
export const logContextOf = (parts: IbParts): IbLogContext   // { cycles: cycleViews(parts), runClosed: parts.run.status === 'closed' }

// domain/ib/cycle-days.ts
export interface IbRunDayFilled {
  booked: { bought: number; sold: number } | null        // the cycle's booked fills dated that day; null when none
  assumed: IbDayFilled | null                             // latest cycle, an open assumed day: filledOf(its view); null otherwise
  flag: IbAssumedFlag | null                              // that day's flag
  early: { shares: number; seen: IbSeenView } | null      // an early take-profit of the day with why 'assumed'
  notCountedYet: boolean
}
export interface IbRunDay {
  date: ISODate; cycleSeq: number
  headKind: IbLogKind | null; kind: IbDayKind | null; reverseDay: number | null; t: string | null
  refPrice: bigint | null; refSource: IbLogLight['refSource']; close: bigint | null
  /** Every morning and resend row of the day, ascending id; `at` epoch seconds. */
  sent: { kind: 'morning' | 'resend'; at: number }[]
  filled: IbRunDayFilled
  /** The books of the next trading morning. */
  shares: number; avg: bigint | null; cashCents: number
}
export interface IbRunCycle extends IbCycleView { days: number; highestT: string | null; reverseDays: number }
/** The newest `morning`/`resend` row, else the newest row; null for none. */
export function headOf<R extends { id: number; kind: IbLogKind }>(rows: readonly R[]): R | null
/** The trade dates of the cycle: its log rows (`cycleOfLog`) and its own fills (`bookedSliceOf`), ascending. */
export function cycleDates(parts: IbParts, lights: readonly IbLogLight[], cycle: IbCycleRow): ISODate[]
/** Newest cycle first. Reads no close. */
export function cycleList(parts: IbParts, lights: readonly IbLogLight[]): IbRunCycle[]
/** Newest day first. An ended cycle reads no stored close. */
export function cycleDays(parts: IbParts, lights: readonly IbLogLight[], cycle: IbCycleRow): IbRunDay[]

// domain/ib/cycle-day-detail.ts
export interface IbRunDayDetail {
  date: ISODate; cycleSeq: number
  rows: (IbLogDto & { at: number })[]     // every row of the date, ascending id
  headId: number | null
  assumed: IbAssumedDayView | null         // latest cycle, the date an assumed day
  open: boolean                            // that assumed day is open: "Settle this day on the Pending tab"
  fills: IbFillDto[]                       // the cycle's booked fills dated that day, ascending id
  notCountedYet: boolean
}
/** Null when `date` is no day of the cycle (no row of the date in it, no fill of it on that date). */
export function cycleDayDetail(parts: IbParts, rows: readonly IbDayLogRowAt[], cycle: IbCycleRow, date: ISODate): IbRunDayDetail | null
```

- [ ] **Step 1: Failing tests** (`ib-cycle-days.test.ts`, on `makeIbFakes` parts built as `ib-cycles.test.ts` builds them, cycle 1 from 2026-12-07, cycle 2 opened after a sell-out; write the expected numbers in the test):

```ts
test('headOf: the newest sent row wins over a later provisional or skipped row; else the newest row; null for none', ...)
test('a day with a morning at 04:30, a resend at 11:00 and a provisional row: head resend, sent [04:30 morning, 11:00 resend]', ...)
test('the days of a cycle: its rows\' dates and its fills\' dates, newest first; a row dated in cycle 2 is not in cycle 1', ...)
test('a day with a fill and no row: no head, kind, t and ref null, filled.booked { bought: 2, sold: 0 }, its books', ...)
test('a head whose state is unreadable: kind, t, ref null, the day listed', ...)
test('books are the next morning\'s: a buy of 2 at 38.10 dated d shows 2 shares on d, avg 38.10', ...)
test('latest cycle: an open assumed day has filled.assumed (filledOf of its view) and its flag; the day not counted yet has notCountedYet', ...)
test('latest cycle: the close is the stored one in the day\'s own basis (a 2-for-1 recorded after the day: the close as stored, not halved)', ...)
test('ended cycle: the close is the next trading day\'s head lastClose; empty when that day has no row', ...)
test('ended cycle: rewriting priceHistory changes nothing of cycleDays (no read of parts.closes)', ...) // parts.closes replaced by [] -> deep equal
test('cycleList: newest first, days counted, highestT the greatest head t as thousandths (9.412 under 10.001), reverseDays the heads of kind reverse, null highestT for no head', ...)
```

`ib-cycle-day-detail.test.ts`:

```ts
test('the rows of the date, ascending, with at, head the newest sent row, checkable as logDto says', ...)
test('an open assumed day of the latest cycle: assumed is its view, open true', ...)
test('a settled day: assumed null, fills listed ascending id with fillDto', ...)
test('a date that is no day of the cycle: null', ...)
test('a day with fills and no row: rows [], headId null, fills listed', ...)
```

- [ ] **Step 2:** `bun test apps/server/test/ib-cycle-days.test.ts apps/server/test/ib-cycle-day-detail.test.ts`; expected FAIL.
- [ ] **Step 3: Move `filledOf`** to `day-filled.ts` and import it in `ib-sim-day.ts`; run `bun test apps/server/test/ib-sim*.test.ts`; expected PASS unchanged.
- [ ] **Step 4: Implement** `cycle-days.ts` and `cycle-day-detail.ts`. `cycleDays`: dates by `cycleDates`; for each, the rows (lights of the date), `headOf`, the books from one `ibBooksStepper(slice.cycle, slice.fills, slice.corrections)` called at `nextTradingDay(d)` in ascending date order (`slice` = `sliceOf` for the latest cycle, `bookedSliceOf` for an ended one); `assumption(parts, cycle)` only for the latest cycle (`assumedDayViews(a, nextTradingDay(d))` finds the day's view; `earlyViews(a)` the early entry); the close as the call above says; reverse the list at the end. Run; expected PASS.
- [ ] **Step 5: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: an IB run's cycles and their days, worked out from the run's records"`.

---

### Task 3: The cycle view's routes

**Files:**
- Create: `apps/server/src/http/routes/ib-cycles.ts`
- Modify: `apps/server/src/http/routes/ib.ts` (the `/cycles` route moves out; mount the router), `apps/server/src/http/routes/ib-sim.ts` and `apps/server/src/http/params.ts` (`wholeIn` exported from `params.ts`), `apps/server/src/http/routes/ib-log.ts` (use `logContextOf`)
- Test: `apps/server/test/http-ib-cycles.test.ts`; `apps/server/test/http-ib-runs.test.ts` (its `/cycles` expectations gain the three fields)

**Interfaces:**
- Consumes: Task 1's reads, Task 2's functions; `loadIbParts`, `nyNowOf`, `orderDay`, `ibRunParam`, `jsonBig`, `realDay` (`sim/ib-sim-run.ts`).
- Produces (wire: bigints as decimal strings, `at` as an ISO instant):
  - `GET /api/ib/runs/:id/cycles` → `IbRunCycle[]`, newest first (what it answered plus `days`, `highestT`, `reverseDays`).
  - `GET /api/ib/runs/:id/cycles/:seq/days?offset=&limit=` → `{ days: IbRunDay[], total }` (`sent[].at` ISO), newest first; `limit` 1–100 default 10, `offset` ≥ 0 (`wholeIn`); 400 `invalid offset` / `invalid limit`; 404 `{ error: 'not found' }` for an unknown run or seq.
  - `GET /api/ib/runs/:id/cycles/:seq/days/:date` → `IbRunDayDetail` (`rows[].at` ISO); 404 `not found` for a date that is not a real day (`realDay`, before any read), an unknown seq, or `cycleDayDetail` null.
  - `export function wholeIn(v: string | undefined, fallback: number, min: number, max: number): number | null` in `http/params.ts`.

- [ ] **Step 1: Failing tests** (`http-ib-cycles.test.ts`, on `ibSetup`, `newIbRun`, `seedIbFill`, `seedClose`, `startCycleOn` of `ib-http-fixture.ts` and log rows inserted through `s.f.repos.ibDayLogRepo.insert` with `logRow`):

```ts
test('GET /cycles adds days, highestT and reverseDays; newest first', ...)
test('days: 10 newest first, then offset 10 gives the next ones, total the cycle\'s days; offset past total -> { days: [], total }', ...)
test('days: limit 0, 101, -1, 1.5 -> 400 invalid limit; offset -1 -> 400 invalid offset; seq 9 -> 404', ...)
test('a day\'s sent times: [{ kind: "morning", at: "2026-12-08T09:30:00.000Z" }, { kind: "resend", at: ... }]', ...)
test('ended cycle: the days answer the same after priceHistory is rewritten (upsertMany with halved closes)', ...)   // Review Focus 3
test('day detail: rows ascending with at, headId, fills; checkable false for a row of an ended cycle', ...)
test('day detail: 2026-02-30 -> 404 before any read; a date with no row and no fill -> 404; another run\'s id -> 404', ...)
test('day detail of a day with fills and no row: rows [], headId null', ...)                                           // Review Focus 1
```

- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3: Implement** the router (each route: `ibRunParam`, `loadIbParts(run, repos, orderDay(nyNowOf(deps)))`, `listLight` or `listForDate`, the Task 2 function, `jsonBig`, `at` mapped to `new Date(at * 1000).toISOString()`), mount it in `ibRouter` where `/cycles` was; move `wholeIn`. Run this file, `http-ib-runs.test.ts`, `http-ib-sims*.test.ts`; expected PASS.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: routes of an IB run's cycle view: the cycles, a cycle's days, a day"`.

---

### Task 4: One cycle table for both pages

**Files:**
- Create: `apps/web/src/components/ib/cycles/IbCycleTable.tsx`, `apps/web/src/components/ib/cycles/IbCycleDayTable.tsx`, `apps/web/src/components/ib/cycles/IbCycleTable.test.tsx`
- Modify: `apps/web/src/components/ib/sim/IbSimCycleTable.tsx`, `apps/web/src/components/ib/sim/IbSimDayTable.tsx` (wrappers)

**Interfaces:**
- Produces:

```ts
// IbCycleDayTable.tsx
export const DAY_PAGE = 10;
export interface IbCycleDayLine { date: string; kind: IbDayKind | null; reverseDay: number | null; t: string | null; refPrice: string | null; close: string | null; shares: number; avg: string | null; cashCents: number }
export interface IbCycleDayPaging { key: string | number; pageSize: number; busy: boolean; error: string | null; onMore: () => void }
export interface IbCycleDayTableProps<D extends IbCycleDayLine> {
  idPrefix: string;                       // test ids `${idPrefix}Day-<date>`, `${idPrefix}DayDetail-<date>`, `${idPrefix}DayMore-<key>`, `${idPrefix}DayCount-<key>`
  days: readonly D[]; total: number; paging: IbCycleDayPaging;
  filledText: (day: D) => string;
  sentText?: (day: D) => string;          // the Sent column (after Close), shown only when given
  renderDetail: (day: D) => ReactNode;
}
export function IbCycleDayTable<D extends IbCycleDayLine>(p: IbCycleDayTableProps<D>): JSX.Element
// IbCycleTable.tsx
export interface IbCycleLine { seq: number; startDate: string; endDate: string | null; days: number; poolCents: number; highestT: string | null; reverseDays: number; feesCents: number; resultCents: number | null; ended: boolean }
export interface IbCycleTableProps<C extends IbCycleLine, D extends IbCycleDayLine> {
  idPrefix: string;                       // `${idPrefix}Cycle-<seq>`, `${idPrefix}CycleDays-<seq>`, `${idPrefix}CycleLine-<seq>`, `${idPrefix}CycleRetry-<seq>`
  cycles: readonly C[];                   // in the order shown
  initiallyOpen?: readonly number[];      // opened, and their first page read, on mount
  loadDays: (seq: number, offset: number, limit: number) => Promise<{ days: D[]; total: number }>;
  failureText: (err: unknown) => string;
  badge: (c: C) => ReactNode;             // after the seq; null for none
  resultNote?: (c: C) => string | null;   // after the result
  cycleLine: (c: C) => ReactNode;         // the line above an opened cycle's days
  day: Pick<IbCycleDayTableProps<D>, 'filledText' | 'sentText' | 'renderDetail'>;
}
export function IbCycleTable<C extends IbCycleLine, D extends IbCycleDayLine>(p: IbCycleTableProps<C, D>): JSX.Element
```

`IbSimCycleTable` and `IbSimDayTable` keep their props, exports (`SIM_DAY_PAGE = DAY_PAGE`) and test ids (`idPrefix="ibSim"`).

- [ ] **Step 1: Failing tests** (`IbCycleTable.test.tsx`, with stub loaders):

```ts
it('initiallyOpen opens those cycles and reads their first page of DAY_PAGE on mount', ...)
it('a null kind, t, reference or close reads "—"; resultCents null reads "—" in Result and %', ...)
it('the Sent column shows only when sentText is given, between Close and Filled', ...)
it('"Show 10 more days" asks offset = days shown; the count line reads shown of total', ...)
it('a failed first read shows failureText and Retry, which reads again', ...)
```

- [ ] **Step 2:** `bun test apps/web/src/components/ib/cycles apps/web/src/components/ib/sim`; expected FAIL on the new file only.
- [ ] **Step 3: Implement** by moving the bodies of the two sim components into the generic ones (the state and reading logic of `IbSimCycleTable` unchanged), then make the sim components wrappers. Run; expected PASS, the sim's `IbSimCycleTable.test.tsx` and `pages/IbSimRun.test.tsx` unchanged; `bun run typecheck`.
- [ ] **Step 4: Commit.** `git commit -m "refactor(web): one cycle table and day table for the simulator and a run"`.

---

### Task 5: The run page's Cycles tab becomes the cycle view

**Files:**
- Create: `apps/web/src/api.ib.cycles.types.ts`, `apps/web/src/components/ib/IbRunCyclesPanel.tsx`, `apps/web/src/components/ib/IbRunDayDetail.tsx`, `apps/web/src/components/ib/ibCycleText.ts`, their tests (`IbRunCyclesPanel.test.tsx`, `IbRunDayDetail.test.tsx`, `ibCycleText.test.ts`), `apps/web/src/testing/ibCycles.ts`
- Modify: `apps/web/src/api.ib.ts` (+ `api.ib.test.ts`), `apps/web/src/components/ib/IbLogEntry.tsx` (an `orders` slot and children), `apps/web/src/pages/IbRun.tsx` (+ `IbRun.test.tsx`), `apps/web/src/i18n/en.json`, `ko.json`, the page tests' `/cycles` stubs and `testing/ib.ts`
- Delete: `apps/web/src/components/ib/IbLogPanel.tsx`, `IbLogPanel.test.tsx`, `IbCyclesPanel.tsx`, `IbCyclesPanel.test.tsx`

**Interfaces:**
- Consumes: Task 3's routes, Task 4's tables, `IbLogEntry`, `IbAssumedDayTable`, `IbOrderTable`, `assumedFlagText`, `seenParams`, `simFilledText`, `simPercentText`, `modeText`, `logKindText`, `laterSplitTexts`, `nyClock`.
- Produces:

```ts
// api.ib.cycles.types.ts (the wire of Task 3)
export interface IbRunCycleDto extends IbCycleDto { days: number; highestT: string | null; reverseDays: number }
export interface IbRunDayFilledDto { booked: { bought: number; sold: number } | null; assumed: IbSimFilledDto | null; flag: IbAssumedFlag | null; early: { shares: number; seen: IbSeenDto } | null; notCountedYet: boolean }
export interface IbRunDayDto { date: string; cycleSeq: number; headKind: IbLogKind | null; kind: IbDayKind | null; reverseDay: number | null; t: string | null; refPrice: string | null; refSource: string | null; close: string | null; sent: { kind: 'morning' | 'resend'; at: string }[]; filled: IbRunDayFilledDto; shares: number; avg: string | null; cashCents: number }
export interface IbRunDayDetailDto { date: string; cycleSeq: number; rows: (IbLogDto & { at: string })[]; headId: number | null; assumed: IbAssumedDayDto | null; open: boolean; fills: IbFillDto[]; notCountedYet: boolean }
// api.ib.ts: IbApi
listCycles(id: number): Promise<IbRunCycleDto[]>;
cycleDays(id: number, seq: number, offset: number, limit?: number): Promise<{ days: IbRunDayDto[]; total: number }>;
cycleDay(id: number, seq: number, date: string): Promise<IbRunDayDetailDto>;
// ibCycleText.ts
export function runFilledText(t: Translate, day: Pick<IbRunDayDto, 'filled' | 'sent'>): string
export function runSentText(t: Translate, day: Pick<IbRunDayDto, 'sent' | 'headKind'>): string
// IbRunCyclesPanel.tsx
export function IbRunCyclesPanel(p: { runId: number; onOpenPending: () => void }): JSX.Element
// IbRunDayDetail.tsx
export function IbRunDayDetail(p: { runId: number; seq: number; date: string; onOpenPending: () => void }): JSX.Element
// IbLogEntry: new optional props `orders?: ReactNode` (replaces the logged orders table) and `children?: ReactNode` (after the orders)
```

English copy (Korean in `ko.json`):

| Key | English |
| --- | --- |
| `ib.cycles.running` | running |
| `ib.cycles.col.sent` | Sent |
| `ib.cycles.sent.resend` | resent {time} |
| `ib.cycles.filled.booked` | booked {what} |
| `ib.cycles.filled.assumed` | assumed {what} |
| `ib.cycles.filled.early` | take-profit {n} assumed (half hour from {time}, {session}) |
| `ib.cycles.filled.notCountedYet` | not counted yet |
| `ib.cycles.detail.sent` | Sent {time} |
| `ib.cycles.detail.sentReplaced` | Sent {time} (replaced the {earlier} orders) |
| `ib.cycles.detail.showEarlier` | show the {time} row |
| `ib.cycles.detail.showEarlierMany` | show the {n} earlier rows |
| `ib.cycles.detail.hideEarlier` | hide the earlier rows |
| `ib.cycles.detail.fills` | Booked fills |
| `ib.cycles.detail.settle` | Settle this day on the Pending tab. |
| `ib.logKind.resend` (reworded) | Sent again |

"nothing filled" reuses `ib.sim.filled.nothing`; `{what}` of the booked part is the sim's `ib.sim.filled.bought` / `ib.sim.filled.sold` joined by " · ".

Removed keys: `ib.tabLog`, `ib.logPage`, `ib.logEmpty`, `ib.logOpen`, `ib.logClose`, and any other key no file reads after the deletes (check with grep).

- [ ] **Step 1: Failing tests.** `api.ib.test.ts`: `cycleDays(5, 2, 10)` GETs `/api/ib/runs/5/cycles/2/days?offset=10`, with `&limit=10` when given; `cycleDay(5, 2, '2026-12-01')` GETs `/api/ib/runs/5/cycles/2/days/2026-12-01`; `listLog` is gone. `ibCycleText.test.ts`:

```ts
expect(runSentText(t, { sent: [{ kind: 'morning', at: '2026-12-01T09:30:00.000Z' }, { kind: 'resend', at: '2026-12-01T16:00:00.000Z' }], headKind: 'resend' })).toBe('04:30 · resent 11:00')
expect(runSentText(t, { sent: [], headKind: 'skipped' })).toBe('Skipped: no orders')
expect(runSentText(t, { sent: [], headKind: null })).toBe('—')
expect(runFilledText(t, { filled: { booked: { bought: 6, sold: 0 }, assumed: null, flag: null, early: null, notCountedYet: false }, sent: [m] })).toBe('booked bought 6')
expect(runFilledText(t, { filled: { booked: null, assumed: { bought: 6, sold: 0, takeProfit: null }, flag: null, early: null, notCountedYet: false }, sent: [m] })).toBe('assumed bought 6')
expect(runFilledText(t, { filled: { ...none, notCountedYet: true }, sent: [m] })).toBe('not counted yet')
expect(runFilledText(t, { filled: none, sent: [m] })).toBe('nothing filled')   // a sent day with nothing
expect(runFilledText(t, { filled: none, sent: [] })).toBe('—')
// a misfit flag reads assumedFlagText(t, 'misfit')
```

`IbRunCyclesPanel.test.tsx` (stubs from `testing/ibCycles.ts`: cycle 3 running and cycles 2, 1 ended, as the mockup draws them):

```ts
it('cycles newest first; the running cycle is open with its days read (offset 0, limit 10); badge "running"; Result and % "—" for it', ...)
it('an ended cycle shows its result and percent, and its later-splits remark in the cycle line when opened', ...)
it('the day row has the Sent column: "04:30 · resent 11:00"', ...)
it('no cycle: "No cycles yet." (ib.cyclesEmpty)', ...)
```

`IbRunDayDetail.test.tsx`:

```ts
it('shows the head row (the 11:00 resend), "Sent 11:00 (replaced the 04:30 orders)" and a link that shows the 04:30 row', ...)  // Review Focus 4
it('an open assumed day: the orders with their outcomes (IbAssumedDayTable) and "Settle this day on the Pending tab." which calls onOpenPending', ...)
it('a settled day: the logged orders and the booked fills under them', ...)
it('the check button for a checkable row; none for a row that is not', ...)
it('a day with fills and no row: the fills only', ...)
```

`IbRun.test.tsx`: the tabs are Fills, Pending, Corrections, Cycles, Alerts (no `ibTab-log`); the Cycles tab renders `ibRunCyclesPanel`.

- [ ] **Step 2:** Run the new and changed web tests; expected FAIL.
- [ ] **Step 3: Implement.** `IbRunCyclesPanel` reads `listCycles`, renders `IbCycleTable` with `idPrefix="ibRun"`, `initiallyOpen` the cycles that have not ended, `loadDays` → `cycleDays`, `badge` "running" for the open cycle, `cycleLine` the sim's line plus `laterSplitTexts`, `day` = `{ filledText: runFilledText, sentText: runSentText, renderDetail: <IbRunDayDetail …/> }`. `IbRunDayDetail` reads `cycleDay` once per mount (`useAsync`), renders the head row through `IbLogEntry` with `orders` = `IbAssumedDayTable` when `assumed` is set and the fills table and the settle line as children, and the earlier rows each as an `IbLogEntry` behind the show link. `IbRun.tsx`: drop the `log` tab; pass `onOpenPending={() => selectTab('pending')}`. Delete the four files; update the stubs (`/cycles` answers `[]`; drop the `/log` stubs). The catalog in both languages. Run; expected PASS; `bun run typecheck`.
- [ ] **Step 4: Commit.** `git commit -m "feat(web): the IB run page's Cycles tab is the cycle view; the Daily log tab goes"`.

---

### Task 6: The paged log route goes

**Files:**
- Create: `scripts/ib-run-log.ts`
- Modify: `apps/server/src/http/routes/ib-log.ts` (remove `GET /runs/:id/log`), `apps/server/src/domain/ib/repo-types.ts`, `apps/server/src/db/repos-ib.ts`, `apps/server/test/ib-fakes.ts` (remove `listBefore`), `apps/server/test/http-ib-log.test.ts`, `apps/server/test/http-ib-log-assumed.test.ts`, `apps/server/test/ib-fakes.test.ts`, `scripts/e2e-ib-kit.ts`, `scripts/demo-seed-verify.ts` (and `demo-seed-kit.ts` if it reads the route itself)

**Interfaces:**
- Consumes: Task 3's routes.
- Produces:

```ts
// scripts/ib-run-log.ts
/** The run's daily log rows (IbLogDto with `at`), newest id first, at most `limit`: read through GET /cycles, /cycles/:seq/days and /cycles/:seq/days/:date. */
export async function ibRunLog(get: (path: string) => Promise<any>, runId: number, limit = 50): Promise<any[]>
```

- [ ] **Step 1:** Change the server tests first: `http-ib-log.test.ts` keeps its check and resend cases and drops the paging cases (`invalid limit`, `invalid before`, `nextBefore`); its `listLog` helper and `http-ib-log-assumed.test.ts`'s `entries` read the day route (`/cycles/:seq/days/:date`) for the days they assert on; add `test('GET /api/ib/runs/:id/log answers 404', ...)`. `ib-fakes.test.ts` drops the `listBefore` case. Run; expected FAIL on the 404 case only.
- [ ] **Step 2: Implement:** remove the route and `listBefore` (type, repository, fake). Write `ibRunLog` (walk the cycles newest first, each cycle's days newest first 100 a page, each day's detail, gather rows sorted by id descending, stop at `limit`) and use it for `k.log()` in `e2e-ib-kit.ts` and in `demo-seed-verify.ts`. Run `bun test` and `bun run typecheck`; expected PASS.
- [ ] **Step 3: Run the smoke** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`; expected: every step passes with its assertions unchanged (the count of assertions is the same as before this task).
- [ ] **Step 4: Commit.** `git commit -m "refactor: the paged daily log route is removed; the smoke reads the log through the cycle view's routes"`.

---

### Task 7: "Try fetching the current price": the route (issue #203)

**Files:**
- Create: `apps/server/src/domain/ib/fetch-reference.ts`, `apps/server/src/http/routes/ib-reference.ts`
- Modify: `apps/server/src/pipeline/ib-day.ts` (`askTickerSplits`), `apps/server/src/domain/ib/resend.ts` (export `orderDayPlan`), `apps/server/src/http/app.ts` (`HttpDeps`), `apps/server/src/http/routes/ib.ts` (mount), `apps/server/src/http/routes/ib-log.ts` (resend reads no body), `apps/server/src/main.ts`, `apps/server/test/http-fakes.ts` if `makeDeps` needs the fields, `apps/server/test/http-ib-reference-candle.test.ts` (its `{ send: false }` bodies become none)
- Test: `apps/server/test/ib-fetch-reference.test.ts`, `apps/server/test/http-ib-reference.test.ts`

**Interfaces:**
- Consumes: `fetchCloseOutcome` (`pipeline/close.ts`), `ibMorningIdle`, `readForPlan` through `orderDayPlan`, `referencePrice`, `ReferencePriceDeps`, `sendChangedOrders`, `withRunLock`, `nyNowOf`.
- Produces:

```ts
// pipeline/ib-day.ts (askForSplits loops over it)
/** The pass's split step for one ticker: the last close and its splits asked, a reported split recorded; true while one is pending. Never throws. */
export async function askTickerSplits(deps: DayDeps, ticker: string, today: ISODate): Promise<boolean>
// domain/ib/resend.ts (now exported, body unchanged)
export async function orderDayPlan(run: IbRunRow, deps: IbReadDeps): Promise<OrderDayPlan>
// domain/ib/fetch-reference.ts
export type IbReferenceOutcome = 'stored' | 'final' | 'blocked' | 'not-today' | 'no-price'
/** Under the run lock: the plan read again; blocked, final or not today's -> nothing stored; else referencePrice(..., null). */
export function fetchIbReference(run: IbRunRow, deps: IbReadDeps & { fetchPreMarketPrice?: ReferencePriceDeps['fetchPreMarketPrice'] }): Promise<IbReferenceOutcome>
// http/app.ts HttpDeps
  /** optional: the 04:30 pass's split step for a ticker (`askTickerSplits` over the job's deps); without it POST /api/ib/runs/:id/reference answers 503 off */
  askSplits?: (ticker: string) => Promise<boolean>
  /** optional: the provider's pre-market price, as the 04:30 job reads it */
  fetchPreMarketPrice?: (ticker: string, date: string) => Promise<bigint | null>
```

`POST /api/ib/runs/:id/reference`, in this order: 404 `{ error: 'not found' }` for no run; 503 `{ error: 'off' }` without `askSplits`; `await (deps.morningIdle ?? ibMorningIdle)()`; `askSplits(run.ticker)` true → 409 `{ error: 'ib-split-pending' }`; `fetchIbReference`; for `stored` only, `sendChangedOrders(run, lang, { repos, now, notify }, { onlyReplace: true })`; 200 `{ outcome, resent }`. `fetchIbReference` checks, in order: `plan.blocked !== null` → `blocked`; `!plan.provisional` → `final`; `plan.date !== now.today` → `not-today`; `referencePrice({ repos, fetchPreMarketPrice }, ticker, today, null)` null → `no-price`, else `stored`.

- [ ] **Step 1: Failing tests.** `ib-fetch-reference.test.ts` (fakes, the clock at 06:00 New York on a trading day unless said):

```ts
test('a provisional plan and a pre-market price: stored as premarket, the plan final', ...)
test('no pre-market price and the day\'s 04:00 candle stored, at 06:00: stored with the candle\'s close', ...)
test('no price and no candle: no-price, nothing stored (never the last close)', ...)
test('the pre-market fetch throws: no-price, logged', ...)
test('a reference already stored: final, the stored row unchanged', ...)
test('a paused run, a split hold, an expected split, a wait to be settled: blocked, nothing stored', ...)
test('after 16:00 (the order day is tomorrow): not-today, nothing fetched', ...)
```

`http-ib-reference.test.ts`:

```ts
test('orders sent at 04:30 on the last close, the press stores a price that changes them: 200 { outcome: "stored", resent: true }, one resend row, one message with the replace line', ...)
test('no orders sent today: 200 { outcome: "stored", resent: false }, no row, no message; the run page then reads sent "none"', ...)
test('a reported split pending: 409 ib-split-pending, nothing stored', ...)
test('waits for a running pass: askSplits is not called before morningIdle resolves; then final, nothing sent', ...)   // Review Focus 5
test('without askSplits: 503 off; an unknown run: 404', ...)
test('POST /resend with no body sends (the send:false path is gone): sent true', ...)
```

`ib-day*.test.ts` pass unchanged (the refactor of `askForSplits`).

- [ ] **Step 2:** Run the two files; expected FAIL.
- [ ] **Step 3: Implement** as the Interfaces say; wire `main.ts`: `askSplits: (ticker) => askTickerSplits(dayDeps, ticker, todayEt())`, `fetchPreMarketPrice: dayDeps.fetchPreMarketPrice`. Run the two files, `bun test apps/server/test/ib-day*.test.ts apps/server/test/http-ib-*.test.ts`; expected PASS.
- [ ] **Step 4: Commit.** `bun run typecheck && bun test`; `git commit -m "feat: POST /api/ib/runs/:id/reference tries to fetch today's pre-market price after asking for splits (#203)"`.

---

### Task 8: "Try fetching the current price": the button; "Save to log" goes

**Files:**
- Modify: `apps/web/src/api.ib.ts`, `apps/web/src/api.ib.types.ts`, `apps/web/src/api.ib.test.ts`, `apps/web/src/components/ib/IbOrdersPanel.tsx`, `IbOrdersPanel.test.tsx`, `apps/web/src/pages/IbRunActions.test.tsx`, `apps/web/src/i18n/en.json`, `ko.json`

**Interfaces:**
- Consumes: Task 7's route.
- Produces:

```ts
export type IbReferenceOutcome = 'stored' | 'final' | 'blocked' | 'not-today' | 'no-price';
// IbApi
resend(id: number): Promise<{ logId: number; sent: boolean }>;             // POST /resend with {}
fetchReference(id: number): Promise<{ outcome: IbReferenceOutcome; resent: boolean }>;   // POST /reference with {}
```

English copy (Korean in `ko.json`):

| Key | English |
| --- | --- |
| `ib.fetchRef` | Try fetching the current price |
| `ib.fetchRef.stored` | A pre-market price was stored: the orders are final. |
| `ib.fetchRef.storedSent` | A pre-market price was stored: the orders are final and were sent to Telegram, replacing the earlier ones. |
| `ib.fetchRef.final` | The orders are final already: a reference price was stored meanwhile. |
| `ib.fetchRef.blocked` | No orders can be sent now, so nothing was fetched. |
| `ib.fetchRef.notToday` | These orders are for a later day; no pre-market price exists for it yet. |
| `ib.fetchRef.noPrice` | No pre-market price could be fetched. The orders shown are provisional: they are worked out from the last close. |
| `ibErr.ib-split-pending` | A split the price provider reported is not recorded yet; the orders stay provisional. Try again later. |

Removed keys: `ib.saveToLog`, `ib.resendSaved`.

- [ ] **Step 1: Failing tests.** `api.ib.test.ts`: `resend(5)` posts `{}`; `fetchReference(5)` POSTs `/api/ib/runs/5/reference`. `IbOrdersPanel.test.tsx`:

```ts
it('shows "Try fetching the current price" only for a provisional, unblocked plan dated today', ...)  // hidden for a final plan, a blocked one, plan.date !== detail.today
it('a press: busy while it runs, then the note of the outcome and onChanged', ...)   // each of the five outcomes -> its key; stored + resent -> storedSent
it('a 409 ib-split-pending shows its error text', ...)
it('there is no "Save to log" button', ...)
```

`IbRunActions.test.tsx`: Resend posts `{}`; the Save-to-log case is removed.

- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3: Implement**: the button next to the provisional line (test id `ibFetchRef`, busy and disabled while the request runs, every other button of the panel disabled too); remove "Save to log" and the `send` argument. The catalog in both languages. Run; expected PASS; `bun run typecheck`.
- [ ] **Step 4: Commit.** `git commit -m "feat(web): the IB run page tries to fetch the current price for provisional orders; Save to log goes (#203)"`.

---

### Task 9: The smoke, the documents

**Files:**
- Modify: `scripts/e2e-ib-end.ts`, `scripts/e2e-ib-candles-end.ts`, `scripts/e2e-ib-candles-kit.ts` or `scripts/e2e-ib-kit.ts` (the HTTP deps' `askSplits` and `fetchPreMarketPrice` for the step's length, restored after), `AGENTS.md`
- Create: `docs/superpowers/followups/2026-12-03-ib-sim-stage3-followups.md`

- [ ] **Step 1: The cycle view in the IB story** (`e2e-ib-end.ts`, after its `GET /cycles` assertion, each line an assert): every cycle's `days` equals its days route's `total`; the days are read 10 a page until `total`, newest first, every date once; `highestT` is the greatest head `t` of the days (as thousandths) and `reverseDays` the number of days of kind `reverse`, and cycle 1's is above 0 (the story has reverse mode); cycle 1 (ended) has a Result and its days' `close` equals the next trading day's head `state.lastClose` read through the day route where that day has a row; the day of the story's resend lists its morning and its resend in `sent`, and its detail's `headId` is the resend's row; a day route of a cycle-1 row answers `checkable: false` and its check 409 `ib-log-not-checkable` (as before); `GET /ib/runs/:id/log` answers 404.
- [ ] **Step 2: The button in the candles story** (`e2e-ib-candles-end.ts`, a day after day 12 that is before the price-bars story's first day, 2027-02-02; if there is none, stop and report): the run of IBCN paused through the morning and resumed at 06:00 (no orders sent today, the plan provisional); with a pre-market price on the fake, `POST /reference` answers `{ outcome: 'stored', resent: false }`, `ib_reference_prices` has the day `premarket`, the run page's plan is final with `sent: 'none'`, no message; a second press answers `{ outcome: 'final', resent: false }`; then "Resend" sends once. No existing assertion changes; the step's messages are checked whole, as the step does.
- [ ] **Step 3: Run the smoke** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`; expected: every earlier step passes unchanged and the new assertions pass; note the assertion counts before and after for the followups file.
- [ ] **Step 4: `AGENTS.md`.** The overview: stage 3 is built (the run page's Cycles tab is the cycle view, newest cycle first with the running one open, days newest first ten at a time, a day's detail; the Daily log tab and "Save to log" are gone), and #203 (the button, its route, its design file); name this plan and the followups file; replace "stage 3, the run page's cycle view, is not built". The repo map: `domain/ib/{day-filled,cycle-days,cycle-day-detail,fetch-reference}.ts`, `http/routes/{ib-cycles,ib-reference}.ts`, the web files (`api.ib.cycles.types.ts`, `components/ib/cycles/*`, `IbRunCyclesPanel`, `IbRunDayDetail`, `ibCycleText`), `scripts/ib-run-log.ts`, the new tests; remove `IbLogPanel`, `IbCyclesPanel`. The conventions: a new bullet for the cycle view (what a day is, its head row, Close, Sent, Filled and books by the builder's calls above; the three routes with every answer; `listLight` and what it extracts); a new bullet for the reference route (the order of its steps and every answer); the bullet of `ib_day_logs` says the paged route and `listBefore` are gone and `listLight` / `listForDate` read it; the web bullet of the Orders tab drops "Save to log" and the resend route's `send: false`; the `HttpDeps` fields `askSplits` and `fetchPreMarketPrice`.
- [ ] **Step 5: The followups file**: deploy notes (no migration; `main.ts` wires two new `HttpDeps` fields; the cycle list reads every log row's light fields once per request), where the build departs from the designs (the sections "Where the design and the code disagree" and "Builder's calls", as built), known limits (the cycle list reads all of a run's log rows each time; the Close of an ended cycle's last day is empty when the next trading day has no row in the run; a `final` answer sends nothing even when the page's own 07:30 reading stored the price during the press), what is left open, and the smoke's assertion counts.
- [ ] **Step 6: Commit.** `bun run typecheck && bun test`, then `git commit -m "test: the smoke reads a run's cycle view and presses the reference button; docs"`.
