# VR: Routes
Scope: every HTTP route under `/api/vr`, one row each: route file, domain function, success answer and the error answers in the order the code decides them.
Read with: [method.md](method.md), [books.md](books.md), [capture.md](capture.md), [web.md](web.md), [states.md](states.md).
Main code: `apps/server/src/http/routes/vr.ts`, `apps/server/src/http/routes/vr-entries.ts`, `apps/server/src/http/routes/vr-pending.ts`, `apps/server/src/domain/vr/runs.ts`, `apps/server/src/domain/vr/booking.ts`, `apps/server/src/domain/vr/pending.ts`

## Common rules
`vrRouter` is mounted at `/api/vr`; every address needs the session, as the rest of `/api`. A body that is not JSON reads as `{}`. `:id` must be a canonical positive decimal (no sign, no leading zero) that is a safe integer and name a VR run (a run of another strategy has no `vr_runs` row): otherwise 404 `{ "error": "not found" }`, checked before anything else; an entry id (`:fillId`, `:cashId`, `:pid`) that is not such a decimal is the same 404. Errors are `{ "error": "<code>" }`: in the entry and pending routes a missing entry is 404 `not found`, the codes `vr-not-pending` and the split codes (`isSplitConflict`: `split-held`, `split-answered`, ...) are 409 and every other domain code 422 (`vrFail`); an error that is no domain error answers 500. Prices are myriadth strings, amounts cents.
- Code: `apps/server/src/http/routes/vr.ts` (`vrRouter`), `apps/server/src/http/routes/vr-entries.ts` (`vrRunParam`, `vrFail`, `vrRouteHelpers`), `apps/server/src/http/split-conflict.ts` (`isSplitConflict`), `apps/server/src/http/params.ts` (`parseId`), `apps/server/src/http/app.ts` (`createApp`, `jsonBig`)
- Tests: `apps/server/test/http-vr-runs.test.ts`

## Runs
| Method and path | Route file | Domain function | Success | Errors, in order |
| --- | --- | --- | --- | --- |
| `GET /api/vr/runs` ([books](books.md#the-books-are-computed-never-stored)) | `apps/server/src/http/routes/vr.ts` | `loadVrSummaries` | 200: every VR run, any status, ascending id: `id`, `name`, `ticker`, `status`, `costPpm`, `createdAt`, `initialVCents`, `settings`, `shares`, `poolCents`, `vCents` (null before cycle 1), `valueCents` (null without a stored close), `pendingCount` | none |
| `POST /api/vr/runs` ([starting a run](method.md#starting-a-run)) | `apps/server/src/http/routes/vr.ts` | `parseVrCreate`, `createVrRun` | 201 `{ id }` | 400 `invalid name`, `invalid ticker`, `invalid cashCents`, `invalid initialStockCents`, `invalid g`, `invalid formula`, `invalid bandPpm`, `invalid spendLimitPpm`, `invalid cycleDepositCents`, `invalid costPpm`; 409 `vr-name-taken` |
| `GET /api/vr/runs/:id` ([books](books.md#the-books-are-computed-never-stored), [ladder](method.md#what-is-left-of-the-ladder)) | `apps/server/src/http/routes/vr.ts` | `loadVrDetail` | 200 `{ run, today, lastClose, books, cycle, budgetLeftCents, buyInstruction, ladder, pendingCount }`: `books` `{ shares, poolCents, netInvestedCents, avgCost, evalCents, valueCents, profitCents }`, `cycle` the latest cycle (null before cycle 1) with `endDate` and `nextStart`, `ladder` `{ buy, sell, buyTotal, sellTotal }` | 404 `not found` |
| `PATCH /api/vr/runs/:id` ([run status](states.md#run-status)) | `apps/server/src/http/routes/vr.ts` | `setVrStatus` | 200 `{ ok: true }` | 404 `not found`; 400 `invalid status` (not `active`, `paused` or `closed`); 404 `not found` (gone under the run lock); 409 `invalid transition` |
| `POST /api/vr/runs/:id/settings` ([settings](method.md#changing-the-settings)) | `apps/server/src/http/routes/vr.ts` | `parseVrSettings`, `updateVrSettings` | 204 | 404 `not found`; 400 `invalid g`, `invalid formula`, `invalid bandPpm`, `invalid spendLimitPpm`, `invalid cycleDepositCents` (all five required); 404 `not found` (gone under the run lock) |
| `GET /api/vr/runs/:id/cycles` ([rolling](method.md#rolling-a-cycle-and-the-schedule)) | `apps/server/src/http/routes/vr.ts` | `cycleView` | 200: the cycles newest first, each with its stored figures, `endDate` and `nextStart` | 404 `not found` |

- Code: `apps/server/src/http/routes/vr.ts` (`vrRouter`), `apps/server/src/domain/vr/runs.ts` (`loadVrSummaries`, `parseVrCreate`, `createVrRun`, `loadVrDetail`, `setVrStatus`, `parseVrSettings`, `updateVrSettings`), `apps/server/src/domain/vr/view.ts` (`cycleView`, `VrRunSummary`, `VrRunDetail`)
- Tests: `apps/server/test/http-vr-runs.test.ts`

## Fills and cash movements
| Method and path | Route file | Domain function | Success | Errors, in order |
| --- | --- | --- | --- | --- |
| `GET /api/vr/runs/:id/fills` ([fills](books.md#fills)) | `apps/server/src/http/routes/vr-entries.ts` | `fillView` | 200: the fills newest first, each with `source` and `beforeCycle` | 404 `not found` |
| `POST /api/vr/runs/:id/fills` ([typing a fill](books.md#typing-a-fill)) | `apps/server/src/http/routes/vr-entries.ts` | `addVrFill` | 201 `{ id }` | 404 `not found`; 422 `invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date`, then under the run lock `fill-date-in-future`; 409 `split-held`, `split-answered`; 422 `vr-negative-shares`, `vr-too-large` |
| `PUT /api/vr/runs/:id/fills/:fillId` ([typing a fill](books.md#typing-a-fill)) | `apps/server/src/http/routes/vr-entries.ts` | `editVrFill` | 204 | 404 `not found` (run or id); under the run lock 404 `not found` (no such fill of the run); 422 `invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date`, `fill-date-in-future`; 409 `split-held`, `split-answered`; 422 `vr-negative-shares`, `vr-too-large` |
| `DELETE /api/vr/runs/:id/fills/:fillId` ([typing a fill](books.md#typing-a-fill)) | `apps/server/src/http/routes/vr-entries.ts` | `deleteVrFill` | 204 | 404 `not found` (run or id); under the run lock 404 `not found` (no such fill); 409 `split-answered`; 422 `vr-negative-shares`, `vr-too-large` |
| `GET /api/vr/runs/:id/cash` ([cash movements](books.md#cash-movements)) | `apps/server/src/http/routes/vr-entries.ts` | `cashView` | 200: the movements newest first, each with `cycleId` and `beforeCycle` | 404 `not found` |
| `POST /api/vr/runs/:id/cash` ([cash movements](books.md#cash-movements)) | `apps/server/src/http/routes/vr-entries.ts` | `addVrCash` | 201 `{ id }` | 404 `not found`; 422 `invalid-kind`, `invalid-amount`, `invalid-date`, `cash-date-in-future`, `invalid-note`, `vr-open-required` (kind `open`), then under the run lock `vr-too-large` |
| `PUT /api/vr/runs/:id/cash/:cashId` ([cash movements](books.md#cash-movements)) | `apps/server/src/http/routes/vr-entries.ts` | `editVrCash` | 204 | 404 `not found` (run or id); under the run lock 404 `not found` (no such movement); 422 `invalid-amount` (against the stored kind), `invalid-date`, `cash-date-in-future`, `invalid-note`, `vr-too-large` |
| `DELETE /api/vr/runs/:id/cash/:cashId` ([cash movements](books.md#cash-movements)) | `apps/server/src/http/routes/vr-entries.ts` | `deleteVrCash` | 204 | 404 `not found` (run or id); under the run lock 404 `not found` (no such movement); 422 `vr-open-required` (the opening cash), `vr-too-large` |

- Code: `apps/server/src/http/routes/vr-entries.ts` (`vrEntriesRouter`), `apps/server/src/domain/vr/booking.ts` (`addVrFill`, `editVrFill`, `deleteVrFill`, `addVrCash`, `editVrCash`, `deleteVrCash`)
- Tests: `apps/server/test/http-vr-fills.test.ts`, `apps/server/test/http-vr-cash.test.ts`, `apps/server/test/http-vr-split-gate.test.ts`

## Waiting screenshot rows
| Method and path | Route file | Domain function | Success | Errors, in order |
| --- | --- | --- | --- | --- |
| `GET /api/vr/runs/:id/pending` ([waiting rows](capture.md#waiting-rows)) | `apps/server/src/http/routes/vr-pending.ts` | `listVrPending` | 200: the waiting rows by trade date, then id | 404 `not found` |
| `POST /api/vr/runs/:id/pending/confirm-all` ([Confirm all](capture.md#confirm-all)) | `apps/server/src/http/routes/vr-pending.ts` | `confirmAllVrPending` | 200 `{ confirmed, refused: [{ id, error }], skippedDuplicates, skippedUndated }` | 404 `not found`; 500 on an error that is no domain error (rows booked before it stay booked) |
| `PUT /api/vr/runs/:id/pending/:pid` ([editing](capture.md#editing-a-waiting-row)) | `apps/server/src/http/routes/vr-pending.ts` | `editVrPending` | 204 | 404 `not found` (run or id); under the run lock 404 `not found` (no such row), 409 `vr-not-pending`; 422 `invalid-side`, `invalid-shares`, `invalid-price`, `invalid-fee`, `invalid-date`; 409 `vr-not-pending` (decided meanwhile) |
| `POST /api/vr/runs/:id/pending/:pid/confirm` ([confirming](capture.md#confirming-a-row)) | `apps/server/src/http/routes/vr-pending.ts` | `confirmVrPending` | 201 `{ fillId }` | 404 `not found` (run or id); under the run lock 404 `not found` (no such row), 409 `vr-not-pending`; 422 the typed-fill format codes on the row's values (in practice `invalid-shares`, `invalid-price`, `invalid-fee`), `fill-date-in-future`, `vr-negative-shares`, `vr-too-large`; 409 `vr-not-pending` (the guarded flip found it decided) |
| `POST /api/vr/runs/:id/pending/:pid/reject` ([rejecting](capture.md#rejecting-a-row)) | `apps/server/src/http/routes/vr-pending.ts` | `rejectVrPending` | 204 | 404 `not found` (run or id); under the run lock 404 `not found` (no such row), 409 `vr-not-pending`; 409 `vr-not-pending` (decided meanwhile) |

- Code: `apps/server/src/http/routes/vr-pending.ts` (`vrPendingRouter`), `apps/server/src/domain/vr/pending.ts` (`listVrPending`, `confirmAllVrPending`, `editVrPending`, `confirmVrPending`, `rejectVrPending`)
- Tests: `apps/server/test/http-vr-pending.test.ts`

## Shared routes the VR pages use
These are not VR routes: `POST /api/captures` takes a VR run id as `runId` or the strategy `vr` (`docs/agentic_dev/shared/capture-and-bot.md`), `GET /api/captures/:id/image` serves a waiting row's screenshot, `GET /api/runs/:id/notifications` feeds the Alerts tab for a run of any strategy (`docs/agentic_dev/shared/notices.md`), `GET /api/dashboard` values VR runs (`docs/agentic_dev/shared/dashboard.md`), `GET /api/runs/:id/split`, `POST /api/runs/:id/split-answers` and `DELETE /api/runs/:id/split-answers/:answerId` answer a VR run's id too ([the split routes](../../shared/run-split-holds-answer.md#the-split-routes)) and `POST /api/trigger/morning` runs the morning pipeline with its VR step (`docs/agentic_dev/shared/jobs.md`).
- Code: `apps/server/src/http/app.ts` (`createApp`), `apps/server/src/http/routes/runs.ts` (`runsRouter`), `apps/server/src/http/routes/vision-review.ts` (`visionReviewRouter`), `apps/server/src/http/routes/run-splits.ts` (`runSplitsRouter`)
