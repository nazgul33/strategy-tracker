# strategy-tracker

A personal, self-hosted tool that **guides** daily stock trading and keeps the books. Orders are
placed manually on 삼성증권 mPOP (Korean mobile app, US stocks); this app computes what to order,
sends daily Telegram digests per strategy run, reads mPOP fill screenshots back via Telegram or a
web upload, extracts the fills with a configurable OpenAI-compatible vision endpoint, and books them
only after explicit confirmation. It never touches a brokerage API or places anything. A web UI
tracks progress per run (buckets, entry price, age, P&L), simulation mode replays historical trading
days through the same engine, and all copy ships in English and Korean. Full design:
[`docs/superpowers/specs/2026-11-10-strategy-tracker-design.md`](docs/superpowers/specs/2026-11-10-strategy-tracker-design.md).

Built as a Bun + TypeScript monorepo: pure domain packages in `packages/`, one server process in
`apps/server` (HTTP API + SPA static serving + Telegram long-polling bot + in-process cron jobs),
React UI in `apps/web`. Repo map and conventions: [`AGENTS.md`](AGENTS.md).

## Prerequisites

- [Bun](https://bun.sh) 1.x — the runtime for server and tests (containers use `oven/bun:1`).
- Docker + `docker compose` — for the MariaDB database and for deployment.

## Dev quickstart

```sh
bun install

# throwaway test/dev MariaDB on 127.0.0.1:3307
docker run -d --name st-mariadb-test \
  -e MARIADB_ROOT_PASSWORD=test -e MARIADB_DATABASE=st_test \
  -p 127.0.0.1:3307:3306 mariadb:11

cp .env.example .env   # then fill in DATABASE_URL, APP_PASSWORD, SESSION_SECRET
```

For the DB above, `DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`. `APP_PASSWORD` and
`SESSION_SECRET` are any non-empty strings in dev.

### Run in development — no build step needed

Dev mode never needs a build: Bun executes the TypeScript server directly, and Vite serves the UI
straight from source with hot reload. Start both processes, in two terminals (Bun auto-loads `.env`
from the project root):

```sh
bun run --cwd apps/server dev   # terminal 1: API + bot + cron on :8080, auto-restarts on save
bun run --cwd apps/web dev      # terminal 2: web UI on http://localhost:5173
```

Open **http://localhost:5173**. Vite proxies `/api` to `localhost:8080`, so leave `PORT` at its
default. Server code restarts on save; UI code reloads in the browser on save. `apps/web/dist` is
not read in this mode — there is nothing to build and no stale bundle to worry about.

DB migrations apply automatically at startup — there is no manual migrate step. `GET /api/health`
is public; every other `/api` route needs login with `APP_PASSWORD` (`POST /api/login`, session
cookie or `Authorization: Bearer`).

## Environment variables

Validation lives in `apps/server/src/wire/deps.ts` (`parseEnv`): it is hand-rolled on purpose so a
failure lists **every** offending variable name in one message. Blank/whitespace values count as
unset.

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `DATABASE_URL` | yes | — | `mysql://…` connection string |
| `APP_PASSWORD` | yes | — | web login password |
| `SESSION_SECRET` | yes | — | HMAC secret for session tokens |
| `PORT` | no | `8080` | HTTP port |
| `DIGEST_LANG` | no | `en` | `en` or `ko` |
| `DEFAULT_COST_PERCENT` | no | `0.07` | per-side trading cost prefilled for new runs and sims, as a percent with up to 3 decimals (`0` = no cost, max `100`) |
| `TELEGRAM_BOT_TOKEN` | no | unset | unset ⇒ bot disabled and no allowed chats, so nothing is sent; every notice (pipeline, reminder, nudge, order-cancel, booking) is still recorded (chat `web`) and listed under System notices (per-run ones also in the run's Notifications tab) |
| `TELEGRAM_ALLOWED_CHAT_IDS` | when token set | — | comma-separated Telegram chat IDs |
| `VISION_BASE_URL` | when token set | — | OpenAI-compatible vision endpoint base URL; read with or without a token; needed for any screenshot reading (Telegram or web upload) |
| `VISION_MODEL` | when token set | — | model name for fill extraction; read with or without a token; needed for any screenshot reading (Telegram or web upload) |
| `VISION_API_KEY` | no | empty | can also be set later in the web Settings page |

Settings stored in the DB `settings` table **override the env values** for vision base URL, model,
and digest language. Those three are read **at boot**, so a change to them needs a restart; the
vision **API key and the vision time limit are re-read from the DB on every capture**, so a new key
or limit applies without a restart (`apps/server/src/main.ts`).

The list of extra tickers for price candles (`barTickers`, see "Price candles") is also read from the
DB, on every candle run, so a change applies without a restart.

The Settings page saves only the fields you changed. A field left as it was loaded is not written
to the `settings` table, so a value that comes from the environment keeps coming from there.

The vision time limit (`visionTimeoutSec`, set on the web Settings page) is how long one vision read
may take before it is cut off. It is a whole number of seconds from 5 to 240, 60 by default, and it
applies to web uploads and to the Telegram bot alike. A stored value outside the range, or one that
is not a number, counts as the default. A read that runs out of time takes nothing in and says so:
on Telegram "Vision took too long to answer — nothing was taken in. Send the screenshot again.", on
the web "Vision took too long to answer — nothing was booked. Upload the file again."

## Deployment

### With Docker (recommended)

Put a root `.env` file with at least these (docker compose interpolates them):
`MARIADB_ROOT_PASSWORD`, `MARIADB_PASSWORD`, `APP_PASSWORD`, `SESSION_SECRET`. The app connects
with a dedicated account — `MARIADB_USER` (default `st_app`) on database `MARIADB_DATABASE`
(default `st_db`), which the MariaDB image creates and grants on first init; root is used only for
image bootstrap and manual admin. Optionally set `DIGEST_LANG` (defaults to `en`) and the
`TELEGRAM_*` / `VISION_*` vars (empty/unset ⇒ bot disabled, sends logged).

```sh
docker compose up -d --build
```

The image builds the web bundle inside the build (`cd apps/web && bun run build` in the
`Dockerfile`), so every deploy ships a fresh UI — no manual build step.

The app binds `127.0.0.1:8080` by default — compose maps the port to localhost only, so remote
access means putting a TLS reverse proxy on the host in front of it (the Telegram bot uses
long-polling and needs no inbound endpoint). To listen on all interfaces instead — e.g. the app
sits behind a TLS proxy on another machine — set `APP_BIND_HOST=0.0.0.0` in `.env`; traffic between
that proxy and the app is then plain HTTP on your network. DB migrations are applied in-process at
startup (`applyMigrations` in `apps/server/src/db/client.ts`); no manual step. Data persists in the
`st-data` volume. The `mr_` table split (migrations 0013–0015) cannot be rolled back; follow the
one-time steps in [`apps/server/db/README.md`](apps/server/db/README.md) before deploying it.

> Gotcha: on first init MariaDB bakes the root password **and** the `MARIADB_DATABASE` /
> `MARIADB_USER` / `MARIADB_PASSWORD` account into the `st-data` volume. Changing those in `.env`
> afterwards does not change what the running container accepts — the app then fails to connect.
> To adopt new credentials you must wipe the volume (`docker compose down -v` — **destroys all
> data**) or change them inside the running DB. Upgrading an **existing** root-based deployment:
> the entrypoint only creates the account on a fresh volume, so either create it by hand first
> (`CREATE USER '<MARIADB_USER>'@'%' IDENTIFIED BY '<MARIADB_PASSWORD>'; GRANT ALL ON \`st_db\`.*
> TO '<MARIADB_USER>'@'%';`) or accept one `down -v` from a backup.

### Without Docker (bare metal)

Build the UI once into `apps/web/dist`, then start the server — it serves the SPA (with an SPA
fallback for deep links) from that folder on `PORT` (default 8080):

```sh
bun install
bun run --cwd apps/web build   # writes the UI bundle into apps/web/dist
bun apps/server/src/main.ts    # API + bot + cron + SPA, on :8080 by default
```

Migrations again apply at startup; use the production DB of your choice in `DATABASE_URL`.

> Gotcha: the server only **reads** `apps/web/dist` — it never rebuilds it. After pulling code
> that touches `apps/web/`, re-run `bun run --cwd apps/web build` and hard-refresh the browser,
> or the server keeps serving the stale bundle. (Development mode has no such step — Vite serves
> the UI from source.)

## Telegram

Everything Telegram is optional: with `TELEGRAM_BOT_TOKEN` unset the bot never starts and the
allowed chat list is empty, so no Telegram message is sent at all. Every notice (pipeline, reminder,
nudge, order-cancel and booking) is then only recorded (chat `web`) and listed under **System
notices** on the MR runs page; per-run ones also appear in the run's Notifications tab. The web UI
stays fully usable. To turn it on, set
`TELEGRAM_BOT_TOKEN` + `TELEGRAM_ALLOWED_CHAT_IDS` (plus `VISION_BASE_URL` / `VISION_MODEL` for
fill extraction; the key may come from `VISION_API_KEY` or the web Settings page, which wins).
Restart — `main.ts` starts a long-polling bot (no inbound endpoint needed).

Only chat IDs on the allowlist get any response (`packages/telegram/src/bot.ts`). The bot is for a
private chat with its owner; group chats are not supported (blocking, see below, is per chat, not
per member):

- `/status` — current runs with held buckets and cash; `/orders` — today's open orders, grouped by run;
  `/help`, `/start`.
- Send a fill screenshot (mPOP) as a photo. To pick the run explicitly, caption it with the run id
  as the first word: `12 …`, `#12 …`, or `/capture 12 …`. With no run number the bot asks which
  strategy the screenshot is for (see "The bot asks first" below); its fills are then matched by
  ticker against that strategy's active runs only, and only if every ticker resolves to exactly one
  of them (an ambiguous or unknown ticker books nothing and says so, naming the strategy).
- The vision model extracts the fills; each becomes a pending fill with a `Yes`/`No` inline
  keyboard (except when its trade date had to be substituted, the date read is after today, or
  the tracker cannot tell which bucket sold a sell: that prompt has no buttons and points to the
  web Pending view). A fill dated after today (New York date) is refused everywhere, and a manual
  sell may ask for a bucket. `Yes` books it (lowest empty bucket for buys), `No` rejects. Nothing is booked without
  that tap. Re-sending the identical photo is deduped by content hash. A screenshot that cannot be
  read is answered with one of five messages (see "Reading a failed capture" below), and that reply
  is also listed under System notices.
- An image sent as a file (a Telegram document) is not read: the bot answers "Send the screenshot as
  a photo, not as a file." Other files get no reply.
- A fill-capture reminder goes out at 16:05 ET on trading days (nothing on weekends/holidays).

### The bot asks first

Every photo without a run in its caption is parked unread, and the bot replies to it with "Which
strategy is this screenshot for?" and four buttons in two rows: Mean reversion, VR, IB; then
Cancel. A strategy's button reads the screenshot and matches it against that strategy's runs;
Cancel discards it. The buttons go away from the question as soon as you press one, whatever the
press turns out to mean; if the press could not be read, the bot's reply brings them back while
that question is still the one open in the chat.

For Infinite Buying the bot answers with one message: how many fills wait on the run's Pending tab
and how they compare with the orders sent that day ("Of those: 2 as expected, 1 not expected."),
how many were dropped as already booked, waiting or rejected, and how many are marked as possible
duplicates. Nothing is booked and there are no Yes / No buttons: the fills are confirmed on the
web (see "Infinite Buying: unbooked days run on assumed fills").

- One question is open at a time per chat. Further photos are parked behind it, acknowledged with
  one "queued" line, and asked about in turn once the one before is answered. A photo whose caption
  names a run is taken in without a question, at once when nothing is parked in the chat and in its
  turn otherwise.
- While a photo is parked, everything else sent to the bot there (commands, plain messages,
  stickers, files, an image sent as a file included, and the buttons on waiting fills) is answered
  "Choose a strategy for the screenshot first." with the open question's buttons repeated. Messages
  the bot sends on its own (morning orders, alerts, booking notices) are never held.
- A parked photo expires 24 hours after it arrived, and the bot says how many screenshots expired
  and asks you to send them again. There is no timer: the line comes at server start or the next
  time you write to the bot.
- Any parked photo holds the next cycle step of every active Value Rebalancing run, because it may
  carry fills for any of them. Infinite Buying runs are never held, by a parked photo or by
  screenshot fills that wait.
- A photo the bot cannot download from Telegram, or cannot take in, is answered with a line asking
  for it again; one it cannot save is answered with a line saying to send it from the web app
  instead; a take-in that worked but whose reply could not be sent says to check the pending fills
  in the web app.

## Infinite Buying: unbooked days run on assumed fills

The 04:30 job does not wait for you to book yesterday's fills. For each day of an Infinite Buying
run whose fills are not booked, the app works out which of the orders it sent that day filled, from
the day's close and high: a limit-on-close buy filled when the close was at or below its price, a
limit-on-close sell when it was at or above, a market-on-close order always, and the take-profit
limit sell when the day's high reached it. Those assumed fills count in every figure and in the
next morning's orders, and the morning message lists them at its top, day by day (the newest five
in full).

You settle a day in one of three ways:

- **Filled as assumed**: one press, on the button under the morning message or on the run page's
  Pending tab. It books exactly what was assumed, for every assumed day up to that one, and
  changes no figure. (One exception: when it ends a cycle, orders that were sent after that end no
  longer count; the reply names those days.)
- **Edit and book** (Pending tab): change the fills to what your broker shows, add or remove
  lines, then book. No lines records that nothing filled that day.
- **A screenshot**: upload the broker's fills list (**Upload screenshot** on the run's page or on
  `#/ib/pending`), or send it to the bot and press IB (or caption it with the run id). Nothing is
  booked by itself: its fills wait on the run's Pending tab, each one labelled against the orders
  sent that day. *As expected* is a fill of an order the close implies filled; *differs* is a fill
  of an order the app took as not filled (or with other shares); *already booked* is a fill of an
  order that already has a booked fill; *not expected* matches no order; *no orders* is dated a
  day on which none were sent; *not checked yet* is a day whose orders were sent and whose close
  is not stored yet. Confirm a row one at a time (change it first if the read is wrong) or reject
  it. **Confirm all** books only the rows that are *as expected*, are not marked as possible
  duplicates and have a date read from the screenshot. It works one day at a time, oldest day first,
  and books a day's fills together or leaves the day as it was: when one of them is refused, none of
  that day is booked and the reply lists them all as refused. A row is shown as a possible duplicate
  when it equals a fill booked since the screenshot arrived, or when a fill booked for its day and
  side cannot be tied to one sent order (a day typed as one total); Confirm all leaves those rows,
  and you can still confirm them by hand. A confirm is refused when the row's label, the order it
  matches or its possible-duplicate mark is no longer what the page showed; the page then reads the
  list again. A confirmed fill is a fill like a typed one: it must stand on its own (a sell that
  only an earlier assumed buy can carry is refused until you settle that day), it settles its day
  while it is there, so the day's other assumed fills stop counting, except a fill matched to the
  take-profit order, which stands in for that order only, and changed orders are sent to you again.
  On a day whose orders were sent and whose close is not stored yet, a row still names the order it
  is for, so that a take-profit fill is booked as one. The screenshot is deleted once its last row
  is decided, unless you asked to keep it (see "Keeping an Infinite Buying screenshot for review").

Typing a fill on the Fills tab also settles its day while that fill is there; the dialog warns you
when that makes assumed fills stop counting. A take-profit fill that the app shows as "uncertain"
(it filled before or after hours) is booked as a take-profit fill and leaves the rest of the day
assumed.

A day the app cannot judge (no close stored, the day's orders unreadable or sent for an earlier
cycle, or fills the books cannot carry) counts as nothing filled until you book it by hand. Booked
fills must stand on their own: a fill that only fits together with an earlier assumed fill is
refused until you settle the earlier day. A cycle that looks finished while a day before its end
is still assumed waits; settling it starts the next cycle, and its orders are sent to you.

After the upgrade, an existing run assumes from the next New York day on (the Pending tab names
the day). The day of the upgrade itself is booked the old way.

### Keeping an Infinite Buying screenshot for review

A vision model can misread a broker screenshot, and a screenshot is deleted as soon as the last of
its rows is decided. To check a misread afterwards, you can keep the screenshot. On a run's Pending
tab the app asks "Keep the screenshot for review?" in two cases, when the row still has its
screenshot and that screenshot is not kept yet:

- when you **reject** a row (vision may have read a fill that is not there), and
- when you **confirm a row you edited**, that is, changed its side, shares, price, date or fee from
  what vision read. (A row that arrived without a date and keeps the day the app gave it is not
  edited.)

Confirming a row you did not change asks nothing, and neither does a row of a screenshot you kept
already (a kept screenshot stays kept, so the question could change nothing). **Keep for review**
carries on with the confirm or reject and keeps the screenshot; **Don't keep** carries on without
keeping it, and a screenshot that is not kept is deleted once its last fill is decided; closing the
question (the close button or Escape) cancels, and the row stays as it was. Nothing is sent while the
question is open, and no other row action, Edit or Confirm all starts until you answer. Keeping
changes nothing that is booked: the confirm or reject is refused or accepted, and orders are sent
again, exactly as without it. A decision that is refused keeps nothing.

**Confirm all as expected** never asks and never keeps.

Every confirm or reject of a screenshot row also leaves a small record of what vision read and what
you booked (nothing, for a reject). When a screenshot is deleted at its last decision, its records
go with it; a kept screenshot keeps all its records, including the ones of rows decided later (also
by Confirm all), and a kept screenshot is never deleted by a later decision or by the server's
clean-up at start. The **Vision review** page (`#/ib/vision-review`) lists the kept screenshots,
newest first: the picture, the run, and for each fill decided from it what vision read next to what
was booked, with the fields you changed marked, or "rejected". A field vision read nothing for is
marked only for a fill you edited, and the "auto" tag on a fee (the app worked it out) is left off
when nothing at all was read. **Delete** removes the entry and the
picture for good. The page lists Infinite Buying screenshots only, and mean reversion's page lists
only its own. A row that was already waiting before the upgrade has no read values: it never counts
as edited, so confirming it asks nothing, and its record shows no read values.

## Screenshot upload (web)

The same fill screenshots can be uploaded from the web UI, with or without the bot
(`POST /api/captures`, `apps/server/src/http/routes/captures.ts`). It needs `VISION_BASE_URL` /
`VISION_MODEL` (or their Settings values); without them the upload answers 503.

- **Upload screenshot** on a run's page pins the fills to that run; fills for other tickers are
  ignored. The same button on a strategy's **Pending** page (`#/mr/pending`, `#/vr/pending`,
  `#/ib/pending`) hands the screenshot in for that strategy: each ticker is matched against that
  strategy's active runs only, with the same rules as a Telegram photo answered with that
  strategy. A ticker shared by runs of different strategies is therefore never ambiguous across
  strategies; a screenshot that holds fills for several is uploaded once from each Pending page.
  The API takes a `runId` or a `strategy` (`mr`, `vr` or `ib`) form field, exactly one of them.
- Accepted types are JPEG, PNG, WebP and GIF, up to 8 MB per file (HEIC is not supported).
- Results show per file in the popup; nothing is booked there — the fills wait in **Pending** for
  confirmation, as with Telegram.
- The vision read is cut off at the vision time limit (60 s by default, at most 240 s; see
  "Environment variables"), and the server's `idleTimeout` is 255 s, Bun's maximum, so the answer
  always arrives. A TLS reverse proxy in front of the app must therefore allow at least 255 s per
  request (for nginx, `proxy_read_timeout 255s;` — its default is 60 s). It must also accept request
  bodies of at least 9 MB (for nginx, `client_max_body_size 9m;` — its default is 1 MB).

### Reading a failed capture

Telegram and the web word a failed capture the same way. Every message except "No fills were found"
and the time-out line is followed by an "In use" line naming the model, URL and key source the
server is running with, each marked `Settings` or `env` (`not set` for a missing key). The two
setup-related messages (the first two below) then add an advice line and end with an "Original
error" line. That line carries the vision service's own answer after its HTTP status
(`http 401: …`), or the connection error, or, for a reply that is not OpenAI-style and states no
error, the tracker's own short reason. It is always one line, the service's text is cut at 200
characters, and it is never translated. A URL or model changed in Settings applies only after a
server restart; the key and the time limit are re-read on every capture. A read that ran out of the
vision time limit is the fifth message: one line, "Vision took too long to answer", with no "In
use" line or advice, on the web and on Telegram.

- **"The vision service did not accept the request."** The service refused the request, could not
  be reached, dropped the connection while answering, or answered with status 200 but stated an
  error instead of a reply (shown as `http 200: …`). The original error says why — for example a
  model name it does not serve, a rejected key, or a rate limit.
- **"The vision service answered, but not as an OpenAI-compatible API."** Something answered at the
  configured URL, but neither with an OpenAI chat-completions reply nor with a stated error
  (original error `response body not json` or `no content`) — typically a base URL that points at
  a web page or at a different kind of API. Make sure the configured vision API is OpenAI-compatible.
- **"The vision model answered, but not in a form the tracker understands — …"**: the reply was
  OpenAI-style, but the model's text was not usable, or there was none (`no content`: for example a
  reasoning model that used up its tokens before answering, or a refusal). Try again; if it keeps
  happening, the model in use is probably not suited to reading screenshots.
- **"No fills were found in this image."**: the screenshot does not show the fills list; book the
  fill manually.

An API key longer than 8 characters is never shown in full. Where the original error echoes it, it
appears as its first 4 and last 4 characters around four dots — `sk-LEAKCHECK-7f3a9c2e` reads
`sk-L....9c2e`. The dots are four whatever the key's length, so the length is not shown. A partial
echo of 8 or more consecutive characters of the key is masked the same way: the characters from the
key's middle become four dots. The dots can come out shorter in two places: at the very end of the
line they are trimmed with the sentence punctuation, and where the 200-character limit cuts the line
they are cut short with it. A key of 8 characters or fewer has no middle and is never masked, so
placeholder keys such as `test`, `local` or `ollama` change nothing. With a longer word-like
placeholder key, an ordinary word that is 8 characters of it is partly dotted: under the key
`sk-no-key-required` the word `required` reads `....ired`. For a vision server that needs no key,
leave the key unset.

## Price candles

The app collects 30-minute price candles for the pre-market (04:00 to 09:30 New York), the regular
session and the after-market (16:00 to 20:00) and keeps them in its database (the table
`price_bars`). **Nothing uses them yet**: the candles only accumulate, for the features that will
read them. Collecting starts when you deploy this version and the server first runs on a trading day.

- **What is collected.** The tickers of every active or paused run of the three strategies, plus the
  tickers you list under **Extra tickers for price candles** on the Settings page (up to 20, letters,
  digits, `.` and `-`, separated by commas, spaces or line breaks; a ticker you remove from the list
  stops being fetched and its stored candles stay). The list is read at every run, so a change
  applies at once.
- **When.** 34 runs on every trading day, at minutes 3 and 33 of each hour in New York time: 04:33,
  then 05:03 to 20:33, then 21:03 (a half day runs the same times, because the after-market follows
  an early close). Each run asks the price provider (Yahoo) for the last 5 days of each ticker and
  stores the candles that are over; a candle that is still forming is left for the next run. The
  candles of today are written again by every run (a late print can change a candle minutes after it
  ended); a candle of an earlier day is stored only when it is missing, so a day that is over does not
  change afterwards. In winter the provider cuts a past day at 19:00 New York. Measured at 01:30 New
  York, it still served the previous evening's 19:00 and 19:30 candles; only older days were cut. So
  a winter day's 19:00 and 19:30 candles are served that evening and for some hours after, and are
  gone once the day is no longer the newest. A run of that evening stores them (the 19:00 candle from
  the 19:33 run on, the 19:30 candle from the 20:03 run on); the runs at 20:33 and 21:03 read them
  again while the provider still serves them, so they pick up a late print, and a ticker whose
  earlier evening run failed gets them after all. Whether the 04:33 run of the next morning still
  finds them was not measured. If every run of that evening from 19:33 on fails for a ticker (or the
  server is down), those two candles are lost, unless a run of the next morning still finds them: a
  day filled in later by a backfill has 30 candles where a day collected live has 32.
- **History starts when collecting starts.** The provider serves 30-minute candles for the last 60
  trading days only, so older ones can never be fetched later. A ticker seen for the first time is
  backfilled once: 60 trading days of 30-minute candles (about three months) and 730 trading days of
  1-hour candles (about three years). Backfills are large, so they wait until 08:00 New York and run
  for two tickers per run; many new tickers fill in over a few runs. A ticker whose newest stored
  candle is more than 5 days old (the server was down, or the provider failed) is backfilled again,
  at most once in 5 days; what the provider no longer serves is a hole that stays. A 5-day answer is
  never appended beside stored candles it cannot be compared with (none of its candles is stored
  already): the app then asks for 60 days at every run from 08:00 until that answer is stored.
- **Splits.** The provider's candles are adjusted for splits, and a candle cannot be fetched again
  after 60 trading days. When a stock split the provider reports is recorded (see "Bar-cache
  caveat"), the stored candles of that ticker from before the split day are adjusted with it: prices
  divided and volumes multiplied by the ratio, rounded to 0.0001. A split you enter by hand changes
  no candle.
- **The table on the Settings page** (under the field, **Price candles**) has a row per collected
  ticker: its source (*Run* for a ticker of a run, *Listed* for one from your list), the number of
  stored 30-minute and 1-hour candles, the oldest and newest stored 30-minute candle (both in New
  York time, as `YYYY-MM-DD HH:MM`) and its state. A ticker you save, or whose run you create,
  appears in the table after the next run. The table is read when the page opens, after a save and
  after a *Start again* is made; it does not reload by itself otherwise. The states, in the order
  they are judged, and what to do:
  - *No longer collected*: the ticker is not on any active or paused run and not on your list now.
    Nothing to do; its candles are kept.
  - *Stopped: prices changed like a split*: most of the candles the app already holds came back from
    the provider with a close that differs by a factor of 1.4 or more either way, and no split is
    recorded for the ticker. A change of terms moves every candle before one day and leaves the
    candles from that day on as they were, so the app counts only the candles up to the newest one that
    differs ("more than half of the candles up to the newest one that differs"): the later ones agree
    whatever the terms and say nothing. Storing the new candles beside the old ones would mix two
    share counts, so the ticker is held (kept in the database, so a restart does not forget it) and
    nothing is stored for it. One corrected candle among a day's candles is not a stop: when only a few
    of the candles compared differ, the app logs them, keeps the stored candles as they are and goes
    on storing. (A corrected candle that is the only one compared does hold the ticker; the 60-day
    fetch from 08:00 compares many and ends that stop.)
    Under the state the table says what the app saw: "Since 2026-12-02: 118 of 120 candles came back at
    ×4.00." (the date is the New York day the stop began; ×0.50 means half the stored price) and, when
    the factor looks like one, "Looks like a 2-for-1 split." or "Looks like a 1-for-4 reverse split."
    A stop made before the app kept these figures shows only "Since 2026-12-02.".
    A stop remembers the day its candles differed through, and it ends by itself, whatever its age, only
    on evidence about the days up to that day: candles stored since the change agree trivially and end
    nothing. It ends in two ways. When an answer of the provider overlaps the stored candles of those
    days and agrees with them (not more than half of them differ), because the provider reported the
    split and the app adjusted the stored candles (the app records the split and, when a daily price
    from before the split is stored, tells you; a ticker only you listed usually has none, and its
    split is then recorded without a message), or because its prices came back. When no answer
    overlaps those days any more (the provider serves 30-minute candles for 60 trading days only), the
    app compares the provider's daily prices with the newest stored days up to that day and with the
    recent days of the answer, and ends the stop when both agree and the daily prices run on without
    a jump of 40% or more between two days; for that the provider has to have reported the split (the
    app then records it and adjusts the stored candles) or its prices have to be back. Only a 60-day
    answer, which the app asks for at every run from 08:00, can end a stop that way and stores its
    candles in the same run; a 5-day answer that holds no candle of those days never ends a stop (the
    wider fetch from 08:00 New York does the comparison with the daily prices). What remains: a
    provider that changed its prices and never reports the split keeps the ticker stopped, and so
    does a real move of 40% or more in one day during a stop. For those there is the **Start again**
    button (below).
  - **Start again**: a stopped row has this button. It asks first ("Start X again?") and says what it
    does: it deletes every stored candle of that ticker, both sizes, and its backfill marks, and fetches
    again as for a new ticker: when the next run is before 08:00 New York it fetches the last 5 days,
    and from 08:00 on 60 trading days of 30-minute candles and about three years of 1-hour candles
    (a next run after 08:00 does that at once; at most two tickers are filled in a run). What comes
    back is only what the provider still serves, so 30-minute candles older than 60 trading days are
    lost. Use it when the provider never reports the split. When a stop begins right after the app
    announced a split of that ticker, wait rather than press it: the stop ends by itself once the
    provider's candles follow the split. If the provider reports the split later, the candles fetched
    from then on are left as they are: they were fetched in the terms the provider already had, so the
    split is recorded as always and adjusts none of them a second time (a split dated after the day
    you pressed the button adjusts as always). A ticker that is not stopped has no button, and if it
    is no longer stopped when you confirm, the app says so and deletes nothing. If a run is in the
    middle of that ticker while it is started again, it can be stopped once more with nothing stored,
    and the next run ends that stop.
  - *Nothing fetched: check the symbol*: the ticker has no 30-minute candle at all and a run has
    served it since the server started (until then such a ticker reads *Filling in history*). Under
    the state the table says why: "The provider does not know this symbol." (a typo, or a symbol the
    provider has no data for: it answers "not found"); "The requests to the provider fail."; "The
    provider answers but has no candles the app can store. Markets outside the US are not supported
    yet." (it answered with a result and no candle: the answer has none of the three US session
    windows, as a symbol of a market outside the US such as `005930.KS` or `VOD.L`, a crypto pair or
    a fund, or the provider knows the symbol and has no candle of it in the range, as a delisted bank
    such as `FRCB`; neither is an unknown symbol; support for other markets is listed in GitHub issue
    #182); or "Catching up by itself at one of the next runs.". Check the symbol on the Settings
    page.
  - *Behind*: it has candles, but its newest one is older than the last finished trading day,
    whatever its backfill. The app tries again at every run. Under the state the table says why:
    "The provider answers but has nothing new: the ticker may not be trading." (the provider does not
    say whether it is halted, suspended or delisted), "The requests to the provider fail.", "The
    provider does not know this symbol." or "Catching up by itself at one of the next runs." (a 5-day
    answer the app waits to widen). No reason is shown
    right after a restart of the server, until a run has served the ticker. Nothing to do, unless the
    ticker is suspended or delisted: then take it off the list or close its run.
  - *Filling in history*: its first backfill has not been made yet (it waits for 08:00 New York or
    for its turn). Nothing to do.
  - *Up to date*: the newest candle is from the last finished trading day or later.
- **The daily message.** Once a trading day, after the first run that finds a ticker of the run
  *Behind*, *Stopped* or *Nothing fetched*, the app sends one message to the allowed chats and lists
  it under System notices (a ticker that is still *Filling in history* does not count). It has a line
  for each kind that applies, in that order: "Price candles are behind for X: nothing new was stored
  for the last trading day. The app tries again every 30 minutes; the Settings page shows each
  ticker's state."; "Price candles for X are not being stored: the provider's prices changed like a
  stock split that is not recorded. Collecting goes on by itself once the provider reports the split.
  If it never does, use "Start again" on the Settings page."; "No price candles could be fetched for
  X. Check the symbol on the Settings page; the app tries again every 30 minutes." A ticker that is
  *Stopped* is named every day while it lasts.
- **Time limit.** Every request to the price provider (these and the existing ones) stops after 15
  seconds and counts as failed, so a hanging request no longer stalls a job; the pre-market price of
  the 04:30 job falls back to the last close.

## Web app addresses

The web app's addresses start with the strategy: `#/dashboard` (also the empty address, and where
the app opens), `#/mr`, `#/vr` and `#/ib` (each strategy's runs), then `#/settings` and `#/login`.
Every strategy has the same four addresses below its own, `/:id` (a run's page), `/pending`,
`/vision-review` and `/sim`. A screen a strategy does not have yet shows a "not available yet" page
(today `#/vr/vision-review`, `#/vr/sim` and `#/ib/sim`), so none of those is
an address that "is not a page". Mean reversion and Infinite Buying each have a Vision review page
(`#/mr/vision-review`, `#/ib/vision-review`). Mean reversion also has a
simulation's page, `#/mr/sim/:id`. A query part picks a tab on a run's page:
`#/vr/:id?tab=pending` and `#/ib/:id?tab=pending` open a VR or an IB run on its Pending tab, and `#/mr/:id?tab=notifications` (with
`&notice=N` to point at one notice) opens a mean-reversion run on its Notifications tab.

Any other address is not a page and opens the Dashboard, replacing itself in the address bar by
`#/dashboard`, so Back still leaves the app's previous page. That covers the flat addresses of the
first release (`#/runs`, `#/pending`, ...), unknown words, a run id that is not a positive number
and extra parts. Signed out, such an address goes to the sign-in page like every other, and then to
the Dashboard.

## Schedules

All jobs run on croner with timezone `America/New_York` (`apps/server/src/pipeline/wire.ts`), Mon–Fri
only — nothing on weekends:

| When (ET) | Job |
| --- | --- |
| 07:30 Mon–Fri | Morning pipeline: digest with buy/sell LOCs, forced sells, notices. On an NYSE holiday it sends a "market closed" note instead of a digest. |
| 16:05 Mon–Fri | Fill-capture reminder (skipped on market holidays). |
| 17:00, 18:00, 19:00 Mon–Fri | Evening close job: stores the day's closing price for every active or paused run's ticker (skipped on market holidays; no message, except the notice for a stock split recorded with it — see the bar-cache caveat below). |
| 04:33, 05:03, 05:33 … 20:33 and 21:03 Mon–Fri | Price candle collection: 34 runs a trading day (skipped on market holidays; no message, except the once-a-day notice described under "Price candles"). |
| Dec 1, 08:00 | Calendar-maintenance nudge (see caveat below). |

The digest carries one "⚠️ Unconfirmed orders from <date>: N" line per trade date, oldest first, naming every order left unresolved that no recorded digest has named yet, each exactly once; if a morning's digest could not be recorded, or the orders could not be marked afterwards, they are named again the next morning.

Manual trigger for the morning pipeline: `POST /api/trigger/morning` (authenticated). It is safe to
repeat: a run that already has orders for today is not planned again and gets a notice saying so, so
after a failed-run warning it plans only that run. If the pipeline stops before any run is planned, it
sends a global warning and the trigger answers 500 with `{ "error": "pipeline-error" }`.

## Calendar caveat (NYSE data)

The NYSE holiday/early-close calendar is committed **static data covering 2025–2028**
(`NYSE_YEARS` in `packages/calendar/src/nyse-data.ts`). For a year outside that range `dayInfo()`
knows only weekends — every weekday counts as a trading day, so holidays would be missed silently.
That is why the app sends a "December — time to load next year's NYSE calendar" nudge to all allowed
chats every **December 1st**: before the next year arrives, add its schedule to `nyse-data.ts`.

As a second line of defense, the morning pipeline cross-checks the day's open/closed status against
a remote calendar API (`howmanytradingdays.com`, `packages/calendar/src/crosscheck.ts`) before
sending anything. A disagreement sends a warning to every allowed chat and aborts that morning's
digest — a loud conflict, never a silent failure. (If the remote API itself is unreachable, the run
proceeds with the local calendar.)

## Bar-cache caveat (corporate actions)

Daily OHLC bars are cached for good: a date range once marked covered in `bar_coverage` is never
refetched (`apps/server/src/market/bars.ts`). Yahoo restates historical OHLC after a split or
similar corporate action.

**Splits are handled by the server.** Every price request (the morning, evening and 04:30 jobs, the
bar cache and the candle collector) also asks Yahoo for its split events. When an answer reports a split that is not
recorded yet and a stored price of the ticker is dated before it, the server fetches the ticker's
bars again from its oldest stored day through the last finished day and, in one step, overwrites
the stored bars and records the split in `price_splits` (`apps/server/src/market/splits.ts`), and the
stored candles of the ticker from before the split day are adjusted in the same step. The
stored prices of a ticker are therefore on one scale: adjusted for exactly the splits recorded as
the provider's. You get one notice per recorded split, naming the runs on the ticker. Infinite
Buying runs assume the split until you answer it on the run page; mean-reversion and Value
Rebalancing books are not adjusted. If the refresh fails, the split is not recorded, the close
counts as missing and the next price request tries again.

A split you enter by hand on an Infinite Buying run (one the provider does not report) is recorded
as yours and changes no stored price; the run reads the earlier closes through it.

What is left to you is a restatement Yahoo does not report as a split event: a sim spanning it
would mix cached bars on the old scale with fresh ones on the new, silently. Clear the ticker's
coverage so the next read refetches:

```sql
DELETE FROM bar_coverage WHERE ticker = 'NVDA';
DELETE FROM price_history WHERE ticker = 'NVDA';  -- optional; stale rows are overwritten in place
```

Each time the server records a gap the provider had no data for, it logs a `[bars] <ticker> <from>..<to>: provider returned no data; recorded as covered` warning; that line names the ticker and range to clear.

## Testing

```sh
bun test                                   # unit + HTTP suites; DB suites self-skip without TEST_DATABASE_URL
bun run typecheck
```

Integration gate (requires the test DB from the quickstart running on 127.0.0.1:3307):

```sh
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test
```
