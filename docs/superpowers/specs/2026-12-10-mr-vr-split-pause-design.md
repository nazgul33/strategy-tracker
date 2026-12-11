# The MR and VR split pause (G15) — Design

Owner's decisions, 2026-12-10. This is fix group G15 of the triage: the "MR and VR split pause" of the owner's decision 4 in the G11b spec
(`docs/superpowers/specs/2026-12-10-candle-health-design.md`), moved out of G11 by the owner's decision 1 of the G11c spec
(`docs/superpowers/specs/2026-12-10-collector-guards-design.md`). It closes #158. `main` is at 7ea71b0 (G1 to G11c).

## Intent and why

Mean reversion (MR) and Value Rebalancing (VR) have no split handling (#158). When a ticker splits, the app records the split and refreshes the
stored closes into the new share terms, but every MR and VR figure in share terms stays in the old ones, and the split notice only says "MR and VR
runs are not adjusted for splits; check their books". What goes wrong today:

- **MR**: the 07:30 plan prices each held bucket's target sell and cut-loss stop from its old buy price and old share count. After a reverse split
  every stop sits at or above the close (`cut-loss-immediate` for each); after a forward split the targets never fill. A screenshot of a post-split
  sell is refused (`too-many-shares`, `no-bucket-for-sell`) or books against the old buy price; a post-split buy merges into an old-terms bucket.
  There is no route that edits a bucket, so the owner cannot repair it.
- **VR**: the books (shares, Pool) are sums over fills and cash moves, but each cycle stores `open_shares`, `buy_lot`, `sell_lot` and
  `prev_close`, and the ladder is built from them. After a split the ladder is off by the ratio, a broker sell of the new share count is refused
  (`vr-negative-shares`), and the next cycle's E is old shares times a new close. There is no route that edits a cycle.
- **"Paused" is only the run's status**: fills, edits and screenshot confirms still go through, and nothing re-plans on resume.

After G15, on a split of its ticker an MR or VR run is held until the owner answers; the answer adjusts the share balance and the money balance
(the cash in lieu of a fraction) without rewriting any stored record; the run then plans in the new terms.

## The owner's decisions (binding)

1. **Pause, answer, resume.** A run is held from the split's day until the owner answers; the answer adjusts the books; the run resumes in the new
   terms.
2. **History is not rewritten.** Fills, orders, pending rows and cycle rows stay exactly as the broker executed them or the app stored them. The
   share balance and the money balance are adjusted through the split: VR on read; MR in its stored state (MR keeps its state stored and updates it
   fill by fill, so the answer is applied to that state once, with a ledger row for the cash in lieu, decision 4).
3. **The owner enters what the broker gave (option A).** The answer is the shares held after the split and the cash in lieu, both pre-filled by the
   app: shares rounded down, cash estimated from the close. MR spreads the whole shares over its buckets by largest remainder; each bucket keeps its
   cost. The owner types figures only when the broker's statement differs.
4. **The flow, as played back and approved:**
   - The hold starts at whichever comes first: the morning of the split's day when the split calendar lists it and nothing has answered it, or the
     moment the provider's split is recorded. It is a split hold, kept apart from the owner's Pause and Resume.
   - While held: no orders are planned (no MR morning orders, no VR cycle step); fills dated before the split's day book as usual; fills dated on
     or after it wait in the pending list until the answer.
   - The answer, by Telegram buttons and by a banner on the run page: **Confirm** (the pre-filled figures), **Edit figures**, **No split** (the
     calendar was wrong: the run resumes unchanged). An answer can be taken back while nothing was booked after it.
   - After the answer the day's MR orders, or VR's new ladder, are sent again (brokers usually cancel open orders on a split). The notice's "check
     their books" line goes.
   - Out of scope: splits before this change (no back-fill of old runs) and runs closed before the split.
5. **Approach 1** (below): one shared hold rule and one shared answers table; each strategy reads its books through the answers.

## Approaches

1. **Chosen: one shared hold and answer record; each strategy reads its books through it.** One migration adds a shared table of split answers
   (one row per run and split). Detection, the Telegram question, the run-page banner, the routes and the take-back rule are one piece for both
   strategies; MR's state rebuild and VR's books and current cycle read through the answers.
2. **A hold and an answers table per strategy** (`mr_` and `vr_`, as IB has `ib_corrections`). Matches the prefix rule, but copies the hold, the
   answer, the routes and the Telegram handling twice; the two would drift as the IB and VR pending panels did (#178).
3. **The split written into existing records** (a "split" fill in MR, a cash move plus an adjustment fill in VR). The least schema, but synthetic
   rows in what the owner said must stay as executed, MR's whole-cent fill prices, and take-back by deleting rows of a kind.

## My calls (each with its cost if wrong)

- **C1: the hold is derived, not stored.** A run is held when a split of its ticker applies to it (decision 1 below) and no answer of the run
  covers it. Nothing stores "held": the owner's status is untouched, a restart keeps the hold, and an answer or a take-back ends or restores it by
  the same rule. *Cost if wrong:* every gate reads the splits, the calendar and the answers (a few small queries per run and call).
- **C2: splits from the day of the deploy on.** The first start after the deploy stores the New York day in the settings key `splitHoldFrom` when
  it is absent; a split dated before it holds nothing (owner's "no back-fill"). *Cost if wrong:* a split recorded late (dated before the deploy,
  reported after) is not held: the old notice line is said for it.
- **C3: after an answer, every write that changes a fill dated before its day is refused** with 409 `split-answered` (web) and a reply naming the
  answer (Telegram): a new pre-split fill (manual, pending confirm), an edit or a delete of a pre-split fill (MR `rebookFill`, `deleteFill`, an
  applied capture correction; VR `editVrFill`, `deleteVrFill`), and an edit that moves a fill's date across the split's day. Their shares are in
  the old terms and the answer's balance is set from them. The owner takes the answer back, makes the change, answers again. VR cash moves are
  money and stay writable on any date. *Cost if wrong:* a rare late screenshot or edit needs three steps.
- **C4: a run that holds no shares on the split's day is answered by itself** (MR and VR; stored as `auto`, shares 0, cash 0): nothing to adjust,
  so no question, and one line in the next digest or cycle message. The row is written by the strategy's morning job and by the recorder's
  `onRecorded` step, the two places a hold starts; the hold function itself writes nothing. *Cost if wrong:* one fewer chance to say "No split" for
  a wrongly listed split, which changes nothing for a run with no shares.
  Amended in the build: a run with no shares is asked, not answered by itself, while it may have a fill before the split that is not booked yet
  (MR: an `open` or `stale` order dated the last trading day before the split's day, or a pending fill row of the run; VR: a pending fill row of
  the run; either: an open capture choice), because booking that fill after an `auto` answer would be refused `split-answered`.
- **C5: an MR bucket left with no whole share** (fewer whole shares than held buckets after a large reverse split) is closed on the split's day as a
  tranche of its old shares sold at 0, its cost a loss in that tranche; the cash in lieu goes to the run's cash, so the run's total stays right and
  only that tranche's figure is off. *Cost if wrong:* a misleading tranche line in that rare case.
- **C6: "Edit figures" is on the web only**; the Telegram question says to open the run's page (amended in planning: no web address is configured
  for a link button, so the question has two buttons, Confirm and No split, and a line of text). Telegram has no form. *Cost if wrong:* one extra
  hop for an edit.
- **C8: an answer waits for the fills it cannot place.** When the run has fills dated on or after the split's day that were booked before the hold
  began (a split the calendar did not list and the provider recorded late), the answer is refused with 409 `split-fills-after`, naming them; the
  owner deletes them, answers, and books them again (they are then in the new terms). The stored state at the answer is then exactly the pre-split
  fills. *Cost if wrong:* a rare late split needs the owner to re-book a few fills.
- **C9: closes are read through an answer until the provider records the split.** After an answer to a split the provider has not recorded (a
  calendar-only split), the MR plan, the VR step and the run pages read the closes dated before the answer's day converted by the answered ratio,
  as IB reads its closes through an owner's split; once the provider's split is recorded the stored closes are already adjusted and nothing is
  converted. *Cost if wrong:* a provider that adjusted its daily prices but has not reported the split (G11c's territory) is converted twice for a
  day.
- **C10: an answer on a calendar day the provider records elsewhere keeps its own day.** When the provider records the split one to three trading
  days from the answered day, the answer still covers it (decision 1) and keeps its day; the split notice names the two days ("you answered for
  <day>, the provider recorded <day>: check the fills between them"). *Cost if wrong:* fills between the two days are on the wrong side until the
  owner takes the answer back and answers again.
- **C7: IB is untouched.** IB keeps its own split handling (assumed splits, corrections, holds). The shared answers table is MR's and VR's only.

## Goals

- A derived split hold for MR and VR runs, gating the MR plan, the VR cycle step, MR and VR fill booking dated on or after the split, and the
  owner's Resume (decision 1 to 3 below).
- One shared answers table and its routes; Confirm, Edit figures, No split and take-back from the web; Confirm and No split from Telegram.
- MR's state and VR's books and current cycle read through the answers (decisions 4 and 5).
- The question sent once per run and split, the notice's MR and VR line replaced, the day's orders or ladder sent again after an answer.
- A smoke story per strategy; docs in the same change.

## Non-goals and anti-goals

- No rewrite of any stored fill, order, pending row, ledger row or cycle row. No back-fill of splits before the deploy (C2).
- No change to IB (C7), to the split recorder, the calendar reader or the candle collector.
- Anti-goal: a hold the owner cannot see or end. Every held run shows why on its page and in `/status`, and every hold ends by an answer.
- Anti-goal: an answer that silently changes money. Cash in lieu is shown before Confirm and named in the books.

## Constraints

- Money in bigint myriadths and cents as the code has them; never float. Shares are whole numbers.
- Strategy-specific tables carry a prefix; the new shared table joins the shared list in `AGENTS.md` (Conventions).
- One migration, `0044`, generated; any hand edit pinned in a `migration-sql*` test; noted in `docs/agentic_dev/shared/migrations.md`.
- All user-facing copy in the en/ko catalogs; Korean goes to the owner's review (#224's list).
- No source file over about 300 lines; DB tests seed their own rows (the G11c scratch-database rule).

## Decisions

### 1. Which splits hold a run

A split applies to an MR or VR run (status `active` or `paused`; a `closed` run is never held) when all of:

- it is of the run's ticker and dated on or after `splitHoldFrom` (C2) and after the run's creation (the day of `strategy_runs.created_at` as the
  split notice's `existed` rule reads it: the first ten characters of the stored timestamp);
- a split dated on a day that is not a trading day counts from the next trading day (the gates, the replay and C3 use that day);
- it is a recorded split (`price_splits`, either source, any day up to today), or an open split calendar entry (`isOpen`) with a readable ratio
  dated on or before today that no recorded split answers (`answeredBy`: within three trading days);
- a recorded split and a calendar entry within three trading days of each other are one split (the recorded one's day and ratio).

The run is **held** by the oldest applying split that no answer of the run covers. An answer covers a split when its `effective_on` is within three
trading days of the split's day (an answer to the calendar's entry covers the provider's record of it, whatever its ratio; a differing ratio is
named in the notice, decision 8). The shared function (for example `splitHoldOf(run, today)`, in a new file of `apps/server/src/domain/`) reuses
`answeredBy`, `isOpen` and the calendar helpers of `apps/server/src/domain/split-calendar.ts`, as IB's `expectedSplitOf` does.

### 2. What a hold stops

- **MR's 07:30 plan** (`planRun`, `apps/server/src/pipeline/day.ts`) plans nothing for a held run and the digest names it (decision 8).
- **VR's cycle step** (`decide`, `apps/server/src/pipeline/vr-day.ts`) answers `vr-split-held` for a held run: no roll, no buy instruction.
- **Booking**: a fill of a held run dated on or after the holding split's day is refused with 409 `split-held` (manual fill routes, pending
  confirm, edit of a fill's date into the range) and stays pending; a screenshot is taken in and parked in the pending list as today, its confirm
  refused until the answer. Fills dated before the split book as usual.
- **Resume**: a held run's status can still be set by the owner (pause, resume, close); resume does not end the hold. Close is allowed and ends
  every question for the run.
- The run page, the run list and `/status` show the hold (decision 9).

### 3. The answer

`run_split_answers` (migration 0044, shared): `id`, `run_id` (the `strategy_runs` id), `ticker`, `effective_on` (the split's day), `numerator`,
`denominator` (the ratio answered; for `none`, the listed one), `kind` (`confirmed`, `edited`, `none`, `auto`), `shares_after` (INT, null for
`none`), `cash_in_lieu_cents` (BIGINT, 0 for `none` and `auto`), `shares_before` (INT, the balance the pre-fill was computed from), `state_before`
(JSON, MR only: the stored bucket layout and cash the answer replaced, for take-back), `created_at`.
Unique on (`run_id`, `effective_on`).

- **Pre-fill** (`GET` below): `shares_before` = the run's shares from its fills dated before the split's day (MR: the held buckets' total in the
  stored state, which C8 makes exactly that; VR: the books over the fills dated before the day); `shares_after` = floor(`shares_before` × n / d);
  cash = the fraction (`shares_before` × n / d − `shares_after`) × the newest stored close, converted by d / n only when no provider split row of
  this split exists (a recorded provider split has already put the stored closes into the new terms), rounded to the cent.
- **Confirm** stores the pre-fill as `confirmed`; **Edit figures** stores the owner's `shares_after` (a whole number above 0) and cash (0 or more)
  as `edited`; **No split** stores `none`. An answer's figures are checked against `shares_before` again at write time; a balance that changed since
  the pre-fill answers 409 `split-stale` and the page reloads the pre-fill.
- **Take back** deletes the answer when no fill of the run dated on or after its day was booked after it (`created_at`); otherwise 409
  `split-answer-used`. The run is held again.
- Every write runs under the run lock (`withRunLock`).

### 4. MR applies an answer to its stored state

MR keeps its state stored (`mr_runs.state_json`, `mr_buckets`) and `bookUnlocked` updates it fill by fill; a rebuild has side effects of its own
(a seeded run's cash difference booked as `adjust`, `force_sell` back to `held`, ages recounted), so an answer never goes through a rebuild. Under
the run lock, an answer that is not `none` or `auto` with shares 0 changes the stored state once (C8 makes it exactly the pre-split fills):

- the held buckets' exact new shares are `shares × shares_after / shares_before` (rational); each bucket gets the floor, and the whole shares left
  (`shares_after` minus the floors) go one each to the buckets of the largest remainders (ties: the oldest bucket first);
- a bucket keeps its cost: its new `buyPrice` is old cost / new shares (myriadths, half up; the buy fee stays as it is); a bucket that gets no whole
  share is closed as C5 says;
- `cash_in_lieu_cents` is added to `cashCents` with one `mr_ledger` row of a new kind `split` (`ref` naming the answer); ages, `filledOn` and
  `force_sell` are kept.

**Take-back** restores the state from before the answer: the answer row keeps the bucket layout it replaced (a JSON column `state_before`), which is
written back, and a negative `split` ledger row reverses the cash (ledger rows are never deleted). A take-back is allowed only while nothing was
booked after the answer (decision 3), so the saved layout is still the state to return to.

**Rebuilds** (`rebuildState`, used by edits, deletes and recalc, `apps/server/src/domain/recompute.ts`) take the run's answers: they replay the fills
dated before an answer's day by id, then apply the answer as above, then the fills dated on or after it by id; C3 keeps the pre-split fills from
changing after an answer, so a rebuild reaches the same layout.

**The same day's orders**: when an answer comes after the day's 07:30 plan wrote orders (a hold that began mid-day), the answer cancels the run's
open orders dated today (cancel reason `split`) and plans the day again in the new terms without ageing the buckets a second time; the orders are
sent as the digest sends them (decision 6). Before 07:30, the morning plan does it. The plan's targets and stops come from the adjusted buy
prices. A `none` answer changes nothing.

### 5. VR reads through the answers

- `vrBooks` (`packages/strategies/src/value-rebalancing.ts`) takes the answers as a third input: the shares become the latest non-`none` answer's
  `shares_after` plus the net of the fills dated on or after its day (the fills before it count only through `shares_before`); the Pool adds
  `cash_in_lieu_cents`. Costs and proceeds are untouched, so average cost reads cost / shares in the new terms. The `vr-negative-shares` check
  reads these books.
- A cycle row created before an answer (its `created_at` earlier than the answer's) is read through it: `open_shares`, `buy_lot` and `sell_lot`
  scale by `shares_after / shares_before` (lots rounded half up, at least 1), `prev_close` by `shares_before / shares_after`; V and the band are
  money and do not change. The cycle's own fills dated before the answer's day count, where the ladder subtracts them (`sharesInCycle` in
  `ladderOf`, `remainingRungs`), as their shares times n / d rounded half up, so a rung sold before the split counts in the new terms. A cycle
  opened between the split's day and the hold (a split recorded late) is read the same way; its V, computed from the old shares and the close of
  that morning, stays as it was (Known limits). A later cycle is opened from the adjusted books and the close, as today.
- Nothing in `vr_cycles` is written.

### 6. Telegram

- **The question**, once per run and split (a `notifications` key per run and day, as other once-only notices are kept), when the hold starts
  (the morning job of either strategy for a calendar split; the recorder's `onRecorded` chain for a recorded one, whatever the notice's `announce`
  says: a quietly recorded split holds runs too) and again each morning while held as one digest line:
  ```
  SOXL 1-for-10 on 2027-03-14 (Nasdaq calendar)
  MR run #7 "soxl-mr" is held until you answer.
  Shares after: 4 (from 45)   Cash in lieu: $12.40   (estimated)
  [Confirm] [No split] [Edit on the web]
  ```
- Buttons: `sp:c:<runId>:<day>` (Confirm with the pre-fill at the moment of the press, refused with a reply when the balance changed: `split-stale`),
  `sp:n:<runId>:<day>` (No split), and a link to the run page. A press after another answer replies with what is stored.
- **After an answer**: one reply naming the stored figures, then the run's orders are sent again: MR's held run is planned for the day (when the
  answer comes before 16:00 New York on a trading day) and its orders sent as the digest sends them; VR's ladder message is sent again for the
  current cycle.
- C4's `auto` answers are one line in the run's next digest.

### 7. Web

- **Run pages** (`apps/web/src/pages/RunDetail.tsx` for MR, `apps/web/src/pages/VrRun.tsx` for VR): a banner while held, with the split, the
  pre-fill and three actions (Confirm, Edit figures with two fields, No split); after an answer, a line with the stored answer and "Take back".
- **Run lists**: a "Split hold" badge on held runs.
- **Routes** (one router for both strategies, for example `apps/server/src/http/routes/run-splits.ts`): `GET /api/runs/:id/split` (the holding
  split, the pre-fill and the run's answers), `POST /api/runs/:id/split-answers` (`{ effectiveOn, kind, sharesAfter?, cashInLieuCents? }`),
  `DELETE /api/runs/:id/split-answers/:answerId`. Error codes `split-held`, `split-stale`, `split-answer-used`, `split-answered`, `split-not-held`,
  `split-fills-after`.

### 8. Notices

- The split notice (`makeSplitNotice`, `apps/server/src/wire/split-notice.ts`) replaces `split-recorded-other` ("MR and VR runs are not adjusted for
  splits; check their books") with a line naming the MR and VR runs now held, and one naming runs that answered the calendar's entry with another
  ratio than the provider's ("answered 1-for-10, the provider recorded 1-for-8: check the answer").
- The calendar advance notice (`notifySplitCalendar`) adds that MR and VR runs on the ticker will be held on the split's day.
- The MR digest and the VR cycle message name a held run and how to answer.

### 9. Status

`/status` and `/orders` name held runs ("held for the split of <day>"). The run list and the run page show the hold (decision 7).

## Known limits

- C9: a provider that adjusted its daily prices before reporting the split is read through the answer twice for a day.
- C10: an answer for a calendar day the provider records elsewhere keeps its day; fills between the two are on the wrong side until re-answered.
- A VR cycle opened between the split's day and the hold keeps the V computed from old shares and that morning's close.
- C5: a bucket left with no whole share reads as a loss in its tranche; the run's total is right.

## Old stored data

Nothing is migrated beyond the new table. Splits dated before `splitHoldFrom` hold nothing (C2); runs whose books a past split already broke stay
as they are (the owner's repair, as before).

## Tests and the smoke

- Unit: `splitHoldOf` (calendar only, recorded only, both within three trading days, answered, run created after the split, before
  `splitHoldFrom`, closed run); the pre-fill (forward, reverse with a fraction, exact); MR's largest-remainder spread (three buckets of 15 and
  1-for-10: 2, 1, 1 and cash; ties oldest first; C5's zero bucket); VR's books and cycle through an answer (forward and reverse; lots at least 1).
- Routes: confirm, edit, none, stale, take back allowed and refused, booking refused while held, every C3 write refused after an answer (new,
  edit, delete, correction, a date moved across the day), an answer refused while post-split fills booked before the hold exist (C8).
- MR: an answer leaves seeded cash, ages and `force_sell` as they were and books one `split` ledger row; take-back restores `state_before` and
  books the reversing row; a rebuild after an answer reaches the same layout; an answer after the day's plan cancels the day's open orders and
  plans again without a second ageing; C9's converted close.
- VR: a cycle created before the answer scaled, its pre-split fills counted at n / d in the ladder (4-for-1 after one rung of 2 sold: the rung is
  8 and counts 8 sold); C4 for a VR run with no shares.
- A split dated on a non-trading day counts from the next trading day.
- Jobs: MR plan skipped and resumed with the new terms; VR step `vr-split-held` then the ladder in the new terms.
- DB: the repository of `run_split_answers` (unique key, delete); the migration pinned if edited by hand.
- Smoke: one MR story (a 1-for-10 reverse split of a run with three buckets: held at 07:30, Telegram Confirm, digest in new terms, a post-split
  sell booked) and one VR story (a 4-for-1 forward split mid-cycle: held, web Edit figures, ladder sent again in new terms).

## Agent docs and the design record

- New `docs/agentic_dev/shared/run-split-holds.md` (the hold rule, the answers table, the routes, Telegram, the take-back rule) with a row in
  `docs/agentic_dev/shared/README.md`.
- MR: `docs/agentic_dev/strategies/mr/` engine, booking, telegram, web and api topics as they change. VR: `docs/agentic_dev/strategies/vr/` books,
  method, telegram, web and api.
- `docs/agentic_dev/shared/split-notice.md`, `split-calendar.md` (the advance notice), `migrations.md` (0044), `AGENTS.md` (the shared table list).
- Design record lines in the MR, VR and shared `design-record.md`; followups `docs/superpowers/followups/2026-12-10-mr-vr-split-pause-followups.md`.
- `README.md` (the owner's document) line about #158 is reported in the followups for the owner (the build does not edit it).

## Deploy notes

- Migration 0044 (one table). The first start stores `splitHoldFrom`.
- After the deploy a split of an MR or VR ticker holds its runs: the owner answers on Telegram or the run page.

## Left to the builder

The names of the shared function, the repository and the router; the notification keys; where the pre-fill's close is read; how the MR digest
and the VR ladder message are re-sent after an answer within the existing senders; the split of new files under the 300-line rule.

## Left open

- The Korean texts to the owner's review (#224).
- `README.md`'s #158 line (the owner's document).
