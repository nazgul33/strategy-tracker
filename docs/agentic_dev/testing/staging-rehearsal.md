# Testing: The staging split rehearsal (fake market, seed, redirect)
Scope: the rehearsal tools for staging only: the redirect setting, the fake market, the seed and the compose override; the owner's guide is the README section "Rehearsing a split in staging".
Read with: [../strategies/ib/split-holds.md](../strategies/ib/split-holds.md), [../strategies/ib/split-expected.md](../strategies/ib/split-expected.md), [../shared/split-calendar.md](../shared/split-calendar.md), [../shared/split-decisions.md](../shared/split-decisions.md), [tools.md](tools.md).
Main code: `apps/server/src/wire/market-fake.ts`

## MARKET_FAKE_URL sends the market requests to a fake
When `MARKET_FAKE_URL` is set, the server's global `fetch` is wrapped at start-up, right after `parseEnv` and before anything is wired. A request to `https://query1.finance.yahoo.com/` goes to `<base>/yahoo/<rest>` and one to `https://api.nasdaq.com/` goes to `<base>/nasdaq/<rest>`, with the path and query kept; a string URL and a `Request` (method, headers and body kept) are both handled. Every other address, including other Yahoo hosts and plain `http` ones, goes out unchanged. The start logs one line, `[main] market requests go to the fake market at <base>`. Unset or blank means `fetch` is not touched. The value is trimmed and loses its trailing slashes; a value that is not an `http` or `https` URL stops the start with `invalid environment: MARKET_FAKE_URL`. It is for staging only and is never set in production.
- Code: `apps/server/src/wire/market-fake.ts` (`fakeTarget`, `marketFakeFetch`, `installMarketFake`), `apps/server/src/wire/deps.ts` (`parseEnv`, `EnvConfig`), `apps/server/src/main.ts` (`installMarketFake`)
- Tests: `apps/server/test/market-fake.test.ts`, `apps/server/test/wire.test.ts`
- Spec: `docs/superpowers/specs/2026-12-19-staging-split-rehearsal-design.md`
