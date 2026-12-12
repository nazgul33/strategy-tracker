# VR: Books
Scope: the books of a VR run computed from its fills and cash movements, typed fills and cash movements with the checks every write gets, and late or edited entries.
Read with: [method.md](method.md), [capture.md](capture.md), [states.md](states.md), [web.md](web.md), [api.md](api.md).
Main code: `packages/strategies/src/value-rebalancing.ts`, `apps/server/src/domain/vr/booking.ts`, `apps/server/src/domain/vr/view.ts`, `apps/server/src/domain/vr/repo-types.ts`, `apps/server/src/db/repos-vr.ts`, `apps/server/src/db/schema-vr.ts`

## The books are computed, never stored
A VR run's books (shares, Pool) are computed from `vr_fills` and `vr_cash_moves` on every read, never stored, so an edit or a delete can never leave them out of step. The cost of a fill is `roundDiv(price × shares, 100)` cents.
- `shares` = shares bought − shares sold;
- `Pool` = the sum of the cash movements − buy cost − fees + sell proceeds;
- `netInvested` = the sum of the cash movements of every kind but `adjust` (dividends and interest are not invested money, so they show up as profit);
- `avgCost` = `roundDiv((buy cost − sell proceeds) × 100, shares)` in myriadths, null while shares are 0 or less;
- with the ticker's newest stored close (any date): `E` = `roundDiv(shares × close, 100)`, value = `E + Pool`, profit = value − net invested; all three are null until a close is stored.

A negative Pool is allowed (the books must be able to follow the broker) and the run page flags it. The runs list and the dashboard read the same books. A run that answered a split reads them through its answers: [A split answer](#a-split-answer).
- Code: `packages/strategies/src/value-rebalancing.ts` (`vrBooks`, `avgCost`, `fillCostCents`, `evalCents`), `apps/server/src/domain/vr/view.ts` (`booksOf`, `lastCloseOf`, `buildVrDetail`, `buildVrSummary`), `apps/server/src/domain/vr/runs.ts` (`loadVrDetail`, `loadVrSummaries`)
- Tests: `packages/strategies/test/value-rebalancing.test.ts`, `apps/server/test/vr-view.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Books)

## A split answer
`vrBooks(fills, moves, splits)` takes the splits the run's answers make (`vrSplitsOf`: every answer but `none`, `auto` included; `VrSplit` is `{ effectiveOn, sharesAfter, cashInLieuCents }`). With splits the shares are the latest split's `sharesAfter` plus the net of the fills dated on or after its day (the fills before it count only through that balance), and the Pool adds every `cashInLieuCents`; costs, proceeds, fees and net invested are the fills' and moves' as before, so the average cost reads cost over shares in the new terms. No stored row changes: every reader passes the run's answers (the run page and the list, `/status` and `/orders`, the morning step, the dashboard, and every write check). [The VR reading](../../shared/run-split-holds-books.md#the-vr-reading) has the cycle and the ladder.
- Code: `packages/strategies/src/value-rebalancing.ts` (`vrBooks`, `VrSplit`), `apps/server/src/domain/vr/split-read.ts` (`vrSplitsOf`), `apps/server/src/domain/vr/view.ts` (`booksOf`)
- Tests: `packages/strategies/test/vr-books-split.test.ts`, `apps/server/test/vr-split-read.test.ts`
- Spec: `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md` (decision 5)

## Fills
A fill (`vr_fills`) has a side (`buy` or `sell`), shares, a price in myriadths, a fee in cents, a trade date `filled_on`, a source (`manual` for a typed fill, `capture` for a confirmed screenshot row) and `order_price`: the order price read from the screenshot, copied from the waiting row at confirm; a typed fill may carry one too (see below), else null; editing a fill never changes its source. The repository lists a run's fills by trade date, then id; `GET /api/vr/runs/:id/fills` answers them newest first, each with `beforeCycle` (see below).
- Code: `apps/server/src/db/schema-vr.ts` (`vrFills`), `apps/server/src/domain/vr/repo-types.ts` (`VrFillRow`, `VrFillRepo`), `apps/server/src/domain/vr/view.ts` (`fillView`)
- Tests: `apps/server/test/db-vr.test.ts`, `apps/server/test/http-vr-fills.test.ts`

## Typing a fill
`parseVrFillBody` reads the body in this order, each failure a 422 with its code:
- `side`: `buy` or `sell`, else `invalid-side`;
- `shares`: a whole number above 0 that fits an INT, else `invalid-shares`;
- `price`: a USD string with at most 4 decimals, above 0 and at most `Number.MAX_SAFE_INTEGER` myriadths, else `invalid-price` (checked before the automatic fee is computed, so a huge price is never `invalid-fee`);
- `fee`: absent or null means the automatic fee `feeCents(price, shares, costPpm)` (`roundDiv(price × shares × costPpm, 100000000)` cents, with the run's trade cost); a typed fee is a USD string of 0 or more, rounded to the cent; either must fit an INT, else `invalid-fee`;
- `filledOn`: a real `YYYY-MM-DD` day on or after `1970-01-01`, else `invalid-date`;
- `orderPrice` (optional): read by `parseOrderPriceField`: absent keeps the stored one on an edit (a new fill gets null); null, an empty string and 0 clear it (store null); a positive USD string gives myriadths; anything else is `invalid-order-price` (422). The waiting-row edit and confirm read the same parse; a typed order price lets the screenshot matcher tell the fill from another rung's at the same price.

Then, under the run lock: a trade date after today (New York) is `fill-date-in-future`; the split gate refuses `split-held` or `split-answered`, answered 409 ([the VR gate](../../shared/run-split-holds-books.md#the-vr-reading)); a change after which the share total of all the run's fills (whatever their dates: the books are not checked day by day; with an answer, the answered balance plus the fills dated on or after its day) is below 0 is `vr-negative-shares`; books that leave the safe integer range are `vr-too-large` (every later read would fail). The checks run in this order: the date, the gate, the share total (`checkTotal`: the share sign first, read with price and fee zeroed, so an oversell is `vr-negative-shares` even when its cost is unsafe; then `vr-too-large` when the books overflow), then the books with the cash movements (`checkBooks`: `vr-too-large`). A new fill is stored with source `manual`. An edit first needs the fill (404 before the body is read), then applies the same checks to the run's fills with this one replaced. A delete needs the fill and runs the gate (only `split-answered`: a held run may delete, so the owner can clear the fills an answer waits on) and the share and size checks without it.
- Code: `apps/server/src/domain/vr/order-price-field.ts` (`parseOrderPriceField`), `apps/server/src/domain/vr/booking.ts` (`parseVrFillBody`, `checkNewVrFill`, `checkFillDate`, `checkTotal`, `checkBooks`, `addVrFill`, `editVrFill`, `deleteVrFill`), `apps/server/src/domain/split-gate.ts` (`vrSplitGate`), `packages/core/src/money.ts` (`feeCents`, `parseUsd`)
- Tests: `apps/server/test/http-vr-fills.test.ts`, `apps/server/test/http-vr-split-gate.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Books: Rules)

## Cash movements
A cash movement (`vr_cash_moves`) has a kind, a signed amount in cents, a date `moved_on`, an optional note and `cycle_id` (set only on the deposit or withdrawal the morning job books at a roll). The kinds and their signs:
- `open`: the opening cash, above 0; written when the run is created, never added or deleted by hand (`vr-open-required`), but its amount, date and note can be edited;
- `deposit`: above 0;
- `withdraw`: below 0;
- `adjust`: anything but 0 (dividends, interest and anything else that moves broker cash).

An add reads the kind first (`invalid-kind` for any other value), then the amount (a whole number that fits an INT, with the kind's sign, else `invalid-amount`), the date (`invalid-date`, also for a day before `1970-01-01`, then `cash-date-in-future` for a day after today), the note (a string of at most 255 characters, else `invalid-note`; an empty one is stored as null), and only then refuses `open` with `vr-open-required`. An edit keeps the movement's kind and checks the amount against it. Under the run lock every add, edit and delete checks that the books stay in the safe integer range (`vr-too-large`); a negative Pool is allowed. A cash movement is money and is never gated by a split: it is writable on any date, held or answered, and its books are read through the answers. The route lists the movements newest first, each with `beforeCycle`.
- Code: `apps/server/src/domain/vr/booking.ts` (`parseCashFields`, `addVrCash`, `editVrCash`, `deleteVrCash`), `apps/server/src/db/schema-vr.ts` (`vrCashMoves`), `apps/server/src/domain/vr/view.ts` (`cashView`)
- Tests: `apps/server/test/http-vr-cash.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Books)

## Writes take the run lock; a closed run refuses them
Every write of fills, cash movements, waiting rows and settings is serialized per run with `withRunLock`; reads are not locked. Under the lock every fill and cash write (add, edit, delete) call `requireOpenVrRunNow` first, which reads the run again (a close that took the lock after the route read it still refuses; a run gone is 404) and whose fresh row the write then uses; the settings update (`updateVrSettings`) reads the run again with its own `repo.get` under the lock (a run gone answers false, 404) and then calls `requireOpenVrRun` on that row: a closed run answers 409 `run-closed` and changes nothing. A paused run still takes them. Rejecting a waiting row stays allowed on a closed run.
- Code: `apps/server/src/domain/run-lock.ts` (`withRunLock`), `apps/server/src/domain/vr/booking.ts` (`addVrFill`, `addVrCash`), `apps/server/src/domain/vr/closed.ts` (`requireOpenVrRun`, `requireOpenVrRunNow`), `apps/server/src/domain/vr/runs.ts` (`updateVrSettings`)
- Tests: `apps/server/test/http-vr-fills.test.ts`

## Idempotency keys on typed fills and cash
`POST /api/vr/runs/:id/fills` and `POST /api/vr/runs/:id/cash` read the optional `Idempotency-Key` header (`parseIdempotencyKey`); one that is not 1 to 64 letters, digits or hyphens is 400 `invalid-idempotency-key`, checked before the body. Without the header the POST behaves as it always did. With it, `addVrFill` and `addVrCash` call `withVrIdempotency` under the run lock, after the closed check (a closed run answers 409 `run-closed` even for a replay) and before the entry's own checks: a key this run has stored with the same route and the same body (`sha256` of `JSON.stringify(body)`) answers the stored id with 201 and books nothing, even when that entry was deleted since; the same key with another route or body is 409 `idempotency-key-reused`; a new key is stored by `vrFillRepo.insert` or `vrCashRepo.insert` in the same transaction as the entry, so a refused or failed write leaves no key. A key is per run. Every keyed POST and the start-up sweeps delete the keys stored more than 24 hours ago (`sweepVrIdempotency`; a failing sweep is logged and never fails the write). The web client sends the header when `addFill` or `addCash` gets `opts.idempotencyKey`.
- Code: `apps/server/src/domain/vr/idempotency.ts` (`parseIdempotencyKey`, `withVrIdempotency`, `sweepVrIdempotency`), `apps/server/src/domain/vr/booking.ts` (`addVrFill`, `addVrCash`), `apps/server/src/db/repos-vr.ts` (`vrFillRepo`, `vrCashRepo`), `apps/server/src/domain/vr/repo-types.ts` (`VrIdempotencyWrite`), `apps/server/src/wire/boot-sweeps.ts` (`runBootSweeps`), `apps/web/src/api.vr.ts` (`createVrApi`)
- Tests: `apps/server/test/http-vr-idempotency.test.ts`, `apps/server/test/db-vr.test.ts`, `apps/web/src/api.vr.test.ts`

## The size of a cycle's money
A cycle's derived money is BIGINT: `v_cents`, `band_min_cents`, `band_max_cents`, `open_pool_cents`, `buy_budget_cents`, `eval_cents` and `pool_before_cents` hold values the engine computes (V grows by the Pool and the deposit, the band and the budget follow it), so they are not held to the INT range an owner input is. The columns an owner types stay INT and keep their checks (`invalid-shares`, `invalid-fee`, `invalid-amount`): a fill's shares and fee, a cash movement's amount, a run's `initial_v_cents` and `cycle_deposit_cents`, a cycle's `deposit_cents`. The driver reads a BIGINT column as a JS number (`mode: 'number'`), and the books' safe-integer check (`vr-too-large`) bounds the sums.
- Code: `apps/server/src/db/schema-vr.ts` (`vrCycles`), `apps/server/src/domain/vr/repo-types.ts` (`VrCycleRow`)
- Tests: `apps/server/test/db-vr.test.ts`, `apps/server/test/migration-sql-vr-fixes.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-12-vr-fixes.md` (ruling 2)

## Late and edited entries
Shares and Pool always reflect every entry. A cycle's V, band, lots, budget and opening numbers are fixed when it opens and are not recomputed when an older entry is added, edited or deleted later; each cycle row keeps the inputs of its V (`prev_close`, `eval_cents`, `pool_before_cents`, G, formula, `deposit_cents`, `v_kept`), so a recalculation could be added later without a data change. A fill or a cash movement dated before the latest cycle's start date carries `beforeCycle: true` (false while there is no cycle), and the web marks it. A fill booked after a cycle opened but dated before its start uses no rung and no budget ([what is left of the ladder](method.md#what-is-left-of-the-ladder)). A late fill, an opening fill deleted and entered again, or an opening fill edited leaves the book apart from the cycle's opening: the run detail then carries `cycleDrift` `{ expectedShares, openShares }`, `expectedShares` being the book's shares less the net of the counted fills (booked after the cycle opened and dated on or after its start) and `openShares` what the cycle opened with; it is null when the two agree, when the run has no cycle, and from the moment a split answer created after the cycle changes the shares until the next cycle opens (the comparison is not meaningful then, and it stays null for the rest of the cycle; the same answers `cycleThroughAnswers` reads through). Nothing is recomputed: the page only shows the difference. A fill view carries `inOpen` (dated on or after the latest cycle's start with an id at most its `openFillId`; false without a cycle), which the web uses to warn before deleting such a fill. A fill view carries `orderPrice` (the order's limit price, read from the screenshot or typed; null when none was read or typed).
- Code: `apps/server/src/domain/vr/view.ts` (`fillView`, `cashView`, `cycleFills`, `buildVrDetail`), `apps/server/src/domain/vr/drift.ts` (`cycleDrift`, `countsInCycle`), `apps/server/src/domain/vr/split-read.ts` (`answersAfterCycle`), `apps/server/src/db/schema-vr.ts` (`vrCycles`)
- Tests: `apps/server/test/vr-view.test.ts`
- Spec: `docs/superpowers/specs/2026-11-25-vr-core-design.md` (Late and edited entries)
