# Testing: The smoke's step order
Scope: the twenty-one steps (and 5a, 5b, 8a, 11a and 19a) `scripts/e2e.ts` runs in order, each with its script and the topic file that describes it.
Read with: [README.md](README.md#the-operator-smoke) (what the smoke is), [e2e-broker.md](e2e-broker.md), [e2e-mr-vr.md](e2e-mr-vr.md), [e2e-ib.md](e2e-ib.md), [e2e-split.md](e2e-split.md), [e2e-candles.md](e2e-candles.md), [e2e-candles-health.md](e2e-candles-health.md), [e2e-confirm-checked.md](e2e-confirm-checked.md).
Main code: `scripts/e2e.ts`, `scripts/e2e-last-steps.ts`, `scripts/e2e-confirm-checked.ts`, `scripts/e2e-broker.ts`

## The step order
| # | What | Script | Doc |
| --- | --- | --- | --- |
| 1 | Login, a seeded mean-reversion run, a photo capture and its duplicate, the confirm, the morning digest | `scripts/e2e-mr-opening.ts` (`checkMrOpening`) | [e2e-mr-vr.md](e2e-mr-vr.md#the-mean-reversion-opening) |
| 2 | The planned cut-loss stops | `scripts/e2e-mr-cutloss.ts` (`checkPlannedStops`) | [e2e-mr-vr.md](e2e-mr-vr.md#cut-loss) |
| 3 | The web view model and an operator cancel | `scripts/e2e-mr-opening.ts`, `scripts/e2e-mr-order-cancel.ts` (`checkOrderCancel`) | [e2e-mr-vr.md](e2e-mr-vr.md#the-mean-reversion-opening) |
| 4 | A sell booked at a stop trigger | `scripts/e2e-mr-cutloss.ts` (`checkStopBooking`) | [e2e-mr-vr.md](e2e-mr-vr.md#cut-loss) |
| 5 | Order-type attribution and a future-dated fill | `scripts/e2e-mr-order-type.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#order-types-and-a-future-dated-fill) |
| 5a | Moving a sell to another bucket (orders untouched) and a manual buy into a chosen empty bucket | `scripts/e2e-mr-move-fills.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#moving-fills-and-a-buy-into-a-chosen-bucket) |
| 5b | A closed run's refusals | `scripts/e2e-mr-closed-run.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#a-closed-run-is-a-record) |
| 6 | Sim drafts | `scripts/e2e-mr-sim-drafts.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#sim-drafts) |
| 7 | Screenshot retention and the Vision review list | `scripts/e2e-vision-review.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#screenshot-retention) |
| 8 | Web screenshot upload | `scripts/e2e-web-upload.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#web-screenshot-upload) |
| 8a | Screenshot masking: a web upload and a Telegram photo stored masked, a read with no privacy answer refused | `scripts/e2e-masking.ts` (`checkMasking`) | [e2e-mr-vr.md](e2e-mr-vr.md#screenshot-masking) |
| 9 | The deterministic sim | `scripts/e2e-mr-sim.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#the-deterministic-sim) |
| 10 | Value Rebalancing | `scripts/e2e-vr.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#value-rebalancing) |
| 11 | VR screenshots | `scripts/e2e-vr-capture.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#vr-screenshots) |
| 11a | VR: Confirm checked on the view, a closed run is a record | `scripts/e2e-vr-closed.ts` (`checkVrClosedRun`) | [e2e-mr-vr.md](e2e-mr-vr.md#vr-confirm-checked-and-a-closed-run) |
| 12 | The dashboard | `scripts/e2e-dashboard.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#the-dashboard) |
| 13 | The fifteen Infinite Buying steps | `scripts/e2e-ib-stories.ts` | [e2e-ib.md](e2e-ib.md#the-fifteen-infinite-buying-steps-run-in-order) |
| 14 | The candle story: intraday candles, holds, the split calendar, the split recorder, candles for simulations, the simulator | `scripts/e2e-price-bars.ts` | [e2e-candles.md](e2e-candles.md#the-candle-story-runs-in-order) |
| 15 | The closes story: a gap backfilled, the paused-only re-check, a closed IB run's close day, the 19:00 and 07:30 lines, the final line | `scripts/e2e-closes.ts` | [e2e-mr-vr.md](e2e-mr-vr.md#the-closes-story) |
| 16 | IBSC: candles that disagree with the stored prices are dropped, a take-profit withdrawn, and a closed morning sends one message and no IB orders until "The market is open" is pressed | `scripts/e2e-ib-safe-candles.ts` | [e2e-candles.md](e2e-candles.md#ibsc-candles-in-other-terms-and-a-closed-morning) |
| 17 | CHLT: a ticker whose candle fetches fail (`failing` after four runs, one message), held for changed terms, released and told once | `scripts/e2e-candle-health.ts` | [e2e-candles-health.md](e2e-candles-health.md#chlt-a-failing-ticker-and-a-recovered-one) |
| 18 | RFZ: the split calendar's refusal of a list that lacks 8 of 13 upcoming rows, Keep, a stale press, Accept, the entries turning gone (called by step 17) | `scripts/e2e-split-calendar-refusal.ts` | [e2e-candles-health.md](e2e-candles-health.md#rfz-the-split-calendars-refusal) |
| 19 | SHMR, SHRT and SHVR (G15, #234): an MR run held for a listed 1-for-10 split, one held for a split with no readable ratio, and a VR run held for a recorded 4-for-1 split, answered on Telegram and on the web | `scripts/e2e-split-holds.ts` | [e2e-split.md](e2e-split.md#the-split-hold-stories) |
| 19a | SPAL: one 2-for-1 split pauses an MR, a VR and an IB run on one ticker; each is answered or resumed and gets one new list. SPST and SPPD: a list held back by an old price, and a pending split. SPJP: a price jump with no record. SPOW: a split entered and removed | `scripts/e2e-split-pause.ts` (`checkSplitPause`), `scripts/e2e-split-pause-late.ts`, `scripts/e2e-split-pause-jump.ts`, `scripts/e2e-split-pause-removed.ts` | [e2e-split.md](e2e-split.md#spal-one-split-over-three-strategies) |
| 20 | Confirm checked: CCVR (30 rungs on three screenshots, three typed fills `same`, booked 27 and cleared 3), CCMR (a correction applied and a fill deleted in one day, a refused second day rolled back), CCIB (an assumed day settled by ticks, then undone) | `scripts/e2e-confirm-checked.ts` (`checkConfirmChecked`) | [e2e-confirm-checked.md](e2e-confirm-checked.md) |
| 21 | BRK: runs on a broker account at Manual: the account, the run link, no upload, the close sweeps, broker rows in Pending, the routing ask on Telegram, retiring an account, the runtime WebSocket on loopback | `scripts/e2e-broker.ts` (`checkBrokerRuns`) | [e2e-broker.md](e2e-broker.md#brk-runs-on-a-broker-account-at-manual) |

`scripts/e2e.ts` calls steps 16, 17 and 19 as one line, through `scripts/e2e-last-steps.ts` (`checkLastSteps`), and steps 19a, 20 and 21 after it.

Each story's fakes (the price provider, the chart endpoint, the split calendar's list) are described with the story.
- Code: `scripts/e2e.ts` (`main`), `scripts/e2e-last-steps.ts` (`checkLastSteps`)
