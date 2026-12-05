# Agent docs move: ledger and followups

The ledger of the move of `AGENTS.md` into the indexed tree under `docs/agentic_dev/` (design: `docs/superpowers/specs/2026-12-05-agentic-dev-docs-design.md`). It covers `AGENTS.md` as of base commit `216bf95`: `bun scripts/agentic-docs-coverage.ts list` cuts that file into the units below (D: Important Directive for Agents., one per bullet; O: Project overview, one per sentence; R: Repo map, one per non-empty line of its code fence; K: Commands, one per bullet; T: Test matrix, whole; M: Calendar data maintenance, whole; C: Conventions, one per bullet), `show <ids...>` prints a unit whole, and `missing [<ids...>]` lists the backticked tokens of a unit that no file under `docs/agentic_dev/` holds yet, less the tokens listed under "Dropped tokens" (exit 1 while any is listed). The units whose destination is `AGENTS.md` are covered only once `missing` is run with `--with-agents` (the current `AGENTS.md` joins the corpus), which is meaningful only after `AGENTS.md` is rewritten.

## Ledger

One row per unit. "Starts with" is the unit's first 80 characters as `list` prints them (a `|` written `\|`). A destination is a file under `docs/agentic_dev/`, `AGENTS.md`, `dropped: listing` (a Repo map file list, replaced by the short repo map and the topic files' `Code:` and `Tests:` lines) or `dropped: history — <reason>` (a unit, or part of one, that only tells the past). A unit split over two files lists both. A writer who splits a unit differently moves its destination here.

| Unit | Starts with | Destination |
|---|---|---|
| D-01 | - You must respond exclusively in English. Never use Chinese (Hanzi) or Russian  | `AGENTS.md` |
| D-02 | - You can use English and/or Korean for UX string resources. | `AGENTS.md` |
| D-03 | - You shouldDefault to subagent development with dedicated worktree unless instr | `AGENTS.md` |
| D-04 | - Never write any file or run destructive commands outside of git protected dire | `AGENTS.md` |
| O-01 | Self-hosted stock trade strategy tracker (Bun + TypeScript monorepo). | `AGENTS.md` (short overview) |
| O-02 | Tracks mean-reversion, Value Rebalancing (VR) and Infinite Buying (IB) strategy  | `AGENTS.md` (short overview) |
| O-03 | See `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md` and, for VR,  | `docs/agentic_dev/strategies/mr/README.md`, `docs/agentic_dev/strategies/vr/README.md` (design record) |
| O-04 | VR fills are typed in or arrive by screenshot (a Telegram photo or a web upload) | `docs/agentic_dev/strategies/vr/README.md`, `docs/agentic_dev/strategies/vr/capture.md` |
| O-05 | Screenshot fills wait on the VR run page's Pending tab until they are confirmed  | `docs/agentic_dev/strategies/vr/README.md`, `docs/agentic_dev/strategies/vr/capture.md` |
| O-06 | VR screenshot intake: `docs/superpowers/specs/2026-11-26-vr-capture-design.md`. | `docs/agentic_dev/strategies/vr/README.md`, `docs/agentic_dev/strategies/vr/capture.md` |
| O-07 | Infinite Buying (the V4.0 method, daily orders sent at 04:30 New York, a daily l | `docs/agentic_dev/strategies/ib/history.md` |
| O-08 | Stock splits: the split events the price provider reports are recorded per ticke | `docs/agentic_dev/strategies/ib/history.md` |
| O-09 | Design: Part 4 of `docs/superpowers/specs/2026-11-29-ib-assumed-fills-design.md` | `docs/agentic_dev/strategies/ib/history.md` |
| O-10 | Assumed fills (Parts 1 and 2 of that design; plan `docs/superpowers/plans/2026-1 | `docs/agentic_dev/strategies/ib/history.md` |
| O-11 | Deploy notes, where the build departs from the design, known limits and what is  | `docs/agentic_dev/strategies/ib/history.md` |
| O-12 | Screenshot intake for IB (Part 3 of that design; plan `docs/superpowers/plans/20 | `docs/agentic_dev/strategies/ib/history.md` |
| O-13 | Deploy notes, where that build departs from the design (eleven points, among the | `docs/agentic_dev/strategies/ib/history.md` |
| O-14 | IB keeps a screenshot for review as mean reversion does, and has its own Vision  | `docs/agentic_dev/strategies/ib/history.md` |
| O-15 | The Dashboard page (`#/dashboard`, the page the app opens on) shows, per strateg | `docs/agentic_dev/shared/dashboard.md` |
| O-16 | The web app's addresses start with the strategy (`#/mr`, `#/vr`, `#/ib`, then `/ | `docs/agentic_dev/shared/web-shell.md`, `docs/agentic_dev/shared/capture-and-bot.md` |
| O-17 | Every screenshot is handed in for one run or one strategy (`mr`, `vr` or `ib`),  | `docs/agentic_dev/shared/web-shell.md`, `docs/agentic_dev/shared/capture-and-bot.md` |
| O-18 | Design: `docs/superpowers/specs/2026-11-29-strategy-menus-design.md`. | `docs/agentic_dev/shared/web-shell.md`, `docs/agentic_dev/shared/capture-and-bot.md` |
| O-19 | Intraday candles (30-minute candles of the pre-market, the regular session and t | `docs/agentic_dev/shared/README.md` (Design record: "Intraday candles") |
| O-20 | The holds of a ticker's candles (when a hold starts and ends, what it remembers, | `docs/agentic_dev/shared/README.md` (Design record: "Candle holds") |
| O-21 | The split calendar (Nasdaq.com's list of announced stock splits, read three time | `docs/agentic_dev/shared/README.md` (Design record: "Split calendar"); the topic's summary is the two files' Scope lines; the plan path is also in `docs/agentic_dev/shared/split-calendar.md` ("Known limits", with the followups file's warning that the plan predates the build's rulings) |
| O-22 | Infinite Buying reads the candles (the take-profit is judged by the candles of e | `docs/agentic_dev/strategies/ib/history.md` |
| O-23 | Candles for simulations (stage 1 of the Infinite Buying simulator; stage 2 is th | `docs/agentic_dev/shared/README.md` (Design record: "Candles for simulations") |
| O-24 | The Infinite Buying simulator (stage 2; stage 3, the run page's cycle view, is t | `docs/agentic_dev/strategies/ib/history.md` |
| O-25 | Stage 3 of the simulator is built: the Cycles tab of an Infinite Buying run's pa | `docs/agentic_dev/strategies/ib/history.md` |
| O-26 | The reverse-mode threshold of an Infinite Buying run is built: the T above which | `docs/agentic_dev/strategies/ib/history.md` |
| O-27 | Its follow-ups are built: the run page's summary shows the threshold of the orde | `docs/agentic_dev/strategies/ib/history.md` |
| O-28 | Design: `docs/superpowers/specs/2026-12-03-ib-reverse-followups-design.md`, plan | `docs/agentic_dev/strategies/ib/history.md` |
| O-29 | The new T of an Infinite Buying run is built (decision D52 of the method documen | `docs/agentic_dev/strategies/ib/history.md` |
| O-30 | Typed and confirmed Infinite Buying fills against assumed days (G5; the issues # | `docs/agentic_dev/strategies/ib/history.md` |
| O-31 | The day's reference price of an Infinite Buying run (group G1 of the owner's tri | `docs/agentic_dev/strategies/ib/history.md` |
| O-32 | Split holds and owner splits of an Infinite Buying run (group G2 of the owner's  | `docs/agentic_dev/strategies/ib/history.md` |
| R-01 | package.json  bun.lock  tsconfig.json  tsconfig.base.json  .env.example  .gitign | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-02 | Dockerfile  docker-compose.yml | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-03 | prod_helpers/      build_and_push.sh run_prod_container.sh | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-04 | resources/trade_images/   sample broker screenshots (mpop/, mpop/stop/ = stop-or | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-05 | docs/superpowers/  specs/ plans/ followups/ decisions/  (design specs, implement | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-06 | packages/          each package also has package.json tsconfig.json | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-07 |   core/src/        money.ts domain.ts fills.ts index.ts      (+ core/test/*) | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-08 |   calendar/src/    index.ts nyse-data.ts crosscheck.ts       (+ calendar/test/*) | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-09 |   market-data/src/ yahoo.ts intraday.ts provider.ts split-calendar.ts         (+ | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-10 |   strategies/src/  index.ts mean-reversion.ts value-rebalancing.ts infinite-buyi | `AGENTS.md` (short repo map); its file list: dropped: listing; its test annotations: the IB topic that owns each test (`ib-books-stepper` and `ib-replay-closes` in `docs/agentic_dev/strategies/ib/engine.md` ("The books walk and the order of a day's events", "The morning the replay answers"); `ib-reverse`, `ib-replay-reverse` and `ib-explain-reverse` in `docs/agentic_dev/strategies/ib/reverse.md` ("The cycle's schedule"); `ib-books-t` in `docs/agentic_dev/strategies/ib/engine.md` ("T is a running figure of the cycle's fills", "K keeps T exact and its fraction small"); `ib-replay-price` in `docs/agentic_dev/strategies/ib/engine.md` ("Reverse mode: entry, stay and exit") and `docs/agentic_dev/strategies/ib/reverse.md` ("The threshold and the price trigger"); `ib-books-manual-cash` in `docs/agentic_dev/strategies/ib/writes.md` ("The cash of a fraction", its Tests line); ib-math: `docs/agentic_dev/strategies/ib/split-holds.md`) |
| R-11 |   ingest/src/      extract.ts mask-key.ts prompt.ts          (+ ingest/test/*) | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-12 |   telegram/src/    digest.ts bot.ts i18n.ts i18n-ib.ts i18n-ib-assumed.ts i18n-i | `AGENTS.md` (short repo map); its file list: dropped: listing; its telegram test annotations: `docs/agentic_dev/strategies/ib/telegram.md` ("The orders message": `ib-replace`, `ib-reverse`; "Skipped-day messages" and "Split hold, fraction and merge messages": `ib-split-texts`, `splits-merge`), `docs/agentic_dev/strategies/ib/telegram-buttons.md` ("Assumed splits and ratio mismatches": `ib-orders-mismatch`, `ib-assumed-emptied`; "A press that would end the cycle (ib:fc:, ib:sc:, ib:x:)": `ib-cycle-end`); also named in `docs/agentic_dev/strategies/ib/splits.md` (`ib-orders-mismatch`, `splits-merge`) and `docs/agentic_dev/strategies/ib/writes.md` (`ib-assumed-emptied`) |
| R-13 | apps/server/       drizzle.config.ts package.json tsconfig.json | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-14 |   src/ | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-15 |     main.ts | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-16 |     db/schema.ts db/client.ts db/db-type.ts db/repos.ts db/repos-mr-runs.ts db/r | dropped: listing |
| R-17 |     domain/booking.ts domain/confirm-pending.ts domain/capture-claim.ts domain/c | dropped: listing |
| R-18 |     wire/deps.ts wire/capture.ts wire/capture-pending-message.ts wire/capture-ba | dropped: listing |
| R-19 |     pipeline/day.ts pipeline/vr-day.ts pipeline/ib-day.ts pipeline/ib-morning-st | dropped: listing |
| R-20 |     market/bars.ts market/price-bars.ts market/price-bar-terms.ts market/splits. | dropped: listing |
| R-21 |     sim/sim.ts sim/serialize.ts sim/ib-sim.ts sim/ib-sim-day.ts sim/ib-sim-parts | dropped: listing |
| R-22 |     http/app.ts http/auth.ts http/booking-deps.ts http/params.ts http/routes/{ib | dropped: listing |
| R-23 |   db/              README.md | `docs/agentic_dev/shared/migrations.md` |
| R-24 |   db/migrations/   0000_fantastic_thunderbolts.sql … 0039_ib_splits.sql (+ meta/ | `docs/agentic_dev/shared/migrations.md` |
| R-25 |   test/            *.test.ts per area (booking, booking-* [guards, capture-*, co | `docs/agentic_dev/testing/unit-and-db.md` ("The server tests by area", "Server fakes and fixtures"); the plain list of test and fixture file names: `dropped: listing` |
| R-26 | apps/web/          package.json tsconfig.json index.html vite.config.ts tailwind | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-27 | apps/web/src/      main.tsx App.tsx routes.ts style.css api.ts api.call.ts api.s | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-28 |   testing/{dom,fetchStub,fillDialog,holdFetch,offline,pendingRow,pendingTable,ru | `docs/agentic_dev/testing/unit-and-db.md` ("Web test fixtures"); the plain list of fixture names: `dropped: listing` |
| R-29 |   components/{Layout,ThemeLangToggle,BucketBoard,OrderTable,FillTable,SimReplay, | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-30 |   components/vr/{VrCashDialog,VrCashPanel,VrConfirmAllSummary,VrCreateForm,VrCyc | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-31 |   components/ib/{IbAssumedDayTable,IbLogState,IbSettingsFields,IbAssumedDialog,I | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-32 |   components/ib/cycles/{IbCycleTable,IbCycleDayTable,cycleText}   (the cycle tab | `docs/agentic_dev/strategies/ib/cycle-view.md`, `docs/agentic_dev/strategies/ib/sim.md` |
| R-33 |   components/ib/sim/{IbSimCycleTable,IbSimDayDetail,IbSimPrepare,ibSimErrors,ibS | `docs/agentic_dev/strategies/ib/cycle-view.md`, `docs/agentic_dev/strategies/ib/sim.md` |
| R-34 |   components/forms/{BucketSelect,CorrectionList,CreateRunForm,DefaultFeePrompt,E | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-35 |   pages/{Dashboard,RunsList,RunDetail,Sim,SimRun,Settings,Login,Pending,VisionRe | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-36 |   i18n/catalog.ts i18n/index.tsx i18n/en.json i18n/ko.json | `AGENTS.md` (short repo map); its file list: dropped: listing |
| R-37 | scripts/           ib-run-log.ts e2e.ts e2e-ctx.ts e2e-cutloss.ts e2e-dashboard. | `docs/agentic_dev/testing/README.md` ("The operator smoke": the step table names every smoke script), the `- Files:` lines of every story section in `docs/agentic_dev/testing/e2e-*.md`, `docs/agentic_dev/testing/tools.md` (the demo seed, measuring and log-reader scripts), `docs/agentic_dev/testing/unit-and-db.md` ("What `bun test` runs": `scripts/tsconfig.json`); the plain list itself: `dropped: listing` |
| R-38 |                    — operator smoke on a scratch DB (see Test matrix); e2e.ts se | `docs/agentic_dev/testing/README.md` ("The operator smoke"), `docs/agentic_dev/testing/tools.md` ("Reading an IB run's log rows (`ibRunLog`)") |
| R-39 |                    (e2e-ctx.ts = shared ctx and the shared `ok` counter; `c.bot` | `docs/agentic_dev/testing/e2e-mr-vr.md` ("The shared context and the bot handlers", "Screenshot retention", "Order types and a future-dated fill") |
| R-40 |                    e2e-sim.ts = deterministic sim fixtures + step; e2e-web-uploa | `docs/agentic_dev/testing/e2e-mr-vr.md` ("The deterministic sim", "Web screenshot upload") |
| R-41 |                    e2e-vr.ts = Value Rebalancing run: buy instruction, cycle 1 a | `docs/agentic_dev/testing/e2e-mr-vr.md` ("Value Rebalancing") |
| R-42 |                    e2e-vr-capture.ts = VR screenshots: a pinned upload, the dupl | `docs/agentic_dev/testing/e2e-mr-vr.md` ("VR screenshots") |
| R-43 |                    e2e-dashboard.ts = the dashboard: every row and total recompu | `docs/agentic_dev/testing/e2e-mr-vr.md` ("The dashboard") |
| R-44 |                    e2e-ib.ts + e2e-ib-kit.ts + e2e-ib-end.ts + e2e-ib-splits.ts  | `docs/agentic_dev/testing/e2e-ib.md` ("IBTQ: orders, reverse mode, splits and cycles"); "now" in "day 12 now also tells": `dropped: history — the moment the line was added` |
| R-45 |                    e2e-ib-assumed.ts + e2e-ib-assumed-kit.ts + e2e-ib-assumed-da | `docs/agentic_dev/testing/e2e-ib.md` ("IBAQ: assumed fills") |
| R-46 |                    e2e-ib-capture.ts + e2e-ib-capture-kit.ts + e2e-ib-capture-mo | `docs/agentic_dev/testing/e2e-ib.md` ("IBCP: screenshot intake") |
| R-47 |                    e2e-ib-stories.ts = runs the nine Infinite Buying steps in or | `docs/agentic_dev/testing/e2e-ib.md` ("The nine Infinite Buying steps run in order") |
| R-48 |                    e2e-ib-candles.ts + e2e-ib-candles-kit.ts + e2e-ib-candles-mo | `docs/agentic_dev/testing/e2e-ib-more.md` ("IBCN: Infinite Buying reads the candles"); "is no longer shown ... now stores" reworded to the current fact: `dropped: history — when the smoke stopped showing the rule` |
| R-49 |                    e2e-ib-reverse.ts + e2e-ib-reverse-more.ts + e2e-ib-reverse-k | `docs/agentic_dev/testing/e2e-ib-more.md` ("IBRV: the reverse threshold"); "the last Infinite Buying step" corrected to the sixth (see Doc and code disagree) |
| R-50 |                    e2e-ib-price.ts = the price trigger and the narrowed cash cor | `docs/agentic_dev/testing/e2e-ib-more.md` ("IBPT: the price trigger and the narrowed cash correction"); "the last Infinite Buying step" corrected to the seventh |
| R-51 |                    e2e-ib-fills.ts + e2e-ib-fills-kit.ts + e2e-ib-fills-msg.ts + | `docs/agentic_dev/testing/e2e-ib-more.md` ("IBFV: typed and confirmed fills against assumed days"); "the last Infinite Buying step" corrected to the eighth |
| R-52 |                    e2e-ib-split-morning.ts = a split on its own morning, the las | `docs/agentic_dev/testing/e2e-ib-more.md` ("IBSM: a split on its own morning") |
| R-53 |                    e2e-price-bars.ts + e2e-price-bars-kit.ts + e2e-price-bars-mo | `docs/agentic_dev/testing/e2e-candles.md` ("The candle story runs in order", "Intraday candles") |
| R-54 |                    e2e-split-calendar.ts + e2e-split-calendar-more.ts + e2e-spli | `docs/agentic_dev/testing/e2e-calendar-and-sim.md` ("The split calendar, candle half", "The split calendar, Infinite Buying half"); "No existing assertion changed.": `dropped: history — says what a past change left alone`; "the last but one step" corrected (see Doc and code disagree) |
| R-55 |                    e2e-bar-use.ts = candles for simulations, the last step of th | `docs/agentic_dev/testing/e2e-candles.md` ("Candles for simulations"), `docs/agentic_dev/testing/tools.md` ("Timing the candle backfills"); "no existing assertion changed" and "now" in "has 200 trading days now": `dropped: history — says what a past change did`; "the last step of the candle story" corrected (see Doc and code disagree) |
| R-56 |                    e2e-ib-sim.ts = the Infinite Buying simulator, the last step  | `docs/agentic_dev/testing/e2e-calendar-and-sim.md` ("The Infinite Buying simulator") |
| R-57 |                    measure-ib-routes.ts + measure-ib-routes-seed.ts = not part o | `docs/agentic_dev/testing/tools.md` ("Timing the IB settings check and cycle routes") |
| R-58 |                    demo-seed.ts + demo-seed-kit.ts + demo-seed-runs.ts + demo-se | `docs/agentic_dev/testing/tools.md` ("The demo seed") |
| K-01 | - `bun install` | `AGENTS.md` |
| K-02 | - `bun test` | `AGENTS.md` |
| K-03 | - `bun run typecheck` (packages + apps/server incl. test/ via `tsc -b`; apps/web | `AGENTS.md` |
| K-04 | - `bun run dev` is a pointer, not a server — run `bun run --cwd apps/server dev` | `AGENTS.md` |
| K-05 | - `docker compose up` (app listens on 127.0.0.1:8080 by default) | `AGENTS.md` |
| K-06 | - E2E smoke (see Test matrix for the scratch DB): `TEST_DATABASE_URL=mysql://roo | `AGENTS.md` |
| K-07 | - Demo seed for looking at the IB pages in a browser (not a test), from the repo | `docs/agentic_dev/testing/tools.md` ("The demo seed") (`AGENTS.md` keeps a one-line pointer: the AGENTS.md rewrite task) |
| K-08 | - Drizzle migrations: edit `apps/server/src/db/schema.ts`, then `bun run --cwd a | `docs/agentic_dev/shared/migrations.md` (and four lines in `AGENTS.md`) |
| T-01 | \| What \| Needs DB \| Command \| \| --- \| --- \| --- \| \| Unit suites (`packages/*/tes | `AGENTS.md` |
| M-01 | The NYSE calendar is committed static data (`NYSE_YEARS` in `packages/calendar/s | `AGENTS.md` |
| C-01 | - No source file > ~300 lines; split by responsibility; no flat god-modules. | `AGENTS.md` |
| C-02 | - `packages/*` never import `apps/*`. | `AGENTS.md` |
| C-03 | - Money via `@st/core/money` bigint myriadths — never float; cost in integer ppm | `AGENTS.md` |
| C-04 | - Strategy-specific tables carry a prefix (`mr_` mean reversion; `vr_` value reb | `AGENTS.md` (prefix rule and shared table list); its IB notes: the `ib_reverse_changes` note: `docs/agentic_dev/strategies/ib/reverse.md` ("Three stores"), the `ib_sim_` note: `docs/agentic_dev/strategies/ib/sim.md`; the `runRepo` note: `docs/agentic_dev/shared/runs-and-locks.md` |
| C-05 | - `capture_choices` is a shared table with one row per photo parked on Telegram: | `docs/agentic_dev/shared/capture-and-bot.md` |
| C-06 | - Every vision read, on the web and on Telegram, stops after one time limit: the | `docs/agentic_dev/shared/capture-and-bot.md` |
| C-07 | - The bot is for the owner's private chat; group chats are not supported (blocki | `docs/agentic_dev/shared/capture-and-bot.md` |
| C-08 | - Every screenshot names a run or a strategy (`mr`, `vr` or `ib`): `POST /api/ca | `docs/agentic_dev/shared/capture-and-bot.md` |
| C-09 | - VR books (shares, Pool) are computed from `vr_fills` and `vr_cash_moves`, neve | `docs/agentic_dev/strategies/vr/books.md` (the ladder sentences: `docs/agentic_dev/strategies/vr/method.md`) |
| C-10 | - VR screenshot fills are matched against the run's booked, waiting and rejected | `docs/agentic_dev/strategies/vr/capture.md` |
| C-11 | - The dashboard (`domain/dashboard.ts`, `GET /api/dashboard`) values active and  | `docs/agentic_dev/shared/dashboard.md` |
| C-12 | - An evening job (`pipeline/evening-closes.ts`, 17:00 New York on trading days,  | `docs/agentic_dev/shared/prices-and-closes.md` |
| C-13 | - `price_splits` is a shared table: per ticker, the day from which the new share | `docs/agentic_dev/shared/splits.md` |
| C-14 | - The split notice (`wire/split-notice.ts`, `packages/telegram/src/splits.ts`) r | `docs/agentic_dev/shared/splits.md` |
| C-15 | - The bar cache (`market/bars.ts`) reads newest first: the uncached tail, then i | `docs/agentic_dev/shared/prices-and-closes.md` |
| C-16 | - Intraday candles are in `price_bars` (`db/schema-price-bars.ts`, re-exported f | `docs/agentic_dev/shared/candles-store.md` ("The price_bars table", "The price_bar_tickers table", "The hold columns", "Holding and releasing a ticker", "What tickers.get and status answer", "Which candles are stored", "restart deletes a held ticker's candles", "The use dates", "remove deletes an unused ticker's candles and row", "Removed or legacy") |
| C-17 | - `priceBarRepo.store` (`db/repos-price-bars.ts`) is the only writer of candles  | `docs/agentic_dev/shared/candles-store.md` ("store is the only writer of candles") |
| C-18 | - A provider's split adjusts the stored candles inside `priceSplitRepo.record` ( | `docs/agentic_dev/shared/candles-store.md` ("A provider's split adjusts the stored candles", "A split dated on or before a restart adjusts nothing", "The invariant of stored candles") |
| C-19 | - `collectBars` (`market/price-bars.ts`) stores one ticker's answer for one size | `docs/agentic_dev/shared/candles-collect.md` ("What collectBars stores and answers", "First reads: the splits key and the hold", "Guard 3: a split dated before the answer's range", "A held ticker with nothing stored is released", "The request", "Guard 1: the answer's splits are recorded first", "What is compared", "The split calendar's factor", "Guard 4: the line of 1.4", "A held ticker is released only on agreement", "A 5d answer that overlaps nothing is a gap", "Guard 2: a split recorded during the request", "How a hold ends, and what ends none", "Removed or legacy") |
| C-20 | - The candle job (`runPriceBars` in `pipeline/price-bars.ts`; its dependencies a | `docs/agentic_dev/shared/candles-job.md` ("When the job runs", "The evening candles and the provider's cut", "What a run collects", "tickerList and its five callers", "One run at a time, and the takeover", "The counts and lastPriceBarsResult", "After the tickers: messages and three Infinite Buying steps"), `docs/agentic_dev/shared/candles-collect.md` ("The split calendar's factor": the calendar's factors the wiring gives the collector) |
| C-21 | - Backfill, in `serveTicker` of `pipeline/price-bars.ts`: a ticker whose `backfi | `docs/agentic_dev/shared/candles-collect.md` ("Backfill", "A stale mark is cleared before the fetch", "A gap or a hold asks for 60d") |
| C-22 | - The daily candle notice (`notifyPriceBars`, `barState` and `barWhy` in `wire/p | `docs/agentic_dev/shared/candles-job.md` ("The daily candle notice", "The notice's day is kept only when a copy was recorded", "barState: a ticker's state", "barWhy: why a ticker is behind or has no candles") |
| C-23 | - The owner's list of extra tickers is the setting `barTickers` (stored as the l | `docs/agentic_dev/shared/candles-ui.md` ("The owner's list: barTickers", "GET /api/price-bars/status", "POST /api/price-bars/:ticker/restart", "The Settings field and the candle table", "The state cell", "The routes a simulation uses", "GET /api/price-bars/:ticker/ready", "POST /api/price-bars/:ticker/collect", "Removed or legacy"), `docs/agentic_dev/shared/candles-job.md` ("barUseStep: stamp, tell, remove or wait": the definition of `removeOn`) |
| C-24 | - The daily check of the stored candles (`runBarRemoval` in `pipeline/bar-remova | `docs/agentic_dev/shared/candles-job.md` ("The daily removal check", "What is in use", "barUseStep: stamp, tell, remove or wait", "The removal message", "A removal", "A ticker's life") |
| C-25 | - The split calendar is Nasdaq.com's stock splits list (`https://api.nasdaq.com/ | `docs/agentic_dev/shared/split-calendar.md` ("The calendar never records a split", "Reading the list", "Ratio texts", "A complete answer") |
| C-26 | - `split_calendar` (`db/schema-split-calendar.ts`, migration `0031`) holds the e | `docs/agentic_dev/shared/split-calendar.md` ("The table `split_calendar`", "Applying an answer", "The repository's reads and marks") |
| C-27 | - An entry is *gone* when `missed` is 2 or more (`isGone` in `domain/split-calen | `docs/agentic_dev/shared/split-calendar.md` ("Gone and open", "Recorded, answered and near", "The last read and stale") |
| C-28 | - The calendar job (`runSplitCalendar` in `pipeline/split-calendar.ts`; `DayDeps | `docs/agentic_dev/shared/split-calendar.md` ("The calendar job", "A read that lacks most of the listed entries is refused", "The advance notice") |
| C-29 | - A hold's explanation is worked out when it is asked for and never stored (`hol | `docs/agentic_dev/shared/split-decisions.md` ("A hold's explanation", "Which explanation applies") |
| C-30 | - The decisions (`loadSplitBoard` in `domain/split-decisions.ts`) are worked out | `docs/agentic_dev/shared/split-decisions.md` ("The board", "Prices changed", "Ratios differ", "Not seen"), `docs/agentic_dev/shared/split-calendar.md` ("Entry states": the entries' states and which entries are listed) |
| C-31 | - The routes of the split calendar (`http/routes/split-calendar.ts`, mounted by  | `docs/agentic_dev/shared/split-decisions.md` ("GET /api/split-calendar", "POST /api/split-calendar/:id/decision"; the sentence on a correction that covers one run is in "Not seen") |
| C-32 | - The decision messages (`notifySplitDecisions` in `wire/split-decisions-notice. | `docs/agentic_dev/shared/split-decisions.md` ("The decision messages", "When an item is told again") |
| C-33 | - On the web the Settings page (`pages/Settings.tsx`) reads the board (`GET /api | `docs/agentic_dev/shared/split-decisions.md` ("The Settings page reads both lists", "Needs your decision", "The restart dialog", "The calendar table") |
| C-34 | - Every request to the price provider has a 15-second limit (`REQUEST_TIMEOUT_MS | `docs/agentic_dev/shared/prices-and-closes.md` |
| C-35 | - An IB run's position, T and mode are never stored: they are replayed from `ib_ | `docs/agentic_dev/strategies/ib/engine.md` ("Position, T and mode are replayed, never stored", "The books walk and the order of a day's events"), `docs/agentic_dev/strategies/ib/reverse.md` ("The cycle's schedule"), `docs/agentic_dev/strategies/ib/day-log.md` ("What the log records and what reads it back", "Row kinds and `SENT_KINDS`", "A plan sent outside a pass", "The reads of the log", "A sent row's moment comes from the app's clock", "The orders sent for a day", "Removed or legacy", "Known limits") |
| C-36 | - The reverse threshold of an IB run (`reverseAboveTenths`, in tenths of T: 175  | `docs/agentic_dev/strategies/ib/reverse.md` ("The threshold and the price trigger", "Three stores", "The cycle's schedule", "A value must fit both splits", "The save writes change rows", "The change day's row and the later rows", "The run's values follow the cycle's rows", "The settings check", "`reverseFrom`: from the order day, now or next", "The question in the settings modal", "The fields on the web", "What the plan, the log and the message carry", "The simulator takes both values", "Taking back a pending change", "The run detail's `reverse` and the summary line", "Measured speed of the check"), `docs/agentic_dev/strategies/ib/engine.md` ("Reverse mode: entry, stay and exit" for `reverse-stay-test`; "The engine version"), `docs/agentic_dev/strategies/ib/day-log.md` ("The log check": the recorded threshold and `loggedRef`) |
| C-37 | - The IB replay reads a stored close through `ibCloseAt` (`packages/strategies/s | `docs/agentic_dev/strategies/ib/engine.md` ("A stored close is read through the recorded splits", "T is a running figure of the cycle's fills", "K keeps T exact and its fraction small", "The normal daily budget", "Reverse mode: entry, stay and exit", "A reverse day's orders", "The engine version", "Removed or legacy"), `docs/agentic_dev/strategies/ib/day-log.md` ("The log check": a row of another engine version) |
| C-38 | - An IB run's books count assumed fills next to the booked ones. They are comput | `docs/agentic_dev/strategies/ib/assumed.md` ("Assumed fills count in the books and are never stored", "An assumed day") |
| C-39 | - What a day's close implies for each sent order (`ibAssumeDay` in `packages/str | `docs/agentic_dev/strategies/ib/assumed.md` ("What a day's close implies for each order") |
| C-40 | - A day the app cannot judge is flagged and counts as nothing filled: `bad-log`  | `docs/agentic_dev/strategies/ib/assumed.md` ("A day the app cannot judge is flagged") |
| C-41 | - The candles an IB read judges are loaded once with the run's other parts: `loa | `docs/agentic_dev/strategies/ib/assumed.md` ("The candles a read judges") |
| C-42 | - A take-profit is judged by the candles of every session (`ibJudgeTakeProfit` i | `docs/agentic_dev/strategies/ib/assumed.md` ("A take-profit is judged by the candles") |
| C-43 | - A day's orders as judged (`ibJudgedOrders` in `take-profit.ts`, returned by `j | `docs/agentic_dev/strategies/ib/assumed.md` ("A day's orders as judged") |
| C-44 | - The day itself (`earlyDaysOf` in `domain/ib/assumed-early.ts`; `IbAssumption.e | `docs/agentic_dev/strategies/ib/assumed.md` ("The day itself (early take-profits)"), `docs/agentic_dev/strategies/ib/writes.md` ("The early sale that stops counting") |
| C-45 | - The booked entries of an IB run always pass the books check and the cycle-end  | `docs/agentic_dev/strategies/ib/writes.md` ("Booked entries stand on their own", "A typed fill writes no mark", "The order of a write's checks", "The lock: beginWrite and landing", "A write that ends the cycle", "An end that a day blocks", "IbClosing: an accepted end in the write's transaction", "Removed or legacy"), `docs/agentic_dev/strategies/ib/settles.md` ("The settle record": who writes and removes marks) |
| C-46 | - Two ways settle an assumed day, each one transaction of the settle record, fil | `docs/agentic_dev/strategies/ib/settles.md` ("Two ways settle an assumed day", "\"Filled as assumed\"", "\"Edit and book\"", "A settle that ends the cycle", "The settle record", "Orders sent after a settle", "Undo the latest settle", "What the run detail says about settles", "The Undo on the web"); the clause "where it used to book the others and leave the flagged one": dropped: history — how the press behaved before G5 |
| C-47 | - A fill has a place in its day (`ib_fills.day_part`, migration `0032`: `before- | `docs/agentic_dev/strategies/ib/assumed.md` ("A fill has a place in its day", "How each path sets a fill's place") |
| C-48 | - The IB orders message says, right after its head line (after the "replace" lin | `docs/agentic_dev/strategies/ib/telegram.md` ("The early take-profit line", "/status and /orders"), `docs/agentic_dev/strategies/ib/telegram-buttons.md` ("Assumed days in a message", "The buttons under an orders message") |
| C-49 | - On the web an IB run page has a Pending tab (`#/ib/<id>?tab=pending`) with 'Fi | `docs/agentic_dev/strategies/ib/web.md` |
| C-50 | - The take-profit line (`notifyIbTakeProfit` in `wire/ib-take-profit-notice.ts`) | `docs/agentic_dev/strategies/ib/telegram.md` ("The take-profit line", "Marks in ib_day_notices", "How an IB message goes out") |
| C-51 | - A past day that gains candles (`resendAfterCandles` in `wire/ib-after-candles. | `docs/agentic_dev/strategies/ib/telegram.md` ("Orders sent again after a past day gains candles", "Known limits") |
| C-52 | - On the web (`apps/web/src/components/ib/ibSeenText.ts` has the words; the time | `docs/agentic_dev/strategies/ib/web.md` |
| C-53 | - A recorded split dated within a run's latest cycle with no `split`, `manual` o | `docs/agentic_dev/strategies/ib/splits.md` |
| C-54 | - Cash and `manual` corrections of an IB run are narrowed (`addIbCorrection` in  | `docs/agentic_dev/strategies/ib/writes.md` ("Cash corrections", "\"Fix shares and price\" only answers a split", "The cash of a fraction", "Fix shares and price on the web and in Telegram", "Removed or legacy") |
| C-55 | - The owner can enter a split by hand (`enterIbSplit` in `domain/ib/owner-split. | `docs/agentic_dev/strategies/ib/splits.md` |
| C-56 | - The same split twice (G2, decision 4; 155.2 and 195.10). An owner's row and a  | `docs/agentic_dev/strategies/ib/splits.md` |
| C-57 | - No IB cycle opens on an assumption: when the latest cycle looks ended but that | `docs/agentic_dev/strategies/ib/writes.md` ("No cycle opens on an assumption") |
| C-58 | - The Telegram buttons of IB use the callback prefix `ib:`; "Split as assumed" u | `docs/agentic_dev/strategies/ib/telegram-buttons.md` ("The buttons under an orders message", "A press reaches the app", "\"Split as assumed\" (ib:s:)", "\"Filled as assumed\" (ib:f:)", "A press that would end the cycle (ib:fc:, ib:sc:, ib:x:)") |
| C-59 | - Nothing shown for a closed IB cycle reads `price_history`: its figures come fr | `docs/agentic_dev/strategies/ib/day-log.md` ("The log check", "A closed cycle reads no `price_history`") |
| C-60 | - At start, `market/known-splits.ts` gives every `split` correction from before  | `docs/agentic_dev/shared/splits.md` |
| C-61 | - The IB job (`pipeline/ib-day.ts`) runs at 04:30 New York on trading days and a | `docs/agentic_dev/strategies/ib/morning.md` ("The passes", "What a pass does before it plans any run", "How a pass serves one run", "Skipped days, waits and the replan"), `docs/agentic_dev/strategies/ib/telegram.md` ("Skipped-day messages", "Split hold, fraction and merge messages") |
| C-62 | - The provisional line of an orders message and of the run page (`ib-provisional | `docs/agentic_dev/strategies/ib/telegram.md` ("The provisional line and the replacement lines") |
| C-63 | - The reference price of a day is stored by `storeReference` (`domain/ib/referen | `docs/agentic_dev/strategies/ib/morning.md` ("The reference price of a day: storeReference", "A provisional plan", "Who stores the reference, and readings that never store", "finalizeReference: store, hold, tell, replace", "replaceProvisional: the replacement before 09:30", "Sending changed orders: sendChangedOrders and resendIfChanged", "Removed or legacy", "Known limits") |
| C-64 | - The cycle view of an IB run (`domain/ib/cycle-days.ts`, `cycle-day-detail.ts`, | `docs/agentic_dev/strategies/ib/cycle-view.md` |
| C-65 | - "Try fetching the current price" (issue #203; `POST /api/ib/runs/:id/reference | `docs/agentic_dev/strategies/ib/morning.md` ("\"Try fetching the current price\"", "\"Resend\"", "Removed or legacy") |
| C-66 | - An Infinite Buying run is *blocked by an expected split* when the split calend | `docs/agentic_dev/strategies/ib/split-expected.md` |
| C-67 | - The 04:30 job for a blocked run (`planRun` and `waitingDay` in `pipeline/ib-da | `docs/agentic_dev/strategies/ib/split-expected.md` |
| C-68 | - On the web an Infinite Buying run whose plan is `split-expected` shows a banne | `docs/agentic_dev/strategies/ib/web.md` |
| C-69 | - A split hold (`holdReason` `split-suspected`, an open `ib_holds` row with that | `docs/agentic_dev/strategies/ib/split-holds.md` |
| C-70 | - The plan's split block (G2, `domain/ib/split-block.ts`). `planView` takes `spl | `docs/agentic_dev/strategies/ib/split-holds.md` |
| C-71 | - The pre-market jump hold and the fractional notice (G2, decisions 5 and 6). `s | `docs/agentic_dev/strategies/ib/split-holds.md` |
| C-72 | - An IB cycle carries its own fee rate (`ib_cycles.cost_ppm`); a settings change | `docs/agentic_dev/strategies/ib/engine.md` ("Each cycle carries its own fee rate") |
| C-73 | - IB screenshot intake (`ingestIbCapture` in `domain/ib/capture.ts`) writes rows | `docs/agentic_dev/strategies/ib/capture.md` |
| C-74 | - IB's matching of screenshot fills against the run's booked, waiting and reject | `docs/agentic_dev/strategies/ib/capture.md` |
| C-75 | - The label of a waiting IB row (`as-expected`, `differs`, `already-booked`, `no | `docs/agentic_dev/strategies/ib/capture.md` |
| C-76 | - The possible-duplicate mark stored on a waiting IB row (`dup_price`) says what | `docs/agentic_dev/strategies/ib/capture.md` |
| C-77 | - A booked fill of a day that the app cannot tie to one sent order is *loose*, a | `docs/agentic_dev/strategies/ib/capture.md` |
| C-78 | - The routes under `/api/ib/runs/:id/pending` (`http/routes/ib-pending.ts`, `dom | `docs/agentic_dev/strategies/ib/pending.md` |
| C-79 | - A confirm (`confirmIbPending`) books the row as a fill under the write rule of | `docs/agentic_dev/strategies/ib/pending.md` |
| C-80 | - "Confirm all" (`confirmAllIbPending` in `domain/ib/pending-all.ts`) books the  | `docs/agentic_dev/strategies/ib/pending.md` |
| C-81 | - `waitingCount` (the number of waiting rows) is on the IB run detail and in the | `docs/agentic_dev/strategies/ib/pending.md` |
| C-82 | - A waiting IB row remembers what the intake read: `ib_pending_fills` has `detec | `docs/agentic_dev/strategies/ib/vision-review.md` |
| C-83 | - Every confirm or reject of a waiting IB row freezes one record in `ib_vision_r | `docs/agentic_dev/strategies/ib/vision-review.md` |
| C-84 | - `dropImageIfDone(captureId, deps)` (`domain/ib/pending.ts`) runs once a decisi | `docs/agentic_dev/strategies/ib/vision-review.md` |
| C-85 | - The IB Vision review routes (`http/routes/ib-vision-review.ts`, mounted by `ht | `docs/agentic_dev/strategies/ib/vision-review.md` |
| C-86 | - On the Pending tab (`components/ib/IbPendingRows.tsx` with `components/forms/K | `docs/agentic_dev/strategies/ib/vision-review.md` |
| C-87 | - `#/ib/vision-review` is the shared Vision review page (`pages/VisionReview.tsx | `docs/agentic_dev/strategies/ib/vision-review.md` |
| C-88 | - The Infinite Buying simulator (`apps/server/src/sim/ib-sim*.ts`, stage 2) comp | `docs/agentic_dev/strategies/ib/sim.md` |
| C-89 | - The evening and catch-up close jobs cover the tickers of active and paused run | `docs/agentic_dev/shared/prices-and-closes.md` |
| C-90 | - Setting a mean-reversion run's pool (`domain/pool-edit.ts`) moves its stored c | `docs/agentic_dev/strategies/mr/engine.md` |
| C-91 | - All user-facing copy via en/ko catalogs. | `AGENTS.md` |
| C-92 | - Schedules in `America/New_York`. | `AGENTS.md` |
| C-93 | - `fetch` always injectable for tests. | `AGENTS.md` |
| C-94 | - Commit style: `feat\|fix\|docs\|test\|refactor\|chore:`. | `AGENTS.md` |

## Doc and code disagree

What the old `AGENTS.md` (or a spec) said where the code does something else. The topic file describes what the code does; the owner decides which rows become issues.

| Doc | Old text said | Code does | Code | Looks like a bug? |
|---|---|---|---|---|
| `AGENTS.md` (C-25) | "a row with no symbol, no ratio text or a date that is not a day" is left out | A row is left out only when its `ratio` field is not a string; a `ratio` that is an empty string is kept, with null `numerator` and `denominator` (an entry whose ratio could not be read) | `packages/market-data/src/split-calendar.ts` (`parseSplitCalendar`) | Possibly: such an entry counts as an unreadable listed split (an IB run on the ticker would be blocked by it); Nasdaq is not known to send an empty ratio |
| `apps/web/src/api.splitcalendar.ts` (comment on `SplitBoardDto.entries`) | the entries come "ascending day, then ticker" | `loadSplitBoard` sorts by `byDay` (day, then id), which never returns 0 for two entries, so its ticker tie-break never runs: ascending day, then id | `apps/server/src/domain/split-decisions.ts` (`loadSplitBoard`) | No (the web table sorts again, newest day first, then ticker) |
| `AGENTS.md` Repo map, the `e2e-ib-reverse.ts`, `e2e-ib-price.ts` and `e2e-ib-fills.ts` lines | each is "the last Infinite Buying step" | `checkIbStories` runs them sixth, seventh and eighth of nine; only `scripts/e2e-ib-split-morning.ts` runs last | `scripts/e2e-ib-stories.ts` (`checkIbStories`) | No: wording left stale as steps were added |
| `AGENTS.md` Repo map, the `e2e-split-calendar.ts` line | the split calendar, candle half, is "the last but one step of the candle story" | it is followed by `scripts/e2e-bar-use.ts` and then `scripts/e2e-ib-sim.ts`, so it is third from last | `scripts/e2e-split-calendar.ts` (`checkSplitCalendar`), `scripts/e2e-bar-use.ts` (`checkBarUse`) | No: stale wording |
| `AGENTS.md` Repo map, the `e2e-bar-use.ts` line | "the last step of the candle story" | it calls `scripts/e2e-ib-sim.ts` last (the same line says so), which is the last step | `scripts/e2e-bar-use.ts` (`checkBarUse`) | No: stale wording |
| C-36 | The logged state carries `reverseAboveTenths` only when it is not N − 1 | Every log row's state holds `reverseAboveTenths`, N − 1 included (the whole plan state is logged); only the orders message (`reverseAbove`, `ib-why-t-above`) and the explanation's `above` are left out for N − 1 | `apps/server/src/domain/ib/day-log.ts` (`logRow`, `ordersViewOf`), `apps/server/src/domain/ib/view.ts` (`planView`); pinned by `apps/server/test/ib-log-check-reverse.test.ts` ("a row whose state records the box") | no |
| C-36 | `reverseOnPrice` is logged with the state only when true | The logged state always holds `reverseOnPrice`, false included | `apps/server/src/domain/ib/day-log.ts` (`logRow`), `apps/server/src/domain/ib/view.ts` (`planView`); `apps/server/test/ib-log-check-reverse.test.ts` expects `reverseOnPrice: false` in a state | no |
| C-36 | Only a row without the recorded `reverseAboveTenths` is checked with the schedule stored now | Also a row whose recorded value does not fit the cycle's splits (a state edited by hand) is checked with the schedule stored now | `apps/server/src/domain/ib/log-check.ts` (`checkLog`); `apps/server/test/ib-log-check-reverse.test.ts` ("records 300 under 20 splits") | no |
| C-36 | The fake repository applies a rewrite "through the same helper" | The fake has its own `applyRewrite` (the same replace rule, not `rewriteReverseChanges`); what both share is the rows `withChange` makes | `apps/server/test/ib-fakes-reverse-repo.ts` (`applyRewrite`), `apps/server/src/db/repos-ib-reverse.ts` (`rewriteReverseChanges`) | no |
| C-65 | The fetch-reference note "is in the warning tone for `blocked`, `not-today`, `too-early` and `no-price`, positive for the others" (so `split-held` positive) | `split-held` is in the warning tone too (`NEUTRAL_OUTCOMES` holds `blocked`, `not-today`, `too-early`, `no-price`, `split-held`); only `stored` and `final` are positive | `apps/web/src/components/ib/IbOrdersPanel.tsx` (`NEUTRAL_OUTCOMES`) | No |
| C-51 (and the "kind ... through `broadcastNotice`: the allowed chats and the notices feed" wording of C-50 and other bullets) | The waiting message after gained candles is "filed in the notices feed with the kind of a skipped day" | `notifications` rows have no kind column; the `kind` passed to `broadcastNotice` only labels the console line of a failed insert or send | `apps/server/src/wire/broadcast.ts` (`broadcastNotice`, `NoticeLog`), `apps/server/src/db/schema.ts` (`notifications`) | No |
| R-12 | `ib-split-texts.test.ts`: "the hold, fraction, merge and skipped texts"; `splits-merge.test.ts`: "the merge and fraction renderers" | Neither file tests the fraction notice (`ib-split-fraction`, `renderIbSplitFraction`); `apps/server/test/ib-split-fraction.test.ts` does. `ib-split-texts.test.ts` tests the pre-market hold and the `split-merge` / `split-books` skipped texts; `splits-merge.test.ts` tests `renderIbSplitMerged` and `renderIbSplitMergeAsk` | `packages/telegram/test/ib-split-texts.test.ts`, `packages/telegram/test/splits-merge.test.ts`, `apps/server/test/ib-split-fraction.test.ts` | No |
| `AGENTS.md` C-54 | a `manual` correction's rule is "checked right after the date checks and before any books check" | it is checked after the body, `ib-no-split-hold`, the lock (`landing`) and the day's recorded-split checks (`ib-no-recorded-split`, `ib-split-answered`), still before any books check (decision 14's order: the lock comes before the write's own rules) | `apps/server/src/domain/ib/corrections.ts` (`addIbCorrection`) | no |
| `AGENTS.md` C-45 | an accepted end books "the assumed fills of every open day of the cycle before M" and writes "an `assumed` mark for each such day" | every assumed day before M is booked and marked `assumed`, also an unflagged day with nothing assumed filled (not open); a flagged day blocks the end instead | `apps/server/src/domain/ib/cycle-end.ts` (`endsCycleAfter`, `closingOf`) | no |
| `AGENTS.md` C-46 | "The settles take the lock too: a day of an ended cycle answers 422 `ib-cycle-closed`" | "Filled as assumed" checks the lock only when it has a day to book; a press with nothing to book answers 200 with empty `days` (and its `left`) before the lock | `apps/server/src/domain/ib/settle.ts` (`settleAsAssumed`) | no (nothing is written) |

## Dropped tokens

The backticked tokens of a unit deliberately left out of the tree, for history or listing only, one line each: a dash, the token in backticks, a dash and the reason. `missing` does not report a token listed here.

- `market/price-bar-daily.ts` — history: the file no longer exists, and a repo-root path to it would fail the checker; `docs/agentic_dev/shared/candles-collect.md` ("Removed or legacy") names it as `price-bar-daily.ts` of `apps/server/src/market/`.
