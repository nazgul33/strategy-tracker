# Staging split rehearsal: design

Date: 2026-12-19. Issues: #194 (split calendar against the real world), #228 (G2 split holds: the first live pre-market jump).

## Intent and why

A real split of a tracked ticker is rare. The owner does not want the first one to also be the first time the split paths run
outside tests. He wants a dress rehearsal in staging, the docker image production runs, with staged data. The checks of
#194 and #228 should then pass there on purpose, without waiting for a real split to happen. After that, he can close
those boxes.

Staging (`docker-compose.staging.yml`, its own compose project, database and host port 8009) reads prices and split
reports from the real Yahoo and Nasdaq, on the real clock. No real feed will show a pre-market jump or a split report on
demand. The rehearsal therefore needs a fake market the owner can drive.

## Goals

The owner can rehearse each of the following in staging, step by step, and see the real messages in Telegram and the
real screens on the web:

1. **#228: a pre-market jump after the orders went out.**
   - The run's orders go out at 04:30 New York.
   - Later that morning the pre-market price jumps as a 2-for-1 split would move it, with no split reported.
   - The run is held, with one hold message that carries the "cancel" line, and no replacing orders follow.
   - Then the provider reports the split. The hold is released, and the day's orders go out with the "replace" line.
2. **#228: a jump seen before any orders went out.** The hold message comes without the "cancel" line, and no orders are
   sent.
3. **#194: a run blocked by a listed split.**
   - The calendar lists the split a day ahead, which sends the advance message.
   - On its day the run is skipped with `ib-skipped-split-expected`.
   - The run page shows the banner, with "Enter the split" filled with the calendar's day and ratio.
   - When the provider reports the split, the orders go out by themselves.
   - The banner's other ways out ("Fix shares and price", "The calendar is wrong: dismiss", "Resend") can be tried on a
     second blocked morning, or on another run.
4. **#194: the decision screens with real causes.**
   - "Needs your decision" items: changed prices with no split reported (held candles, "Start again" and its dialog), a
     reported ratio that differs from the listed one, and a listed split the provider never reports.
   - Their buttons, the "Split calendar" table's states with "Dismiss" and "Take back", and the candle table's stopped
     rows.
   - All of it in Korean as well.
5. **A written step-by-step guide**, so the owner can run each rehearsal alone, reset, and run it again.

**One morning holds rehearsals 1 to 3** (the controller's call; the owner should not have to spend three mornings):
- Each rehearsal has its own ticker and run: `STGA` for rehearsal 1, `STGC` for rehearsal 2 and `STGB` for rehearsal 3.
  `STGE` is a second run blocked by a listed split, for "The calendar is wrong: dismiss".
- Their steps do not collide: `STGC` jumps before 04:30 while `STGA` stays quiet until its orders are out.
- Rehearsal 3's advance message comes from a calendar read the day before (12:15 or 20:15 New York).
- `STGB` also jumps on its split day. On a real split day the pre-market already trades on the new basis. Without the
  jump, the day's stored price would stay on the old basis. The recorded split would then halve the last close, and the
  run would be held for a jump right after its block ends.
- Rehearsal 4 needs no morning. It runs at any weekday hour while the candle job runs (04:33 to 21:03 New York), on
  three tickers in the owner's candle list, with no runs: `STGD` (changed prices), `STGF` (a reported ratio that
  differs from the listed one) and `STGG` (a listed split the provider never reports).
- Another morning means seeding again.

## Non-goals

- A fake clock. The owner chose the real clock: the morning rehearsals run on a weekday, between 04:15 and 07:30 New
  York (10:15 to 13:30 in Spain in winter).
- Faking Telegram. Staging has its own bot: the owner put its token and chat id in `.env.staging`. It is not the
  production bot.
- A rehearsal of mean reversion or Value Rebalancing splits.
- A rehearsal of the two-day "stale calendar" line. Unit tests already cover it, and staging cannot wait two days.

## Anti-goals (a failure even if the rehearsal works)

- Any change of production behaviour while the new setting is unset. With the setting unset, the server's `fetch` must be
  exactly the global one.
- Any write to the production database or the production bot. A script or setting that could point at production by
  mistake is a failure.
- Faking anything in the app itself beyond where its market requests go: no special cases in the domain code.

## Constraints

- Project rules (`AGENTS.md`):
  - `fetch` is injectable;
  - no source file over about 300 lines;
  - money in bigint myriadths;
  - user-facing copy only in the en/ko catalogs (this design adds none);
  - docs updated in the same commit (agent docs fact format; the checker must pass);
  - commit style.
- The fake market must answer in the shapes the real parsers read, so that the real code paths run:
  - Yahoo's `v8/finance/chart`: daily bars with split events (`packages/market-data/src/yahoo.ts`), the last close
    (`range=10d`), the pre-market price (1-minute, `includePrePost`), and the 30-minute and 1-hour candles with their
    session windows (`packages/market-data/src/intraday.ts`, ranges `5d`, `60d` and `730d`);
  - Nasdaq's `api/calendar/splits` (`packages/market-data/src/split-calendar.ts`).
- Prices must stay consistent across requests until a step changes them. The candle collector compares the closes it
  stored with the ones it fetches again, and holds a ticker whose terms change (`apps/server/src/market/price-bars.ts`).
- The staging app runs in a container. The fake market runs on this Mac and is reached at `host.docker.internal`
  (Docker Desktop).

## Approaches

1. **A fake market server, with the app's market requests sent to it in staging only (chosen).** A small scripted
   server answers as Yahoo and Nasdaq for made-up tickers, and passes every other request through to the real hosts. The
   app gets one setting that redirects those two hosts; production never sets it. This is the only approach that lets a
   jump and a split report happen, so every step of #228 and #194 runs. It is reusable for later release rehearsals.
   Cost: a small code change in the app and a review.
2. **Staged data only, no code.** Seed staging's database and edit stored prices and calendar rows by hand, on a real
   ticker. It covers the browser screens and the blocked morning, but not a real jump or a split report. Edited prices
   trip the candle checks, and a hand-inserted split skips the recorder's adjustments, notices and releases. Rejected:
   it misses #228's core.
3. **A fake market and a fake clock.** It runs at any hour, but it is more code and touches every scheduled job, so it is
   riskier. The owner chose the real clock.

## What is decided

### D1. The redirect

- A new environment variable, `MARKET_FAKE_URL` (for example `http://host.docker.internal:8790`), is parsed by
  `parseEnv`. It must be an `http` or `https` URL; anything else stops the start with the variable named, as other bad
  values do.
- When it is set, `main` replaces `globalThis.fetch` before anything is wired. The replacement sends every request to
  `https://query1.finance.yahoo.com/...` to `<MARKET_FAKE_URL>/yahoo/...`, and every request to
  `https://api.nasdaq.com/...` to `<MARKET_FAKE_URL>/nasdaq/...`. The path, query, method, headers and body are kept.
- Every other request is untouched: Telegram, the vision endpoint, and the calendar cross-check at
  `howmanytradingdays.com`.
- `main` logs one line at start naming the fake URL.
- When the variable is unset, `globalThis.fetch` is not touched. A test pins this.
- The packages are not changed. They already default to the global `fetch`.

### D2. Compose (the controller's call)

- `docker-compose.staging.yml` and `.env.staging` are the owner's untracked files (`.gitignore` ignores
  `docker-compose.*.yml*` and `.env*`). The rehearsal does not edit them.
- A tracked override file at the repository root, `staging-rehearsal.compose.yml`, adds what a rehearsal needs to the
  staging `app` service. Its name does not match the ignore rule.
  - It sets `MARKET_FAKE_URL: ${MARKET_FAKE_URL:?set in .env.staging for a rehearsal}`.
  - It adds `extra_hosts: ["host.docker.internal:host-gateway"]`. Docker Desktop has this by default; it is needed on
    Linux.
- A rehearsal starts staging with both files:
  `docker compose -f docker-compose.staging.yml -f staging-rehearsal.compose.yml --env-file .env.staging up -d --build`.
- Started without the override, staging runs as it does today, on the real market.
- The owner adds one line to `.env.staging`, `MARKET_FAKE_URL=http://host.docker.internal:8790`, and the guide says so.
- `docker-compose.prod.yml` and `docker-compose.yml` are not touched.

### D3. The fake market

The fake market is `scripts/staging-market.ts`, run on the Mac with Bun, from the repository root.

- **Its tickers:** it serves exactly the made-up tickers `STGA` to `STGG`, plus probe tickers (`STGP` and six letters
  or digits) for the seed's guard. Any other ticker is passed through.
- **Prices:** each ticker has deterministic daily closes and consistent 30-minute and 1-hour candles. The history is
  long enough for every range the app asks: 730 trading days of 1-hour candles. Base prices are in even cents, so a
  2-for-1 split halves them exactly. The same request gives the same answer until a step changes the ticker.
- **Steps:** a command sent to the running server, for example
  `bun --no-env-file scripts/staging-market.ts jump STGA 2:1`, changes one ticker. A step is dated: it applies to New
  York's today unless `--on <date>` names another trading day.
  - `normal` (the default): the pre-market price and the 04:00 candle equal the last close.
  - `quiet`: on that day, no pre-market price and no pre-market candle. The 04:30 pass then sends provisional orders on
    the last close.
  - `jump <n>:<d>`: from that day on, prices move as an n-for-d split would, pre-market included. The days before are
    unchanged and no split is reported.
  - `report [<n>:<d>]`: the split of that day (the jump, or a new one with the ratio given) is reported. The answers
    carry the split event, and the whole history is adjusted by it, as Yahoo does.
  - `drift <factor>`: every price is multiplied by the factor, with no split event. The candle collector then holds the
    ticker ("prices changed").
  - A reported split and a drift stay for good: they are the ticker's history, which the app has stored by then. Undoing
    them would make every stored price disagree with the provider. So `normal` only clears that day's `quiet` and an
    unreported jump.
- **The calendar:**
  - `list <ticker> <date> <n>:<d>` adds an entry to the Nasdaq answer, and `unlist` removes it.
  - The answer is the real Nasdaq list, fetched with the request's headers, with the fake entries added. This keeps
    staging's stored real entries listed, so a read is not refused.
- **Everything else is passed through** to the real host, path and query unchanged, so staging's runs on real tickers
  keep working.
- **The state** (each ticker's step and the listed entries) survives a restart of the fake.
- `status` prints each ticker's steps, the listed entries and when the app last asked for each ticker.
- `reset --yes` wipes the whole state. It is only for a fresh staging database, and seeding again does not need it.

### D4. The staged runs

`scripts/staging-seed.ts` creates the rehearsal runs through staging's own HTTP routes. It logs in with the password,
creates the runs, and books fills, so the data is built the way the owner would build it.

- **The runs:** one Infinite Buying run each on `STGA`, `STGC`, `STGB` and `STGE`.
  - A run starts on the day it is created, and a fill cannot be dated before that. So the seed runs on a trading day
    before the rehearsal, and the rehearsal is the next trading day. The seed books one buy dated its own day, so each run
    holds shares on the rehearsal morning, with no unsettled or assumed day left.
  - The best time is after 15:00 New York (21:00 in Spain), when no orders go out that day. Seeded earlier, the new
    runs get that day's orders from the next half-hourly pass, which is harmless.
  - The seed stores about two months of daily prices for every rehearsal ticker (`POST /api/ib/sims/daily-prices`), as
    a ticker in real use has. `STGG`'s "not seen" item needs prices from before its entry's day.
  - It adds `STGD`, `STGF` and `STGG` to the owner's candle list (`PUT /api/settings`, keeping the tickers already there).
  - It sets the next morning in the fake market: `STGA` quiet; `STGC` and `STGB` jump 2:1; `STGB`, `STGE` and `STGF`
    listed 2:1 on that morning; `STGG` listed 2:1 five trading days back. On the morning, the owner types only the live
    steps.
  - `--close-only` closes the rehearsal runs and does nothing else, so they send nothing more after a rehearsal.
- **Guards (the controller's call):** the seed must never write to production.
  - It takes `--url`, default `http://127.0.0.1:8009` (the host port in the owner's staging compose file).
  - It refuses port 8008 (production) and any host that is not the loopback address.
  - The decisive guard comes before any write. Through the server, it asks for the daily prices of a fresh probe ticker
    that only the fake market serves. The server must answer them, and the fake market must have seen that request. A
    server on the real market, production included, answers 502 for the probe and stores nothing.
- **Seeding again** closes the earlier rehearsal runs and creates a fresh set with new names. Earlier rehearsals stay as
  closed records.

### D5. The guide

- The owner's step-by-step guide is a new section of `README.md`, the owner's document: "Rehearsing a split in staging".
  - It covers the one-time setup: the `MARKET_FAKE_URL` line in `.env.staging`, starting staging with the override file
    (which also loads the staging bot's token), and starting the fake market and the seed.
  - It then gives the day before and the morning as one timeline for rehearsals 1 to 3, and rehearsal 4 on its own. For
    each step it says what to type and what to see in Telegram and on the web, then how to reset.
  - It says that the "leave `TELEGRAM_*` empty" comment in the staging compose file is about the production token: a
    bot of staging's own is fine.
- The facts for agents go into the agent docs: a testing topic file for the fake market, the seed and the redirect, plus
  the `MARKET_FAKE_URL` line where the environment is described (`docs/agentic_dev/shared/settings.md` or
  `capture-and-bot.md`).
- `AGENTS.md` gets the commands.

### D6. Tests

- **The redirect:** with the variable unset, `fetch` is the global one. With it set, only the two hosts are rewritten,
  and the method, headers and body are kept. A bad URL stops `parseEnv`.
- **The fake's answers, read through the real parsers** with an injected `fetch` that calls the fake's handler:
  `fetchDailyBarsAndSplits`, `fetchLastClose`, `fetchPreMarketPrice`, `fetchIntradayBars` and `fetchSplitCalendar`.
- **The steps:** `jump` moves the pre-market price and leaves the history; `report` adds the split event and adjusts the
  history; `quiet` gives no pre-market price; `drift` rescales the history with no event; the merged calendar keeps the
  real rows.
- **The seed's guards** refuse the production port and a foreign address, and nothing is written when the probe fails.

## Left to the builder

- How the files are split to stay under 300 lines.
- The plan (`docs/superpowers/plans/2026-12-19-staging-split-rehearsal.md`) settles the port (8790), the state file
  (the system temp folder), the price model and the control API.

## Changed after approval (2026-12-19, while planning)

Reading the code for the plan corrected four points. None changes what the owner approved:
1. The seed runs on a trading day before the rehearsal, not on the rehearsal morning before 04:15. A run starts on the day
   it is created, and a fill cannot be dated before that. The run must hold shares on the rehearsal morning for the
   jump test to apply.
2. `STGB` jumps on its split day too (see "One morning holds rehearsals 1 to 3").
3. Steps are dated, and reported splits and drifts stay for good. `reset` wipes everything and is only for a fresh
   staging database.
4. The seed also sets the next morning's steps and listings in the fake market. `STGE` was added for the dismissal, and
   rehearsal 4 uses `STGD`, `STGF` and `STGG` from the owner's candle list, with no runs.
