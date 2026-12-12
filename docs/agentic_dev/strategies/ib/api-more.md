# IB: Routes (waiting rows, kept screenshots, sims)
Scope: one row per route of the waiting screenshot rows, the kept screenshots and the simulations under `/api/ib` (route file, domain function, success answer and the error answers in the order the code decides them), and the shared routes the IB pages use. The common rules of every `/api/ib` route (the session, `:id`, `ibFail`, the write codes) are in [api.md](api.md#common-rules).
Read with: [api.md](api.md), [pending.md](pending.md), [vision-review.md](vision-review.md), [sim.md](sim.md).
Main code: `apps/server/src/http/routes/ib-pending.ts`, `apps/server/src/http/routes/ib-vision-review.ts`, `apps/server/src/http/routes/ib-sim.ts`

## Waiting screenshot rows
| Method and path | Route file | Domain function | Success | Errors, in order |
| --- | --- | --- | --- | --- |
| `GET /api/ib/runs/:id/pending` ([the list](pending.md#the-list)) | `apps/server/src/http/routes/ib-pending.ts` | `listIbPending` | 200: the waiting rows by day, then id | 404 `not found` |
| `PUT /api/ib/runs/:id/pending/:pid` ([editing](pending.md#editing-a-waiting-row)) | `apps/server/src/http/routes/ib-pending.ts` | `editIbPending` | 204 | 404 (run or id); under the run lock 404 `not found`, 409 `ib-not-pending`; 422 `invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date`, `invalid-order-kind` (any date allowed, `afterClose` not read); 409 `ib-not-pending` (decided meanwhile) |
| `POST /api/ib/runs/:id/pending/:pid/confirm` ([a confirm](pending.md#a-confirm-books-the-row-as-a-typed-fill)) | `apps/server/src/http/routes/ib-pending.ts` | `parseSeen`, `confirmIbPending`, `sendChangedOrders` | 201 `{ fillId, resent, delivered }` | 404 (run or id); 422 `invalid-body` (no `seen`, or one of another shape; before the row is read); under the run lock 404 `not found`, 409 `ib-not-pending`, 409 `ib-pending-changed`; the row's typed-fill codes (`fill-date-in-future` for a row dated after today); the write codes; 409 `ib-not-pending` (the guarded flip) |
| `POST /api/ib/runs/:id/pending/confirm-all` ([the answer](pending-all.md#the-answer-of-confirm-all)) | `apps/server/src/http/routes/ib-pending.ts` | `confirmAllIbPending`, `sendChangedOrders` | 200 `{ confirmed, refused, skippedDuplicates, skippedUndated, skippedLabel, skippedSettledByHand, skippedClosedCycle, cycleEnds, cycleEndBlocked, resent, delivered }`; refusals are listed per row, not answered | 404 `not found`; 500 on an error that is no refusal, after the orders the booked days changed are sent |
| `POST /api/ib/runs/:id/pending/:pid/reject` ([a reject](pending.md#a-reject)) | `apps/server/src/http/routes/ib-pending.ts` | `rejectIbPending` | 204; optional body `{ keepImage }` | 404 (run or id); under the run lock 404 `not found`, 409 `ib-not-pending`; 409 `ib-not-pending` (decided meanwhile) |

- Code: `apps/server/src/http/routes/ib-pending.ts` (`ibPendingRouter`), `apps/server/src/domain/ib/pending.ts` (`listIbPending`, `editIbPending`, `parseSeen`, `confirmIbPending`, `rejectIbPending`), `apps/server/src/domain/ib/pending-all.ts` (`confirmAllIbPending`)
- Tests: `apps/server/test/http-ib-pending.test.ts`, `apps/server/test/http-ib-pending-confirm.test.ts`, `apps/server/test/http-ib-pending-confirm-all.test.ts`

## Kept screenshots
| Method and path | Route file | Domain function | Success | Errors, in order |
| --- | --- | --- | --- | --- |
| `GET /api/ib/vision-reviews` ([the routes](vision-review.md#the-ib-vision-review-routes)) | `apps/server/src/http/routes/ib-vision-review.ts` | `listKeptIb`, `visionReviewEntries` | 200 `{ entries }`, newest first, at most 1000 | none |
| `DELETE /api/ib/vision-reviews/:captureId` ([the routes](vision-review.md#the-ib-vision-review-routes)) | `apps/server/src/http/routes/ib-vision-review.ts` | `ibVisionReviewRepo.discard` | 200 `{ ok: true }` | 404 `not-found` (a malformed id, or a capture that is not kept, has no IB record or does not exist) |

- Code: `apps/server/src/http/routes/ib-vision-review.ts` (`ibVisionReviewRouter`), `apps/server/src/http/routes/vision-review-entries.ts` (`visionReviewEntries`, `KEPT_LIMIT`)
- Tests: `apps/server/test/http-ib-vision-review.test.ts`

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
These are not IB routes: `POST /api/captures` takes an IB run id as `runId` or the strategy `ib` (`docs/agentic_dev/shared/capture-and-bot.md`), `GET /api/captures/:id/image` serves a waiting row's or a kept screenshot, `GET /api/runs/:id/notifications` feeds the Alerts tab (`docs/agentic_dev/shared/notices.md`), `POST /api/split-calendar/:id/decision` dismisses a calendar entry from the expected-split banner (`docs/agentic_dev/shared/split-decisions.md`), `GET /api/price-bars/:ticker/ready` and `POST /api/price-bars/:ticker/collect` get a ticker ready for a sim (`docs/agentic_dev/shared/candles-ui.md`), and `GET /api/dashboard` values IB runs (`docs/agentic_dev/shared/dashboard.md`).
- Code: `apps/server/src/http/app.ts` (`createApp`)
