# Shared subsystems: agent index

Scope: what every strategy uses: run status and run locks, the Telegram bot and the capture queue, the capture route and vision limits, vision review, prices and closes, recorded splits, intraday candles, the split calendar, the dashboard, the job schedule, the web shell and the migrations.

## Topics

| File | Covers | Main code |
| --- | --- | --- |
| [candles-store.md](candles-store.md) | Intraday candle storage: `price_bars` and `price_bar_tickers`, which candles are stored, `store`, the hold columns, `restart`, `remove`, the use dates, the split adjustment of stored candles. | `apps/server/src/db/repos-price-bars.ts` |
| [candles-collect.md](candles-collect.md) | The candle collector `collectBars`: its guards in code order, the split calendar's factor, holds and their release, outcomes, backfill. | `apps/server/src/market/price-bars.ts` |
| [candles-job.md](candles-job.md) | The candle job (34 runs, ticker list, takeover, the three IB steps after it), the daily candle notice, `barState` and `barWhy`, a ticker's life, the daily removal check. | `apps/server/src/pipeline/price-bars.ts` |
| [candles-ui.md](candles-ui.md) | The owner's list `barTickers`, the status and restart routes, the Settings candle table, the ready and collect routes for simulations. | `apps/server/src/http/routes/price-bars.ts` |

## Design record

- Intraday candles (30-minute candles of every session, 34 runs a trading day, the owner's list, split adjustment, the daily notice, the Settings table): `docs/superpowers/specs/2026-12-01-intraday-candles-design.md`, `docs/superpowers/plans/2026-12-01-intraday-candles.md`, `docs/superpowers/followups/2026-12-01-intraday-candles-followups.md`
- Candle holds (when a hold starts and ends, what it remembers, "Start again", the reasons under Behind and Nothing fetched): `docs/superpowers/specs/2026-12-01-candle-holds-design.md`, `docs/superpowers/plans/2026-12-01-candle-holds.md` (no followups file)
- Candles for simulations (IB simulator stage 1: the source `sim`, the ready and collect routes, removal of unused candles): `docs/superpowers/specs/2026-12-02-ib-sim-design.md` (section "Stage 1: candles for sims"), `docs/superpowers/plans/2026-12-02-ib-sim-candles.md`, `docs/superpowers/followups/2026-12-02-ib-sim-candles-followups.md` (also the measured time of the 730d backfill)
