# The reverse-threshold follow-ups: followups

Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md`.

## Measured

Issues #209 (the settings check) and #215 (the cycle view) on a run whose one cycle has 730 trading days, before any change. The owner's bar is 500 ms at most per request. `scripts/measure-ib-routes.ts` (with `scripts/measure-ib-routes-seed.ts`; not part of the smoke) makes a scratch database `st_measure_<random>`, stores the simulator's own 731-day result through the real repositories, calls the routes through the real app in the same process and drops the database again:

```
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/measure-ib-routes.ts
```

The story keeps the shape of `ib-sim-scale.test.ts` but oscillates: 731 trading days from 2024-01-02 (the order day D is 2026-11-30), a daily wave of a period of ten days (up to 4% a day) on a drift that is -0.15% a day for 150 days, -0.9% for 120 (T goes into reverse mode), +0.25% for 160, -0.15% for 150 and -0.25% for the last 151, so that orders fill on most days through the last one and no price reaches the take-profit; 1-hour candles on the older days and 30-minute candles on the last 60; pool 1,000,000.00, 20 splits, take-profit 10%, fee rate 700 ppm, the default threshold. The sim gives one cycle, no stop and 731 days, of which 713 have fills, and 114 reverse days in 2 stretches. The fills and days before D minus three trading days are stored as settled, each day has a `morning` row, the three days before D (2026-11-24, -25 and -27) are neither settled nor booked and are 3 open assumed days (`pendingCount` 3), D has its sent row and its 04:00 candle only, and the clock is D at 10:00 New York. The run page's plan for D equals the sim's day D (second-half, T 12.147, 317622 shares).

One warm-up, then 5 timed calls per route (the request through `app.request`, the body read, whole milliseconds; two runs of the script gave the same picture, the second is shown):

| Route | Min ms | Max ms | Over 500 ms |
| --- | --- | --- | --- |
| `POST /api/ib/runs/:id/settings/check`, threshold 120 (flips the order day, `deferrable`) | 54 | 60 | no |
| `POST /api/ib/runs/:id/settings/check`, fee only | 40 | 53 | no |
| `GET /api/ib/runs/:id/cycles` | 51 | 69 | no |
| `GET /api/ib/runs/:id/cycles/1/days?offset=0&limit=10` | 109 | 123 | no |
| `GET /api/ib/runs/:id/cycles/1/days?offset=360&limit=10` | 104 | 134 | no |
| `GET /api/ib/runs/:id/cycles/1/days/2025-06-16` (the 365th day) | 30 | 42 | no |
| `GET /api/ib/runs/:id` (context) | 276 | 299 | no |
| `POST /api/ib/runs/:id/settings`, no key, no flip (context) | 39 | 52 | no |

No route is over the bar, so none is optimized (#209 and #215 need no change at this size).

Sizes: 731 days, 11,657 fills in the sim (11,563 stored: the settled ones; the other 94 are 63 assumed on the three open days and 31 the sim books on D itself, the order day the real run does not judge), 731 log rows, 178 candles of 30 minutes and 1,342 of 1 hour. Machine: Intel Core Ultra 5 250K Plus; Bun 1.4.5; MariaDB 11.8.10 (the test container, same host).

Limits of the measurement: the run has no `resend` rows (one `morning` row a day), one price path and one reverse threshold; a run with many resends a day would read more log rows per route. The numbers are for one request at a time on a warm connection pool, in process, with no network in front of it.
