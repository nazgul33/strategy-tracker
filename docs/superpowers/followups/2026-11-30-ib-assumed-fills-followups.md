# Infinite Buying assumed fills — deploy notes, where the build departs from the design, known limits and deferred follow-ups

Date: 2026-11-30
Branch: `feat/ib-assumed-fills` (on top of `e3cadfa`, which holds plan 1 as PR #151)
Spec: `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md`, Part 1 ("The assumption") and Part 2 ("Settling a day", ways 1 and 2)
Plan: `docs/superpowers/plans/2026-11-30-ib-assumed-fills.md` (plan 2 of 3; Part 3 of the spec, screenshot intake for IB and settling from a screenshot, was built afterwards by plan 3: `docs/superpowers/followups/2026-11-30-ib-screenshot-intake-followups.md`)

## What the branch does

- **The 04:30 job no longer waits for fills.** For each day of an Infinite Buying run whose
  fills are not booked, the server works out which orders filled from the orders it sent that
  day (read back from the daily log) and the day's stored close and high. Those assumed fills
  count in every figure: the run page, the runs list, the dashboard, `/status`, the daily log
  and the next morning's orders. They are computed on every read and never stored.
- **The rule per order.** A limit-on-close buy fills at the close when the close is at or below
  its price, a limit-on-close sell when it is at or above; a market-on-close order fills at the
  close; the take-profit limit sell fills at its price when the day's high reached it (the
  day's high is now stored with the close) and is otherwise "uncertain", counted as not
  filled. An order outside the acceptance range was not placed.
- **The assumption is always explained.** The morning message has a block per assumed day
  (what is assumed filled, what is uncertain, what was not placed), the run page has a Pending
  tab with the same, and each daily log row keeps the assumed days it was computed on.
- **Two ways to settle a day.** "Filled as assumed" books exactly what is assumed, for every
  assumed day up to the one named, in one press: a button under the morning message and on the
  Pending tab. "Edit and book" (Pending tab) books the fills the owner gives for one day,
  including none.
- **A typed fill settles its day** while it is there; the fill dialog warns before that makes
  assumed fills stop counting. A typed take-profit fill does not settle its day: it stands in
  for that day's take-profit order only.
- **A day the app cannot judge is flagged**, counts as nothing filled and waits for the owner:
  its sent orders cannot be read, they were sent for a cycle that has since ended, no close is
  stored for it, or the books cannot carry what the close implies.
- **No cycle opens on an assumption.** A cycle that looks finished while a day before its end
  is still assumed or flagged waits; settling opens the next cycle with its pool from booked
  fills only, and its orders are then sent.

Every task passed a task review; seven of the fourteen needed at least one fix round. The
whole-branch review (four reviewers, by area) found one critical issue and eight important
ones at the seams between tasks, all fixed on the branch in one fix wave; three of them were
put to the owner as decisions (below).

## Deploy notes

- **Deploy the web build and the server together, and reload open browser tabs.** A tab opened
  before the upgrade keeps the old bundle: it shows the three new explanation sentences as raw
  keys and, more important, has no warning before a typed fill settles a day.
- **Two migrations, applied at server start.** `0023_ib_assumed_fills.sql` creates
  `ib_settled_days`, adds `assumed` to the sources of `ib_fills`, adds `ib_fills.order_price`
  and `ib_runs.assume_from`, and ends with a hand-appended `UPDATE` (pinned by a test) that
  sets `assume_from` on every existing run. `0024_ib_day_logs_mediumtext.sql` widens
  `ib_day_logs.state_json` and `explain_json` (the table is rebuilt once per column; it is
  small). `0023` is several statements and MariaDB does not roll DDL back: a crash between
  them stops the next start on `CREATE TABLE` and needs the half-applied objects removed by
  hand, as with every earlier multi-statement migration.
- **From which day an existing run assumes.** The `UPDATE` sets `assume_from` to New York's
  tomorrow, worked out as the UTC time minus four hours, plus one day. So the day of the
  upgrade is not assumed: book that day's fills the old way, before 04:30 the next morning.
  Between 23:00 and midnight New York in winter the date comes out one day later still. The
  Pending tab says from which day a run assumes while that day is inside its current cycle. A
  run created after the upgrade assumes from its start date.
- **Do not run the old server against the migrated database.** It works, but a run it creates
  keeps `assume_from` empty and never assumes; nothing sets it afterwards.
- **What changes in the daily routine.** Fills no longer have to be booked before 04:30. The
  morning message says what it assumed for each unbooked day; one press confirms it. Booked
  fills must stand on their own: a typed fill that only fits together with an earlier assumed
  fill is refused with "settle the earlier days first". After a settle that changes the day's
  orders, fresh orders arrive on Telegram and replace the morning's.
- **First mornings to watch.** After the first 17:00 job, the day's row in `price_history` has
  a high. On the first morning after `assume_from`, an unbooked previous day shows as a block
  at the top of the orders message with the "Filled as assumed" button. `/status` names the
  number of days to settle.
- **No extra provider requests.** The day's high comes from the last-close request the jobs
  already make.
- **Nobody has looked at the new pages in a browser.** The tests drive them through a DOM
  shim. Before relying on them, look at: "Edit and book" on a day with a take-profit fill and
  a buy (line order, the average before and after "Book", the fee field, Enter in a field, a
  narrow screen); the orders panel after a settle that changes the orders and after pausing a
  run once the morning's orders went out; the banner's button with the tabs below the fold;
  the Pending tab with an assumed day, a day that could not be assumed and a quiet day side by
  side; the explanation list on a day with assumed fills; both themes.

## Where the build departs from the design

The design was approved before the build; these are the points at which the build decided
otherwise or decided something the design left open. The first three were put to the owner
during the branch review; the fourth was told to the owner when it was made; the rest are the
builder's rulings.

Decided by the owner:

1. **A day settled only by a typed fill is assumed again when that fill is moved or deleted.**
   The design said nothing un-settles a day. As designed, a mistyped date that was then
   corrected left the other day settled with nothing on it, and no screen listed it. Days
   settled with "Filled as assumed" or "Edit and book" stay settled.
2. **A settle on the web sends changed orders to Telegram by itself**, as the button does. The
   design sent fresh orders after the button only; a waiting run settled on the page then had
   its new cycle's orders shown but never sent, and a day with nothing sent is never assumed.
3. **The morning message explains the newest five assumed days in full** and sums older ones
   up in one line. The design explained every day; with many unsettled days the message grew
   without limit.

Told to the owner at the time:

4. **A booked fill never rests on an assumed one.** The design let an earlier day's assumed buy
   carry a later typed sell. The build refuses such a sell with "settle the earlier days
   first": otherwise the booked entries alone can fail, and a later change of the assumption
   (a revised close) leaves books nothing can repair. Settling the earlier day is one press.

Rulings made during the build:

5. **The books are judged whole, not day by day.** The design checked assumed days oldest
   first. That let a close stored late put an assumed sell in front of a sell booked for a
   later day and showed negative shares with no flag. Now the booked entries plus every assumed
   fill are judged together; when they do not fit, the newest assumed day on or before the
   first day the books fail gives way, and days dropped on the way are let back in when they
   fit. So the shown books never fail because of an assumed fill.
6. **The take-profit fill counts before the close fills of its day.** A limit order fills
   during the day; the average price depends on that order. "Edit and book" stores a day's
   fills in that order too, whatever order the page sends.
7. **The cycle waits in more cases than the design named**: not only for an assumed fill before
   its end, but also for a day that could not be assumed and for the newest day whose close is
   not stored yet (it may hold a buy that keeps the cycle alive).
8. **What refuses a typed fill or a correction**: an assumed day before the day written that
   would give way, or a cycle end the earlier assumed days imply. A later assumed day that no
   longer fits is flagged, never a reason to refuse. The refusal does not name the day (the
   design said it would); it points to the Pending tab.
9. **"Filled as assumed" can be refused in two cases, and stops at a cycle end.** It is refused
   when the days could only be booked together with later assumed days, and when booking them
   would change what the days it leaves count for (it promises to move no figure). When the
   booked fills would end the cycle, the days from the end morning on are left for the owner.
10. **The 07:00 "cycle looks finished" message lists the assumed days and carries the buttons**,
    so the run can be settled from it.
11. **Fresh orders after a settle go to every allowed chat**, as the morning's do, and say that
    they replace the earlier ones.
12. **A stored high below its close counts as no high**, and a logged order the app could not
    have written (a limit order without a price, a market order with one) makes its day
    unreadable instead of "not filled".
13. **Each daily log row keeps every assumed day**, which outgrew a 64 KB column after about
    13 unsettled days of a full ladder; hence migration `0024`.
14. **Runs that are closed keep their unsettled days**: a run closed on a day whose orders went
    out is assumed for that day like any other, so closed runs with days to settle are listed
    on `#/ib/pending` and badged in the runs list, and closing a run says that today's orders
    will be assumed. Pausing a run asks for confirmation with the same sentence on such a day
    (it asked nothing before).
15. **A fill that was booked as assumed and then edited is shown as a typed fill.**
16. **Plan decisions as written in the plan**: the engine version in new log rows is 3; a run's
    first assumed day is stored per run (`assume_from`); the day's high is stored with its
    close and never emptied; `#/ib/pending` lists runs with a link to each run's Pending tab
    rather than embedding the tables.

## Known limits

From the design, unchanged:

- **The take-profit limit order outside the regular session.** The stored high is the regular
  session's. A take-profit that filled before or after hours shows as "uncertain"; the owner
  books it as a take-profit fill. A take-profit fill typed after its day was already settled
  is counted after that day's close fills, which is right for an after-hours fill and not for
  a pre-market one; the average can differ slightly from the broker's.
- **Partial fills** are not modelled: an assumed fill is for the order's full share count.
- **Marks are never removed.** A day settled with "Filled as assumed" or "Edit and book" stays
  settled; to correct it, edit or delete its fills.

From the build:

- **Which day gives way is a rule, not a search.** When two assumed days could each explain a
  contradiction, the newer one is flagged even if the older was the cause, and two assumed
  fills that only fit together (a buy and the sale of those shares) can both be dropped when
  a third day is contradicted. The books stay consistent and every dropped day is flagged.
- **A past day's assumption can move** when its close or high is stored late, or a split is
  recorded later. The next morning's message shows the new state; nothing announces the
  change at the moment it happens.
- **Changed by G7 (the moving close):** a late or corrected close or high of a day the owner has not settled now sends the changed orders again, a settled day never moves, and the fee-rate note says the fees of fills still assumed are worked out again ([the G7 followups](2026-12-07-ib-assumptions-followups.md)); an assumption that moves while today's orders do not is still told only by the next orders message.
- **A split recorded by the provider can make a run's booked entries fail** (this predates the
  branch). Then every assumed day up to that point is flagged and every write is refused
  until the split is answered or fixed.
- **A day whose only orders were provisional is never assumed**: a run created after 04:30 and
  sent by hand before its reference price exists, or a split hold answered after the last
  pass. Nothing says so.
- **"Sent" means logged.** The morning row is written before the Telegram send, so a day whose
  message failed to arrive is still assumed from that row. A resend through the API with
  `send: false` on a final plan also counts as sent.
- **A fee-rate change re-prices the unsettled assumed fills** of the current cycle; cash moves
  by cents with no line.
- **A waiting run says nothing until the 07:00 pass**, as designed. With assumed fills that is
  the ordinary end of every cycle the owner has not settled.
- **A paused run gets no morning message**, so its assumed days are only on the web.
- **Orders sent on the day after an assumed sell-out** (possible only when the sell-out became
  visible late) turn into a day "sent for a cycle that has since ended" once the sell-out is
  settled, and the shown shares drop at that moment. The reply and the fresh orders say so.
- **A sell typed as a take-profit fill on a day whose own take-profit order did not fill** is
  counted next to the assumed fill of the order it really answers. The Pending tab shows both.
- **`/status` and the dashboard never open a cycle**, so between a cycle's end on booked fills
  and the next read of the run page or the next job pass they show the ended cycle.
- **The waiting text speaks of days to settle** also in the rare case where the run waits only
  for a close that is not stored yet (nothing can be settled then; it clears by itself).
- **A typed fill that leaves its day** (deleted, moved to another date, or changed into a
  take-profit fill) puts the day back on assumed fills; the dialog does not say so beforehand.
  The banner and the Pending tab show it afterwards. When a later booked fill needs the fill
  being deleted or moved, the refusal reads "settle the earlier days first" although no day
  is waiting to be settled at that moment: edit the fill instead, or remove the later fill
  first.
- **"Edit and book" stores a take-profit fill first**, also one added by hand that filled
  after hours. Shares and cash are right either way; the average can differ slightly.
- **"The orders changed and were sent to Telegram"** on the page means the new orders were
  logged and handed to the bot, not that a chat received them: a failed send, or no allowed
  chat, still reads as sent.
- **The 07:00 pass stays silent after a settle that slipped in** between its two steps when
  that settle left the run without orders for another reason (no funds for a next cycle), or
  when a typed fill unblocked the plan (a typed fill sends nothing; the page says "not sent").
- **The summary line for older days** says "on assumed fills" also for days that could not be
  assumed.
- **`/status` runs on booked and assumed figures alike** and names only the number of days to
  settle; the detail is in the morning message and on the run page.
- **An old browser tab** (see the deploy notes).

## Deferred follow-ups

Behaviour:

- Say at the moment it happens when a past day's assumption changed (a late close or high).
- Tell the owner on the next message when a day was not assumed because its orders were only
  provisional.
- A note in the fill dialog's delete step when deleting puts a day back on assumed fills.
- A wording for the waiting state when only the newest day's close is missing.
- Let the owner reorder lines in "Edit and book" (a pre-market take-profit fill).
- Send the waiting notice on the first pass instead of the last.
- `POST /api/ib/runs/:id/resend` with `send: false` on a final plan: log it as provisional or
  refuse it.

Tests and smoke:

- The smoke does not cover: a split during assumed days, a missing close ("not counted yet",
  `no-close`), a provider outage across passes, the `bad-log` and `old-cycle` flags, two IB
  runs on one ticker, the two refusals of "Filled as assumed", a press before 04:30 or after
  16:00, an assumed market-on-close sell in reverse mode, a paused run with assumed days, a
  run whose `assume_from` is later than its start, a message over the five-day cap.
- The smoke builds its expected message lines from the catalog, so it pins their order and
  figures, not their wording.
- The `/status` tests run on the real hour (the capture harness injects no clock); the
  after-16:00 branch is not pinned.
- Small gaps the task reviews recorded: the equal-price case of a limit-on-close buy asserts
  the outcome only; the order of `settle`'s parameters is not pinned; no test for a failing
  mark inside `settle`; only `no-close` is tested among the flags that make a cycle wait; the
  cycle-end part of the write rule has no edit or delete case.

Code:

- `assumption()` is computed several times per read (cheap: about 2 ms at 250 unsettled days).
- The dashboard's repository type carries the IB write surface, and the dashboard reads an IB
  ticker's closes twice.
- `limit` is handled by fall-through in `ibAssumeDay`; a fourth order type should be a compile
  error there.
- The same price is rounded three ways on the web (the explanation, the day head, the log).
- The fee field of "Edit and book" cannot be emptied (it refills at once).
- Files at or over the size limit: `apps/server/test/http-ib-runs.test.ts` (339 lines, 386
  before the branch), `apps/web/src/pages/Dashboard.test.tsx` (344), `scripts/e2e.ts` (300),
  `apps/server/test/http-fakes.ts` (294).
- `priceHistoryRepo.upsertMany` has no production caller left.
