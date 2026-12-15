# IB: Confirm checked
Scope: the IB side of the shared pending review: the view of a run's waiting rows and assumed days against its booked fills, one group per day. The press that writes a day is added with it (not described here yet).
Read with: [the shared view and press](../../shared/pending-review.md), [pending.md](pending.md), [assumed.md](assumed.md), [settles.md](settles.md).
Main code: `apps/server/src/domain/ib/pending-view.ts`, `apps/server/src/domain/ib/pending-view-assumed.ts`, `apps/server/src/http/routes/ib-pending.ts`

## A group is one day, both sides
`ibViewGroups(run, deps, parts, days?)` builds one group per day that has a waiting row or is an assumed day, oldest first; `days` keeps only those days (the press rebuilds one day). `parts` is the caller's read for the order day (the route's `openedParts`, a write's `beginWrite`). The group's key is the day and its `side` is null: every group has its buy lines first, then its sell lines, each side through its own pairing (a buy never pairs with a sell). `ibPendingView` answers `{ today, groups }`; `version` is `groupVersion(group, 'ib')`. A row with no date read is in the group of the one day its screenshot's dated rows carry (`undatedDayOf` over every waiting row), else of its stored `filledOn`; its `undated` tag has `placed` true for the first case.
- Code: `apps/server/src/domain/ib/pending-view.ts` (`ibViewGroups`, `ibPendingView`)
- Tests: `apps/server/test/ib-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D2, D6, D12)

## A day with screenshot rows pairs its rows with the day's booked fills
The left side is a waiting row, key `L<id>`, source `screenshot`, read through `listIbPendingPlaced` (labels, marks, `edited`, `cycleClosed`). Its tags: `ib-label` (the label, with `planShares` when it `differs` from the plan's shares), `books-as` (`bookKind`), `grown` (`grownFrom`), `mark` (`dupPrice`), `edited`, `undated`. `handOnly` is `undated` for a row with no date read. `disabled`: `after-today`, else `cycle-closed`; a row placed on its screenshot's day is judged by that day (`inEndedCycleOf`, the group's day against today), any other by its stored date. The right side is every fill of the run dated that day, both sides, key `R<id>`, source `typed`, `screenshot` or `assumed`, greyed `cycle-closed` when the fill is of a cycle that is not the latest or of a latest cycle that has ended; no run-closed greying (judged per write). Both sides' `orderKey` is the order price when it is known and above 0 (IB rows and fills store no ordered shares); no `link`. `linesOf` pairs and sets the shared flags ([shared](../../shared/pending-review.md#linesof-pairs-a-views-items-and-sets-the-shared-flags)).
- Code: `apps/server/src/domain/ib/pending-view.ts` (`ibViewGroups`), `apps/server/src/domain/ib/pending-list.ts` (`listIbPendingPlaced`, `inEndedCycleOf`)
- Tests: `apps/server/test/ib-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D3, D4, D5, D9, D13)

## An assumed day with no rows lists its orders
An assumed day is an unsettled day of the latest cycle's assumption that is open (a flagged day, or one with an assumed fill), the trading day before the order day (even when nothing is assumed filled on it), or the day not counted yet (`closePending`): `assumedDayOf(parts, day)` names it, null otherwise (`assumedDaysOf` lists them, as the plan lists them). With no waiting row its group's left side is `A<i>`, one per order of the day's `book` (`i` is its index there), badge and source `assumed`, priced at its assumed `fillPrice`, else its own order price, with the assumed fee. An order whose fill is booked (`outcome` `booked`: a booked take-profit stands in for it) is not offered; its booked fill is the line. The tag `assumed` carries `outcome`, `type`, `kind` and `closeSays` (`at-close` for a filled MOC, `close-le-limit` for a filled LOC buy, `high-lt-limit` for a limit sell that is not filled or whose limit is above a stored high). `handOnly` is `not-judged` for an order whose outcome is not `filled` and for every order of a flagged day; `disabled` is `no-fill-price` for an order with neither a fill price nor an order price (a MOC on the day not counted yet), a `new` line after its side's priced lines. The group's `assumed` head has `close`, `high`, `flag`, `notCountedYet`, and `nothing`: `handOnly` `not-judged` on a flagged day, `byNew` only on an unflagged day with a stored close where the prices say every order was not filled: its outcome is `not-filled`, `not-placed`, or `uncertain` with `closeSays` `high-lt-limit` (`saysNotFilled`). An `uncertain` order the high reached or no stored high judges, a `filled` order and a `booked` one make it false, so New never settles a possibly filled take-profit as not filled.
- Code: `apps/server/src/domain/ib/pending-view-assumed.ts` (`assumedDayOf`, `assumedDaysOf`, `assumedItems`, `assumedHead`, `saysNotFilled`), `apps/server/src/domain/ib/assumed.ts` (`assumption`, `isSettled`)
- Tests: `apps/server/test/ib-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D1, D5, D8, decision 12)

## An assumed order never pairs with a booked fill
An assumed order is a plan, not a fill. On an assumed day with no rows its lines are `new` (left only) and the day's booked fills (take-profit fills do not settle a day) are `booked only` lines; `pairGroup` does not run between them. Each side is ordered by price in its own order (buys high to low, sells low to high), the assumed order first on a tie. A typed fill of an assumed day therefore shows apart from its order.
- Code: `apps/server/src/domain/ib/pending-view-assumed.ts` (`unpairedLines`)
- Tests: `apps/server/test/ib-pending-view.test.ts`

## Rows replace the assumed orders of their day
When a day with waiting rows is also an assumed day, `replaced` lists every order of its `book` (`filled` is its outcome `filled`), greyed with no box. `unmatched` is the orders assumed filled that no row of the day names (side, kind, price and shares of its matched order), when a row would settle the day (a row whose matched order is not the take-profit: `settlesDay` of the old page); a flagged day has none.
- Code: `apps/server/src/domain/ib/pending-view-assumed.ts` (`replacedOrders`, `unmatchedFilled`)
- Tests: `apps/server/test/ib-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D7)

## The route answers the view
`GET /api/ib/runs/:id/pending/view` reads the parts first (`openedParts`, which may open the next cycle, as the list does) and answers 200 `{ today, groups }` through `jsonBig` (prices as decimal strings); 404 `not found` for an unknown or malformed id or a run of another strategy. It takes no lock for the answer.
- Code: `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`)
- Tests: `apps/server/test/ib-pending-view.test.ts`
- Spec: `docs/superpowers/specs/2026-12-14-confirm-checked-design.md` (D18)
