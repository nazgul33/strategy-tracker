# A closed run as a record (G10) — Design

Owner's decisions, 2026-12-08; fix group G10 of the IB issue triage (`main` at 8157c85, which holds G1 to G8). Items: 153.1 to 153.3
(#153), 139.6 (#139), 161.29 (#161), 167.4 (#167), and 223.4 and N4 (from #223, carried in #244). The recon is
`/tmp/opencode/g10-recon.md` (not committed; its findings that this spec relies on were checked again at 8157c85 and are restated where used).
Earlier documents this one changes: G8's spec and followups (`docs/superpowers/specs/2026-12-08-ib-cycle-bounds-design.md` decision 12 and
`docs/superpowers/followups/2026-12-08-ib-cycle-bounds-followups.md`: 223.4 "for G10").

## Intent and why

In the code today "closed" only means "not planned and not messaged". A closed run's latest cycle still assumes every split recorded on its
ticker from that cycle's start on, with no end; it takes every write (fills, cash, settings through the API, owner's splits); and another
run's removal or merge of an owner's split moves it unchecked. The owner's test runs reuse tickers, so a closed run's figures move long after
it closed. After G10:
- a closed run has one stored date, the day it closed, and is a record from that day on;
- it is read as of that date: its books, its value, its closes, T and mode stay what they were then, whatever later prices or splits do;
- splits after that day are shown as later splits and never move its books;
- it can still be corrected up to that day (the close day's orders can be booked), and nothing after it;
- another run cannot change what it counted without being refused by name;
- a paused run is no longer silent: `/status` lists it, and the 04:30 job says once a day when it has days to settle.

## The owner's decisions (binding)

1. **D1 (153.1 to 153.3)**: a closed run stops applying splits dated **after its close date**. This needs a stored close date (migration
   0042) and an estimated date for runs already closed. Such splits are shown as later splits ("split after this run"), the banner stops
   asking about them, and they do not move the closed run's books.
2. **D2 (139.6)**: writes to a closed run are allowed only up to its last day. Fills, settles, split answers and screenshot confirms dated on
   or before it are allowed (the close day can still be booked; a mistyped fill fixed). Anything dated after it is refused. Cash, settings and
   owner-split entry, removal and merge from the closed run are refused.
3. **D3 (223.4, N4)**: when another run removes or merges an owner's split, a closed run whose last day is on or after that split's date is
   checked like a live one, and the refusal names it.
4. **D4 (167.4)**: a paused run gets one short 04:30 line on each day it has days waiting to be settled, and `/status` lists paused runs.
5. **D5 (after the builder check)**: a closed run is read **as of its close date**. Its value uses the newest close on or before `closedOn`;
   its page (closes, T, mode, the latest cycle's replay and log state) reads the run as of `closedOn`; a later split or price move never changes
   it. Server-side only; no change to `packages/strategies`; C5 holds.

## The controller's rulings (binding)

- **C1, one date.** The stored close date **is** "the last day" of D2 and D3. The recon's computed `lastDayOf` is not built; its estimate is
  used once, as the backfill of runs closed before 0042 (decision 1).
- **C2.** A split dated exactly on the close date still applies (the run held shares that morning). Only splits dated after it are later
  splits.
- **C3 (161.29).** The recon's controller call 1: later splits skip a split the run denied and a split whose answer belongs to the cycle
  itself (including #244's end-morning item); one function feeds the Cycles tab and the log.
- **C4.** The recon's controller calls 3 to 7, adapted to C1: refusal codes, the screenshot pinned upload, reads still opening the next cycle
  (a known limit; R3 below asks to reconsider it under D5, and decision 11 does), `/status` and `/orders` listing paused runs, docs. A write dated after the close date gets a new refusal code that carries
  `{ closedOn }`. en/ko texts for the web and Telegram replies.
- **C5.** `IB_ENGINE_VERSION` does not change: replay output for the stored data of runs that are not closed does not change.
- **C6.** The 04:30 paused line: its en/ko text, when it is sent, whether it records delivery, and that it never sends orders (decision 8).
- **R1.** The D3 check also applies when another run **enters** a new owner's split dated on or before a closed run's `closedOn` (the same
  check as removal and merge; decision 6).
- **R2.** "Keep apart" pressed from a closed run's page is refused like "merge" (decision 5).
- **R3.** A split dated after `closedOn` is listed once, on the cycle that contains `closedOn` (start on or before it, and no end or an end on
  or after it), worded `ib.laterSplitClosed`. An ended cycle before it lists its own later splits as today, but not those dated after
  `closedOn`. A latest cycle that starts after `closedOn` lists none. Whether a read of a closed run still opens a next cycle after `closedOn`
  under D5 is decided here (decision 11: it does not).

The calls made in this spec are marked "my call", each with its cost if wrong; R1 to R3 are marked "the controller's call".

## Goals

- A closed run stores the New York date it closed, set in the same write that closes it, and never changed.
- A closed run is read as of its close date (D5): the replay, the closes, the value, T, mode and the log state of its page never move after
  that date.
- A split dated after that date is listed once as a later split, on the cycle that contains the close date, is not assumed and is not asked
  about.
- A write to a closed run dated after that date answers 422 `ib-run-closed-after` with `closedOn`; cash, settings and owner's splits from a
  closed run answer 409 `ib-run-closed`.
- An owner's split change from another run is refused, naming the closed run, when it would break or end what the closed run counted.
- Later-split remarks no longer list a split the run denied or one its own cycle answered.
- `/status` and `/orders` list paused runs, and a paused run with days to settle gets one line at 04:30.

## Non-goals

- Reopening a closed run (`closed` stays final: `RUN_TRANSITIONS.closed` is `[]` in `apps/server/src/http/routes/runs.ts`).
- The split calendar read and unpinned screenshot intake for paused runs (Left open; G11/G13 material).
- MR and VR closed runs (their close goes through their own routes and repos; nothing here touches them).
- Any change to `packages/strategies` or to the replay of runs that are not closed.

## Constraints

- **One migration, 0042**, `drizzle-kit generate --name ib_closed_on`, with a hand-appended `UPDATE` pinned in a `migration-sql*` test
  (`docs/agentic_dev/shared/migrations.md`); `0041` is not edited; the journal's `when` is the generator's own.
- **`IB_ENGINE_VERSION` does not change** (C5; decisions 2 and 11 say why).
- **The run lock is not re-entrant.** Every new check reads the run already read under its lock (`beginWrite`'s `run`).
- **No source file over ~300 lines.** The new rules go in a new `apps/server/src/domain/ib/closed.ts`.

## Items mapped

| Item | Decision | Result |
| --- | --- | --- |
| 153.1, 153.2, 153.3 | 1, 2, 3 (D1, C1, C2) | Built: the stored date, later splits, the banner |
| 139.6 | 4, 5 (D2, C4) | Built: the date gate and the closed refusals |
| 223.4, N4 | 6 (D3) | Built: closed runs counted up to their close date |
| 161.29, #244's Cycles tab item | 7 (C3) | Built |
| 167.4 | 8, 9 (D4, C6) | Built: the 04:30 paused line, `/status` and `/orders` |
| D5 (the builder check), R3 | 11 | Built: a closed run read as of its close date; no cycle opened after it |

## Decisions

### 1. The stored close date: `ib_runs.closed_on` (C1)

**Where.** A nullable DATE column `closed_on` on `ib_runs` (`apps/server/src/db/schema-ib.ts`, `closedOn: date('closed_on', { mode: 'string' })`).
- `strategy_runs` is shared by MR, VR and IB, and its MR and VR closes go through `runRepo.updateStatus` (`apps/server/src/db/repos-mr-runs.ts`,
  which only touches rows with an `mr_runs` row) and the VR repo. An IB run is closed only by `setIbStatus` (`apps/server/src/domain/ib/runs.ts`,
  from `PATCH /api/ib/runs/:id` in `apps/server/src/http/routes/ib.ts`), which writes through `ibRunRepo.updateStatus`
  (`apps/server/src/db/repos-ib.ts`). That method already writes `strategy_runs.status` and `ib_runs.hold_reason` in one transaction, so the
  date lands in the same write, on the IB-prefixed table, with no shared-table change.
- `IbRunRow` (`apps/server/src/domain/ib/repo-types.ts`) gains `closedOn: ISODate | null`; `ibRunColumns` gains `closedOn: s.ibRuns.closedOn`
  in the row's key order. The IB simulator's run row (`apps/server/src/sim/ib-sim-parts.ts`) carries `closedOn: null`.

**How it is set.**
- `ibRunRepo.updateStatus(id, status, holdReason, closedOn?)` gains a fourth, optional parameter. When `status` is `closed` it writes
  `closed_on = COALESCE(closed_on, :closedOn)`; for any other status it leaves `closed_on` alone. The fake (`makeIbFakes`) does the same.
- `setIbStatus` passes `now.today` (the New York calendar date of the request's clock, `nyNowOf`) when `status` is `closed`, under the run
  lock, in the write that changes the status. It is the calendar date, not `orderDay(now)`: a run closed on a Friday evening closed on that
  Friday, whose orders it may still book.
- **Never changed afterwards.** `closed` has no transition out (`RUN_TRANSITIONS.closed = []`, checked under the run lock by `setIbStatus`), no
  other production path writes the status of a closed IB run, and the `COALESCE` keeps the first date even if one did.
- **A closed row with no date** can only be made by a test that closes through the repo without the fourth argument (about twenty test files
  do so today). Such a run reads as having no close date: no cut-off and no date gate, and the status refusals of decision 5 still apply; it
  is not counted by decision 6. Production never has one after 0042 (the backfill, then `setIbStatus` always passes the date); the DB test and
  the post-deploy query check it. My call: it keeps those tests as they are unless they test G10. Cost if wrong: a test that means to test a
  closed run's record must pass a date (the builder adds it where the test is about G10).

**The backfill of runs already closed.** 0042 is the generated `ALTER TABLE ib_runs ADD closed_on date;` with one hand-appended statement
after a `--> statement-breakpoint`:

```sql
UPDATE ib_runs i
JOIN strategy_runs s ON s.id = i.run_id AND s.status = 'closed'
JOIN (SELECT run_id, MAX(start_date) AS latest_start FROM ib_cycles GROUP BY run_id) c ON c.run_id = i.run_id
LEFT JOIN (SELECT run_id, MAX(trade_date) AS last_sent FROM ib_day_logs WHERE kind IN ('morning','resend') GROUP BY run_id) d ON d.run_id = i.run_id
LEFT JOIN (SELECT run_id, MAX(filled_on) AS last_fill FROM ib_fills GROUP BY run_id) f ON f.run_id = i.run_id
SET i.closed_on = GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start))
WHERE i.closed_on IS NULL;
```

- This is the recon's estimate: the latest of the last orders sent (`SENT_KINDS`, `morning` and `resend`), the last fill and the latest cycle's
  start. The maxima are over the whole run; with the latest start in the `GREATEST` this equals the latest cycle's own maxima.
- It is a lower bound of the real close day: the run was still live on its last orders day and on its last fill day.
- Pinned whole in a new `apps/server/test/migration-sql-ib-closed.test.ts` (with the trailing newline), as `0039` to `0041` are.
- A new DB test `apps/server/test/db-migration-0042.test.ts`, on a scratch database as `db-migration-0010.test.ts` does: a closed run with sent
  rows, fills and two cycles gets the greatest of the three; a closed run with nothing but its start gets its start; an active and a paused run
  keep null; a VR run is untouched.

**Can a backfilled date earlier than an answered split change a closed run's books? No (decision 2's rule).** A split the run **answered**
(`split`, `manual` or `none`, its stored correction on that day) keeps reading as today whatever its date; only an **unanswered** split dated
after the close date becomes a later split. So the books of a backfilled run change exactly where an unanswered split is dated after the
estimate: the pre-deploy query Q1 lists them. An answer dated after the estimate stays counted, but can no longer be taken back (decision 4):
Q2 lists those.

- Code: `apps/server/src/db/schema-ib.ts` (`ibRuns`), `apps/server/db/migrations/0042_ib_closed_on.sql`, `apps/server/src/db/repos-ib.ts`
  (`ibRunColumns`, `updateStatus`), `apps/server/src/domain/ib/repo-types.ts` (`IbRunRow`, `IbRunRepo`), `apps/server/src/domain/ib/runs.ts`
  (`setIbStatus`).
- Tests: `apps/server/test/migration-sql-ib-closed.test.ts` (new), `apps/server/test/db-migration-0042.test.ts` (new, DB),
  `apps/server/test/db-ib.test.ts` (DB: `updateStatus` to closed writes the date once; a second call keeps it), `apps/server/test/ib-fakes.test.ts`
  (the fake does the same), a route test that `PATCH` closed stores `now.today`.

### 2. A closed run stops applying splits after its close date (D1, C2)

**One helper file.** `apps/server/src/domain/ib/closed.ts` (new), pure:
- `closedOnOf(run)`: the run's `closedOn` when its status is `closed`, else null.
- `afterClose(run, day)`: `closedOnOf(run) !== null && day > closedOnOf(run)`. A split dated exactly on the close date is not after it (C2).

**The rule.** For a closed run, a recorded split of its ticker dated after the close date that the run has **not answered** is a **later
split**:
- `splitStates` (`apps/server/src/domain/ib/splits.ts`) leaves it out. Its `parts` gains `run` (`Pick<IbParts, 'run' | 'cycles' | 'priceSplits'>`).
  So it is not assumed (`assumedCorrections`), not in the banner or the Telegram split buttons (`assumedSplitViews`), not a split block
  (`split-block.ts`), and not something `endsOnAssumption` (`cycles.ts`) or `cycle-end.ts` waits on.
- `priceSplitsOf(priceSplits, corrections, closedOn)` gains a third, required parameter (so the compiler finds every caller: `load.ts`,
  `assumed.ts`, `cycle-days.ts`, `pending-days.ts`, `wire/ib-take-profit-notice.ts`); each passes `closedOnOf(run)`. A later split is marked
  `denied: true`. **What that does, and what it does not.** `ibCloseAt` (`packages/strategies/src/ib/replay.ts`) skips every split with
  `close.date >= s.effectiveOn`, so the denial converts only the closes dated **before** the split: a provider's adjusted closes of those days
  are taken back to the pre-split basis, an owner's split is not applied to them. A close dated on or after the split day is read as stored, on
  the post-split basis. The denial alone is therefore not enough: a closed run read to today would value its pre-split shares at a post-split
  price and replay its latest cycle over post-split closes. D5's cut (decision 11) removes those closes from a closed run's reading, so every
  close the run reads is dated on or before `closedOn`, hence before every later split, and the denial puts each of them on the run's basis.
  The split stays in the list (it is not dropped): dropping a provider's split would leave its back-adjusted closes on the wrong basis.
- A split dated after the close date that the run **answered** reads exactly as today: `split` or `manual` applies, `none` is denied. The
  answer is the owner's own statement about this run. After G10 no new answer can be dated after the close date (decision 4), so only answers
  stored before 0042 on runs whose estimate is earlier (Q2) are in this case.

**Why the replay of other runs does not change (C5).** `closedOnOf` is null for every run that is not closed, so `splitStates` and
`priceSplitsOf` give exactly what they give today. For a closed run, its log rows are already never checkable (`logStanding`), so no stored
row is judged against the new reading. `packages/strategies` is not changed. `IB_ENGINE_VERSION` stays.

**What moves for a closed run, plainly.** Its latest cycle's books lose an unanswered split dated after the close; with decision 11, its
closes (all on or before the close) are read on its own basis; a cycle that waited on such a split (a reverse split flooring to zero) stops
waiting and stays open. Ended cycles do not change: a later split is after every ended cycle's end, and an ended cycle's replay reads no close
after its end.

- Code: `apps/server/src/domain/ib/closed.ts` (new: `closedOnOf`, `afterClose`), `apps/server/src/domain/ib/splits.ts` (`splitStates`,
  `priceSplitsOf`), `apps/server/src/domain/ib/load.ts` (`bookedSliceOf`), `apps/server/src/domain/ib/assumed.ts`,
  `apps/server/src/domain/ib/cycle-days.ts`, `apps/server/src/domain/ib/pending-days.ts`, `apps/server/src/wire/ib-take-profit-notice.ts`.
- Tests: `apps/server/test/ib-splits-closed.test.ts` (new):
  - a closed run, an unanswered provider split dated the day after its close: not in `splitStates`, `denied` in `priceSplitsOf`, the books and
    the assumed close-day fills equal those before the split was recorded (with decision 11's cut; a case without the cut documents that a
    close dated on the split day is read as stored);
  - the same split dated **on** the close date: assumed as today (C2);
  - an owner's split after the close: the same as the provider's;
  - an answered split (`split`, then `none`) after the close: unchanged from today;
  - an active and a paused run with the same splits: `splitStates` and `priceSplitsOf` deep-equal today's (the C5 guard);
  - a closed run with `closedOn` null: unchanged from today.

### 3. What the owner sees of a closed run (153.2, 153.3)

**The Cycles tab (R3, the controller's call).** `IbLaterSplit` (`apps/server/src/domain/ib/view-cycles.ts`) gains `afterClose: boolean`.
`splitsAfter(parts, cycle, from, until)` lists the splits dated after `from` and, when `until` is given, on or before it (decision 7's filter
applies to both). For a closed run with a close date C, a cycle **contains C** when its start is on or before C and it has no end date or one
on or after C. `cycleViewOf` gives:
- the cycle that contains C: `splitsAfter(parts, c, C)`, each `afterClose: true`. With decision 7's filter (an answer that belongs to the
  cycle is skipped) these are exactly the unanswered splits after the close. If that cycle is the latest, its `endDate` stays null and the
  "closed" badge (`ib.cycles.closed`) stays;
- an ended cycle before it: `splitsAfter(parts, c, lastFill, C)`, each `afterClose: false`: its own later splits as today, but none dated after C
  (those are listed once, above);
- a cycle that starts after C: `[]`. After decision 11 no such cycle is opened; one stored before 0042 cannot either, since the backfill is at
  least the latest cycle's start;
- any cycle of a run that is not closed, or closed with no date: as today (an ended cycle `splitsAfter(parts, c, lastFill)`, the latest `[]`).

In practice the cycle that contains C is the latest: no fill of an ended cycle is dated on or after the next cycle's start, and no cycle starts
after C. Cost if wrong: none for stored data; the rule is written for the general case so that it never lists a split twice.

**The log.** `logStanding` (`apps/server/src/domain/ib/day-log.ts`) reads `laterSplits` from the same `cycleViews`, so the rows of a closed
run's latest cycle carry the later splits with no change there; they stay not checkable.

**The web.**
- `laterSplitTexts` (`apps/web/src/components/ib/ibEntryText.ts`) words an `afterClose` split with the new `ib.laterSplitClosed`, the others
  with `ib.laterSplit` as today. Used by `IbRunCyclesPanel` and `IbLogEntry` alike.
- The run page (`apps/web/src/pages/IbRun.tsx`) shows one line under the header of a closed run with a close date: `ib.closedRecord` with the
  date. A closed run with no date shows nothing new.
- The banner (`IbSplitBanner`) gets no later split (the server's `assumedSplits` has none). `IbSplitMergeBanner` is not shown on a closed run
  (its decisions are refused, decision 5).
- The run wire form (`IbRunView` in `apps/server/src/domain/ib/view.ts`, `apps/web/src/api.ib.types.ts`) gains `closedOn: string | null`;
  a web build that meets a server without it reads it as null.

**Telegram.** A closed run gets no message, as today. An old split button of a later split answers decision 4's reply.

- Code: `apps/server/src/domain/ib/view-cycles.ts` (`IbLaterSplit`, `cycleViewOf`, `splitsAfter`), `apps/server/src/domain/ib/view.ts`,
  `apps/web/src/components/ib/ibEntryText.ts` (`laterSplitTexts`), `apps/web/src/pages/IbRun.tsx`, `apps/web/src/api.ib.types.ts`,
  `apps/web/src/api.ib.log.types.ts`.
- Tests: `apps/server/test/ib-view.test.ts` (the closed latest cycle's `laterSplits` with `afterClose`; an ended cycle of a closed run lists a
  split between its last fill and C, not one after C; each later split is listed exactly once), `apps/server/test/http-ib-log.test.ts`
  (the rows carry them), `apps/server/test/http-ib-runs.test.ts` (`closedOn` on the detail and the list), `apps/web/src/components/ib/IbRunCyclesPanel.test.tsx`,
  `apps/web/src/components/ib/IbLogEntry.test.tsx`, `apps/web/src/pages/IbRunActions.test.tsx` (the line; no merge banner).

### 4. Writes dated after the close date are refused (D2; 139.6)

**The gate.** `landing(parts, date, belongs, ended)` (`apps/server/src/domain/ib/entry.ts`) gains one check, right after `ib-before-start`
and before `ib-cycle-closed`: `refuseAfterClose(parts.run, date)` (new in `closed.ts`): when `afterClose(parts.run, date)`, it throws `IbClosedAfterError` (new, `apps/server/src/domain/ib/write-errors.ts`,
kind `ib-run-closed-after`, `closedOn`). `parts.run` is `beginWrite`'s, read under the run lock. Every write path already calls `landing` with
the date it writes, so this one check covers:
- `booking.ts`: a typed fill (`bookIbFillLocked`, including a single confirm and a capture confirm), "Confirm all" (`bookIbFillsLocked`, per day),
  `editIbFill` (the new date);
- `corrections.ts`: a split, manual or no-split answer and its take-back. `removeIbSplitAnswer` lands on the answer's date and today turns
  every `landing` refusal into `ib-cycle-closed`; it lets `IbClosedAfterError` through unchanged, so the take-back of an answer stored after
  the close date (only Q2's rows) says why. `addIbCorrection` skips `landing` for a "no split" with no recorded split of that day (line
  `parsed.kind === 'none' && split === undefined`), and a later split is no longer in `splitStates`, so that path checks the date itself:
  `refuseAfterClose(run, effectiveOn)` (in `closed.ts`, the same check `landing` makes) runs for every kind before the branch;
- `settle.ts`: "Edit and book" (`settleByHand`, its day). `settleAsAssumed` calls `landing(parts, null, ...)`; it now passes its newest settled
  day instead, so that the gate applies to it too. Today no such day can be after the close: settled days are sent days, and a closed run is
  sent nothing (my call, a belt-and-braces check; cost if wrong: none);
- `owner-split.ts`, `owner-split-remove.ts`, `split-merge-run.ts`: refused earlier by status (decision 5) when pressed from the closed run.

**What stays allowed (D2).** On or before the close date: fills (add, edit, delete), "Filled as assumed" and "Edit and book" (the close day's
orders included: demo seed story E), the Undo of a settle, split, manual and no-split answers and their take-back, screenshot confirms. A delete
(`deleteIbFill`, date null) and the Undo are never after the close: a stored fill is dated on or before the day it was typed
(`fill-date-in-future`), so on or before a close made later, and the backfill is at least the last fill and the last orders day.

**Why the date and not the status alone.** A run closed after its orders went out still needs that day booked (the close dialog says so,
`ib.closeAssumes`). Refusing every write would leave it assumed for good.

**Answers.** 422 `{ error: 'ib-run-closed-after', closedOn }` from `ibFail` (`apps/server/src/http/routes/ib-entries.ts`), like
`IbSplitTooEarlyError`'s `earliest`; the pending routes (`ib-pending.ts`) map it the same way. "Confirm all" stops at the first refused day as
for any other refusal, keeping what it booked before.

**Telegram.** `answerSplit` and `settleFills` (`apps/server/src/wire/ib-actions.ts`) answer `ib-run-closed-after` with the new reply
`ib-closed-after` (name, ticker, date). This is a button pressed on a message sent before the close.

- Code: `apps/server/src/domain/ib/closed.ts` (`refuseAfterClose`), `apps/server/src/domain/ib/entry.ts` (`landing`),
  `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`, `removeIbSplitAnswer`), `apps/server/src/domain/ib/write-errors.ts` (`IbClosedAfterError`),
  `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`), `apps/server/src/http/routes/ib-entries.ts` (`ibFail`),
  `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/wire/ib-actions.ts` (`answerSplit`, `settleFills`).
- Tests: `apps/server/test/http-ib-closed-writes.test.ts` (new), on a run closed on day C with a later split recorded:
  - a fill dated C answers 201; one dated C+1 answers 422 with `closedOn` C and writes nothing; an edit moving a fill to C+1 answers 422;
    a delete answers 204;
  - "Filled as assumed" and "Edit and book" of day C answer as today;
  - the Undo of a settle answers as today;
  - a split answer dated C answers 201, one dated C+1 answers 422; the take-back of an answer dated C answers 204;
  - a waiting screenshot row dated C+1: confirm answers 422; "Confirm all" books the C row and stops at C+1;
  - `apps/server/test/wire-ib-actions-closed.test.ts` (new): `ib:s:` of a later split replies `ib-closed-after`; `ib:f:` of day C settles.

### 5. Cash, settings and owner's splits refused on a closed run (D2; C4)

One more helper in `closed.ts`: `refuseClosed(run)` throws `DomainError('ib-run-closed')` when the run's status is `closed`. It runs under the
lock, on the run read there, first after the 404s, as `takeBackReverseChange` does today (`reverse-take-back.ts`, which keeps its own check):
- **Cash.** `addIbCorrection` with kind `cash` (`corrections.ts`), before `cashLanding` (a cash correction has no take-back). The run
  detail's `cashAdjustable` is false for a closed run, so the web hides "Cash" (`IbCorrectionsPanel`). `cashLanding` itself does not change.
  The rule "cash is accepted on a closed run" in `writes.md` "Cash corrections" goes.
- **Settings.** `updateIbSettings` (`runs.ts`), first under its lock. The web already hides the button; the API answers 409 now.
- **Owner's splits pressed from the closed run.** `enterIbSplit` (`owner-split.ts`), `removeIbOwnerSplit` (`owner-split-remove.ts`) and
  `decideIbSplitMerge` (`split-merge-run.ts`, both `merge` and `apart`; R2, the controller's call: "apart" is the merge's other answer and is
  pressed from the same banner; cost if wrong: the owner keeps a pair apart from a live run's page instead, and a pair only closed runs touch
  cannot be decided, see Left open) check the pressing run after `beginWrite`, before
  anything else. The web hides the split entry (`IbCorrectionsPanel`'s `IbSplitDialog` opener and the hold and expected-split banners' "enter
  the split", none of which show on a closed run once the merge banner is hidden) and the owner's split removal.

Every route that answers `ib-run-closed` answers 409 (it is added to `CONFLICTS` in `ib-entries.ts`; the settings route already answers 409).
The text `ibErr.ib-run-closed` is reworded to cover all three (Texts).

- Code: `apps/server/src/domain/ib/closed.ts` (`refuseClosed`), `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`),
  `apps/server/src/domain/ib/runs.ts` (`updateIbSettings`), `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`),
  `apps/server/src/domain/ib/owner-split-remove.ts` (`removeIbOwnerSplit`), `apps/server/src/domain/ib/split-merge-run.ts` (`decideIbSplitMerge`),
  `apps/server/src/domain/ib/view.ts` (`cashAdjustable`), `apps/web/src/components/ib/IbCorrectionsPanel.tsx`, `apps/web/src/pages/IbRun.tsx`.
- Tests: `http-ib-closed-writes.test.ts`: a cash correction, a settings save, owner's split entry, removal, merge and apart from the closed
  run each answer 409 `ib-run-closed` and write nothing; `IbCorrectionsPanel.test.tsx`: no cash and no split entry on a closed run.

### 6. Another run's owner-split change checks a closed run up to its close date (D3; 223.4, N4)

**The switch.** `isLive` (`apps/server/src/domain/ib/split-others.ts`) stays as it is for its other users (notices, fraction notice). A new
`countsOn(run, day)` in `closed.ts`: `isLive(run) || (closedOnOf(run) !== null && day <= closedOnOf(run))`. A closed run counts for a split
dated on or before its close date; a later split does not touch it anyway (decision 2).
- `liveParts(runs, repos, target)` becomes `partsOn(runs, repos, target, day)`: the parts of every run that `countsOn(run, day)`.
- `brokenBy(runs, change, target, day)` and `endedBy(runs, change, target, day)` filter with `countsOn(p.run, day)` in place of `isLive`.

**Removal** (`removeIbOwnerSplit`): `day` is the split's date. A closed run whose books pass with the split and fail without it is
`ib-split-in-use`, one whose cycle would end `ib-split-ends-other-run`, both naming it (the existing `{runs}` texts). `ib-split-answered`
already reads every run on the ticker.

**Merge** (`decideIbSplitMerge`, `autoMergeSplit`): `day` is the pair's earlier day (a closed run that counted either day counted the owner's
split). For such a run:
- it is in `others` and in the clean check (`holds`, `endsNow`) like a live run, and in `movesOntoEndMorning`;
- **a move of its answer onto a day after its close date** is refused, as a write dated after the close: the owner's merge answers
  `ib-split-in-use` naming it (beside `strandsAnswers`' runs), and the automatic merge asks. My call: D2 refuses every write dated after the
  close, and a moved answer is one. Cost if wrong: such a pair can only be kept apart.
- A closed run with no answer to move whose close falls between the two days: the merge takes the owner's split out of what it counted
  (the provider's day is a later split for it). It is checked like a live run and, if its books still pass, merged: D3's "like a live one".

**Entry from another run (R1, the controller's call).** `enterIbSplit`'s check of the other runs (`brokenBy`, with `partsOn` for the
split's date) uses the same switch, so a closed run that would fail with a new split dated on or before its close is named in
`ib-split-in-use`. D3 names removal and merge; entry goes through the same `brokenBy`, and leaving it out would keep one path that changes a
closed record unchecked. A closed run that passes then assumes the split
(dated on or before its close, it counts) and its banner asks, and the owner can answer it (decision 4 allows it). Cost if wrong: an entry
refused for a closed run the owner did not mean to protect; the owner answers or removes nothing on the closed run and enters the split with
another date. The D5 bound of G8 (`earliestSplitDay`) does not change: a closed run does not count toward it (it protects take-back, which a
closed run does only up to its close).

**Tests that pin today's opposite** (they close a sibling so that it stops counting) are rechecked: each closes on a date, and the case
says whether the split is on or before it:
- `apps/server/test/http-ib-owner-split-assumed.test.ts`, `apps/server/test/http-ib-owner-split-ends.test.ts`,
  `apps/server/test/http-ib-owner-split-guards.test.ts` ("leaves a closed one alone": a closed run whose close is before the split's date still
  is left alone; a new case for one on or after it), `apps/server/test/http-ib-owner-split-locks.test.ts`,
  `apps/server/test/http-ib-owner-split-remove.test.ts`, `apps/server/test/http-ib-split-merge.test.ts` and `apps/server/test/ib-split-merge.test.ts`;
- `apps/server/test/http-ib-owner-split-bound.test.ts` ("a closed run does not count", the D5 bound) stays as it is.

- Code: `apps/server/src/domain/ib/closed.ts` (`countsOn`), `apps/server/src/domain/ib/split-others.ts` (`partsOn`, `brokenBy`, `endedBy`),
  `apps/server/src/domain/ib/owner-split-remove.ts`, `apps/server/src/domain/ib/owner-split.ts`, `apps/server/src/domain/ib/split-merge-run.ts`
  (`autoMergeSplit`, `decideIbSplitMerge`, `movesOntoEndMorning`).
- Tests: the files above, plus in `apps/server/test/http-ib-owner-split-closed.test.ts` (new): removal by run A of a split that closed run B
  (closed on C, the split dated C) assumes and needs answers 422 `ib-split-in-use` with `runs: [B]`; the same split dated C+1 is removed (B
  never counted it); a merge moving B's answer from C to C+2 answers `ib-split-in-use` with B, and the automatic merge of that pair asks.

### 7. Later splits skip denied splits and the cycle's own answers (C3; 161.29, #244)

`splitsAfter(parts, cycle, from, until?)` (`view-cycles.ts`; `until` is decision 3's) gains the cycle and skips a split when either:
- the run denied it: `splitAnswerOn(parts.corrections, s.effectiveOn)?.kind === 'none'`;
- its `split` or `manual` answer belongs to this cycle: the answer's row `c` with `correctionCycleOf(parts, parts.corrections, c).id === cycle.id`.
  This is #244's item: cycle k still listed the end-morning split it counts itself (G8 decision 7).

It is the one function behind `cycleViewOf`'s `laterSplits`, so the Cycles tab and the log rows (`logStanding` reads `cycleViews`) show the same.
Display only; no stored data changes, no engine change.

- Code: `apps/server/src/domain/ib/view-cycles.ts` (`splitsAfter`, `cycleViewOf`).
- Tests: `apps/server/test/ib-view.test.ts` (a denied split after an ended cycle is not listed; an answered one in the next cycle is), 
  `apps/server/test/ib-split-merge-ended.test.ts` and `apps/server/test/http-ib-log.test.ts` (the end-morning split is not a later split of
  the cycle it ended; it is not listed on that cycle's log rows).

### 8. The 04:30 line of a paused run with days to settle (D4, C6)

**When.** In `pausedDay` (`apps/server/src/pipeline/ib-day.ts`), under the run lock, only when that call wrote the day's `paused` row (the first
pass of a trading day that reaches the run; `ibMorningPass` returns at once on a day the market is closed). After the row, it reads the run
through `ensureCycle` and counts `openDays(assumption(parts, cycle))`, the count `/status` shows. With one or more, the line is sent after the
lock through `notifyDay` with kind `ib-paused`. Every later pass of the day finds the run served (`servedToday`: the `paused` row) and sends
nothing. The next trading day it is sent again while days stay open, as the owner asked ("on each day").
- The run paused by the owner and the run held for a split alike. On the morning a hold is raised the run gets the hold message instead
  (`pauseForSplit` writes the paused row itself, so `pausedDay` is not reached that day).
- A day with no open day: no line, as today.

**Text.** `renderIbPausedDay` (new, `packages/telegram/src/ib.ts`): `ib-paused-day` / `ib-paused-day-one` (Texts). It names the run, says no
orders go out today and how many days wait on the run page. It carries no orders, no buttons and no assumed-day blocks: those are on the run
page, and settling from Telegram stays the job of the orders and waiting messages of an active run.

**Delivery: not recorded (C6).** The `delivery` column of `ib_day_logs` (0041) belongs to the rows that carry orders (`morning`, `resend`;
`dayDelivery` drives the passes' resend of undelivered orders). A `paused` row carries none, and a lost paused line needs no resend: the next
trading day says it again. The line is recorded where every skip and hold message is: the `notifications` row `broadcastNotice` writes. No
new day-log kind and no migration for it.

**It never sends orders.** `pausedDay` reads no plan, writes no `morning` row and takes no send turn.

- Code: `apps/server/src/pipeline/ib-day.ts` (`pausedDay`), `apps/server/src/domain/ib/split-hold.ts` (`logPaused`, unchanged),
  `packages/telegram/src/ib.ts` (`renderIbPausedDay`), `packages/telegram/src/i18n-ib-assumed.ts`.
- Tests: `apps/server/test/ib-day.test.ts`: a paused run with two open days gets one line with 2 on the first pass and none on the retry
  pass; with none, no line; the next trading day, one line again; a held run's hold morning gets the hold message only.
  `packages/telegram/test`: the renderer (one and many).

### 9. `/status` and `/orders` list paused runs (D4; C4)

`activeBlocks` (`apps/server/src/wire/ib-status.ts`) becomes `liveBlocks`: active and paused runs, each read under its own lock as today.
- `/status`: `renderIbStatus` gains a status line right after the run line for a paused run: `ib-status-paused`, or `ib-status-held` when
  `holdReason` is `split-suspected`. The books, today's line (`ib-no-log` for a paused run without a sent row), the open days and the waiting
  rows follow as for an active run.
- `/orders`: paused runs are listed; one has no message row for the order day, so it adds no block. A run paused after today's orders went
  out shows them, which is what the broker holds.
- MR's and VR's `/status` do not change.

- Code: `apps/server/src/wire/ib-status.ts` (`liveBlocks`, `ibStatusBlocks`, `ibOrdersBlocks`), `packages/telegram/src/ib.ts` (`renderIbStatus`,
  `IbStatusView`).
- Tests: `apps/server/test/wire-ib-status.test.ts` (a paused and a held run are listed with their line; a closed one is not; `/orders` of a run
  paused after its orders lists them).

### 10. Old stored data, the screenshot paths, the sim and the demo seed

- **Runs closed before 0042** get the estimate (decision 1). Q1's runs lose an assumed split; every closed run whose ticker has a close stored
  after its estimate shows another value, last close, T and mode (decision 11, Q3); Q2's corrections stay counted and are locked.
- **The screenshot pinned upload** (`pinnedCandidate`, `apps/server/src/wire/capture-route.ts`) keeps taking a closed run: the close day may
  need it. Its rows wait as today; confirming a row dated after the close answers decision 4's refusal; rejecting it works. Unpinned intake
  stays active runs only (`activeCandidates`).
- **The IB Pending page** keeps listing closed runs and their counts.
- **Reads and writes** of a closed run open no cycle starting after its close date (decision 11).
- **The simulator** builds runs that are never closed (`closedOn: null`): unchanged. **The demo seed** closes story E through the route, which
  now stores the seed clock's date; Friday (its assumed day) is on or before it, so E's checks pass unchanged and the seed keeps its 195 checks
  (no new check; my call, cost if wrong: none). Story E is read as of the seed's date, which is the date its checks run on, so they read the
  same.

### 11. A closed run is read as of its close date (D5; R3)

**Why.** The builder check found that decision 2 alone does not freeze a closed run. `ibCloseAt` converts only closes dated before a split, and
every reader replays the latest cycle to today's order day: `booksView` values the holding at `newestClose(parts)` (`view.ts`), and the
morning's `lastClose`, `prevCloses`, T and mode, the log state and the cycle days read every stored close. After a provider 2-for-1 split dated
after the close, a closed run would show its pre-split shares times the post-split price, and the figure would move with every new close.

**The day a closed run is read as of.** One helper in `closed.ts`: `asOfDay(run, day)`: `day` for a run with no `closedOnOf`, else the earlier
of `day` and `nextTradingDay(closedOn)` (`@st/calendar`): the order day right after the close day, whose morning has the close day's close as
its last close and the close day's fills (booked or assumed) in its books. It is applied where the read day enters, so that no caller has to
know:
- **`loadIbParts`** (`load.ts`): `assumeBefore` is `asOfDay(run, assumeBefore)`; for a closed run with a date, `closes` keeps only rows dated on
  or before `closedOn` and `bars` only the days on or before it (the order day after the close is never a day the run traded). This one cut
  covers `newestClose` and the value line, the replay's `lastClose` and `prevCloses`, the assumption's closes, the cycle days and their
  detail, the split hold view and the pending rows' judgements.
- **`ensureCycle`** (`cycles.ts`): replays to `asOfDay(run, target)`; `openedParts` (`read-open.ts`) goes through it.
- **`readLocked`** and **`beginWrite`** (`runs.ts`, `entry.ts`) return that clamped `target`, so `checkWrite`, `horizonOf`, `endWrite`,
  `lastSettleView`, `reverseView` and the plan's date use it. `buildIbDetail` (`view.ts`) takes `target` from its read instead of
  `orderDay(i.now)`.
- **The detail's own day judgements**: `warnDays` and `settledByFills` take the earlier of `now.today` and `closedOn` for a closed run. The wire
  `today` and `nowTime` stay the clock's (the page shows the real date). `fillDate`, the fill dialog's default, is the earlier of `fillDay(now)`
  and `closedOn`, so the dialog does not offer a refused date.

**What is not read as of, and why that is right.** `/status`, `/orders`, the dashboard (`loadDashboard` filters closed runs out), the 04:30
job, the candle job, the take-profit line, the after-closes step, the close catch-up and the split notices never read a closed run: no change.
The log check refuses a closed run's rows already (`ib-log-not-checkable`): no change. The log list and the Cycles tab read through
`openedParts`, so they are read as of.

**A close date later than the stored closes.** A run closed at 10:00 on day C reads, until C's close is stored, exactly as a live run read on C:
the last close is C − 1's, C is the day not counted yet, and the value is at C − 1's close. When C's close is stored (by any live run on the
ticker, or the close catch-up), the reading moves once to include it: it is dated on `closedOn`, which D5 allows. From then on nothing moves.
A close day whose close is never stored (the run was alone on its ticker; the catch-up reads live tickers only) stays not counted; the owner
books it with "Edit and book" (its day not counted yet is settleable, `closePending`). Left open.

**No cycle is opened after the close date (R3; the controller's call).** `nextCycleAt` (`cycles.ts`) answers `{ waiting: false, next: null }`
for a closed run when the next cycle would start after `closedOn`, as it does for a cycle ended with no funds for the next. So neither a read
(`ensureCycle`) nor a write's `endWrite` opens one, and the pure readers (`inEndedCycleOf`, the D5 bound of G8) read the same. The reasons: read
as of its close, the run's next cycle would start after the record ends, and it no longer trades. What the owner sees: a run closed after a
sell-out keeps that cycle as its latest, with the "closed" badge, its books at no shares and its result; every write to it is
`ib-cycle-closed` (`beginWrite`'s `ended`), as for a live run's ended cycle. A cycle whose end waits on an assumption still waits, and can be
settled. A next cycle starting on or before the close date is opened as before (the run was live then). Cost if wrong: a closed run whose
last cycle sold out shows that cycle as its current one, with the closed badge, instead of an empty next cycle; nothing the owner booked is
hidden. Stored cycles opened by
reads before 0042 stay: the backfill is at least the latest cycle's start, so none starts after its run's `closedOn`.

**C5 holds.** `packages/strategies` is not changed. Every helper returns its input for a run that is not closed (`closedOnOf` null), so the
replay of active and paused runs is the same; a closed run's log rows are never checkable. `IB_ENGINE_VERSION` stays.

- Code: `apps/server/src/domain/ib/closed.ts` (`asOfDay`), `apps/server/src/domain/ib/load.ts` (`loadIbParts`), `apps/server/src/domain/ib/cycles.ts`
  (`ensureCycle`, `nextCycleAt`), `apps/server/src/domain/ib/runs.ts` (`readLocked`), `apps/server/src/domain/ib/entry.ts` (`beginWrite`),
  `apps/server/src/domain/ib/view.ts` (`buildIbDetail`, `booksView`, `newestClose`).
- Tests: `apps/server/test/ib-closed-as-of.test.ts` (new), a run closed on C with C's close stored, then closes stored for C + 1 and C + 2 at
  other prices and a provider 2-for-1 split dated C + 1 recorded (its adjusted closes stored):
  - the detail's `books` (shares, value, `evalCents`), `lastClose`, `plan.lastClose`, `plan.prevCloses`, `plan.t`, `plan.mode` and
    `plan.date`, the runs list's summary, `GET /cycles`, the cycle's days and the log list deep-equal what they were before C + 1;
  - closed at 10:00 on C with no close for C: the value is at C − 1's close and C is not counted yet; storing C's close moves it once; C + 1's
    close moves nothing;
  - a run that sold out on C and closed: no cycle row is written by reads, `GET /cycles` has one cycle with the closed badge, a fill dated C
    answers `ib-cycle-closed`; the same run with a sell-out that is only assumed still waits and settles;
  - an active and a paused run on the same ticker read as today (the C5 guard).

## Texts (en / ko)

Korean goes to the owner's review (#224). No particle that depends on the last syllable follows a placeholder.

Telegram (`packages/telegram/src/i18n-ib-assumed.ts`):

| Key | en | ko |
| --- | --- | --- |
| `ib-paused-day` (new) | ⏸ {name}  {ticker} — paused, so no orders go out today. {n} days wait to be settled on the run page. | ⏸ {name}  {ticker} — 일시정지 중이라 오늘은 주문을 보내지 않습니다. 런 페이지에서 확정할 날이 {n}일 있습니다. |
| `ib-paused-day-one` (new) | ⏸ {name}  {ticker} — paused, so no orders go out today. 1 day waits to be settled on the run page. | ⏸ {name}  {ticker} — 일시정지 중이라 오늘은 주문을 보내지 않습니다. 런 페이지에서 확정할 날이 1일 있습니다. |
| `ib-status-paused` (new) | Paused: no orders go out. | 일시정지: 주문을 보내지 않습니다. |
| `ib-status-held` (new) | Paused for a possible split: answer it on the run page. | 분할 가능성으로 일시정지: 런 페이지에서 답하세요. |
| `ib-closed-after` (new) | {name}  {ticker} was closed on {date}: nothing dated after that day can be booked. | {name}  {ticker} 런은 {date}에 종료되었습니다. 그 이후 날짜로는 기록할 수 없습니다. |

Web (`apps/web/src/i18n/en.json`, `ko.json`):

| Key | en | ko |
| --- | --- | --- |
| `ib.closedRecord` (new) | Closed on {date}. Nothing dated after that day can be booked, and splits after it do not change this run: they are listed on the Cycles tab. | {date}에 종료되었습니다. 그 이후 날짜로는 기록할 수 없으며, 그 이후의 분할은 이 런을 바꾸지 않고 사이클 탭에 표시됩니다. |
| `ib.laterSplitClosed` (new) | The stock split {num}-for-{den} on {date}, after this run was closed. This run does not count it: its prices and share counts stay as they were. | 이 런이 종료된 뒤 {date}에 {num}대 {den} 주식 분할이 있었습니다. 이 런은 이를 반영하지 않으며 가격과 수량은 당시 기준 그대로입니다. |
| `ibErr.ib-run-closed-after` (new) | This run was closed on {date}: nothing dated after that day can be booked or changed. | 이 런은 {date}에 종료되었습니다. 그 이후 날짜로는 기록하거나 바꿀 수 없습니다. |
| `ibErr.ib-run-closed` (reworded) | This run is closed: its settings, its cash and the owner's splits on it cannot be changed. | 이 런은 종료되어 설정, 현금, 직접 입력한 분할을 바꿀 수 없습니다. |

Reused unchanged: `ib.cycles.closed`, `ib.laterSplit`, `ib.closeAssumes`, `ibErr.ib-split-in-use`, `ibErr.ib-split-ends-other-run`,
`ib-status-assumed`, `ib-status-assumed-one`, `ib-no-log`. The web's `ibErr` lookup passes the body's `closedOn` as `{date}`, as it passes
`earliest` for `ib-split-before-fills`. Log lines are English only and are not listed.

## The smoke

- **A new story, `scripts/e2e-ib-closed.ts`** (`checkIbClosed`), ticker IBCL, run by `scripts/e2e-ib-stories.ts` after `checkFractionEnd`, on
  the IB kit over its own five trading days after IBFE's (my call: `scripts/e2e-ib-end.ts` closes on day 15 with no day to settle and no
  ticker of its own to record a split on, and its days are shared with the split steps). With prices that force the assumption:
  1. Day 1: the first buy goes out and is booked. Day 2: the orders go out and the close fills the main row (assumed, not settled). The owner
     pauses the run.
  2. Day 3, 04:30: the job sends one message for IBCL, `ib-paused-day-one` whole, and writes one `paused` row; the retry pass sends nothing;
     `/status` lists IBCL with `ib-status-paused` and "1 day to settle".
  3. Day 3, 10:00: the owner closes the run. `GET /api/ib/runs/:id` has `closedOn` day 3 and the `closed` status. Day 3's close is not
     stored yet: the value line (`books.evalCents`, `books.valueCents`) is at day 2's close and `lastClose` is day 2's.
  4. Day 3, evening: day 3's close is stored (the second, live run keeps the ticker read). The detail moves once: `lastClose` is day 3's and
     the value is at it. The story keeps a snapshot of the detail's `books`, `lastClose`, `plan.lastClose`, `plan.prevCloses`, `plan.t`,
     `plan.mode`, `plan.date`, of `GET /cycles` (without `laterSplits`) and of the log list's rows (without `laterSplits`).
  5. Days 4 and 5: a provider 2-for-1 split dated day 4 is recorded (`recordReported`, its adjusted closes stored), and day 4's and day 5's
     closes are stored at prices that would move the value. The detail, the cycles and the log deep-equal the snapshot apart from
     `laterSplits`: the value line and the closes are unchanged, not only the books. The run page has no assumed split; `GET /cycles` gives the
     latest cycle `laterSplits` `[{ day 4, 2, 1, afterClose: true }]`, and the log rows carry it. No cycle row is added.
  6. A fill dated day 4 answers 422 `{ error: 'ib-run-closed-after', closedOn: day 3 }`; the split answer dated day 4 answers the same; a cash
     correction and a settings save answer 409 `ib-run-closed`; "Filled as assumed" through day 2 answers as today and books it.
  7. D3: a second run on IBCL, created on day 1, stays live. Before the close (day 2), it enters an owner's 2-for-1 split dated day 2, which
     answers it for that run only; the first run assumes it, and a sale of more shares than its pre-split count is typed on it on day 2, so its
     books need the split. After the close (day 4), the second run takes back its own answer and removes the split: 422 `ib-split-in-use` with
     `runs: [<the closed run>]`, and the split stays. (A removal needs no run to have answered it, `ib-split-answered`; the closed run never
     answers it.) The plan fixes the exact fills and checks that steps 3 to 6 still read as written with this split in the books
     (it is dated day 2, on or before the close, so it counts for the closed run).
- **`scripts/e2e-ib-end.ts`**: its day-15 assertion ("the job sends nothing for the paused run") still holds: the run has no open day on day 15
  (days 11 to 13 are settled, day 14 is the hold). The builder checks it; nothing else there changes.
- **Every story that closes a run and keeps its ticker** (`e2e-ib-capture.ts`, `e2e-ib-fills-end.ts` and others) is run again: nothing checks a
  closed run's books after the close except `e2e-ib-end.ts`'s "not checkable".
- Documented in `docs/agentic_dev/testing/e2e-ib.md` (a new row 14 and its section; the file is checked against its cap, and the section goes to
  `docs/agentic_dev/testing/e2e-ib-more.md` if it would pass it).

## Agent docs and the design record (the Same change rule)

One line in `docs/agentic_dev/strategies/ib/history.md`: "G10: a closed run as a record (153.1–153.3, 139.6, 161.29, 167.4, 223.4, N4)",
pointing to this spec, `docs/superpowers/plans/2026-12-08-ib-closed-record.md` and `docs/superpowers/followups/2026-12-08-ib-closed-record-followups.md`.

Several topic files are close to their 25 KB cap (`states.md` 24,925, `splits.md` 24,937, `writes.md` 24,991, `web-entries.md` 24,868) and the
IB index is at 8,167 of 8,192 bytes. So the rules go to **`docs/agentic_dev/strategies/ib/states-more.md`** (16,785) in a new section "A closed
run as a record": the close date and its backfill, the reading as of the close date (`asOfDay`, the cut of closes and bars, no cycle opened
after it), later splits, the date gate and the status refusals, the other runs' checks. If the section pushes `states-more.md` past its cap,
it becomes a topic of its own, `closed.md`, with its index row. The index row of
`states-more.md` adds "closed run", and the builder shortens another row of the index by as much. The others link to that section:
- **`states.md`** "Run status": the `closed` sentence links there (net size about equal); "Cycle" (every read opens the cycle): except
  a cycle starting after a closed run's close date, with the link.
- **`assumed.md`** and **`morning.md`**, where they name the order day a read replays to: one clause, "a closed run's is `asOfDay`'s", with
  the link.
- **`writes.md`**: "Cash corrections" loses "accepted on a closed run" and links there; `landing`'s refusal list gains `ib-run-closed-after`.
- **`splits.md`** and **`split-pairs.md`**: "a closed run's answer moves unchecked" is replaced by the link; Known limits lose 223.4.
- **`cycle-view.md`** and **`day-log.md`**: `laterSplits` (`afterClose`, the cycle that contains the close date, `until`, the denied and
  own-answer filter).
- **`telegram-days.md`**: the paused line, `/status` and `/orders` with paused runs.
- **`telegram-buttons.md`**: the `ib-closed-after` reply.
- **`web.md`**: the closed line, the hidden actions, the later-split wording, the value and the last close as of the close date, the fill
  dialog's default date.
- **`api.md`**: `closedOn` on the run, 422 `ib-run-closed-after`, 409 `ib-run-closed` on the new paths.
- **`docs/agentic_dev/shared/migrations.md`**: a "0042" section (the column, the hand-appended `UPDATE`, its test).
- **`docs/agentic_dev/testing/e2e-ib.md`**: the new story.

## Deploy notes

- **One migration, 0042.** The server, the web, the bot and the Telegram package change. `IB_ENGINE_VERSION` does not change.
- **Before the deploy**, run on production (the close date does not exist yet, so the queries use the backfill's estimate):
  - **Q1, books that change**: closed runs with an unanswered split dated after the estimate.

    ```sql
    SELECT s.id, s.name, s.ticker, p.effective_on, p.numerator, p.denominator, p.source,
      GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start)) AS closed_on
    FROM strategy_runs s
    JOIN ib_runs i ON i.run_id = s.id
    JOIN (SELECT run_id, MAX(start_date) AS latest_start FROM ib_cycles GROUP BY run_id) c ON c.run_id = s.id
    LEFT JOIN (SELECT run_id, MAX(trade_date) AS last_sent FROM ib_day_logs WHERE kind IN ('morning','resend') GROUP BY run_id) d ON d.run_id = s.id
    LEFT JOIN (SELECT run_id, MAX(filled_on) AS last_fill FROM ib_fills GROUP BY run_id) f ON f.run_id = s.id
    JOIN price_splits p ON p.ticker = UPPER(TRIM(s.ticker))
    WHERE s.status = 'closed'
      AND p.effective_on > GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start))
      AND NOT EXISTS (SELECT 1 FROM ib_corrections x WHERE x.run_id = s.id AND x.kind <> 'cash' AND x.effective_on = p.effective_on);
    ```

    Each row is a closed run whose latest-cycle books lose that split after the deploy (its shares go back to the pre-split count; with
    decision 11 every close it reads is before the split and read on the old basis; a cycle waiting on it stops waiting). Expected: test runs only. The owner looks at each before the deploy; no
    row needs a fix to deploy, since the new figures are the record the owner chose.
  - **Q2, writes that become locked**: answers dated after the estimate (they stay counted, but cannot be taken back) and waiting screenshot
    rows dated after it (they can no longer be confirmed; they can be rejected).

    ```sql
    WITH est AS (
      SELECT s.id AS run_id,
        GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start)) AS closed_on
      FROM strategy_runs s
      JOIN ib_runs i ON i.run_id = s.id
      JOIN (SELECT run_id, MAX(start_date) AS latest_start FROM ib_cycles GROUP BY run_id) c ON c.run_id = s.id
      LEFT JOIN (SELECT run_id, MAX(trade_date) AS last_sent FROM ib_day_logs WHERE kind IN ('morning','resend') GROUP BY run_id) d ON d.run_id = s.id
      LEFT JOIN (SELECT run_id, MAX(filled_on) AS last_fill FROM ib_fills GROUP BY run_id) f ON f.run_id = s.id
      WHERE s.status = 'closed'
    )
    SELECT 'correction' AS what, x.run_id, x.id, x.kind, x.effective_on AS day, e.closed_on
    FROM ib_corrections x JOIN est e ON e.run_id = x.run_id
    WHERE x.kind <> 'cash' AND x.effective_on > e.closed_on
    UNION ALL
    SELECT 'waiting row', w.run_id, w.id, w.side, w.filled_on, e.closed_on
    FROM ib_pending_fills w JOIN est e ON e.run_id = w.run_id
    WHERE w.status = 'pending' AND w.filled_on > e.closed_on;
    ```

  - **Q3, displayed figures that change (D5)**: every closed run with a close stored for its ticker after the estimate. Its page, the runs
    list and the Pending page then read it as of the estimate: the value line at the newest close on or before it (Q3's `close_then`, not
    `close_now`), `lastClose`, the previous closes, T and mode of the morning after it. Expected: nearly every closed run whose ticker is still
    read; this is the change D5 asks for, and no row needs a fix. A row whose `closed_on` is clearly earlier than the day the owner really
    closed the run (orders sent and nothing booked for days after) is the one to look at: its reading stops at the estimate.

    ```sql
    WITH est AS (
      SELECT s.id AS run_id, s.name, UPPER(TRIM(s.ticker)) AS ticker,
        GREATEST(c.latest_start, COALESCE(d.last_sent, c.latest_start), COALESCE(f.last_fill, c.latest_start)) AS closed_on
      FROM strategy_runs s
      JOIN ib_runs i ON i.run_id = s.id
      JOIN (SELECT run_id, MAX(start_date) AS latest_start FROM ib_cycles GROUP BY run_id) c ON c.run_id = s.id
      LEFT JOIN (SELECT run_id, MAX(trade_date) AS last_sent FROM ib_day_logs WHERE kind IN ('morning','resend') GROUP BY run_id) d ON d.run_id = s.id
      LEFT JOIN (SELECT run_id, MAX(filled_on) AS last_fill FROM ib_fills GROUP BY run_id) f ON f.run_id = s.id
      WHERE s.status = 'closed'
    )
    SELECT e.run_id, e.name, e.ticker, e.closed_on,
      (SELECT MAX(h.trade_date) FROM price_history h WHERE h.ticker = e.ticker AND h.trade_date <= e.closed_on) AS close_then,
      (SELECT MAX(h.trade_date) FROM price_history h WHERE h.ticker = e.ticker) AS close_now
    FROM est e
    WHERE EXISTS (SELECT 1 FROM price_history h WHERE h.ticker = e.ticker AND h.trade_date > e.closed_on);
    ```

    (`price_history` holds `ticker` and `trade_date`, `apps/server/src/db/schema.ts`; it is adjusted for the provider's splits, which is why
    decision 2's denial is still needed for the closes the run keeps.)
  - The D3 change (closed runs counted by removals and merges) and R3 (no cycle opened after the close) change nothing stored and need no
    query: by the backfill, no stored cycle starts after its run's estimate.
- **After the deploy**: `SELECT s.id FROM strategy_runs s JOIN ib_runs i ON i.run_id = s.id WHERE s.status = 'closed' AND i.closed_on IS NULL;`
  must return no row.
- **A Telegram button** sent before a close and pressed after it for a later day gets the new reply.
- The Korean of every new text goes to the owner's review (#224).

## Size

About 10 tasks (subagent-sized), in this order:
1. 0042, the column, the repo and fake, `setIbStatus`, the migration tests (DB included).
2. `closed.ts`, `splitStates` and `priceSplitsOf` with the cut-off, and their callers; the C5 guard test.
3. D5: `asOfDay`, the cut in `loadIbParts`, `ensureCycle`, `readLocked`, `beginWrite`, `nextCycleAt`, `buildIbDetail`; the as-of tests.
4. 161.29 and R3's `laterSplits` (`splitsAfter` with `until`, `afterClose`, the cycle that contains the close date), the log rows.
5. The date gate in `landing` and `settleAsAssumed`, `IbClosedAfterError`, the routes and the Telegram reply.
6. `refuseClosed` on cash, settings and owner's splits (R2); `cashAdjustable`.
7. D3 and R1: `countsOn`, `partsOn`, `brokenBy`, `endedBy`, the merge's checks, the entry; the owner-split test files.
8. The paused line and `/status` / `/orders` with paused runs; the renderers.
9. Web: the closed line, the later-split wording, the fill dialog's default date, the hidden actions, the error texts (en/ko), web tests.
10. The smoke story, the agent docs and the design record.

## Left open

- **Reads opening a closed run's next cycle**: settled by decision 11 (R3): none after the close date. A next cycle starting on or before it
  is still opened by a read when the run, live, had not been read since its end (as a live run's read would have opened it).
- **A close day whose close is never stored**: a run closed alone on its ticker; the close catch-up and the bar job read live tickers only, so
  the close day stays not counted and the owner books it by hand (decision 11). Including a closed run's close day in the catch-up until it is
  stored is a later item.
- **A backfilled close date earlier than the real close**: the estimate is a lower bound. Such a run (Q3) reads as of its last orders, fill
  or cycle start, the last day it traded; no fill or orders of it are after that day by construction, so only its value and closes stop
  earlier than the day the owner pressed Close.
- **Paused runs and the split calendar**: the calendar read (`apps/server/src/pipeline/split-calendar.ts`) and the 04:30 split ask
  (`askForSplits`) cover active tickers only, so a paused run alone on its ticker can miss a split.
- **Paused runs and unpinned screenshots**: unpinned intake lists active runs only (`activeCandidates`); a paused run's screenshot must be
  uploaded from its page.
- **A waiting row dated after the close** is listed on the Pending page with no mark; only its confirm says it is refused.
- **A pair only closed runs touch** whose automatic merge asks: nobody can decide it, since the decision is refused from a closed run. It
  changes nothing a live run reads; a live run on the ticker that touches it can still decide.
- **Answers stored after the backfilled estimate** (Q2) stay counted and locked; a split they answer keeps applying even though it is after the
  stored close date. Read as of the morning after the estimate, the replay does not apply such an answer yet, while the books line
  (`ibBooks` over every correction) does, so its value line can mix the two bases. Q2's rows are the ones to look at; expected none.
- **Closing list:**
  - **#153**: closes (153.1 to 153.3).
  - **#139**: 139.6 is done; it closes if nothing else is left on it (the controller checks).
  - **#167**: 167.4 is done; it closes if nothing else is left on it.
  - **#161**: stays open; 161.29 is checked off.
  - **#244**: its 223.4/N4 and Cycles tab items are done.
