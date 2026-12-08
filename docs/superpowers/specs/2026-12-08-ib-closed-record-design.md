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

## The controller's rulings (binding)

- **C1, one date.** The stored close date **is** "the last day" of D2 and D3. The recon's computed `lastDayOf` is not built; its estimate is
  used once, as the backfill of runs closed before 0042 (decision 1).
- **C2.** A split dated exactly on the close date still applies (the run held shares that morning). Only splits dated after it are later
  splits.
- **C3 (161.29).** The recon's controller call 1: later splits skip a split the run denied and a split whose answer belongs to the cycle
  itself (including #244's end-morning item); one function feeds the Cycles tab and the log.
- **C4.** The recon's controller calls 3 to 7, adapted to C1: refusal codes, the screenshot pinned upload, reads still opening the next cycle
  (a known limit), `/status` and `/orders` listing paused runs, docs. A write dated after the close date gets a new refusal code that carries
  `{ closedOn }`. en/ko texts for the web and Telegram replies.
- **C5.** `IB_ENGINE_VERSION` does not change: replay output for the stored data of runs that are not closed does not change.
- **C6.** The 04:30 paused line: its en/ko text, when it is sent, whether it records delivery, and that it never sends orders (decision 8).

The calls made in this spec are marked "my call", each with its cost if wrong.

## Goals

- A closed run stores the New York date it closed, set in the same write that closes it, and never changed.
- A split dated after that date is listed as a later split of the closed run's latest cycle, is not assumed, is not asked about and reads
  every close on the run's own basis.
- A write to a closed run dated after that date answers 422 `ib-run-closed-after` with `closedOn`; cash, settings and owner's splits from a
  closed run answer 409 `ib-run-closed`.
- An owner's split change from another run is refused, naming the closed run, when it would break or end what the closed run counted.
- Later-split remarks no longer list a split the run denied or one its own cycle answered.
- `/status` and `/orders` list paused runs, and a paused run with days to settle gets one line at 04:30.

## Non-goals

- Reopening a closed run (`closed` stays final: `RUN_TRANSITIONS.closed` is `[]` in `apps/server/src/http/routes/runs.ts`).
- Stopping reads from opening a closed run's next cycle (C4; Left open).
- The split calendar read and unpinned screenshot intake for paused runs (Left open; G11/G13 material).
- MR and VR closed runs (their close goes through their own routes and repos; nothing here touches them).
- Any change to `packages/strategies` or to the replay of runs that are not closed.

## Constraints

- **One migration, 0042**, `drizzle-kit generate --name ib_closed_on`, with a hand-appended `UPDATE` pinned in a `migration-sql*` test
  (`docs/agentic_dev/shared/migrations.md`); `0041` is not edited; the journal's `when` is the generator's own.
- **`IB_ENGINE_VERSION` does not change** (C5; decision 2 says why).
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
  `denied: true`, so `ibCloseAt` (`packages/strategies/src/ib/replay.ts`) reads every close on the pre-split basis: a provider's adjusted closes
  are undone, an owner's split is not applied. It stays in the list (it is not dropped): dropping a provider's split would leave its
  back-adjusted closes on the wrong basis.
- A split dated after the close date that the run **answered** reads exactly as today: `split` or `manual` applies, `none` is denied. The
  answer is the owner's own statement about this run. After G10 no new answer can be dated after the close date (decision 4), so only answers
  stored before 0042 on runs whose estimate is earlier (Q2) are in this case.

**Why the replay of other runs does not change (C5).** `closedOnOf` is null for every run that is not closed, so `splitStates` and
`priceSplitsOf` give exactly what they give today. For a closed run, its log rows are already never checkable (`logStanding`), so no stored
row is judged against the new reading. `packages/strategies` is not changed. `IB_ENGINE_VERSION` stays.

**What moves for a closed run, plainly.** Its latest cycle's books lose an unanswered split dated after the close; its closes are read on its
own basis; a cycle that waited on such a split (a reverse split flooring to zero) stops waiting and stays open. Ended cycles do not change: a
later split is after every ended cycle's end, and an ended cycle's replay reads no close after its end.

- Code: `apps/server/src/domain/ib/closed.ts` (new: `closedOnOf`, `afterClose`), `apps/server/src/domain/ib/splits.ts` (`splitStates`,
  `priceSplitsOf`), `apps/server/src/domain/ib/load.ts` (`bookedSliceOf`), `apps/server/src/domain/ib/assumed.ts`,
  `apps/server/src/domain/ib/cycle-days.ts`, `apps/server/src/domain/ib/pending-days.ts`, `apps/server/src/wire/ib-take-profit-notice.ts`.
- Tests: `apps/server/test/ib-splits-closed.test.ts` (new):
  - a closed run, an unanswered provider split dated the day after its close: not in `splitStates`, `denied` in `priceSplitsOf`, the books and
    the assumed close-day fills equal those before the split was recorded;
  - the same split dated **on** the close date: assumed as today (C2);
  - an owner's split after the close: the same as the provider's;
  - an answered split (`split`, then `none`) after the close: unchanged from today;
  - an active and a paused run with the same splits: `splitStates` and `priceSplitsOf` deep-equal today's (the C5 guard);
  - a closed run with `closedOn` null: unchanged from today.

### 3. What the owner sees of a closed run (153.2, 153.3)

**The Cycles tab.** `IbLaterSplit` (`apps/server/src/domain/ib/view-cycles.ts`) gains `afterClose: boolean`. `cycleViewOf` gives:
- an ended cycle: `splitsAfter(parts, c, lastFill)`, each `afterClose: false` (as today, with decision 7's filter);
- the latest cycle of a closed run with a close date: `splitsAfter(parts, c, closedOn)`, each `afterClose: true`; `endDate` stays null and the
  "closed" badge (`ib.cycles.closed`) stays;
- the latest cycle of any other run: `[]`.

With decision 7's filter (an answer that belongs to the cycle is skipped), the latest cycle of a closed run lists exactly its later splits:
the unanswered ones after the close.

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
- Tests: `apps/server/test/ib-view.test.ts` (the closed latest cycle's `laterSplits` with `afterClose`), `apps/server/test/http-ib-log.test.ts`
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
  `decideIbSplitMerge` (`split-merge-run.ts`, both `merge` and `apart`; my call: "apart" is the merge's other answer and is pressed from the
  same banner; cost if wrong: the owner keeps a pair apart from a live run's page instead) check the pressing run after `beginWrite`, before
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

**Entry from another run (my call).** `enterIbSplit`'s check of the other runs (`brokenBy`) uses the same switch, so a closed run that would
fail with a new split dated on or before its close is named in `ib-split-in-use`. D3 names removal and merge; entry goes through the same
`brokenBy`, and leaving it out would keep one path that changes a closed record unchecked. A closed run that passes then assumes the split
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

`splitsAfter(parts, cycle, day)` (`view-cycles.ts`) gains the cycle and skips a split when either:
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

- **Runs closed before 0042** get the estimate (decision 1). Only Q1's runs read differently; Q2's corrections stay counted and are locked.
- **The screenshot pinned upload** (`pinnedCandidate`, `apps/server/src/wire/capture-route.ts`) keeps taking a closed run: the close day may
  need it. Its rows wait as today; confirming a row dated after the close answers decision 4's refusal; rejecting it works. Unpinned intake
  stays active runs only (`activeCandidates`).
- **The IB Pending page** keeps listing closed runs and their counts.
- **Reads** of a closed run still open its next cycle (`readLocked` and `openedParts` through `ensureCycle`), and so does a write's `endWrite`.
  Such a cycle can start after the close date; then every dated write to it is refused (before its start `ib-cycle-closed`, after the close
  `ib-run-closed-after`) and no unanswered split is assumed in it. A known limit (C4).
- **The simulator** builds runs that are never closed (`closedOn: null`): unchanged. **The demo seed** closes story E through the route, which
  now stores the seed clock's date; Friday (its assumed day) is on or before it, so E's checks pass unchanged and the seed keeps its 195 checks
  (no new check; my call, cost if wrong: none).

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
  3. Day 3, 10:00: the owner closes the run. `GET /api/ib/runs/:id` has `closedOn` day 3 and the `closed` status.
  4. Day 4: a provider 2-for-1 split dated day 4 is recorded (`recordReported`). The run page has no assumed split; `GET /cycles` gives the
     latest cycle `laterSplits` `[{ day 4, 2, 1, afterClose: true }]`; the log rows carry it; the books equal day 3's.
  5. A fill dated day 4 answers 422 `{ error: 'ib-run-closed-after', closedOn: day 3 }`; the split answer dated day 4 answers the same; a cash
     correction and a settings save answer 409 `ib-run-closed`; "Filled as assumed" through day 2 answers as today and books it.
  6. D3: a second run on IBCL, created on day 1, stays live. Before the close (day 2), it enters an owner's 2-for-1 split dated day 2, which
     answers it for that run only; the first run assumes it, and a sale of more shares than its pre-split count is typed on it on day 2, so its
     books need the split. After the close (day 4), the second run takes back its own answer and removes the split: 422 `ib-split-in-use` with
     `runs: [<the closed run>]`, and the split stays. (A removal needs no run to have answered it, `ib-split-answered`; the closed run never
     answers it.) The plan fixes the exact fills and checks that steps 4 and 5 still read as written with this split in the books.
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
run as a record": the close date and its backfill, later splits, the date gate and the status refusals, the other runs' checks. The index row of
`states-more.md` adds "closed run", and the builder shortens another row of the index by as much. The others link to that section:
- **`states.md`** "Run status": the `closed` sentence links there (net size about equal).
- **`writes.md`**: "Cash corrections" loses "accepted on a closed run" and links there; `landing`'s refusal list gains `ib-run-closed-after`.
- **`splits.md`** and **`split-pairs.md`**: "a closed run's answer moves unchecked" is replaced by the link; Known limits lose 223.4.
- **`cycle-view.md`** and **`day-log.md`**: `laterSplits` (`afterClose`, the denied and own-answer filter).
- **`telegram-days.md`**: the paused line, `/status` and `/orders` with paused runs.
- **`telegram-buttons.md`**: the `ib-closed-after` reply.
- **`web.md`**: the closed line, the hidden actions, the later-split wording.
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

    Each row is a closed run whose latest-cycle books lose that split after the deploy (its shares go back to the pre-split count, its closes
    are read on the old basis; a cycle waiting on it stops waiting). Expected: test runs only. The owner looks at each before the deploy; no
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

  - The D3 change (closed runs counted by removals and merges) changes nothing stored and needs no query.
- **After the deploy**: `SELECT s.id FROM strategy_runs s JOIN ib_runs i ON i.run_id = s.id WHERE s.status = 'closed' AND i.closed_on IS NULL;`
  must return no row.
- **A Telegram button** sent before a close and pressed after it for a later day gets the new reply.
- The Korean of every new text goes to the owner's review (#224).

## Size

About 9 tasks (subagent-sized), in this order:
1. 0042, the column, the repo and fake, `setIbStatus`, the migration tests (DB included).
2. `closed.ts`, `splitStates` and `priceSplitsOf` with the cut-off, and their callers; the C5 guard test.
3. 161.29 and the closed latest cycle's `laterSplits` (`splitsAfter`, `afterClose`), the log rows.
4. The date gate in `landing` and `settleAsAssumed`, `IbClosedAfterError`, the routes and the Telegram reply.
5. `refuseClosed` on cash, settings and owner's splits; `cashAdjustable`.
6. D3: `countsOn`, `partsOn`, `brokenBy`, `endedBy`, the merge's checks; the owner-split test files.
7. The paused line and `/status` / `/orders` with paused runs; the renderers.
8. Web: the closed line, the later-split wording, the hidden actions, the error texts (en/ko), web tests.
9. The smoke story, the agent docs and the design record.

## Left open

- **Reads open a closed run's next cycle** (`readLocked`, `openedParts`, `endWrite`): it adds a cycle row, which can start after the close
  date and take no dated write (C4; decision 10).
- **Paused runs and the split calendar**: the calendar read (`apps/server/src/pipeline/split-calendar.ts`) and the 04:30 split ask
  (`askForSplits`) cover active tickers only, so a paused run alone on its ticker can miss a split.
- **Paused runs and unpinned screenshots**: unpinned intake lists active runs only (`activeCandidates`); a paused run's screenshot must be
  uploaded from its page.
- **A waiting row dated after the close** is listed on the Pending page with no mark; only its confirm says it is refused.
- **A pair only closed runs touch** whose automatic merge asks: nobody can decide it, since the decision is refused from a closed run. It
  changes nothing a live run reads; a live run on the ticker that touches it can still decide.
- **Answers stored after the backfilled estimate** (Q2) stay counted and locked; a split they answer keeps applying even though it is after the
  stored close date.
- **Closing list:**
  - **#153**: closes (153.1 to 153.3).
  - **#139**: 139.6 is done; it closes if nothing else is left on it (the controller checks).
  - **#167**: 167.4 is done; it closes if nothing else is left on it.
  - **#161**: stays open; 161.29 is checked off.
  - **#244**: its 223.4/N4 and Cycles tab items are done.
