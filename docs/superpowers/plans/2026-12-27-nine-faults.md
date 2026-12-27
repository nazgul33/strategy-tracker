# Nine Faults Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the nine numbered faults that the documents check found, each with a test that fails before the fix.

**Architecture:** Four independent tasks with no shared source files, each on its own branch, merged into `fix/nine-faults`. Every fix goes where the wrong value is made, not where it shows. The documents that describe a fault as the app's behaviour change in the same commit as its fix.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB, React.

**Spec:** `docs/superpowers/followups/2026-12-26-mr-naming-followups.md`, "Suspected code faults" (the numbers below are its numbers).

## Global Constraints

- `AGENTS.md` holds: English only (Korean only in `ko` catalog strings), money in bigint myriadths, no source file over about 300 lines, every user-facing text in the en and ko catalogs, `packages/*` never import `apps/*`, commit style `fix:`.
- Test first: write the test, run it, see it fail for the reason the fault gives, then fix. A fault that a test cannot show is reported and not "fixed".
- Fix the numbered faults only. The followups' minor faults, wordings and stale comments stay, but for a comment on a line that a fix changes.
- No agent edits the followups file: the controller marks the faults fixed at the end.
- The owner will have more than one Infinite Buying run on a ticker: every Infinite Buying test of Task 2 has two runs on one ticker.
- `bun run typecheck`, `bun test` and the DB suite pass on every branch.

## Review Focus

- A served run gets its replacement orders twice, or gets them after 09:30: each run at most one replacement a day by itself, none from 09:30 on.
- A run already held or paused is told a second time about the same jump.
- An old mean-reversion or VR run whose creation day moves back a day may be held for a past split with fills on or after it, which is accepted because C8 blocks the answer for every run and the way out is to delete those fills, answer and book them again.
- A rebuilt mean-reversion state differs from the stored one where the owner did nothing wrong: replaying an unedited history gives the stored cash and buckets.
- An account is edited twice quickly, or removed while its new stream opens: one stream at most, none for a removed account.

---

### Task 1: Mean reversion's books and the split hold's creation day (faults 1, 2, 4)

**Files:**
- Modify: `apps/server/src/domain/mr/recompute.ts` (`rebuildState`), `apps/server/src/domain/mr/booking.ts`, `apps/server/src/domain/ny-time.ts`, `apps/server/src/domain/run-split-hold.ts`, `apps/server/src/wire/split-notice.ts`, `apps/server/src/wire/split-calendar-notice.ts`, `apps/server/src/pipeline/close-tickers.ts`, `apps/server/src/domain/mr/pending-view-items.ts`
- Docs: `docs/agentic_dev/shared/run-split-holds-books.md`, `docs/agentic_dev/shared/run-split-holds.md`, the mean-reversion booking and route topics, and every other topic that states the old behaviour

**Interfaces:**
- Produces: `createdOnNy(createdAt: string | undefined): ISODate | null` in `apps/server/src/domain/ny-time.ts`, the New York day of a stored UTC stamp, null when it is missing or unreadable.

- [ ] **Fault 1, test:** `rebuildState` with a buy of 5 shares and a `confirmed` answer `sharesBefore: 5, sharesAfter: 0, cashInLieuCents: 5000`: no held shares, the cash with the 5000 added, the tranche closed at 0; and through `answerSplit` then a recalculation: the stored state is unchanged and no `adjust` row is booked.
- [ ] **Fault 1, fix:** skip an answer only when it is `none`, has `sharesAfter` null, or has `sharesBefore` 0 (what an `auto` with no shares stores).
- [ ] **Fault 2, test:** `POST /api/mr/runs/:id/fills` with side `BUY`, `''` or missing: 422 `invalid-side`; price `0` or `-1`: 422 `invalid-price`; fee `-0.01`: 422 `invalid-fee`; a pending confirm with `price: '0'`: refused `invalid-price`. After each: no fill, no ledger row, the state unchanged, the pending row still waiting.
- [ ] **Fault 2, fix:** one check at the top of `bookUnlocked`, before any read or write, so every caller has it (use or extend `apps/server/src/domain/fill-fields.ts`). Add the `fillErr.*` texts in en and ko for a code the catalogs lack.
- [ ] **Fault 4, test:** a run with `createdAt` `2026-03-10 01:30:00` (21:30 on March 9 in New York) and a split of March 10: held. One created `2026-03-10 14:00:00`: not held. The same two through the recorded-split notice and the calendar notice.
- [ ] **Fault 4, fix:** the three places that cut the stamp use `createdOnNy`; the two private `createdOn` copies in `close-tickers.ts` and `pending-view-items.ts` give way to it. An unreadable stamp counts as created before the split, as today.
- [ ] **Fault 4, guard test:** a run created that evening with no shares before the split and a fill on its day is held (`answerAuto` answers null and `answerSplit` refuses `split-fills-after`, C8), and after the fill is deleted it is answered `auto` and the fill entered again gives the right books.

### Task 2: Infinite Buying's morning, two runs on one ticker (faults 5, 6)

**Files:**
- Modify: `apps/server/src/pipeline/close.ts` (`fetchCloseOutcome`), `apps/server/src/pipeline/ib-day.ts`, `apps/server/src/wire/ib-premarket.ts`, `apps/server/src/wire/ib-waiting-send.ts` and its callers' deps, `apps/server/src/http/routes/ib-reference.ts` when it can share the helper
- Docs: `docs/agentic_dev/strategies/ib/reference.md`, `docs/agentic_dev/strategies/ib/states-plan.md`, `docs/agentic_dev/strategies/ib/split-holds.md`, `docs/agentic_dev/strategies/ib/morning.md`, README's "unbooked days" part, and every other topic that states the old behaviour

**Interfaces:**
- Consumes: `storeReference` (answers `storedNow`), `holdSplitJumps`, `noticePremarketFraction`, `replaceProvisional`.
- Produces: the rule "whoever's own insert stores the day's price serves every active run on the ticker": hold the runs it shows a split on, tell a fractional move, replace the provisional orders of the others before 09:30.

- [ ] **Fault 5, test:** a row in `price_split_pending` for the ticker, the previous close stored, a provider that throws: the 04:30 pass sends no orders, writes the skipped day `split-pending`, and a later pass that records the split sends them. The same for "Try fetching the current price": 409 `ib-split-pending`.
- [ ] **Fault 5, fix:** in `fetchCloseOutcome`'s failed-fetch branch `splitsPending` is whether the ticker has a stored pending split. Only Infinite Buying reads `splitsPending`; confirm it.
- [ ] **Fault 6, tests, each with run A served provisional at 04:30 and run B still open on the same ticker:** (a) the 07:00 pass stores the price: A gets its replacement once, B its orders once; (b) the same at 09:30 or later: A gets nothing by itself, B its orders; (c) the price is a jump: A is paused with one message that says to cancel the sent orders, no replacement goes out; (d) the waiting orders' sender stores the price after a dismissal: as (a), and as (c) with a jump; (e) a second pass, and the candle step after it, send nothing more.
- [ ] **Fault 6, fix:** `finalizePass` takes its tickers from the runs still open and hands `finalizeReference` every listed run; `sendWaitingOrders` uses `storeReference` and, when its own insert stored the price, applies the same rule, never sending a run twice. Check every other caller of `storeReference` and `referencePrice` against the rule.

### Task 3: Infinite Buying's ended cycle and the withdrawn line (faults 7, 8)

**Files:**
- Modify: `apps/server/src/domain/ib/reverse-take-back.ts`, `apps/server/src/domain/ib/view.ts` with what feeds it, `apps/server/src/domain/ib/settings-check.ts`; `apps/server/src/db/schema-ib.ts`, a generated migration `0059`, `apps/server/src/db/repos-ib.ts`, `apps/server/src/domain/ib/repo-types-day.ts`, `apps/server/src/wire/ib-take-profit-notice.ts`
- Docs: `docs/agentic_dev/strategies/ib/reverse-settings.md`, `docs/agentic_dev/strategies/ib/states.md` ("Cycle", its take-back exception goes), `docs/agentic_dev/strategies/ib/telegram-take-profit.md`, `docs/agentic_dev/shared/migrations-2.md`, and every other topic that states the old behaviour

**Interfaces:**
- Consumes: `endedNow(morning, waiting, record)` with `ibSettleRepo.latestForCycle`.
- Produces: `IbDayNoticeRepo.put(runId, tradeDate, kind, price?: bigint | null)` and `IbDayNoticeRepo.get(runId, tradeDate, kind): Promise<{ price: bigint | null } | null>`.

- [ ] **Fault 7, tests:** a "next day" reverse change is pending, a sell-out typed the same day ends the cycle, the reverse settings are saved again. Then: the detail's `reverse.pending` is null and its values are the run's; the take-back answers `ib-cycle-closed` and the run's values stay; `checkIbSettings` answers `flip: null, deferrable: false`. With the write undone (the cycle open again) the pending change shows and can be taken back.
- [ ] **Fault 7, fix:** the three places decide with `endedNow`, the rule of the settings save.
- [ ] **Fault 8, test:** the take-profit is told at one price, changed orders with another take-profit price go out, the price is then no longer reached: the withdrawn line names the told price. A failed send puts the mark back with its price. A mark from before the migration (no price) is worded as today.
- [ ] **Fault 8, fix:** a nullable `price` column on `ib_day_notices`, of the type the other Infinite Buying prices have; the told line's price is stored with its mark. Generate the migration, do not write it by hand.

### Task 4: The live connection after an edit, and "Same" rows (faults 3, 9)

**Files:**
- Modify: `apps/server/src/wire/broker/live.ts`, `apps/server/src/wire/broker/accounts.ts`, `apps/server/src/wire/broker/wiring.ts`; `apps/web/src/components/pending/PendingReviewFooter.tsx`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Docs: `docs/agentic_dev/platforms/live-connection.md`, `docs/agentic_dev/platforms/accounts-and-secrets.md`, `docs/agentic_dev/shared/pending-review-web.md`, README's Pending tab part, and every other topic that states the old behaviour

**Interfaces:**
- Produces: `LiveConnections.reopen(accountId: number): Promise<void>`: at once the account's state is `down`, its stream is closed, and a new one opens when the account is still live; an account that is not live any more has no entry. The first `up` asks for one read of the account, as a reconnect does. Never rejects.

- [ ] **Fault 3, tests:** after an edit the state is `down` at once, a second stream is opened on the new session, then `up`, and one read is asked for; the old stream is closed; two edits in a row leave one open stream; a removed account leaves none and reads `off`; a failing open leaves `down` and the next sweep opens it; an edit answers without waiting for the platform's login.
- [ ] **Fault 3, fix:** `accounts.ts` tells the live connections after `sessions.drop` in `edit` and `remove`.
- [ ] **Fault 9, tests:** a view of one `same` row: the button is enabled, reads "Clear booked rows (1)", opens the confirm step that lists the row as cleared, and its press sends the group with nothing taken; afterwards the row is gone. No ticks and nothing to clear: disabled, "Confirm checked (0)". One tick and one `same` row: "Confirm checked (1)", as today. A blocked view stays disabled. Mean reversion, Value Rebalancing and Infinite Buying.
- [ ] **Fault 9, fix:** the button is on when `pressBodies` would send something: ticks, or rows the press clears. New key `pendingView.clear`: "Clear booked rows ({n})", with its Korean text.

### Task 5: Join and check

- [ ] Merge the four branches into `fix/nine-faults`; mark the nine faults fixed in the followups file, with this plan named; add the plan to the design records.
- [ ] `bun run typecheck`, `bun test`, the DB suite, `scripts/e2e.ts`.
- [ ] Whole-branch review by a fresh Opus reviewer, its findings fixed, then the PR.
