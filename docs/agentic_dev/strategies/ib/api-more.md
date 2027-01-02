# IB: Routes (owner's splits, waiting rows, kept screenshots, sims, market open)
Scope: one row per route of the owner's splits, the waiting screenshot rows, the kept screenshots, the simulations and "The market is open" under `/api/ib` (route file, domain function, success answer and the error answers in the order the code decides them), and the shared routes the IB pages use. The common rules of every `/api/ib` route (the session, `:id`, `ibFail`, the write codes) are in [api.md](api.md#common-rules).
Read with: [api.md](api.md), [split-owner.md](split-owner.md), [split-pairs.md](split-pairs.md), [pending.md](pending.md), [vision-review.md](vision-review.md), [sim.md](sim.md).
Main code: `apps/server/src/http/routes/ib-entries.ts`, `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/http/routes/ib-sim.ts`, `apps/server/src/http/routes/ib.ts`

## Owner's splits
| Method and path | Route file | Domain function | Success | Errors, in order |
| --- | --- | --- | --- | --- |
| `POST /api/ib/runs/:id/splits` ([the owner enters a split](split-owner.md#the-owner-enters-a-split)) | `apps/server/src/http/routes/ib-entries.ts` | `enterIbSplit`, `afterOwnerSplit` | 201 `{ id, applied: true, replaced }`; `today` too when the entry woke a run the split paused or [unblocked a jump](split-holds.md#the-web-answers-a-jump) | 404; 409 `ib-try-again` ([the ticker's locks](split-owner.md#every-run-on-the-ticker-is-locked)); 409 `ib-run-closed`; 422 `invalid-date`, `correction-date-in-future`, `ib-split-not-trading-day`, `invalid-ratio`, `invalid-note`; the lock; `ib-end-morning-closed` ([the end morning](splits.md#a-correction-dated-the-end-morning)); 422 `ib-split-before-fills` with `earliest` ([the bound](split-owner.md#a-split-is-dated-no-earlier-than-the-first-fill)); `ib-split-recorded`; `ib-split-near-recorded`; 409 `ib-split-answer-exists` (no matching `replaceAnswer`); 422 `ib-cycle-closed` (not replaceable); `checkWrite`'s own codes; `ib-split-breaks-run`; the held-back `ib-settle-first` or `ib-split-answer-first`; the cycle end; `ib-split-recorded` (another writer recorded the day) |
| `DELETE /api/ib/runs/:id/splits/:date` ([removing](split-owner.md#removing-an-owners-split)) | `apps/server/src/http/routes/ib-entries.ts` | `removeIbOwnerSplit`, `afterOwnerSplit` | 204, or 200 `{ paused }` when a due or pending split, or a price jump, near the day still stands and the run is paused; the body may carry `acceptCycleEnd` | 404; 409 `ib-try-again`; 409 `ib-run-closed`; 404 `not found` (no split that day); the lock; 422 `ib-split-not-removable` (a provider's row); `ib-split-answered`; `checkWrite`'s own codes; `ib-split-in-use`; `ib-split-ends-other-run`; the held-back refusal; the cycle end; `ib-split-not-removable` (the row was gone at the delete) |
| `POST /api/ib/runs/:id/splits/:ownerOn/merge` ([the owner decides a pair](split-pairs.md#the-owner-decides-a-pair)) | `apps/server/src/http/routes/ib-entries.ts` | `decideIbSplitMerge`, `afterSplitAnswer` | 204 for `merge` and `apart` | 404 (run, an `ownerOn` that is no real day); 422 `invalid-body`; 404 (no split within three trading days); under the ticker's locks 409 `ib-try-again`, 409 `ib-run-closed`, 409 `ib-split-no-pair`; for `merge`: 422 `ib-end-morning-closed` ([the end morning](splits.md#a-correction-dated-the-end-morning)), 409 `ib-split-merge-conflict`, the pressing run's lock and `checkWrite` codes, 422 `ib-split-in-use`, `ib-split-ends-other-run`, the held-back refusal, the cycle end; 409 `ib-split-no-pair` when the pair is gone at the write (either action) |

Each write that succeeds then sends the orders a morning skipped for a split ([the sender](split-after.md#the-waiting-orders-sender)). An entered and a removed split first [cancel the day](day-cancel.md#a-split-cancels-the-day) of each run whose sent orders the books no longer give.
- Code: `apps/server/src/http/routes/ib-entries.ts` (`afterOwnerSplit`), `apps/server/src/domain/ib/owner-split.ts` (`enterIbSplit`, `earliestSplitDay`), `apps/server/src/domain/ib/write-errors.ts` (`IbSplitTooEarlyError`), `apps/server/src/domain/ib/owner-split-remove.ts` (`removeIbOwnerSplit`), `apps/server/src/domain/ib/split-merge-run.ts` (`decideIbSplitMerge`), `apps/server/src/domain/ib/ticker-locks.ts` (`withTickerLocks`)
- Tests: `apps/server/test/http-ib-owner-split.test.ts`, `apps/server/test/http-ib-owner-split-bound.test.ts`, `apps/server/test/http-ib-owner-split-remove.test.ts`, `apps/server/test/http-ib-split-merge.test.ts`

## Waiting screenshot rows
| Method and path | Route file | Domain function | Success | Errors, in order |
| --- | --- | --- | --- | --- |
| `GET /api/ib/runs/:id/pending/view` ([the view](confirm-checked.md#the-route-answers-the-view)) | `apps/server/src/http/routes/ib-pending.ts` | `ibPendingView` | 200 `{ today, groups }`; the parts are read first (`openedParts`) | 404 `not found` |
| `PUT /api/ib/runs/:id/pending/:pid` ([editing](pending.md#editing-a-waiting-row)) | `apps/server/src/http/routes/ib-pending.ts` | `editIbPending` | 204 | 404 (run or id); under the run lock 404 `not found`, 409 `ib-not-pending`; 422 `invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date`, `invalid-order-kind` (any date from 1970-01-01, `afterClose` not read); 409 `ib-not-pending` (decided meanwhile) |
| `POST /api/ib/runs/:id/pending/confirm-checked` ([the route](confirm-checked.md#the-route-and-the-orders-answer)) | `apps/server/src/http/routes/ib-pending.ts` | `readPressBody`, `confirmCheckedIb`, `afterWrite` | 200 `{ days, ask, orders }`; a day's refusals are listed per key in `days[].refused`, not answered | 404 `not found`; 422 `invalid-body`; 500 on an error that is no refusal, after `afterWrite` ran for the written days |
| `POST /api/ib/runs/:id/pending/:pid/reject` ([a reject](pending.md#a-reject)) | `apps/server/src/http/routes/ib-pending.ts` | `rejectIbPending` | 204; optional body `{ keepImage }` | 404 (run or id); under the run lock 404 `not found`, 409 `ib-not-pending`; 409 `ib-not-pending` (decided meanwhile) |

- Code: `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`), `apps/server/src/domain/ib/pending.ts` (`editIbPending`, `rejectIbPending`), `apps/server/src/domain/ib/pending-view.ts` (`ibPendingView`), `apps/server/src/domain/ib/confirm-checked.ts` (`confirmCheckedIb`), `apps/server/src/domain/pending-press.ts` (`readPressBody`)
- Tests: `apps/server/test/ib-pending-view.test.ts`, `apps/server/test/http-ib-pending.test.ts`, `apps/server/test/http-ib-confirm-checked.test.ts`, `apps/server/test/http-ib-confirm-checked-books.test.ts`

## The market is open
| Method and path | Route file | Domain function | Success | Errors, in order |
| --- | --- | --- | --- | --- |
| `POST /api/ib/runs/:id/market-open` ([the press](market-closed.md#the-market-is-open)) | `apps/server/src/http/routes/ib.ts` | `openMarket` | 200 `{ outcome: 'sent' \| 'no-orders' \| 'not-needed' }`; no body is read | 404 `not found` (no run); 503 `off` (`openMarket` not wired) |

The run detail (`GET /api/ib/runs/:id`) has `marketClosed`: the outside calendar called today closed (the noted answer), the run is active, today's close has not passed (the order day is still today), and it has no `market-open` mark, no close part and no cancel mark for today.
- Code: `apps/server/src/http/routes/ib.ts` (`ibRouter`), `apps/server/src/wire/ib-market-open.ts` (`openMarket`), `apps/server/src/domain/ib/runs.ts` (`loadIbDetail`), `apps/server/src/domain/ib/view-types.ts` (`IbRunDetail`)
- Tests: `apps/server/test/http-ib-market-open.test.ts`, `apps/server/test/ib-market-open-held.test.ts`

## Kept screenshots
IB has no routes of its own for them: its page uses the shared `/api/vision-reviews` routes, the list and the summary with `?strategy=ib` and, by capture id, the delete, the sample reads, the test sample and the mask ([the routes](../../shared/vision-review.md#the-shared-routes-and-the-entry-shape), [the sample routes](../../shared/vision-samples.md#marking-and-masking-the-routes-and-the-popup), [IB's use](vision-review.md#ibs-use-of-the-vision-review-routes)). The old `/api/ib/vision-reviews` addresses are gone (404).

## Simulations
The sim routes answer 404 `not-found`; their 400s are `invalid <field>`.

| Method and path | Route file | Domain function | Success | Errors, in order |
| --- | --- | --- | --- | --- |
| `POST /api/ib/sims/daily-prices` ([daily prices](sim.md#routes-the-body-and-the-daily-prices)) | `apps/server/src/http/routes/ib-sim.ts` | `oneBarTicker`, `parseSimRange`, `readSimDaily` | 200 `{ ok: true, count }` | 400 `invalid ticker`, `invalid from`, `invalid to`, `invalid range`; 502 `market-data:<kind>` |
| `POST /api/ib/sims` ([run a sim](sim.md#routes-run-a-sim)) | `apps/server/src/http/routes/ib-sim.ts` | `parseIbSimBody`, `runIbSim` | 200 `{ id }` | 400 as above, then `invalid poolCents` and the settings' fields; 409 `ticker-held`; 409 `bars-not-ready`; 502 `market-data:<kind>`; 422 `not-enough-bars` |
| `GET /api/ib/sims` ([read and delete](sim.md#routes-read-and-delete)) | `apps/server/src/http/routes/ib-sim.ts` | `ibSimRepo.list` | 200: the sims newest first | none |
| `GET /api/ib/sims/:id` ([read and delete](sim.md#routes-read-and-delete)) | `apps/server/src/http/routes/ib-sim.ts` | `ibSimRepo.get`, `ibSimRepo.cycles` | 200: the sim with its cycles, no day | 404 (no whole number up to 2147483647, no sim) |
| `GET /api/ib/sims/:id/cycles/:seq/days` ([read and delete](sim.md#routes-read-and-delete)) | `apps/server/src/http/routes/ib-sim.ts` | `ibSimRepo.days` | 200 `{ days, total }`, ascending | 400 `invalid offset`, `invalid limit`; 404 (sim, cycle) |
| `GET /api/ib/sims/:id/days/:date` ([read and delete](sim.md#routes-read-and-delete)) | `apps/server/src/http/routes/ib-sim.ts` | `ibSimRepo.day` | 200: the light fields with `state`, `orders`, `explain`, `assumed`, `assumedExplain` | 404 (a date that is no real day, before any read; no such day) |
| `DELETE /api/ib/sims/:id` ([read and delete](sim.md#routes-read-and-delete)) | `apps/server/src/http/routes/ib-sim.ts` | `ibSimRepo.remove` | 204 | 404 |

- Code: `apps/server/src/http/routes/ib-sim.ts` (`ibSimRouter`, `failed`, `STATUS_OF`, `idOf`), `apps/server/src/sim/ib-sim-run.ts` (`runIbSim`, `parseIbSimBody`, `parseSimRange`, `readSimDaily`)
- Tests: `apps/server/test/http-ib-sims.test.ts`, `apps/server/test/http-ib-sims-read.test.ts`

## Shared routes the IB pages use
These are not IB routes: `POST /api/captures` takes an IB run id as `runId` (409 `account-run` for an account run) or the strategy `ib` (`docs/agentic_dev/shared/capture-upload.md`), `GET /api/captures/:id/image` serves a waiting row's or a kept screenshot, `GET /api/runs/:id/notifications` feeds the Alerts tab (`docs/agentic_dev/shared/notices.md`), `POST /api/split-calendar/:id/decision` dismisses a calendar entry from the expected-split banner (`docs/agentic_dev/shared/split-decisions.md`), `GET /api/price-bars/:ticker/ready` and `POST /api/price-bars/:ticker/collect` get a ticker ready for a sim (`docs/agentic_dev/shared/candles-ui.md`), and `GET /api/dashboard` values IB runs (`docs/agentic_dev/shared/dashboard.md`). The run page of an account run reads `GET /api/runs/:id/broker` and answers a question with `POST /api/runs/:id/broker/asks/:orderId` ([the routes](../../platforms/routes.md)), the create form lists `GET /api/broker/accounts`, and the create and sim forms read the default cost from `GET /api/settings`.
- Code: `apps/server/src/http/app.ts` (`createApp`)
