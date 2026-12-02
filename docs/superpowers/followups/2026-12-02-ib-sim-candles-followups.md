# Candles for sims (IB sim, stage 1): followups

Spec: `docs/superpowers/specs/2026-12-02-ib-sim-design.md`. Plan: `docs/superpowers/plans/2026-12-02-ib-sim-candles.md`.

## Measured

Date: 2026-12-02. Machine: a developer machine against the real price provider, MariaDB 11 in Docker with its data directory in memory, so a disk-backed production store will be slower. Script: `scripts/measure-bar-backfill.ts` (each step is a fresh scratch database; fetch is `fetchIntradayBars`, store is `priceBarRepo.store`, both in the collector's own order).

| Run | Ticker | Size | Range | Candles | Fetch ms | Store ms |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | SOXL | 30m | 60d | 1818 | 207 | 26 |
| 1 | SOXL | 1h | 730d | 12126 | 677 | 134 |
| 2 | SOXL | 30m | 60d | 1818 | 182 | 27 |
| 2 | SOXL | 1h | 730d | 12126 | 883 | 141 |
| 3 | SOXL | 30m | 60d | 1818 | 143 | 35 |
| 3 | SOXL | 1h | 730d | 12126 | 249 | 149 |
| 4 | TQQQ | 30m | 60d | 1810 | 246 | 30 |
| 4 | TQQQ | 1h | 730d | 12091 | 1116 | 145 |

The largest fetch + store of any step was 1261 ms (TQQQ, 1h, 730d: 1116 ms fetch, 145 ms store), far under the 60-second line, so the 730d step does not need splitting.
