# IB Screenshot Intake Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A broker screenshot, sent on Telegram or uploaded on the web, can become fills on an Infinite Buying run: its fills wait on the run page's Pending tab, each labelled against the orders the app sent that day, and the owner confirms, edits or rejects them there.

**Architecture:** `ib` becomes a third strategy of the existing screenshot routing (`wire/capture-route.ts`). Intake for an IB run copies Value Rebalancing's (one row per fill in a new `ib_pending_fills` table, matched against what the run already has, with one matching cell changed). Labels are computed whenever rows are shown, from the day's sent orders and what its close implies, and are never stored. A confirm is a booked fill under the write rule plan 2 built (`checkWrite`), with the order kind of the order the row matches.

**Tech Stack:** Bun, TypeScript, Drizzle + MariaDB, Hono, grammY, React, `bun test`.

**Spec:** `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md`, Part 3 ("Screenshot intake for IB") and way 3 of Part 2. This is plan 3 of 3; plans 1 (splits, #151) and 2 (assumed fills, #162) are merged. `AGENTS.md` describes the code as it stands, including the rules plan 2 built; `docs/superpowers/followups/2026-11-30-ib-assumed-fills-followups.md` lists where plan 2 departed from the design. The Value Rebalancing intake this plan copies is `docs/superpowers/specs/2026-11-26-vr-capture-design.md`.

## Global Constraints

- English only in code, comments, commits and docs. No Chinese or Cyrillic characters anywhere. User-facing strings go through the en/ko catalogs (`packages/telegram/src/i18n*.ts`, `apps/web/src/i18n/{en,ko}.json`); Korean is allowed there only.
- **English texts in this plan are verbatim. Korean is written by the implementer from the English**, with the same placeholders and the catalogs' terms. Fixed terms: "확정" for confirming a waiting fill and for settling a day, "기록" book, "가정" as a verb, "체결 여부를 가정하고 있는 날" a day on assumed fills, "가정하지 못한 날" a day that could not be assumed, "확인 대기" the Pending tab, "스크린샷", "런 페이지". Where a `vr-capture-*`, `upload.vr*` or `vr.pending*` text exists for the same thing, the IB text says the same with "IB" for "VR". The implementer lists every term chosen.
- The web catalogs list keys in `localeCompare` order with the same keys and placeholders in both languages (`apps/web/src/catalog.test.ts`).
- No source or test file over ~300 lines; split by responsibility, and never drop an assertion to meet the limit. `packages/*` never import `apps/*`.
- Money is bigint myriadths (`@st/core/money`), amounts integer cents; never a float.
- **Nothing from a screenshot is booked by itself.** Intake only writes rows of `ib_pending_fills` with status `pending`. A fill appears in `ib_fills` only through confirm or confirm all.
- **Waiting IB rows hold nothing.** No job, no order computation and no cycle step reads `ib_pending_fills`. (A parked Telegram photo keeps holding Value Rebalancing cycle steps, whichever strategy it turns out to be for; that is unchanged.)
- **Labels are computed, never stored**, from the sent orders of the row's day (the newest `morning` or `resend` row of `ib_day_logs` for that trade date, whatever cycle it was sent in) and what that day's stored close and high imply for each order (`ibAssumeDay`, prices in that day's share basis). They do not depend on whether the day is settled, assumed or flagged. Each order is answered at most once: an order that a booked fill of that day already answers is not available to a waiting row, and each remaining order matches at most one row. A row that would match an order already answered by a booked fill is labelled **already booked** (amended during the build: without it, rows that waited while the day was booked with "Filled as assumed" stayed "as expected" and "Confirm all" would have booked them on top).
- **The possible-duplicate check is run again whenever waiting rows are listed.** The mark stored on a row says what the run had when the screenshot arrived. A fill booked afterwards (typed by hand, or another row confirmed) is not in it. So the list runs the intake's own matching rule (`matchIbFills`) for the rows that carry no mark against the run's booked fills as they are now: a row the rule would now drop is shown as a possible duplicate at its own price, one it would mark at the cited price. "Confirm all" reads the list, so it leaves those rows; they can still be confirmed by hand. Nothing is stored.
- **A booked fill the app cannot tie to one sent order marks the waiting rows of its day and side** (added after the branch review: a day's fills typed as one total were counted twice by "Confirm all"). When rows are listed, a booked fill is *loose* when it has no order kind, or no unanswered order of its side and kind (and order price, when it has one) is left for it, or the order it answers has another share count. Every waiting row of that day and side that carries no other mark is shown as a possible duplicate citing the loose fill's price (the oldest loose fill of the day and side). On a day with no sent orders, or one not checked yet, every booked fill of the side is loose. "Confirm all" leaves those rows; they can still be confirmed by hand. Nothing is stored.
- **"Confirm all" works one day at a time, each day in one hold of the run lock** (added after the branch review). The days are those of the waiting rows when the press arrives, oldest first. Under the lock the day's rows are read again with their labels and marks, and the rows that go in are chosen there (as expected, not marked, dated from the screenshot). Those rows are checked together as one write (`checkWrite` over all of them, as "Edit and book" checks a day) and are booked together, in one transaction with their status change, or not at all: when the check refuses, every one of them is listed as refused with that code, nothing of the day is written and the day stays on its assumption. Within the day the fills are stored limit-order fills first, then buys, then sells, then by id.
- **A single confirm can say what the page showed** (added after the branch review). `POST …/pending/:pid/confirm` takes an optional body `{ seen: { label, kind, marked } }` (the row's label, the kind of the order it matched or null, whether it was shown as a possible duplicate). Under the lock the row's label, order kind and mark are worked out again; when any of the three differs from `seen`, nothing is booked and the answer is 409 `ib-pending-changed`. The web always sends it. Without `seen` the confirm books as before.
- **A row of a day that is not checked yet still names its order** (added after the branch review: a take-profit fill confirmed before the close was booked with no kind and settled its day). On such a day the label stays "not checked", and the row is matched for its order kind only: after the orders that booked fills answer are set aside, a row with an order price takes the unused sent order of its side with that price (preferring the one with its shares), and a sell with no order price takes the unused take-profit order when its shares equal the row's. The row's `order` then carries that order with no outcome (`outcome` and `fillPrice` null). On a checked day, a row with no order price that is still unlabelled after the three passes takes the unused take-profit order of its side with its shares whatever its outcome ("differs").
- **A confirm is a booked fill under the write rule** (`checkWrite` in `apps/server/src/domain/ib/entry.ts`): source `capture`, the order kind of the order the row matches (none when it matches no order), the row's order price. It can be refused with every code a typed fill can, `ib-settle-first` included.
- **No mark is written for a confirm.** As for a typed fill, the confirmed fill settles its day while it is there, unless its order kind is `take-profit` (then it stands in for that day's take-profit order and the rest of the day stays assumed).
- **After a confirm or a confirm all, changed orders are sent**, as after the two settles (`sendChangedOrders` in `apps/server/src/wire/ib-orders.ts`); the answers carry `resent`.
- **Value Rebalancing's and mean reversion's intake, matching and routing do not change**, beyond the fourth button of the Telegram question.
- Commit style `feat|fix|docs|test|refactor|chore:`. Run everything from the repo root: `bun test`, `bun run typecheck`; DB suites with `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`; the smoke with that variable and `bun scripts/e2e.ts`. From Task 4 on, every task that touches the server runs the smoke before committing.

## Where this plan departs from the design

Part 3 was written before plan 2 was built. Plan 2 changed three rules with the owner's agreement, and this plan follows them (points 1 to 3); the other points are this plan's own, and points 5 to 10 were added during the build and after the branch review. The task bodies below are as first written: where one disagrees with this head or with Global Constraints, the head and the constraints are current.

1. **A confirm writes no settled mark** (the design: "books it with source `capture` and settles its day", with a mark `capture`). By the owner's decision in plan 2 a day settled by a fill is settled only while that fill is there; a confirmed screenshot fill is such a fill. Deleting it puts the day back on assumed fills.
2. **A confirm can answer "settle the earlier days first"** (`ib-settle-first`): booked fills must stand on their own, so a screenshot sell that only an earlier day's assumed buy can carry is refused until that day is settled.
3. **After a confirm, changed orders are sent to Telegram** (the design: the page shows a note and the resend button), as plan 2 does after every settle on the web.
4. **Confirm all books by day, oldest first, and within a day the fills that answer a limit order first, then buys, then sells** (the design: "buys before sells, oldest first"). The take-profit fill is counted before the close fills of its day, and the average price depends on that order.
5. **A sixth label, "already booked", and labels that read the day's booked fills** (the design: labels "do not depend on whether the day is settled"). The design has five. A waiting row whose order already has a booked fill (the day was settled with "Filled as assumed" while the row waited, or another row of the same order was confirmed) is labelled so, is never booked by "Confirm all", and can still be confirmed by hand when the order really filled twice.
6. **The Pending tab shows a day's screenshot fills in their own table under the day's orders**, each naming the order it matches, instead of one merged table. Same content; the merged layout needs every row placed in an order's line, which a fill that matches no order does not have.
7. **The possible-duplicate mark is worked out again whenever the waiting rows are listed** (the design: a row is checked once, when its screenshot arrives). A fill typed by hand, or another row confirmed, after the screenshot arrived marks the rows that equal it, and so does a booked fill the app cannot tie to one sent order (a day total): every waiting row of its day and side is then shown as a possible duplicate. "Confirm all" leaves marked rows.
8. **"Confirm all" books a day whole or not at all**, each day under one hold of the lock with the day read again there (the design: row by row). A refusal lists every row of that day as refused and leaves the day on its assumption.
9. **A single confirm is refused with 409 `ib-pending-changed`** when the row's label, matched order or possible-duplicate mark is no longer what the page showed. The design has no such refusal.
10. **A row of a day that is not checked yet names its order** (the design: no order for "not checked"), so that a take-profit fill confirmed before the close is booked as one and leaves the rest of its day assumed.
11. **The buttons of the Telegram strategy question are taken off once one is pressed** (the owner's addition to this plan); the buttons under an IB orders message and mean reversion's Yes / No stay.

## Plan decisions (not in the spec)

- The Telegram question's keyboard has two rows: Mean reversion, VR, IB; then Cancel. The callback letter for IB is `i` (`cs:<id>:i`). (Approved by the owner.)
- **The question's buttons are removed once one of them is pressed** (the owner's addition at plan review): the bot takes the keyboard off the message that was pressed, whatever the press turns out to mean (taken in, cancelled, expired, already answered). Only the strategy question's buttons (`cs:`) are removed this way; the buttons under an IB orders message and mean reversion's Yes / No stay as they are.
- `ib_pending_fills` has VR's columns. Migration `0025` creates it and adds `ib` to the answers of `capture_choices`; it is plain `drizzle-kit generate` output, pinned.
- IB's matcher is VR's with one switch (`MatchRules.markOtherOrderSameFill`), default as VR.
- Run summary and detail gain `waitingCount` (waiting screenshot rows) next to `pendingCount` (open assumed days). The Pending tab's count, the dashboard's waiting figure and the `#/ib/pending` list use both.
- Editing a waiting row does not change whether its date counts as read from the screenshot (as VR): a row that arrived without a date stays out of confirm all.
- The seed for a browser check (`scripts/demo-seed.ts`) is committed with this plan, extended with waiting screenshot rows.

## Review Focus

1. **A screenshot of a day already booked with "Filled as assumed"** must not count a fill twice: at intake a fill equal to a booked assumed fill (same side, day, shares, price, order price) is dropped, and one with another price is kept and marked as a possible duplicate. Tests in Tasks 2 and 4.
2. **An `ib` screenshot must never create mean-reversion or Value Rebalancing rows, and the reverse.** The routing dispatches on a two-way condition today. Tests in Task 5.
3. **Two rows that match the same order** (one order filled in two executions): one of them claims the order, the other is "not expected"; neither is "as expected" twice. Test in Task 3.
4. **A fill of another strategy on a shared account** ("not expected") confirmed by hand settles the day and replaces its assumption: confirm all never books it, and the tab says what a confirm does. Tests in Tasks 9 and 11.
5. **A confirm that is refused** (`ib-settle-first`, a future date, a closed cycle) leaves the row waiting and stores nothing, its screenshot included. Tests in Task 8.

---

## File Structure

Server (`apps/server/src`):
- `db/schema-ib.ts`, `db/repos-ib.ts` (or a new `db/repos-ib-pending.ts` if it would pass ~300 lines), `db/schema.ts` (`capture_choices.answer`), `db/repos-vision.ts` (`sweepOrphans`): Task 1.
- `domain/ib/repo-types.ts`: the pending row and repo (Task 1).
- `domain/vr/capture-match.ts` (the switch) and `domain/ib/capture-match.ts` (IB's rules): Task 2.
- `domain/ib/pending-labels.ts` (pure) and `domain/ib/pending-days.ts` (what a day expected, loaded): Task 3.
- `domain/ib/capture.ts`: intake (Task 4).
- `wire/capture-route.ts`, `http/routes/captures.ts`, `wire/ib-capture-message.ts`, `wire/capture.ts` (the reply): Task 5.
- `wire/capture-queue.ts`, `domain/capture-choice.ts`, `packages/telegram/src/bot.ts`, `packages/telegram/src/i18n.ts`: Task 6.
- `domain/ib/pending.ts` (list, edit, reject, confirm, confirm all), `http/routes/ib-pending.ts`, `domain/ib/booking.ts` (the booking core): Tasks 7 to 9.
- `domain/ib/view.ts`, `domain/ib/runs.ts`, `domain/dashboard.ts`, `wire/ib-status.ts`: the counts (Task 9).

Web (`apps/web/src`):
- `api.captures.types.ts`, `api.ib.pending.types.ts` (new), `api.ib.ts`, `api.call.ts`, `uploadlines.ts`, `pages/IbRun.tsx`, `pages/IbPending.tsx`, `pages/IbRuns.tsx`, `pages/Dashboard.tsx`: Task 10.
- `components/ib/IbPendingRows.tsx`, `IbPendingRowDialog.tsx`, `IbConfirmAllSummary.tsx`, `ibPendingRowText.ts` (new), `IbPendingPanel.tsx`: Task 11.

Scripts and documents: `scripts/e2e-ib-capture.ts`, `scripts/demo-seed.ts`, `AGENTS.md`, `README.md`: Task 12.

---

### Task 1: The waiting-fills table, the `ib` answer, and screenshots kept for a waiting IB row

**Files:**
- Modify: `apps/server/src/db/schema-ib.ts`, `apps/server/src/db/schema.ts`, `apps/server/src/db/repos-ib.ts`, `apps/server/src/db/repos-vision.ts`, `apps/server/src/domain/ib/repo-types.ts`, `apps/server/src/domain/capture-choice.ts`
- Create: `apps/server/db/migrations/0025_ib_pending_fills.sql` (generated), `apps/server/test/db-ib-pending.test.ts`, `apps/server/test/ib-fakes-pending.test.ts`
- Modify: `apps/server/test/ib-fakes.ts` (or a new `ib-pending-fakes.ts` composed into `makeIbFakes` if it would pass ~300 lines), `apps/server/test/migration-sql.test.ts`, `apps/server/test/repo-surface-types.test.ts`, `apps/server/test/boot-sweeps.test.ts`, `apps/server/test/capture-choice-fakes.ts`

**Interfaces:**
- Produces, in `domain/ib/repo-types.ts`:
  ```ts
  export type IbPendingStatus = 'pending' | 'confirmed' | 'rejected'
  export interface IbPendingRow {
    id: number; runId: number; captureId: number; side: 'buy' | 'sell'; shares: number; price: bigint
    /** Cents; null: worked out at confirm from the cycle's fee rate. */
    fee: number | null
    filledOn: ISODate; dateRead: boolean; dupPrice: bigint | null; orderPrice: bigint | null; status: IbPendingStatus; createdAt: string
  }
  export type NewIbPending = Omit<IbPendingRow, 'id' | 'status' | 'createdAt'>
  export type IbPendingPatch = Pick<IbPendingRow, 'side' | 'shares' | 'price' | 'fee' | 'filledOn'>
  export interface IbPendingRepo {
    listForRun(runId: number, status?: IbPendingStatus): Promise<IbPendingRow[]>   // filledOn ascending, then id
    get(runId: number, id: number): Promise<IbPendingRow | null>
    insertMany(rows: NewIbPending[]): Promise<number[]>                              // one transaction
    update(runId: number, id: number, patch: IbPendingPatch): Promise<boolean>       // a pending row only
    /** One transaction: the row goes from pending to confirmed and the fill is stored. Null, with nothing written, when the row is not pending. Throws before writing when the fill carries another run's id. */
    confirm(runId: number, id: number, fill: NewIbFill): Promise<number | null>
    reject(runId: number, id: number): Promise<boolean>
    countPending(runId: number): Promise<number>
    hasPendingForCapture(captureId: number): Promise<boolean>
    hasAnyForCapture(captureId: number): Promise<boolean>
  }
  // IbRepos gains ibPendingRepo
  ```
- `ChoiceAnswer` (`domain/capture-choice.ts`) gains `'ib'`; the `answer` enum of `capture_choices` becomes `('mr','vr','ib','cancel','pinned')`.
- `ib_pending_fills` has the columns and indexes of `vr_pending_fills` (`db/schema-vr.ts`), with the `ib_` prefix.
- `captureImageRepo.sweepOrphans` also keeps an image that has an `ib_pending_fills` row with status `pending`.

- [ ] **Step 1: Write the failing tests.** `db-ib-pending.test.ts` (DB-gated) and `ib-fakes-pending.test.ts` (the fake), the same cases against both: "insertMany stores the rows and answers their ids in order"; "listForRun orders by day then id and filters by status"; "update changes a pending row and refuses a confirmed or rejected one"; "confirm flips the row and stores the fill in one transaction, and answers null for a row that is not pending" (after the null, no fill was stored); "confirm rolls back when the fill cannot be stored" (DB only: an out-of-range share count; the row is still pending); "confirm throws before writing for a fill of another run"; "reject", "countPending", "hasPendingForCapture" and "hasAnyForCapture" (a rejected row: pending no, any yes). In `boot-sweeps.test.ts` / the DB sweep test: "an image with a waiting IB row is kept; with only a confirmed or rejected IB row it is swept". In `migration-sql.test.ts`: "0025 creates ib_pending_fills and adds ib to the answers of capture_choices, and nothing else" (one file `0025_ib_pending_fills.sql`; the statements; no DROP or RENAME; journal entry 25 with a `when` later than entry 24's 1796010544193). In `repo-surface-types.test.ts`: the real repo set carries `ibPendingRepo`.
- [ ] **Step 2: Run** the new files and `bun run typecheck`. Expected: FAIL (the repo and the table do not exist).
- [ ] **Step 3: Implement.** Schema, then `bun run --cwd apps/server db:generate --name ib_pending_fills`; the repo (guarded writes as `vrPendingRepo` does them: one `UPDATE … WHERE status = 'pending'` checked by the affected rows); the fake; the sweep's third clause.
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the DB suites. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the table of waiting IB screenshot fills, and ib as an answer to the strategy question`.

---

### Task 2: IB's matching rule

**Files:**
- Modify: `apps/server/src/domain/vr/capture-match.ts`
- Create: `apps/server/src/domain/ib/capture-match.ts`, `apps/server/test/ib-capture-match.test.ts`
- Modify: `apps/server/test/vr-capture-match.test.ts` (one case that pins the default)

**Interfaces:**
- Produces:
  ```ts
  // domain/vr/capture-match.ts
  export interface MatchRules {
    /** An incoming fill and an entry with the same side, day, shares and price whose order prices are both known and differ: marked as a possible duplicate (VR) or kept unmarked (IB). */
    markOtherOrderSameFill: boolean
  }
  export function matchVrFills(existing: readonly VrExisting[], incoming: readonly RawFill[], today: ISODate, rules?: MatchRules): VrMatch   // default { markOtherOrderSameFill: true }
  // domain/ib/capture-match.ts
  export type IbExisting = VrExisting
  /** VR's matching with one cell changed: in IB every limit-on-close order of a side fills at the same close and every ladder row is one share, so equal shares and price under different order prices is the normal case and is not marked. */
  export function matchIbFills(existing: readonly IbExisting[], incoming: readonly RawFill[], today: ISODate): VrMatch
  ```
- Everything else of the matcher is unchanged: the three drop passes, marks never using an entry up, rejected entries, and the rule for two rows of one screenshot with one order price.

- [ ] **Step 1: Write the failing tests** in `ib-capture-match.test.ts`, one per cell of the spec's table (an incoming fill and an entry of the same side and day):

```ts
it('same shares and price, order prices equal: dropped', ...)
it('same shares and price, either order price unknown: dropped', ...)
it('same shares and price, order prices both known and different: kept, unmarked', ...)      // VR marks this one
it('same shares, another price, order prices equal: kept, marked with the entry\'s price', ...)
it('same shares, another price, either order price unknown: kept, marked', ...)
it('same shares, another price, order prices both known and different: kept, unmarked', ...)
it('other shares, order prices both known and equal: kept, marked', ...)
it('other shares, either order price unknown: kept, unmarked', ...)
it('other shares, order prices both known and different: kept, unmarked', ...)
it('a ladder day: five one-share buys at one close, each with its own order price, against the five booked assumed fills: all dropped', ...)
it('the same ladder day against three booked fills: three dropped, two kept unmarked', ...)
it('a rejected entry marks only where both order prices are known', ...)
it('two rows of one screenshot with one order price: the second is marked with the first\'s price', ...)
```
In `vr-capture-match.test.ts`: "without rules, same shares and price under different order prices is still marked" (VR's result for that cell, unchanged).
- [ ] **Step 2: Run.** Expected: FAIL (`matchIbFills` does not exist).
- [ ] **Step 3: Implement.** The switch gates the one mark rule; no other line of the matcher changes.
- [ ] **Step 4: Run** `bun test apps/server/test/vr-capture-match.test.ts apps/server/test/ib-capture-match.test.ts apps/server/test/vr-capture.test.ts` and `bun run typecheck`. Expected: PASS, with no expectation of an existing VR test changed.
- [ ] **Step 5: Commit** `feat: IB screenshot matching: VR's rules with one cell changed`.

---

### Task 3: Labels

**Files:**
- Create: `apps/server/src/domain/ib/pending-labels.ts`, `apps/server/src/domain/ib/pending-days.ts`, `apps/server/test/ib-pending-labels.test.ts`, `apps/server/test/ib-pending-days.test.ts`
- Modify: `apps/server/src/domain/ib/assumed.ts` (export the day's price reading it already has), `apps/server/src/domain/ib/sent-orders.ts` (export the reader of one row's orders)

**Interfaces:**
- Consumes: `ibAssumeDay`, `IbAssumedRow`, `IbOrder` (`@st/strategies/infinite-buying`); `ibCloseAt`; `priceSplitsOf` (`domain/ib/splits.ts`); `SENT_KINDS`; `ibDayLogRepo.latestForDate`.
- Produces:
  ```ts
  // pending-labels.ts (pure)
  export type IbPendingLabel = 'as-expected' | 'differs' | 'already-booked' | 'not-expected' | 'no-orders' | 'not-checked'
  /** What a day expected: null rows when no orders were sent that day or they cannot be read; `checked` false when orders were sent and no close is stored. */
  export interface IbDayExpected { date: ISODate; rows: IbAssumedRow[] | null; checked: boolean; close: bigint | null; high: bigint | null }
  export interface IbLabelled { label: IbPendingLabel; /** The order the row matches: for as-expected and differs. */ row: IbAssumedRow | null }
  /** Labels for waiting rows, by row id. Each order matches at most one row. */
  export function labelRows(rows: readonly Pick<IbPendingRow, 'id' | 'side' | 'shares' | 'orderPrice' | 'filledOn'>[], days: ReadonlyMap<ISODate, IbDayExpected>): Map<number, IbLabelled>
  // pending-days.ts
  export type IbDayRepos = Pick<IbLoadRepos, 'ibDayLogRepo' | 'priceHistoryRepo' | 'priceSplitRepo' | 'ibCorrectionRepo'>
  /** What each of the given days expected, from the newest sent row of that trade date (whatever cycle it was sent in) and the stored close and high in that day's share basis. */
  export function loadDaysExpected(run: IbRunRow, dates: readonly ISODate[], repos: IbDayRepos): Promise<Map<ISODate, IbDayExpected>>
  ```
- The matching, per day, rows in id order, each order used at most once:
  1. a row with an order price takes an unused order of the same side whose price equals it, that is assumed filled, with the same shares: **as expected**;
  2. a row with no order price takes an unused order of the same side and shares that is assumed filled: **as expected**;
  3. a row with an order price still unlabelled takes an unused order of the same side whose price equals it: **differs** (its shares differ, or the order is not filled, uncertain or not placed);
  4. every other row: **not expected**.
  Passes 1 and 2 run over all rows of the day before pass 3. A day with no readable orders gives **no orders** for all its rows; a day with orders and no stored close gives **not checked yet**.
- A stored high below its close counts as no high, and prices are read in the day's own share basis, exactly as the assumption reads them: share that code with `assumed.ts`, do not copy it.

- [ ] **Step 1: Write the failing tests.**
  - `ib-pending-labels.test.ts`, on a day with a main buy LOC 12 @ 31.40 (filled at the close 31.02), an average buy LOC 12 @ 30.55 (not filled), a quarter sell LOC 25 @ 33.10 (not filled) and a take-profit limit sell 75 @ 36.20 (uncertain, high 31.80):
    ```ts
    it('as expected: the order price, the side and the shares of an order assumed filled', ...)            // buy 12, order price 31.40
    it('differs: the order matches but its shares differ', ...)                                            // buy 10, order price 31.40
    it('differs: the order matches but it was assumed not filled', ...)                                    // buy 12, order price 30.55
    it('differs: the order matches but it is uncertain', ...)                                              // sell 75, order price 36.20
    it('not expected: no order has that side and order price', ...)                                        // buy 5, order price 30.80
    it('no order price on the row: the side and shares of one order assumed filled', ...)                  // buy 12, no order price -> as expected; buy 5 -> not expected
    it('a market-on-close order (no price) is matched by a row with no order price', ...)
    it('each order matches at most one row: two rows for one order', ...)                                  // the first as expected, the second not expected
    it('an exact match wins over an earlier row that only differs', ...)                                   // rows [buy 10 @ op 31.40, buy 12 @ op 31.40]: the second is as expected, the first not expected
    it('no orders: nothing was sent that day, or it cannot be read', ...)
    it('not checked yet: orders were sent and no close is stored', ...)
    it('the fill price does not change the label', ...)                                                    // a row at 31.05 against the close 31.02
    it('the matched order is answered with its kind', ...)                                                 // row.order.kind === 'main'; take-profit for the uncertain one
    ```
  - `ib-pending-days.test.ts` (fakes): "the newest sent row of the date is read, a resend over the morning"; "a day of an earlier cycle is read too"; "a day with only a skipped row has no orders"; "an unreadable row has no orders"; "a stored high below its close counts as none"; "a provider's split recorded for a later day: the stored close is read in the day's own basis" (stored 15.51 read as 31.02); "no stored close: not checked".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS; the assumption's own tests unchanged.
- [ ] **Step 5: Commit** `feat: labels for waiting IB screenshot fills`.

---

### Task 4: Intake

**Files:**
- Create: `apps/server/src/domain/ib/capture.ts`, `apps/server/test/ib-capture.test.ts`

**Interfaces:**
- Consumes: `claimCapture` (`domain/capture-claim.ts`), `storeCaptureImage` (`domain/capture-image.ts`), `matchIbFills` (Task 2), `knownOrderPrice` (`domain/vr/capture-match.ts`), `IbPendingRepo` (Task 1), `labelRows` / `loadDaysExpected` (Task 3), `withRunLock`. `ingestVrCapture` (`domain/vr/capture.ts`) is the model.
- Produces:
  ```ts
  export type IbCaptureOutcome = 'duplicate' | { waiting: number; dropped: number; possibleDuplicates: number; labels: Record<IbPendingLabel, number> }
  export interface IbCaptureRepos extends Pick<IbRepos, 'ibFillRepo' | 'ibPendingRepo'>, IbDayRepos, Pick<RepoSurface, 'captureRepo' | 'captureImageRepo'> {}
  export interface IbCaptureDeps { repos: IbCaptureRepos; today: ISODate }
  /** Takes the fills of one screenshot that are for this run's ticker in as waiting rows. Books nothing. */
  export function ingestIbCapture(run: IbRunRow, image: { base64: string; mime: string }, fills: readonly RawFill[], deps: IbCaptureDeps): Promise<IbCaptureOutcome>
  ```
- Inside the run lock, in VR's order: the fills of the run's ticker; the claim (the same screenshot again is `'duplicate'` once it produced a row for this run, in any status); the entries: every booked fill of the run (all cycles, with its order price: null for a typed fill), the waiting rows, the rejected rows; `matchIbFills`; the kept fills as rows (a fill with no date gets `today` and `dateRead: false`; a date after today is kept as read); the image stored when at least one row was created. `labels` counts the new rows by their label at that moment.

- [ ] **Step 1: Write the failing tests** in `ib-capture.test.ts` (fakes; see `apps/server/test/vr-capture.test.ts` for the shape):
  ```ts
  it('takes the fills of the run\'s ticker in as waiting rows and books nothing', ...)
  it('the same screenshot again is refused once it produced a row, also after that row was rejected', ...)
  it('a screenshot whose fills were all dropped is read again', ...)
  it('a fill booked with Filled as assumed is dropped: same side, day, shares, price and order price', ...)        // Review Focus 1
  it('the same fill at another price than the booked assumed one is kept and marked with the booked price', ...)   // Review Focus 1
  it('a fill equal to a typed fill (no order price) is dropped', ...)
  it('a fill equal to a waiting row, and to a rejected row, is dropped', ...)
  it('a fill with no date gets the day the screenshot arrived and is not read; a date after today is kept', ...)
  it('the screenshot is stored when a row was created, and not when every fill was dropped', ...)
  it('the outcome counts the new rows by label', ...)                                                              // one as expected, one not expected, one on a day with no orders
  it('fills of another ticker are left out', ...)
  ```
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the smoke. Expected: PASS.
- [ ] **Step 5: Commit** `feat: IB screenshot intake`.

---

### Task 5: `ib` as a strategy of the routing, and the answer to an IB screenshot

**Files:**
- Modify: `apps/server/src/wire/capture-route.ts`, `apps/server/src/http/routes/captures.ts`, `apps/server/src/wire/capture.ts`, `packages/telegram/src/i18n.ts` (or `i18n-ib-assumed.ts`, where the IB texts live)
- Create: `apps/server/src/wire/ib-capture-message.ts`, `apps/server/test/wire-ib-capture-message.test.ts`
- Modify: `apps/server/test/capture-route-ib.test.ts` (rewritten: it pins the refusal today), `capture-route-strategy.test.ts`, `http-captures.test.ts`; a new `capture-route-ib-pinned.test.ts` if the first would pass ~300 lines

**Interfaces:**
- Consumes: `ingestIbCapture`, `IbCaptureOutcome` (Task 4).
- Produces:
  ```ts
  // wire/capture-route.ts
  export type CaptureStrategy = 'mr' | 'vr' | 'ib'
  // CaptureEvent gains:
  | { type: 'ib-outcome'; runId: number; ticker: string; outcome: IbCaptureOutcome }
  // CaptureRouteRepos gains what ingestIbCapture and the IB run lookup need
  // wire/ib-capture-message.ts
  export function ibCaptureMessage(v: { runId: number; ticker: string; outcome: IbCaptureOutcome }, lang: Lang): string
  ```
- **Scoped:** each ticker of the screenshot is matched against the active runs of the named strategy only. The lookup is written per strategy (today it is two two-way conditions, under which `ib` would match mean-reversion AND Value Rebalancing runs). None is `no-run`, more than one is `ambiguous`, one IB run is `ib-outcome`.
- **Pinned:** a pinned IB run (found by `ibRunRepo.get` after the mean-reversion and VR lookups) takes its own ticker whatever its status; the other tickers are `pin-skipped`, none of its own is `pin-nomatch`.
- `POST /api/captures` accepts `strategy=ib` and an IB run id as `runId`; the answer's events carry `ib-outcome` as it is.
- Telegram answers an `ib-outcome` with plain text, no buttons. Keys (en verbatim):

  | Key | en |
  | --- | --- |
  | `ib-capture-waiting` | `IB run #{id} {ticker}: fills waiting: {n}. Confirm on the run's Pending tab in the web app.` |
  | `ib-capture-labels` | `Of those: {list}.` |
  | `ib-capture-label-as-expected` | `{n} as expected` |
  | `ib-capture-label-differs` | `{n} that differ from the order` |
  | `ib-capture-label-already-booked` | `{n} for an order already booked` |
  | `ib-capture-label-not-expected` | `{n} not expected` |
  | `ib-capture-label-no-orders` | `{n} on a day with no orders` |
  | `ib-capture-label-not-checked` | `{n} not checked yet` |
  | `ib-capture-dropped` | `Dropped as already booked, waiting or rejected: {n}.` |
  | `ib-capture-possible-dup` | `Marked as possible duplicates: {n}. Check them before confirming.` |
  | `ib-capture-none` | `IB run #{id} {ticker}: nothing new to confirm. Fills in this screenshot already booked, waiting or rejected: {n}.` |
  | `ib-capture-duplicate` | `IB run #{id} {ticker}: this screenshot was already taken in for this run. Nothing was added.` |

  The labels line lists the labels with a count above 0, in the order of the table, comma separated; the dropped and possible-duplicate lines appear only with a count above 0, as in VR's message.
- The label of the strategy in `capture-no-run` and `capture-ambiguous` for `ib` is the new `capture-choice-ib`: `IB`.

- [ ] **Step 1: Write the failing tests.**
  - `capture-route-ib.test.ts` (rewritten): "scoped to ib, a ticker with one active IB run is taken in for it"; "an ib screenshot creates no mean-reversion and no VR row when those strategies have active runs on the ticker" (Review Focus 2: assert the MR pending store, the VR pending store and both captures counts); "scoped to mr or vr, an IB run on the ticker gets no row" (the reverse); "no active IB run: no-run with strategy ib"; "two active IB runs on the ticker: ambiguous"; "a paused IB run is no candidate for a scoped screenshot"; "a pinned IB run takes its own ticker whatever its status, and skips the others"; "a pinned IB run with none of its ticker: pin-nomatch"; "an unknown run id reads nothing".
  - `http-captures.test.ts`: `strategy=ib` answers 200 with an `ib-outcome`; `runId` of an IB run likewise; the refused values are now `['MR', '', 'both', 'IB ']`.
  - `wire-ib-capture-message.test.ts`: each line in en and ko; "three waiting, two as expected and one not expected, one dropped: three lines in order"; "nothing waiting: the none line"; "duplicate".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the smoke. Expected: PASS. Existing mean-reversion and VR routing tests keep their expectations.
- [ ] **Step 5: Commit** `feat: a screenshot can name ib: routing, the upload route and the Telegram answer`.

---

### Task 6: The Telegram question offers IB

**Files:**
- Modify: `packages/telegram/src/bot.ts`, `packages/telegram/src/i18n.ts`, `apps/server/src/wire/capture-queue.ts`
- Modify: `packages/telegram/test/bot.test.ts`, `apps/server/test/wire-capture-queue.test.ts`, `wire-capture-queue-answering.test.ts`, `wire-capture-question-fixture.ts`, `wire-capture-fakes.ts`, `scripts/e2e-photo.ts`, `scripts/e2e-ctx.ts`

**Interfaces:**
- Consumes: `CaptureStrategy` with `ib` (Task 5), `ChoiceAnswer` with `ib` (Task 1).
- Produces:
  ```ts
  // packages/telegram/src/bot.ts
  /** Two rows: Mean reversion, VR, IB (`cs:<id>:m`, `:v`, `:i`); then Cancel (`cs:<id>:x`). */
  export function buildChoiceKeyboard(id: string, labels: { mr: string; vr: string; ib: string; cancel: string })
  ```
- `onChoice` accepts `cs:<id>:i` and carries the photo out with `{ strategy: 'ib' }`. The letter-to-strategy and strategy-to-label mappings are tables over the three strategies; nothing falls through to VR. The legacy letter `b` keeps answering "expired".
- The texts that name the strategy of a failed take-in (`capture-choice-failed`, `capture-choice-reply-failed`) take the IB label for an IB photo.
- **A pressed question loses its buttons.** In the bot's callback handler (`packages/telegram/src/bot.ts`), a press whose data starts with `cs:` first takes the keyboard off the pressed message (`ctx.editMessageReplyMarkup()` with no markup), then calls `onChoice`. It is done before the take-in because reading a screenshot can take a minute, and a second press in that time has nothing to add. A removal that fails is logged and the press is handled all the same. If `onChoice` then fails before the photo was claimed, the photo is still parked and the chat's next message gets the question again with its buttons (the existing blocking reply), so nothing is lost. Presses of other buttons (`ib:`, `yes:`, `no:`) remove nothing.
- A pinned caption naming an IB run already works through Task 5; pin it here with a test through the queue.

- [ ] **Step 1: Write the failing tests.** `bot.test.ts`: "buildChoiceKeyboard makes two rows: Mean reversion, VR, IB; then Cancel", with the four callback data. `wire-capture-queue.test.ts`: the question carries the four labels in en and ko. `bot.test.ts` (or `bot-blocking.test.ts`, where callback presses are driven): "a press on the strategy question takes its buttons off before the choice is handled" (the order of the two calls), "it does so for every letter, an unknown one and an expired question included", "a failed removal is logged and the choice is still handled", "a press of an ib: or a yes: button removes no keyboard". `wire-capture-queue-answering.test.ts`: "cs:<id>:i takes the photo in for ib" (the answer stored is `ib`, the route was called with `{ pinnedRunId: null, strategy: 'ib' }`, the reply is the IB answer); "an unknown letter is refused, nothing answered" with `cs:1:q`; "a failed take-in of an IB photo names IB". A queue test: "a photo pinned to an IB run is read at once and answered with the IB line". `scripts/e2e-photo.ts` / `e2e-ctx.ts`: `photo(fills, image, strategy)` accepts `'ib'`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the smoke. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the Telegram strategy question offers IB`.

---

### Task 7: Waiting rows on the server: list, edit, reject

**Files:**
- Create: `apps/server/src/domain/ib/pending.ts`, `apps/server/src/http/routes/ib-pending.ts`, `apps/server/test/ib-pending.test.ts`, `apps/server/test/http-ib-pending.test.ts`
- Modify: `apps/server/src/http/routes/ib.ts` (mount), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`: `ib-not-pending` is a 409), `apps/server/test/ib-http-fixture.ts` or `ib-assumed-http-fixture.ts` (a way to seed waiting rows)

**Interfaces:**
- Consumes: `IbPendingRepo`, `labelRows`, `loadDaysExpected`, `parseIbFill` (`domain/ib/booking.ts`), `captureImageRepo.existingIds` / `deleteFor`.
- Produces:
  ```ts
  // domain/ib/pending.ts
  export interface IbPendingDeps extends IbReadDeps { repos: IbReadDeps['repos'] & Pick<IbRepos, 'ibPendingRepo'> & { captureImageRepo: { deleteFor(id: number): Promise<void>; existingIds(ids: number[]): Promise<Set<number>> } } }
  export interface IbPendingView extends Omit<IbPendingRow, 'runId' | 'status'> {
    dateAfterToday: boolean; hasImage: boolean; label: IbPendingLabel
    /** The order the row matches (as-expected, differs): what was sent, and what the close implied for it. */
    order: { side: 'buy' | 'sell'; type: 'loc' | 'moc' | 'limit'; kind: string; price: bigint | null; shares: number; outcome: IbAssumedOutcome; fillPrice: bigint | null } | null
  }
  export function listIbPending(run: IbRunRow, deps: IbPendingDeps): Promise<IbPendingView[]>          // waiting rows only, by day then id
  export function editIbPending(run: IbRunRow, id: number, body: unknown, deps: IbPendingDeps): Promise<void>
  export function rejectIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<void>
  /** Deletes the screenshot of a capture once none of its rows waits. Never rejects. */
  export function dropImageIfDone(captureId: number, deps: IbPendingDeps): Promise<void>
  ```
- Routes under `/api/ib`: `GET /runs/:id/pending` -> 200 `IbPendingView[]` (bigints as decimal strings); `PUT /runs/:id/pending/:pid` with `{ side, shares, price, fee?, filledOn }` -> 204; `POST /runs/:id/pending/:pid/reject` -> 204. A row that is not waiting (or not this run's) is 404 when it does not exist and 409 `ib-not-pending` when it is confirmed or rejected.
- Edit, under the run lock: the body is read as a typed fill's is (`invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date`), but a date after today is accepted (the row then cannot be confirmed); an empty or absent fee stores none. `dateRead`, `dupPrice` and `orderPrice` are not changed.
- Reject, under the run lock: the row becomes `rejected` (it stays as an entry for later intake), then `dropImageIfDone`.
- `dateAfterToday` compares with New York's today (`deps.now.today`).

- [ ] **Step 1: Write the failing tests.** `ib-pending.test.ts` (fakes): "lists the waiting rows by day then id with their labels and the order each matches"; "a row dated after today is flagged"; "hasImage follows the stored screenshots"; "edit changes side, shares, price, fee and date and keeps dateRead, dupPrice and orderPrice"; "an edited order-price-less row is labelled again by its new side and shares"; "edit accepts a date after today"; "edit and reject of a confirmed or rejected row answer ib-not-pending"; "reject keeps the row as rejected and deletes the screenshot when no other row of it waits"; "the screenshot stays while another row of it waits"; "a failing image delete is logged and the reject stands". `http-ib-pending.test.ts`: the three routes with their statuses and wire shape (prices as strings); 404 for a VR run id and for an unknown row; 409 `ib-not-pending`; 401 without a session.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the smoke. Expected: PASS.
- [ ] **Step 5: Commit** `feat: waiting IB screenshot fills: list, edit and reject`.

---

### Task 8: Confirm

**Files:**
- Modify: `apps/server/src/domain/ib/booking.ts`, `apps/server/src/domain/ib/pending.ts`, `apps/server/src/http/routes/ib-pending.ts`
- Create: `apps/server/test/ib-pending-confirm.test.ts`, `apps/server/test/http-ib-pending-confirm.test.ts`

**Interfaces:**
- Consumes: `checkWrite`, `beginWrite`, `landing`, `endWrite` (`domain/ib/entry.ts`), `sendChangedOrders` (`wire/ib-orders.ts`), `IbPendingRepo.confirm` (Task 1), the labels (Task 3).
- Produces:
  ```ts
  // domain/ib/booking.ts
  export interface FillOrigin {
    source: 'manual' | 'capture'; orderPrice: bigint | null
    /** Stores the fill in place of a plain insert. Null: nothing was stored. */
    store?: (fill: NewIbFill) => Promise<number | null>
  }
  /** A fill booked under the write rule. The caller holds the run lock. Null when `origin.store` stored nothing; then no cycle was reopened either. */
  export function bookIbFillLocked(run: IbRunRow, body: unknown, origin: FillOrigin, deps: IbReadDeps): Promise<number | null>
  // addIbFill is bookIbFillLocked under the run lock with { source: 'manual', orderPrice: null }: its behaviour does not change
  // domain/ib/pending.ts
  /** Books a waiting row as a fill with source `capture`, the kind of the order it matches and its order price. */
  export function confirmIbPending(run: IbRunRow, id: number, deps: IbPendingDeps): Promise<number>
  ```
- Route: `POST /api/ib/runs/:id/pending/:pid/confirm` -> 201 `{ fillId, resent }`.
- Confirm, under ONE hold of the run lock (the lock is not re-entrant): the row must be waiting (`ib-not-pending`); its label is worked out as the list does; the fill is read as a typed fill from the row (`side`, `shares`, the price as USD text, the fee when the row has one, `filledOn`, and `orderKind`: the matched order's kind, absent when the row matches no order), so a date after New York's today answers `fill-date-in-future`; `bookIbFillLocked` with source `capture`, the row's `orderPrice`, and a `store` that calls `ibPendingRepo.confirm` (the row flips and the fill is stored in one transaction; a row decided meanwhile stores nothing and the confirm answers `ib-not-pending`). After the lock, still in `confirmIbPending`: `dropImageIfDone` (never rejects). The route then runs `sendChangedOrders`, as the two settle routes do; a failure there is logged and does not fail the confirm (`resent` is then false).
- When a write reopens the previous cycle (`landing`'s `reopen`), the cycle row is removed before the fill is stored, as today; with `store` answering null that removal must not have happened: check the row is still waiting before removing the cycle, inside the lock.
- A confirmed fill with a kind other than `take-profit`, or with none, settles its day by the settled rule, so that day's assumed fills stop counting; one matched to the take-profit order leaves the rest of the day assumed and shows as `booked` in the day's rows. No mark is written.

- [ ] **Step 1: Write the failing tests.**
  - `ib-pending-confirm.test.ts` (fakes, on the assumed-day fixture `apps/server/test/ib-assumed-fixture.ts`):
    ```ts
    it('books the row as a capture fill with the matched order\'s kind and the row\'s order price, and flips the row', ...)
    it('a row that matches no order is booked with no order kind', ...)
    it('the day\'s assumed fills stop counting once one of its rows is confirmed', ...)                       // the day had two assumed fills; shares follow the booked one
    it('a row matched to the take-profit order leaves the rest of the day assumed, and the take-profit is not counted twice', ...)
    it('an absent fee is worked out from the cycle\'s rate; a read fee is kept', ...)
    it('a refused confirm stores nothing and leaves the row waiting: ib-settle-first', ...)                   // Review Focus 5: a sell only an earlier assumed buy carries; fills, rows, images and cycles compared before and after
    it('a date after today is refused with fill-date-in-future, and the row keeps waiting', ...)              // Review Focus 5
    it('a row dated in a closed cycle is refused with the write\'s own code', ...)                            // Review Focus 5
    it('a second confirm of the same row answers ib-not-pending and books nothing', ...)
    it('two confirms of one row at once book one fill', ...)                                                  // Promise.all
    it('the screenshot is deleted with its last waiting row, and kept while another waits', ...)
    it('a confirm that ends a waiting cycle opens the next one', ...)
    it('addIbFill behaves as before', ...)                                                                    // source manual, no order price: one existing expectation re-run through the new core
    ```
  - `http-ib-pending-confirm.test.ts`: 201 `{ fillId, resent }`; `resent` true and the orders sent when the confirm changed today's orders, false and nothing sent when it did not; 409 `ib-not-pending`; 422 with the code for a refusal; a throwing send still answers 201.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the smoke. Expected: PASS; the existing fill route tests unchanged.
- [ ] **Step 5: Commit** `feat: confirm a waiting IB screenshot fill`.

---

### Task 9: Confirm all, and the counts

**Files:**
- Modify: `apps/server/src/domain/ib/pending.ts`, `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/domain/ib/view.ts`, `apps/server/src/domain/ib/runs.ts`, `apps/server/src/domain/dashboard.ts`, `apps/server/src/wire/ib-status.ts`, `packages/telegram/src/ib.ts`, `packages/telegram/src/i18n-ib-assumed.ts`
- Create: `apps/server/test/ib-pending-confirm-all.test.ts`
- Modify: `apps/server/test/http-ib-runs-assumed.test.ts`, `dashboard-ib.test.ts`, `wire-ib-status.test.ts` (new files by subject where one is near 300 lines)

**Interfaces:**
- Consumes: `confirmIbPending` (Task 8), `listIbPending` (Task 7).
- Produces:
  ```ts
  export interface IbConfirmAllResult { confirmed: number; refused: { id: number; error: string }[]; skippedDuplicates: number; skippedUndated: number; skippedLabel: number }
  export function confirmAllIbPending(run: IbRunRow, deps: IbPendingDeps): Promise<IbConfirmAllResult>
  // view.ts: IbRunDetail and IbRunSummary gain waitingCount: number (the run's waiting screenshot rows)
  ```
- Route: `POST /api/ib/runs/:id/pending/confirm-all` -> 200 `{ ...IbConfirmAllResult, resent }`.
- Confirm all books the waiting rows that need no second look: labelled **as expected**, not a possible duplicate (`dupPrice` null), with a date read from the screenshot. The counts of the rows left out: `skippedDuplicates` (marked), `skippedUndated` (unmarked, no read date), `skippedLabel` (unmarked, dated, another label). Order: by day, oldest first; within a day the rows whose matched order is a limit order first, then buys, then sells, then id. Each row goes through `confirmIbPending` (its own hold of the lock); a refusal is listed with its code and the rest goes on; which rows are booked, and in which order, is decided once from the labels at the start. The route resends changed orders once, after the last row.
- `waitingCount` is on the run detail and each row of the runs list. The dashboard's waiting figure of an IB run is its open assumed days plus its waiting rows. `/status` adds, when the run has waiting rows: `ib-status-waiting`: `{n} screenshot fills wait on the run page.` (`ib-status-waiting-one`: `1 screenshot fill waits on the run page.`).

- [ ] **Step 1: Write the failing tests.** `ib-pending-confirm-all.test.ts`:
  ```ts
  it('books the rows labelled as expected and leaves the others, with their counts', ...)   // Review Focus 4: one as expected, one differs, one not expected, one marked, one undated, one not checked yet -> confirmed 1, skippedLabel 3, skippedDuplicates 1, skippedUndated 1
  it('a row that is not expected is never booked by confirm all', ...)                       // Review Focus 4
  it('books by day, oldest first, and the take-profit fill before the close fills of its day', ...)   // the stored ids; the average equals the assumption's
  it('a refused row is listed with its code and the rest is booked', ...)
  it('with nothing to book it answers zeros and sends nothing', ...)
  it('the orders are resent once after the last row', ...)
  ```
  Counts: "the detail and the runs list carry waitingCount"; "the dashboard's IB waiting figure is open days plus waiting rows"; "/status names the waiting screenshot fills, in en and ko, and has no such line without one".
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test`, `bun run typecheck`, the smoke. Expected: PASS.
- [ ] **Step 5: Commit** `feat: confirm all for waiting IB screenshot fills, and their counts`.

---

### Task 10: Web: uploading an IB screenshot, and the counts

**Files:**
- Modify: `apps/web/src/api.captures.types.ts`, `api.ib.ts`, `api.ib.types.ts`, `api.call.ts`, `uploadlines.ts`, `pages/IbRun.tsx`, `pages/IbPending.tsx`, `pages/IbRuns.tsx`, `pages/Dashboard.tsx`, `i18n/en.json`, `i18n/ko.json`, `testing/ib.ts`, `testing/upload.ts`
- Create: `apps/web/src/api.ib.pending.types.ts`, `uploadlines.ib.test.ts`, `pages/IbRunUpload.test.tsx`, `pages/IbPendingUpload.test.tsx`
- Modify: `api.ib.test.ts`, `pages/IbPending.test.tsx`, `pages/IbRuns.test.tsx`, `pages/IbRunPending.test.tsx`

**Interfaces:**
- Consumes: the server's `ib-outcome` event (Task 5), the pending routes (Tasks 7 to 9), `waitingCount` (Task 9).
- Produces:
  ```ts
  // api.captures.types.ts
  export type IbCaptureOutcomeDto = 'duplicate' | { waiting: number; dropped: number; possibleDuplicates: number; labels: Record<IbPendingLabel, number> }
  export type CaptureStrategyDto = 'mr' | 'vr' | 'ib'
  // CaptureEventDto gains { type: 'ib-outcome'; runId: number; ticker: string; outcome: IbCaptureOutcomeDto }
  // api.ib.pending.types.ts
  export type IbPendingLabel = 'as-expected' | 'differs' | 'already-booked' | 'not-expected' | 'no-orders' | 'not-checked'
  export interface IbPendingDto { id: number; captureId: number; side: IbSide; shares: number; price: string; fee: number | null; filledOn: string; dateRead: boolean; dateAfterToday: boolean
    dupPrice: string | null; orderPrice: string | null; hasImage: boolean; createdAt: string; label: IbPendingLabel
    order: { side: IbSide; type: IbOrderType; kind: IbOrderKind; price: string | null; shares: number; outcome: IbAssumedOutcome; fillPrice: string | null } | null }
  export interface IbPendingInput { side: IbSide; shares: number; price: string; fee?: string; filledOn: string }
  export interface IbConfirmAllResult { confirmed: number; refused: { id: number; error: string }[]; skippedDuplicates: number; skippedUndated: number; skippedLabel: number; resent: boolean }
  // api.ib.ts
  listPending(id: number): Promise<IbPendingDto[]>
  updatePending(id: number, pendingId: number, input: IbPendingInput): Promise<void>
  confirmPending(id: number, pendingId: number): Promise<{ fillId: number; resent: boolean }>
  rejectPending(id: number, pendingId: number): Promise<void>
  confirmAllPending(id: number): Promise<IbConfirmAllResult>
  // IbRunDetailDto and IbRunSummaryDto gain waitingCount: number
  ```
- `ApiErrorCode` gains `ib-not-pending`; `ibErr.ib-not-pending`: `That screenshot fill was already confirmed or rejected. Reload the page.`
- **Upload lines** for an `ib-outcome`, linking to `#/ib/<id>?tab=pending`:

  | Key | en |
  | --- | --- |
  | `upload.ibHead` | `{ticker} → IB run #{id}: {count} waiting on its Pending tab` |
  | `upload.ibLabels` | `Of those: {list}.` |
  | `upload.ibDropped` | `{count} already booked, waiting or rejected on this run — not added again.` |
  | `upload.ibPossibleDuplicates` | `Possible duplicates marked: {count} — compare before confirming.` |
  | `upload.ibNothingWaiting` | `{ticker} → IB run #{id}: nothing new to confirm.` |
  | `upload.ibDuplicate` | `{ticker} → IB run #{id}: this screenshot was already taken in for this run — nothing was added.` |

  The labels line uses `ib.pendingLabelCount.<label>` items with a count above 0: `{n} as expected`, `{n} that differ from the order`, `{n} for an order already booked`, `{n} not expected`, `{n} on a day with no orders`, `{n} not checked yet`. The strategy's name in the "no run" and "several runs" lines is `navIb` for `ib` (a table over the three strategies; nothing falls through to VR). "Go to pending" is offered after an upload that left rows waiting for this target (a pinned IB run, or strategy `ib`).
- **Upload buttons:** on the IB run page (pinned to the run; after an upload that left rows waiting the page opens its Pending tab and re-reads) and on `#/ib/pending` (strategy `ib`), as the VR run page and `pages/VrPending.tsx` do it.
- **Counts:** the Pending tab's label is `ib.tabPendingCount` with `pendingCount + waitingCount` when that is above 0. The banner is unchanged for assumed days; a second line shows while `waitingCount > 0`: `ib.waiting.banner`: `{n} screenshot fills are waiting to be confirmed.` (`ib.waiting.bannerOne`: `1 screenshot fill is waiting to be confirmed.`), with the same button to the Pending tab. `#/ib/pending` lists every run with open assumed days or waiting rows, each with its lines (`ib.pendingRunLine…` as today, and `ib.waitingRunLine`: `{n} screenshot fills waiting`, `ib.waitingRunLineOne`: `1 screenshot fill waiting`); the runs list badges the same. The dashboard's IB waiting figure is the server's (now the sum) and links to `#/ib/pending`.

- [ ] **Step 1: Write the failing tests.** `api.ib.test.ts`: the five methods hit their routes with their bodies (a fee is sent only when given). `uploadlines.ib.test.ts`: each line in en and ko for an `ib-outcome` (waiting with labels, dropped, possible duplicates, nothing waiting, duplicate), the link, `no-run` and `ambiguous` naming IB, and "wantsPending for a pinned IB run and for strategy ib; not for an ib-outcome of another run". `IbRunUpload.test.tsx`: the button posts `runId`; after an upload with rows waiting the Pending tab opens and the detail is read again. `IbPendingUpload.test.tsx`: the button posts `strategy=ib`. `IbRunPending.test.tsx`: the tab count is the sum; the waiting banner and its singular. `IbPending.test.tsx` / `IbRuns.test.tsx`: a run with only waiting rows is listed and badged with its line.
- [ ] **Step 2: Run** `bun test apps/web`. Expected: FAIL in the new cases.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: upload an IB screenshot on the web, and count the fills that wait`.

---

### Task 11: Web: the waiting fills on the Pending tab

**Files:**
- Create: `apps/web/src/components/ib/IbPendingRows.tsx`, `IbPendingRowDialog.tsx`, `IbConfirmAllSummary.tsx`, `ibPendingRowText.ts`, their tests (`IbPendingRows.test.tsx`, `IbPendingRowsActions.test.tsx`, `IbPendingRowDialog.test.tsx`, `IbPendingConfirmAll.test.tsx`), `apps/web/src/testing/ibPending.ts`
- Modify: `apps/web/src/components/ib/IbPendingPanel.tsx`, `pages/IbRun.tsx`, `i18n/en.json`, `i18n/ko.json`

**Interfaces:**
- Consumes: Task 10's types and methods; `ScreenshotLink`; `ibFillChecks`; the VR components `VrPendingPanel.tsx`, `VrPendingDialog.tsx`, `VrConfirmAllSummary.tsx` as the pattern (per-row errors on a 422, a re-read on anything else, the "may have been booked" line).
- Produces: `IbPendingRows({ runId, costPpm, days, onChanged, refreshKey })`, which reads `ibApi.listPending(runId)` itself; `days` is `detail.plan.assumedDays` (to say what a confirm replaces). `IbPendingPanel` renders it under its assumed days.
- **Layout.** The waiting rows are grouped by day, oldest first. A day that is one of the assumed days shows its rows under that day's orders table; any other day gets a section of its own headed `ib.pendingRows.dayHead`. Per row: side, shares, price, order price, fee (or "auto"), the screenshot link, the label as a worded badge with its hint, the order it matches and what was assumed for it, the notes (no date read, date after today, possible duplicate with the other price), and the actions Edit, Confirm, Reject. Confirm is disabled for a row dated after today, with the hint to correct the date.
- **What a confirm replaces.** While a day is still assumed and has waiting rows, its section says `ib.pendingRows.replaces` and lists the orders assumed filled that no waiting row matches (`ib.pendingRows.unmatched`).
- **Confirm all** at the top of the rows, with the result summary (booked, refused with their reasons, left as possible duplicates, left without a read date, left with another label) and, on a failure in doubt, the "may have been booked" line and a re-read. After any confirm the page re-reads (books, counts, assumed days) and says `ib.assumed.resultResent` when the answer's `resent` is true.
- **Edit dialog** (`IbPendingRowDialog`): side, shares, price, fee (optional; the automatic fee as placeholder), date; client checks as the fill dialog's; a refusal is worded and the dialog stays open; a stale row (409) closes it and re-reads.
- Texts (en verbatim):

  | Key | en |
  | --- | --- |
  | `ib.pendingRows.head` | `Screenshot fills` |
  | `ib.pendingRows.dayHead` | `{date} · not on assumed fills` |
  | `ib.pendingRows.replaces` | `Confirming a screenshot fill replaces this day's assumption.` |
  | `ib.pendingRows.unmatched` | `Assumed filled, with no screenshot fill: {list}.` |
  | `ib.pendingRows.order` | `order: {order}` |
  | `ib.pendingRows.assumed` | `assumed: {outcome}` |
  | `ib.pendingRows.confirmAll` | `Confirm all as expected` |
  | `ib.pendingRows.editTitle` | `Screenshot fill` |
  | `ib.pendingLabel.as-expected` | `as expected` |
  | `ib.pendingLabel.differs` | `differs` |
  | `ib.pendingLabel.already-booked` | `already booked` |
  | `ib.pendingLabel.not-expected` | `not expected` |
  | `ib.pendingLabel.no-orders` | `no orders that day` |
  | `ib.pendingLabel.not-checked` | `not checked yet` |
  | `ib.pendingLabelHint.differs` | `An order of that day matches, but its shares differ or it was not assumed filled.` |
  | `ib.pendingLabelHint.already-booked` | `A fill is already booked for the order this matches. Reject it, or confirm it only if the order really filled twice.` |
  | `ib.pendingLabelHint.not-expected` | `No order of that day matches. On a shared account this is most likely another strategy's fill.` |
  | `ib.pendingLabelHint.no-orders` | `No orders were sent for that day, or they cannot be read.` |
  | `ib.pendingLabelHint.not-checked` | `That day's close is not stored yet.` |
  | `ib.confirmAll.booked` | `Booked: {n}.` |
  | `ib.confirmAll.refusedHead` | `Not booked:` |
  | `ib.confirmAll.refusedRow` | `{fill}: {reason}` |
  | `ib.confirmAll.leftDuplicates` | `Left as possible duplicates: {n}.` |
  | `ib.confirmAll.leftUndated` | `Left without a date read from the screenshot: {n}.` |
  | `ib.confirmAll.leftLabel` | `Left because they are not "as expected": {n}.` |
  | `ib.confirmAll.maybeBooked` | `Some of them may have been booked. The list was read again.` |

  The notes, the column heads, "Confirm", "Reject" and the automatic-fee texts reuse the keys `VrPendingPanel` uses.

- [ ] **Step 1: Write the failing tests.**
  - `IbPendingRows.test.tsx`: "rows are grouped by day, under an assumed day's orders and in a section of their own otherwise"; each of the six labels worded, with its hint; "the order a row matches and what was assumed for it"; "a row with no date read, a row dated after today (Confirm disabled, the hint), a possible duplicate with the other price"; "an assumed day with waiting rows says that a confirm replaces its assumption and lists the assumed fills no row matches" (Review Focus 4); "no waiting rows: nothing is rendered".
  - `IbPendingRowsActions.test.tsx`: "Confirm posts to the row's route, re-reads the page and says when the orders were sent"; "a refusal (422 ib-settle-first) is worded under the row and the row stays"; "a 409 re-reads the list"; "Reject posts and re-reads"; "two clicks send one request".
  - `IbPendingRowDialog.test.tsx`: prefilled fields; a client check failure; the body sent (a fee only when given); a refusal worded; a 409 closes and re-reads.
  - `IbPendingConfirmAll.test.tsx`: the summary's five parts in en and ko; "a not-expected row is still listed after confirm all" (Review Focus 4); a failure in doubt shows the "may have been booked" line and re-reads.
- [ ] **Step 2: Run** `bun test apps/web`. Expected: FAIL in the new cases.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bun test` and `bun run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the IB Pending tab lists the screenshot fills that wait`.

---

### Task 12: End-to-end smoke, the demo seed and the project documents

**Files:**
- Create: `scripts/e2e-ib-capture.ts`, `scripts/demo-seed.ts`
- Modify: `scripts/e2e.ts` (the call only; it is at 300 lines: move an existing IB call sequence into the IB modules if needed, dropping nothing), `scripts/e2e-ib-assumed-kit.ts` (what the new module needs)
- Modify: `AGENTS.md`, `README.md`

**Interfaces:**
- Consumes: everything above; `c.photo` / `c.upload` of the smoke (`scripts/e2e-ctx.ts`), which feed a screenshot's fills through the fake vision endpoint.

- [ ] **Step 1: Write the smoke module** on a run of its own (another ticker), on the assumed-fills kit:
  1. a screenshot uploaded with `runId`, holding, for a day that is assumed, the day's two assumed fills, a fill for an order assumed not filled and a fill no order matches, and one fill dated a day on which no orders were sent: five rows wait, labelled as expected (twice), differs, not expected and no orders; nothing is booked; the books still count the assumed fills; the answer's `ib-outcome` carries the label counts;
  2. the same screenshot again: `duplicate`;
  3. "Confirm all as expected": two fills booked with source `capture`, the matched orders' kinds and order prices; the day is settled by them with no mark; the books equal what they were on the assumption; `skippedLabel` 3; the three other rows still wait;
  4. the "differs" row confirmed by hand: booked; the "not expected" and the "no orders" rows rejected; the screenshot is deleted with the last decision;
  5. a screenshot of a day booked with "Filled as assumed": every fill dropped, nothing waits; and the other order of events: rows wait for a day, the day is then booked with "Filled as assumed": the rows turn "already booked", "Confirm all" books none of them, and they are rejected;
  6. a Telegram photo answered with the IB button: the question has four buttons, the photo is taken in for the IB run, the reply is the IB line; a photo pinned to the run by its caption likewise;
  7. a screenshot scoped to `ib` while a Value Rebalancing run holds the same ticker: only the IB run gets rows;
  8. a sell from a screenshot that only an earlier assumed buy can carry: confirm answers 422 `ib-settle-first`, the row still waits; after the earlier day is settled the confirm is taken;
  9. a row matched to the take-profit order, confirmed before the day is settled: the rest of the day stays assumed and the take-profit is counted once;
  10. a waiting row does not hold the 04:30 job: the next morning's orders go out while it waits;
  11. the run detail's `waitingCount`, the dashboard's IB waiting figure and `/status` follow the rows.
- [ ] **Step 2: Run** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` twice. Expected: every step `ok`, exit code 0, no existing assertion changed.
- [ ] **Step 3: The demo seed.** `scripts/demo-seed.ts` is the browser-check seed written for plan 2 (it exists, uncommitted, at `.superpowers/demo/seed.ts` in the worktree: six runs on fake tickers built with the real jobs up to "this morning", on a database of its own that it drops and recreates). Move it to `scripts/`, keep its checks, and add a seventh run with waiting screenshot rows of every label on an assumed day and on a settled day, one possible duplicate and one undated row. It must name its database on the command line or default to `st_demo_ib`, touch no other database, and refuse to run against a database it did not create. Add it to `scripts/tsconfig.json`'s reach and to the typecheck.
- [ ] **Step 4: Update `AGENTS.md`:** the overview (screenshot intake for IB is built; all three parts of the design are), the repo map (every file this plan adds: check `git diff --name-status main...HEAD`), the migration paragraph (`0025`), and the conventions: IB runs are candidates of screenshot routing under the strategy `ib` (replace the sentence that says they are not, and the one about `POST /api/captures` refusing `ib`); the question's four buttons and the letter `i`; `ib_pending_fills` and that nothing from a screenshot is booked by itself; IB's matching cell; the labels and how they are computed; what a confirm is (source, kind, order price, the write rule, no mark, the take-profit exception, `resent`); confirm all's rule and order; that waiting IB rows hold nothing; `waitingCount`; the sweep; the demo seed's command. `README.md`: a paragraph in the section on assumed fills (the third way to settle) and in the Telegram and upload sections (IB as a choice).
- [ ] **Step 5: Run** `bun test`, `bun run typecheck`, the DB suites, the smoke. Expected: PASS, 0 fail.
- [ ] **Step 6: Commit** `test: IB screenshot intake in the operator smoke; the demo seed` and `docs: IB screenshot intake in AGENTS.md and the README`.

The followups file for this plan (`docs/superpowers/followups/`) is written by the controller after the whole-branch review, as for plan 2.
