# The IB T rework: followups

Spec: `docs/superpowers/specs/2026-12-04-ib-t-rework-design.md`.

The other sections (deploy notes, where the build departs from the design, known limits, what is left open) are written in Task 12.

## Measured

Taken after Task 10, on the new rule (T a running figure of the cycle's fills, the normal budget cash divided by N − T, the optional price trigger for reverse mode), with the same script and the same price story as `docs/superpowers/followups/2026-12-03-ib-reverse-followups-followups.md`. The owner's bar is 500 ms at most per request.

```
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/measure-ib-routes.ts
```

The script made its scratch database `st_measure_<random>` and dropped it again (`SHOW DATABASES LIKE 'st_measure_%'` is empty afterwards). One warm-up, then 5 timed calls per route (the request through `app.request`, the body read, whole milliseconds):

| Route | Min ms | Max ms | Over 500 ms | Before (min / max) |
| --- | --- | --- | --- | --- |
| `POST /api/ib/runs/:id/settings/check`, threshold 125 (flips the order day) | 60 | 64 | no | 54 / 60 |
| `POST /api/ib/runs/:id/settings/check`, fee only | 43 | 53 | no | 40 / 53 |
| `GET /api/ib/runs/:id/cycles` | 41 | 75 | no | 51 / 69 |
| `GET /api/ib/runs/:id/cycles/1/days?offset=0&limit=10` | 97 | 118 | no | 109 / 123 |
| `GET /api/ib/runs/:id/cycles/1/days?offset=360&limit=10` | 102 | 114 | no | 104 / 134 |
| `GET /api/ib/runs/:id/cycles/1/days/2025-06-16` (the 365th day) | 41 | 57 | no | 30 / 42 |
| `GET /api/ib/runs/:id` (context) | 282 | 312 | no | 276 / 299 |
| `POST /api/ib/runs/:id/settings`, no key, no flip (context) | 43 | 61 | no | 39 / 52 |

The slowest route is the run page's own read, `GET /api/ib/runs/:id` (312 ms at most), as before; of the routes this work is about, the cycle view's day page at 118 ms. No route is over the bar, so none was optimized. The numbers moved by a few milliseconds either way, which is the noise of two runs of the script on one machine; the settings check with a flip is about 6 ms slower at its minimum (the check replays the proposal with the new rule, which carries T as a fraction), well inside the bar.

The price story is the one of the earlier measurement (731 trading days from 2024-01-02, the order day D is 2026-11-30, pool 1,000,000.00, 20 splits, take-profit 10%, fee rate 700 ppm, the default threshold), so the figures that depend on the rule moved: the plan for D is second-half, T 12.641, 197,531 shares (it was T 12.147, 317,622 shares), 118 reverse days in 2 stretches (it was 114), 731 days with fills, 3 open assumed days, 11,861 fills stored (the sim has 11,955; it was 11,563 and 11,657), 731 log rows, 178 candles of 30 minutes and 1,342 of 1 hour. The script's sanity check, that the run page's plan for D equals the sim's day D, passed.

Machine: Intel Core Ultra 5 250K Plus, 18 CPUs (`lscpu`), 64 GB memory; Bun 1.4.5; MariaDB 11.8.10 (the test container, same host).

Limits of the measurement are those of the earlier one: one price path, one `morning` row a day and no resends, one request at a time on a warm connection pool, in process, with no network in front of it.

## Smoke

`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts`: `e2e OK — 1346 assertions passed` at HEAD of Task 10 (1334 before this work, 12 more from the new step `scripts/e2e-ib-price.ts`).

Four existing smoke assertions were changed by Task 10:

- `scripts/e2e-ib.ts`, day 6: the `returned === true` clause is dropped and the label is now "day 6: normal mode again (second half): the close is above the line, the cash buys a share and T is 17.500" (the returned-from-reverse flag is gone).
- `scripts/e2e-ib-reverse.ts`, day 4: the `plan.returned === true` clause is dropped and the label is now "day 4: normal mode again (second half), with the normal lines" (the flag is gone).
- `scripts/e2e-ib-reverse-more.ts`, `takeBackOnDay4`: the expected `reverse` of the run detail gains `onPrice: false` in the value and in `pending` (`{ aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: R(5), aboveTenths: 180, isDefault: false, onPrice: false } }`).
- `scripts/e2e-ib-reverse-more.ts`, `carryOver`, "cycle 1 holds the moved change ...": the expected `pending` gains `onPrice: false` (`{ from: R(5), aboveTenths: 180, isDefault: false, onPrice: false }`).

The last two are shape-only (`onPrice` is the field `reverseView` gained; the values and the intent are unchanged).

## The demo seed

`bun run --cwd apps/web build`, then `bun scripts/demo-seed.ts st_demo_ib_t --at 2026-11-30T10:00:00-05:00`: `195 checks passed`, as the spec's prototype had (195 of 195), with no change to any `scripts/demo-seed*.ts` file (no check encoded the old T or budget). The scratch database was dropped afterwards (`SHOW DATABASES LIKE 'st_demo_ib_t'` is empty).
