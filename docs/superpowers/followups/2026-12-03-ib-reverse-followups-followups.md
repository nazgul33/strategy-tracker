# The reverse-threshold follow-ups: followups

Spec: `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md`.

## Measured

Issues #209 (the settings check) and #215 (the cycle view) on a run whose one cycle has 730 trading days, before any change. The owner's bar is 500 ms at most per request. `scripts/measure-ib-routes.ts` (with `scripts/measure-ib-routes-seed.ts`; not part of the smoke) makes a scratch database `st_measure_<random>`, stores the simulator's own 731-day result through the real repositories, calls the routes through the real app in the same process and drops the database again:

```
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/measure-ib-routes.ts
```

The story is the shape of `ib-sim-scale.test.ts`: a close that falls 0.2% a day from 100.00, 731 trading days from 2024-01-02 (the order day D is 2026-11-30), 1-hour candles on the older days and 30-minute candles on the last 60, pool 1,000,000.00, 20 splits, fee rate 700 ppm, the default threshold. The sim gives one cycle, no stop and 731 days. The fills and days before D minus three trading days are stored as settled, each day has a `morning` row, the three days before D (2026-11-24, -25 and -27) are neither settled nor booked, D has its sent row and its 04:00 candle only, and the clock is D at 10:00 New York. The run page's plan for D equals the sim's day D (second-half, T 12.890, 119784 shares).

One warm-up, then 5 timed calls per route (the request through `app.request`, the body read, whole milliseconds; two runs of the script gave the same picture, the second is shown):

| Route | Min ms | Max ms | Over 500 ms |
| --- | --- | --- | --- |
| `POST /api/ib/runs/:id/settings/check`, threshold 127 (flips the order day, `deferrable`) | 42 | 51 | no |
| `POST /api/ib/runs/:id/settings/check`, fee only | 29 | 44 | no |
| `GET /api/ib/runs/:id/cycles` | 45 | 54 | no |
| `GET /api/ib/runs/:id/cycles/1/days?offset=0&limit=10` | 64 | 81 | no |
| `GET /api/ib/runs/:id/cycles/1/days?offset=360&limit=10` | 64 | 80 | no |
| `GET /api/ib/runs/:id/cycles/1/days/2025-06-16` (the 365th day) | 24 | 32 | no |
| `GET /api/ib/runs/:id` (context) | 182 | 214 | no |
| `POST /api/ib/runs/:id/settings`, no key, no flip (context) | 32 | 43 | no |

No route is over the bar, so none is optimized (#209 and #215 need no change at this size).

Sizes: 731 days, 7,840 fills (every one of the sim's), 731 log rows, 178 candles of 30 minutes and 1,342 of 1 hour. Machine: Intel Core Ultra 5 250K Plus; Bun 1.4.5; MariaDB 11.8.10 (the test container, same host).

Limits of the measurement: the story's price keeps falling, so after 2025-11-20 no order of the run fills (the last fill is a one-share main buy, the plan stays second-half at T 12.890 for the last year) and the three unsettled days have no assumed fill; a run with fills on its last days, many `resend` rows per day or reverse-mode days would cost more per route than this one. The numbers are for one request at a time on a warm connection pool, in process, with no network in front of it.
