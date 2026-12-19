# Staging split rehearsal: followups

Spec: `docs/superpowers/specs/2026-12-19-staging-split-rehearsal-design.md`. Plan: `docs/superpowers/plans/2026-12-19-staging-split-rehearsal.md`. Branch `feat/staging-split-rehearsal`.

## Known limits
- The import order of `installMarketFake` in `apps/server/src/main.ts` is not the order of the neighbouring imports.
- No test for a padded `MARKET_FAKE_URL` (`apps/server/test/market-fake.test.ts`).
- No test that a `Request` to another host passes through unchanged (`apps/server/test/market-fake.test.ts`).
- No parsed-candle test on an early-close day or a summer (daylight time) day (`scripts/staging-market-yahoo.test.ts`).
- `tradingDaysBetween` in the Yahoo answers (`scripts/staging-market-yahoo.ts`) is unbounded for `period1=0`.
- The fake market has no upstream timeout: Bun's 10 s idle limit cuts a stalled request, and the app's own 15 s timeout passes through.
- `list` applied again for the same ticker and day moves the listing to the end of the list.
- The damaged-file stop of `serve` (`scripts/staging-market.ts`) is smoke-tested only.
- A non-ok Nasdaq answer's body is not cancelled (`scripts/staging-market-server.ts`).
- Ratios compare exactly: `report 4:2` against a reported 2:1 is refused (`scripts/staging-market-state.ts`).
- The seed's probe refusal says "Nothing was written." although a probe that reached a different fake may store bars for the throwaway ticker (`scripts/staging-seed.ts`).
- The seed's run filter has no test with a `Rehearsal ...` run on another ticker (`scripts/staging-seed.test.ts`).
- A partial close failure of the seed does not repeat the runs already closed: each close is logged (`scripts/staging-seed.ts`).
