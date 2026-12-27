# IB: Simulator web pages
Scope: the simulator's pages: the form page `#/ib/sim`, the popup that gets a ticker ready, the result page `#/ib/sim/<id>` and the web files they stand on. The computation, the figures, the tables and the routes are in [sim.md](sim.md).
Read with: [sim.md](sim.md), [cycle-view.md](cycle-view.md), [web-index.md](web-index.md), [reverse.md](reverse.md).
Main code: `apps/web/src/pages/IbSim.tsx`, `apps/web/src/pages/IbSimRun.tsx`, `apps/web/src/components/ib/sim/`, `apps/web/src/api.ib.sim.ts`

## The form page
`#/ib/sim` (`apps/web/src/pages/IbSim.tsx`) is the form and the stored sims. The form has the ticker (checked by the owner list's rule, `SIM_TICKER_RE`), the range (by default a year back to the last finished trading day; `simRangeError` applies the server's rules on New York's today: from 730 days back to the last finished trading day), the settings fields of a run's create form, shared as `IbSettingsFields`, and the fee rate. The list (#, ticker, range, pool, result, created) has a delete button on each sim that asks once.

Pressing "Run simulation" reads `ready` for the ticker: a held ticker is refused on the form; when both candle steps are done, the daily prices and the sim run behind the button's busy state, a failure is shown on the form and success opens the result page; otherwise the popup opens. "Run again with these settings" on a result page opens `#/ib/sim?again=<id>`: the form filled in from that sim (an `again` that is not a positive integer opens the plain form). `apps/web/src/routes.ts` parses `#/ib/sim` as `{ page: 'ibSim', again? }` ([the addresses](../../shared/web-shell.md#addresses)).
- Code: `apps/web/src/pages/IbSim.tsx` (`IbSimPage`), `apps/web/src/components/ib/sim/ibSimForm.ts` (`SIM_TICKER_RE`, `simRangeError`, `simDefaults`, `simToday`), `apps/web/src/components/ib/IbSettingsFields.tsx` (`IbSettingsFields`, `formStateOf`), `apps/web/src/routes.ts` (`ibSimRoute`)
- Tests: `apps/web/src/pages/IbSim.test.tsx`, `apps/web/src/pages/IbSimRuns.test.tsx`, `apps/web/src/pages/IbSimList.test.tsx`, `apps/web/src/components/ib/sim/ibSimForm.test.ts`

## The popup "Getting {ticker} ready"
`IbSimPrepare` runs four lines, one request each, in order: 30-minute candles (the collect route with `30m`, which fetches `60d`), 1-hour candles (`1h`, `730d`), daily prices (`POST /api/ib/sims/daily-prices`) and the simulation (`POST /api/ib/sims`, which then opens the result page). A step that is done already is shown as done ("already stored"), a candle step or the daily prices step that ran shows the count stored, and a failed one shows its reason and "Try again", which resumes at that step (one run of the steps at a time). `ticker-held`, `unknown-symbol` and `no-candles` say their reason and offer only Close (`ibSimFailure`; a `market-data:` failure is worded as the provider not reached). A `ready` that says `held` starts no request at all: the popup's first line that would need one shows the `ticker-held` reason, with Close only.

The popup has Escape turned off (a stray key cannot cancel a long fetch). Cancel (Close once a line failed), the X and a click on the backdrop close it at once: no later step starts, the running request is not aborted, and the page reads its list again once it ends, so that a sim it stores shows.
- Code: `apps/web/src/components/ib/sim/IbSimPrepare.tsx` (`IbSimPrepare`, `initialLines`, `STEPS`), `apps/web/src/components/ib/sim/ibSimErrors.ts` (`ibSimFailure`, `NO_RETRY`)
- Tests: `apps/web/src/components/ib/sim/IbSimPrepare.test.tsx`

## The result page
`#/ib/sim/<id>` (`apps/web/src/pages/IbSimRun.tsx`; `apps/web/src/routes.ts` parses it as `{ page: 'ibSimRun', id }`) shows:
- the head line with the settings (`ib.sim.headLine`) and, from the settings, the reverse lines ([the simulator takes both values](reverse.md#the-simulator-takes-both-values));
- the figures: end value, result (money and percent of the pool), cycles with how many finished, deepest loss (percent and day, or "none"), days in reverse mode, fees;
- a note that the days before `first30mDay` are judged on 1-hour candles (`ib.sim.note1h`; left out when the first day is already a 30-minute one, and `ib.sim.noteNo30m` when no day had any);
- a line for a sim that stopped (`ib.sim.stoppedNoFunds`), and the link "Run again with these settings";
- the cycle table (`IbSimCycleTable`, the shared `IbCycleTable` with test ids `ibSim...`): the cycles oldest first, none open at first, the open one badged "open at the end" with "at the last close" after its result, no Sent column; a cycle opens into its days, [a page of `DAY_PAGE` at a time](cycle-view.md#the-shared-cycle-and-day-tables) (passed to the days route as `limit`), the Filled cell by `simFilledText`;
- a day opens into `IbSimDayDetail` (each date read once per table, a failed read asked again on retry): the state, shown by `IbLogState` as a run's day detail shows it but without the provisional note (`simulated`: its Telegram resend does not exist for a simulated day), the orders by `IbAssumedDayTable` with an outcome each (a flagged day shows the logged orders and the flag's text, a day that was not judged the logged orders, or `ib.logNoOrders` when its plan had none), the explanation by `IbExplain` (the plan's steps, then the assumed rows'), and the end-of-day books.

A 1-hour day whose reference is a stored 04:00 open is worded "04:00 open, 1-hour candle" (`simDayShown` turns the source into `premarket-1h`), and a 1-hour day that fell back to the last close stays "last close (provisional)". A sim that is not there shows `ib.sim.notFound` with a link back to `#/ib/sim`.
- Code: `apps/web/src/pages/IbSimRun.tsx` (`IbSimRunPage`, `headLine`, `candleNote`), `apps/web/src/components/ib/sim/IbSimCycleTable.tsx` (`IbSimCycleTable`), `apps/web/src/components/ib/sim/IbSimDayDetail.tsx` (`IbSimDayDetail`), `apps/web/src/components/ib/sim/ibSimText.ts` (`simFilledText`, `simDayShown`)
- Tests: `apps/web/src/pages/IbSimRun.test.tsx`, `apps/web/src/components/ib/sim/IbSimCycleTable.test.tsx`, `apps/web/src/components/ib/sim/ibSimText.test.ts`

## The web files
`apps/web/src/components/ib/sim/` holds the simulator's result tables and the popup (`IbSimCycleTable`, `IbSimPrepare`, `ibSimForm` and `ibSimText` have colocated tests): `IbSimCycleTable` and `IbSimDayDetail` (the result page's cycle table and day detail), `IbSimPrepare` (the popup), `ibSimErrors` (a failed step or request, worded), `ibSimForm` (the form's checks and defaults) and `ibSimText` (a day's "what filled", the 1-hour reference, the percent). The client is `apps/web/src/api.ib.sim.ts` with its types in `apps/web/src/api.ib.sim.types.ts`; the pages are keyed by `again` and by id in `apps/web/src/App.tsx`.
- Code: `apps/web/src/api.ib.sim.ts` (`createIbSimApi`), `apps/web/src/App.tsx` (`IbSimPage`, `IbSimRunPage`)
- Tests: `apps/web/src/api.ib.sim.test.ts`
