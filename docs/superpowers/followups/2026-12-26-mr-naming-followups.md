# Mean-reversion naming and the documents check: followups

Plan: `docs/superpowers/plans/2026-12-26-mr-naming.md`. PR 1 (#315) renamed the files and exports, PR 2 (#316) moved the API under `/api/mr`, PR 3 checked every document against the code. PR 3 changed no code: the documents then described what the code did, the faults below included. A fix changes its topic file with it.

## Suspected code faults (all nine fixed)
Fixed by `docs/superpowers/plans/2026-12-27-nine-faults.md`; the texts below describe the code before it. What was left: `docs/superpowers/followups/2026-12-27-nine-faults-followups.md`.

"Reproduced" means that a throwaway test showed it; "read" means that it was found by reading the code and not run.

1. A split answer with 0 shares after it is lost on a recalculation (reproduced). `apps/server/src/domain/mr/recompute.ts`, `rebuildState`: `!a.sharesAfter` skips a confirmed answer with 0 shares too, so a later fill edit, delete, move or recalculation brings the shares from before the split back and drops the cash in lieu. Only a mean-reversion run that held less than one new share in all. `docs/agentic_dev/shared/run-split-holds-books.md` changes with the fix.
2. `POST /api/mr/runs/:id/fills` checks too little (`side` reproduced, the rest read). `apps/server/src/http/routes/mr-runs-books.ts` with `apps/server/src/domain/mr/booking.ts`: `BUY` books as a sell and is recalculated as a buy; a price of 0 or below and a negative fee are taken, and so is such a price as the override of a pending confirm (`apps/server/src/domain/mr/confirm-pending.ts`). The web forms send none of these.
3. The live broker connection reads "up" with no stream after an account edit (reproduced). `apps/server/src/wire/broker/live.ts`, `ensure` returns early after the session was dropped, until the next sweep's end or a restart. That the stream comes back only then is a known limit of `docs/superpowers/followups/2026-12-21-trading-platforms-pr3-followups.md`; that the panel says "up" meanwhile is not. The sweeps still bring the fills in.
4. The split hold takes a run's creation day in UTC (read). `apps/server/src/domain/run-split-hold.ts`, `apps/server/src/wire/split-notice.ts` and `apps/server/src/wire/split-calendar-notice.ts` cut the stored timestamp, where `apps/server/src/pipeline/close-tickers.ts` takes the New York day. A run created in the New York evening is not held for a split whose trading day is the very next calendar day (created on a Friday evening, it is still held for a Monday's split).
5. The passes of the Infinite Buying morning job (04:30 and later) do not read the stored pending splits (read). `planRun` in `apps/server/src/pipeline/ib-day-run.ts` knows only what a pass's own price request answered, so with the provider unreachable, the previous close stored, no open calendar entry and no suspicious price, orders go out on the old share basis. "Resend" and the run page read `price_split_pending`.
6. Two or more Infinite Buying runs on one ticker: a run served with provisional orders can miss its replacement and its pre-market split hold (read). A pass from 07:00 (`apps/server/src/pipeline/ib-day.ts` gives `finalizePass` only the runs not served) or the waiting orders' sender (`apps/server/src/wire/ib-waiting-send.ts`) stores the day's price for another run, and the candle step then finds it stored. The run page then shows that the orders differ, and "Resend" sends them.
7. "Take back" of a reverse change works on a cycle that an accepted write has ended, until its end morning (read). `apps/server/src/domain/ib/reverse-take-back.ts` does not use `endedNow`, so it can overwrite a reverse setting saved since. `apps/server/src/domain/ib/settings-check.ts` can ask "now or next day" for the same cycle, where the choice does nothing.
8. The take-profit withdrawn line names the price of the newest order list, which can differ from the price that was told (read). `apps/server/src/wire/ib-take-profit-notice.ts`, `withdrawalsLocked`.
9. A Pending view whose only rows are "Same" (already booked) cannot be confirmed (read). `apps/web/src/components/pending/PendingReviewFooter.tsx` disables "Confirm checked" at 0 ticks, while the same footer says that those rows are cleared from waiting and `pressBodies` in `apps/web/src/components/pending/pendingTicks.ts` would send them. Reject removes them.

## Minor faults
- `POST /api/mr/runs` stores the ticker as sent: no trim, upper case or length check, unlike the VR and IB creates; over 16 characters is likely a 500.
- `apps/server/src/domain/vr/capture-match.ts`, `typedNoOp`: after a press stamped a typed market fill, another market order at the same price and shares is marked as a possible duplicate.
- `apps/server/src/domain/ib/settle-undo.ts`, `lastSettleView` does not look at a cycle that has ended, which the undo refuses; no ordinary path to that state was found.
- `apps/server/src/wire/broker/live.ts`, local `kindOf` logs only `BrokerError` where `apps/server/src/domain/broker/error-kind.ts` keeps the kind.
- `vr-pending-changed` (`apps/server/src/http/routes/vr-entries.ts` and both web catalogs) is thrown by nothing.
- With masking on, a vision setup error on a Telegram capture answers only that the picture could not be checked, with no model, address or error (`apps/server/src/wire/capture-queue-mask.ts`); perhaps intended.
- A waiting row from before reads were recorded is offered "Keep for review" on Reject, but the kept list needs a `vision_reviews` row, so such a picture is kept and never listed.
- Three DB test files make their own run ids instead of using `freshRunIds`.
- The kit clock of `scripts/e2e-ib-kit.ts` stays at UTC-5 after daylight saving starts, so later stories run an hour off their labels.
- `prod_helpers/run_staging_container.sh` stops `stratagy_tracker_staging`; the owner's staging container is `strategy_tracker_staging`. Compose replaces the container all the same.

## Wording for the owner to decide
- `visionReviewDeleteWarning` (en, ko) says that the record is deleted with the picture; only the picture is.
- `vr.rejectedHint` names the cap of 50 only for a run with no cycle; a cycle's list has it too.
- `broker-late-fill` gives the order's trade date as the day the app closed it.
- `bars-released` says that prices agree with the stored candles, also where nothing was compared.
- The broker panel calls a fractional or `other` order "not assigned to a run yet"; the app never assigns one.
- The vision settings' "Connected: {model}" can name a model that was not tried when the field is empty (`apps/web/src/components/settings/VisionSection.tsx`).
- The bot answers `/help` with "help" and `/start` with "ok" (`packages/telegram/src/i18n-digest.ts`).
- `settings.bars.restartBody` says that candles come back from 08:00; a run before 08:00 already fetches the last 5 days.
- `splitHold.text.unread` with 0 shares points at "Edit figures", which is hidden then (`apps/web/src/components/SplitHoldBanner.tsx`).
- "Resend" on a run blocked by a split answers `ib-nothing-to-send`, whose text names none of the real reasons; only from a stale page (`apps/server/src/http/routes/ib-log.ts`).
- `README.md` has only short mentions of broker accounts and no section on setting them up.

## Stale comments
- Server: `sweepSplits` in `apps/server/src/pipeline/split-sweep.ts`; `applyAnswer` in `apps/server/src/domain/split-calendar-types.ts`; `ViewItem.apart` in `apps/server/src/domain/pending-view.ts`; `settleByHandLocked` in `apps/server/src/domain/ib/settle.ts`; `acceptsEnd` in `apps/server/src/domain/ib/cycle-end.ts`; `autoMergeSplit` in `apps/server/src/domain/ib/split-merge-run.ts`; `apps/server/src/domain/ib/cycle-days.ts` on an ended cycle's stored close; the "takes no lock" of `apps/server/src/http/routes/ib-pending.ts`; the "cannot fund one share a split" of `nextCycle` in `apps/server/src/domain/ib/cycles.ts`.
- Web: `apps/web/src/components/ib/IbSettleUndo.tsx`, `apps/web/src/components/ib/IbPendingPanel.tsx`, `apps/web/src/components/pending/PendingRowActions.tsx`, `apps/web/src/components/pending/usePendingList.ts`, `useKeepAsk`.
- Tests and scripts: `apps/server/test/fresh-run-ids.ts`; the headers of `scripts/e2e-vr-capture.ts`, `scripts/e2e-split-holds.ts`, `scripts/e2e-ib-assumed-end.ts`, `scripts/e2e-ib-fills.ts` and the last-steps comment of `scripts/e2e.ts`; "the last Infinite Buying step" in `scripts/e2e-ib-reverse.ts`, `scripts/e2e-ib-price.ts`, `scripts/e2e-ib-candles.ts`, `scripts/e2e-ib-split-morning.ts` and `scripts/e2e-ib-split-amend.ts`; the header of `scripts/e2e-split-calendar-ib.ts` (entering a split by hand does send); the bucket count in `scripts/e2e-confirm-checked-mr.ts`.

## A rule, not a fault
- A notice counts as told once a copy is recorded (`apps/server/src/wire/broadcast.ts`); one that Telegram did not deliver is not sent again and stands in the web's Alerts. Comments that speak of "a line that reached nobody" mean this.

## Names kept
- `repos.runRepo` and `repos.fillRepo` are mean reversion's, beside `vrRunRepo` and `ibRunRepo`; renaming them touches nearly every server file.
- `booking-fakes.ts`, `http-runs-broker.test.ts`, `runDetail.ts` and `fillDialog.ts` (web test fixtures) and the methods of the web's `api` client keep their names.
- `apps/server/src/wire/split-cycles.ts` and `apps/web/src/components/pending/PendingReviewAssumed.tsx` serve only Infinite Buying, with no `ib` in the path.
