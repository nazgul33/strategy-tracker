# strategy-tracker

A personal, self-hosted tool that **guides** daily stock trading and keeps the books. You place every
order at your broker yourself; this app computes what to order and sends the orders to Telegram:
each trading day for a mean-reversion or Infinite Buying run, and for a Value Rebalancing run when a
two-week cycle opens (before the run holds shares, a buy instruction each trading day). For a run at
삼성증권 mPOP (Korean mobile app, US stocks) it reads fill screenshots back via Telegram or a web upload
and extracts the fills with a configurable OpenAI-compatible vision endpoint. A run can instead be
tied to a Meritz account, whose fills are read from Meritz's Open API (see
[Broker accounts](#broker-accounts)). Either way fills wait in **Pending** and are booked only after
explicit confirmation. The app never places, changes or cancels an order. A web UI tracks progress
per run (buckets, entry price, age, P&L), simulation mode replays historical trading days through the
same engine, and all copy ships in English and Korean.
Full design:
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
default. Server code restarts on save; UI code reloads in the browser on save. The page on :5173
does not read `apps/web/dist` — there is nothing to build and no stale bundle to worry about (a bundle
built earlier is still served on :8080).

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
| `TELEGRAM_BOT_TOKEN` | no | unset | unset ⇒ bot disabled and no allowed chats, so nothing is sent; every notice (pipeline, reminder, nudge, order-cancel, booking) is still recorded (chat `web`) and listed under System notices (per-run ones also in the run's Alerts tab) |
| `TELEGRAM_ALLOWED_CHAT_IDS` | when token set | — | comma-separated Telegram chat IDs |
| `VISION_BASE_URL` | no | — | OpenAI-compatible vision endpoint base URL; read with or without a token; needed for any screenshot reading (Telegram or web upload), from here or from the web Settings page |
| `VISION_MODEL` | no | — | model name for fill extraction; read with or without a token; needed for any screenshot reading (Telegram or web upload), from here or from the web Settings page |
| `VISION_API_KEY` | no | empty | can also be set later in the web Settings page |
| `BROKER_SECRET_KEY` | no | unset | 32 bytes in base64; encrypts broker credentials and tokens (see [Broker accounts](#broker-accounts)) |
| `MARKET_FAKE_URL` | no | unset | staging rehearsals only: sends the Yahoo and Nasdaq requests to the fake market at this URL (see "Rehearsing a split in staging"); never set it in production |

Settings stored in the DB `settings` table **override the env values** for vision base URL, model,
API key and digest language. Every saved setting applies without a restart: the vision base URL, model,
API key and time limit are **re-read from the DB for every screenshot**, on the web and on Telegram (a
read already running keeps the values it started with), and a saved **digest language applies to the
next Telegram message** (`apps/server/src/main.ts`).

**Find models**, beside the vision model field on Settings, asks the server for its model names
(`GET {base URL}/models`) with the URL and key typed on the page, saved or not. A click on a name
fills the field; nothing is saved until Save, and a name can still be typed. A model name that holds
the API key (by the masking rule under "Reading a failed capture") is left out of the list.

The list of extra tickers for price candles (`barTickers`, see "Price candles") is also read from the
DB, on every candle run, so a change applies without a restart.

Screenshot AI, Telegram and the extra tickers on Market data each have their own Save, which saves
only the fields you changed in that part; Accounts has no Save (its buttons act at once). A field left
as it was loaded is not written to the `settings` table, so a value that comes from the environment keeps coming from there.

The vision time limit (`visionTimeoutSec`, set on the web Settings page) is how long one vision read
may take before it is cut off. It is a whole number of seconds from 5 to 240, 60 by default, and it
applies to web uploads and to the Telegram bot alike. A stored value outside the range, or one that
is not a number, counts as the default. A read that runs out of time takes nothing in and says so (see
"Reading a failed capture").

## Deployment

### With Docker (recommended)

Put a root `.env` file with at least these (docker compose interpolates them):
`MARIADB_ROOT_PASSWORD`, `MARIADB_PASSWORD`, `APP_PASSWORD`, `SESSION_SECRET`. The app connects
with a dedicated account — `MARIADB_USER` (default `st_app`) on database `MARIADB_DATABASE`
(default `st_db`), which the MariaDB image creates and grants on first init; root is used only for
image bootstrap and manual admin. Optionally set `DIGEST_LANG` (defaults to `en`),
`DEFAULT_COST_PERCENT`, `BROKER_SECRET_KEY` and the `TELEGRAM_*` / `VISION_*` vars (without
`TELEGRAM_BOT_TOKEN` the bot is off and nothing is sent; with it, `TELEGRAM_ALLOWED_CHAT_IDS` is
required).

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
> (``CREATE USER '<MARIADB_USER>'@'%' IDENTIFIED BY '<MARIADB_PASSWORD>'; GRANT ALL ON `st_db`.* TO
> '<MARIADB_USER>'@'%';``) or accept one `down -v` from a backup.

### Without Docker (bare metal)

Build the UI once into `apps/web/dist`, then start the server — it serves the SPA (with an SPA
fallback for deep links) from that folder on `PORT` (default 8080):

```sh
bun install
bun run --cwd apps/web build   # writes the UI bundle into apps/web/dist
bun apps/server/src/main.ts    # API + bot + cron + SPA, on :8080 by default
```

Migrations again apply at startup; use the production DB of your choice in `DATABASE_URL`.

> Gotcha: the server only **reads** `apps/web/dist` — it never rebuilds it. After pulling code that
> touches `apps/web/` or a package the web UI bundles (`packages/core`, `packages/calendar`,
> `packages/strategies`), re-run `bun run --cwd apps/web build` and hard-refresh the browser, or the
> server keeps serving the stale bundle. (Development mode has no such step — Vite serves the UI
> from source.)

## Telegram

Everything Telegram is optional: with `TELEGRAM_BOT_TOKEN` unset the bot never starts and the
allowed chat list is empty, so no Telegram message is sent at all. Every notice (pipeline, reminder,
nudge, order-cancel and booking) is then only recorded (chat `web`) and listed under **System
notices** on the MR runs page; per-run ones also appear in the run's Alerts tab. The web UI
stays fully usable. To turn it on, set
`TELEGRAM_BOT_TOKEN` + `TELEGRAM_ALLOWED_CHAT_IDS`. Fill extraction also needs a vision URL and model,
from `VISION_BASE_URL` / `VISION_MODEL` or the web Settings page (a saved value wins), and optionally a
key (`VISION_API_KEY` or the Settings page); without a URL and model a screenshot is answered "Vision is not set up — this screenshot was not kept and nothing was read. ...".
Restart — `main.ts` starts a long-polling bot (no inbound endpoint needed).

Only chat IDs on the allowlist get any response (`packages/telegram/src/bot.ts`). The bot is for a
private chat with its owner; group chats are not supported (blocking, see below, is per chat, not
per member):

- `/status` — your active runs (mean reversion with held buckets and cash); `/orders` — today's open
  orders, grouped by run; `/help`, `/start`. A paused Value Rebalancing or Infinite Buying run is
  listed too, marked as paused (an Infinite Buying one with "Paused: no orders go out." or "Paused
  for a possible split: answer it on the run page."); a paused mean-reversion run and closed runs
  are not listed.
- Send a fill screenshot (mPOP) as a photo. To pick the run explicitly, caption it with the run id
  as the first word: `12 …`, `#12 …`, or `/capture 12 …`. With no run number the bot asks which
  strategy the screenshot is for (see "The bot asks first" below); its fills are then matched by
  ticker against that strategy's active runs only (account runs left out). Each ticker is handled on
  its own: one that resolves to exactly one run is taken in; one that resolves to none or to several
  takes nothing in, and the bot says so, naming the strategy.
- The vision model extracts the fills, and each becomes a pending fill. A mean-reversion one comes
  with a `Yes`/`No` inline keyboard (except when its trade date had to be substituted, the date read
  is after today, the tracker cannot tell which bucket sold a sell, or it is a buy from a screenshot
  with two or more buys: that prompt has no buttons and points to the web Pending view). Value
  Rebalancing and Infinite Buying fills have no buttons: you confirm them on the web. A fill dated
  after today (New York date) is refused everywhere, and a manual sell may ask for a bucket. `Yes`
  books it (a buy joins a bucket already bought that same day, and otherwise starts an empty one, a
  never-used one first), `No` rejects. Nothing is booked until you confirm it, with that tap or on
  the web's Pending tab. The identical photo sent again is recognised by its content: for a Value
  Rebalancing or Infinite Buying run, a photo that once added waiting fills is never taken in
  again; for mean reversion it is refused while one of its fills still waits, and later read again,
  with the fills already booked left out. Every photo is first checked for personal data by a call
  to the vision service of its own; when that check fails, the only answer is that the screenshot
  "could not be checked for personal data" and was not kept. After the check, a screenshot that
  cannot be read is answered with one of five messages (see "Reading a failed capture" below), and
  that reply is also listed under System notices. Every reply about the reading of a screenshot, the
  failure lines included, and the question of which strategy it is for, is sent as a reply to that
  photo. The short notices that come before the reading (vision not set up, a failed personal-data
  check, a photo that could not be downloaded or kept, a photo queued behind others, an expired
  question) are plain messages, and so is "Could not read the question" after a strategy button when
  another screenshot is first in the queue.
- An image sent as a file (a Telegram document) is not read: the bot answers "Send the screenshot as
  a photo, not as a file.", once for an album of such files. Other files get no reply.
- A fill-capture reminder goes out at 16:05 ET on trading days (nothing on weekends/holidays).

### The bot asks first

A photo without a run in its caption is first checked for personal data (one call to the vision
service; see "Reading a failed capture"), then parked with its fills unread, and the bot replies to
it with "Which strategy is this screenshot for?" and four buttons in two rows: Mean reversion, VR,
IB; then Cancel. A photo that cannot be checked, or that arrives while vision is not set up, is not
kept. While the check runs, anything else you send is answered "Checking the screenshot for personal
data. Try again in a moment." A strategy's button reads the screenshot and matches it against that strategy's runs;
Cancel discards it. The buttons go away from the question as soon as you press one, whatever the
press turns out to mean; if the press could not be read, the bot's reply carries the buttons
again.

For Infinite Buying the bot answers with one message: how many fills wait on the run's Pending tab
and how they compare with the orders sent that day ("Of those: 2 as expected, 1 not expected."),
how many were dropped as already booked, waiting or rejected, and how many are marked as possible
duplicates. Nothing is booked and there are no Yes / No buttons: the fills are ticked and confirmed
on the run's Pending tab (see "The Pending tab" under "Infinite Buying: unbooked days run on assumed
fills").

- One question is open at a time per chat. Further photos are parked behind it, acknowledged with
  one "queued" line, and asked about in turn once the one before is answered. A photo whose caption
  names a run is taken in without a question, at once when nothing is parked in the chat and in its
  turn otherwise.
- While a photo is parked, everything else sent to the bot there (commands, plain messages,
  stickers, files, an image sent as a file included, and the buttons on waiting fills) is answered
  "Choose a strategy for the screenshot first." with the open question's buttons repeated. (The
  buttons of a split calendar question and of a broker routing question still work.) Messages the
  bot sends on its own (morning orders, alerts, booking notices) are never held.
- A parked photo expires 24 hours after it arrived, and the bot says how many screenshots expired
  and asks you to send them again. There is no timer: the line comes at server start, the next time
  you write to the bot or press one of its buttons (those of a split calendar or broker routing
  question aside), or when the morning job repeats the open question (which it does while that
  question holds a Value Rebalancing run).
- A parked photo with no run in its caption holds the next cycle step of every active Value
  Rebalancing run, because it may carry fills for any of them; one whose caption names a run holds
  that run only. Infinite Buying runs are never held, by a parked photo or by
  screenshot fills that wait.
- A photo the bot cannot download from Telegram, or cannot take in, is answered with a line asking
  for it again; one it cannot save is answered with a line saying to send it from the web app
  instead; a take-in that worked but whose reply could not be sent says to check the pending fills
  in the web app, or, when it added nothing, that it added no new pending fills.

## Infinite Buying: unbooked days run on assumed fills

The 04:30 job does not wait for you to book yesterday's fills. For each day of an Infinite Buying
run whose fills are not booked, the app works out which of the orders it sent that day filled, from
the day's close and high: a limit-on-close buy filled when the close was at or below its price, a
limit-on-close sell when it was at or above, a market-on-close order always, and the take-profit
limit sell when a stored 30-minute candle of the day (any session: the pre-market, the regular
session or after hours) reached its price while the order was out; a day with no stored candle is
judged by the day's high, as it always was ("The take-profit during the day" says more). Those
assumed fills count in every figure and in the next morning's orders, and the morning message lists
them at its top, day by day (the newest five in full).

You settle a day in one of three ways:

- **Filled as assumed**: the button under the morning message, on Telegram only (the web has no such
  button). One press books exactly what was assumed, for every assumed day up to that one, and
  changes no figure. A day the app could not judge is left for you to book on the run page (the
  reply says which), and a press that would change a figure is refused. (One exception: when it ends
  a cycle, the bot first asks you to Confirm or Cancel; orders that were sent after that end then no
  longer count, and the reply names those days.)
- **Edit and book** (Pending tab): change the fills to what your broker shows, add or remove
  lines, then book. No lines records that nothing filled that day. The dialog lists every order the
  app sent that day with a mark ("Likely filled", "Unlikely to have filled", "Not known" with its
  reason, "not placed (outside the acceptance range)", or "booked by you") and a tick "It filled"
  (none on an order you booked). The likely ones start ticked, each with its line; ticking any other
  order adds a line at its price; unticking removes the line.
- **On the Pending tab**: each assumed day is a group of the orders sent that day. Tick the orders
  that filled, or "Nothing filled", and press **Confirm checked**; an order you leave unticked on a
  ticked day is settled as not filled. The button "New" ticks the orders the close says filled (and
  "Nothing filled" when the stored prices say no order filled), but only when the close judges the
  whole day; otherwise you tick each order yourself. Assumed days are
  settled oldest first. A screenshot settles a day the same way, by its rows: see "The Pending tab"
  below.

Typing a fill on the Fills tab also settles its day while that fill is there (a take-profit fill
does not). The dialog warns you
when that makes assumed fills stop counting (a day whose take-profit is assumed during the day too),
and when it makes an assumed take-profit stop counting. It also warns when a sell you type as a
take-profit lands on a day whose take-profit order is not assumed filled with those shares while
another sell order of the same shares is (the warning names that order), and, on the order day and
on the day not counted yet, when the take-profit that was sent has other shares or was not sent and
another sell order has the shares you type.
**Edit and book** and the Pending tab's **Confirm checked** ask the same early-sale question ("Save
anyway"); there is no single confirm any more. The fill dialog's date starts as today when today's
take-profit is assumed filled; otherwise as the last trading day whose close has passed; but never
before the current cycle's start, unless that start is still in the future. A take-profit the app
shows as "uncertain" (no stored price of the day reached it) is, if it filled anyway, booked as a
take-profit fill; that fill leaves the rest of the day assumed. In the **Edit and book** dialog the
word is "Unlikely to have filled: no stored price of the day reached it", or "Not known" with its
reason (the day's high reached it, but not while the order was live; the close is not stored yet).
The Orders tab and the day tables still say "uncertain".

A day the app cannot judge (no close stored, the day's orders unreadable or sent for an earlier
cycle, or fills the books cannot carry) counts as nothing filled until you book it by hand (except
that on a day with no close stored, a take-profit the candles show as reached is still assumed
filled). Booked
fills must stand on their own: a fill that only fits together with an earlier assumed fill is
refused until you settle the earlier day. The exception is a sell-out (typed, edited, **Edit and
book** or a screenshot day you press) that needs the still-assumed buys of earlier days: it asks
once. The warning lists those days, and accepting it books them together with the sell-out and ends
the cycle. A fill that needs them and ends no cycle is still refused until you settle those days,
and a screenshot row still waiting on one of those days stops the sell-out: book or reject the rows
first. A cycle that looks finished while a day before its end is still assumed waits; settling it
starts the next cycle, and its orders are sent to you.

A paused run with days to settle gets one 04:30 line each trading morning ("... paused, so no orders
go out today. 3 days wait to be settled on the run page."); no orders go out for it. A closed run is
a record: its figures freeze as of the day it was closed, nothing dated after that day can be booked,
and splits after it are only listed on the Cycles tab, not assumed. It takes no cash, settings or
owner's split change, and a closed run cannot be reopened (the close dialog says so). A waiting
screenshot row dated after the run's close day cannot be ticked: its box is greyed with the reason,
and you can reject it.

After the upgrade, an existing run assumes from the next New York day on (the Pending tab names
the day). The day of the upgrade itself is booked the old way.

### The Pending tab

**Screenshots.** Upload the broker's fills list (**Upload screenshot** on the run's page or on
`#/ib/pending`), or send it to the bot and press IB (or caption it with the run id). Nothing is
booked by itself: its fills wait on the run's Pending tab, each one labelled against the orders sent
that day:

- *As expected* is a fill of an order the close implies filled.
- *Differs* is a fill of an order the app took as not filled (or with other shares).
- *Already booked* is a fill of an order that already has a booked fill.
- *Not expected* matches no order.
- *No orders that day* is dated a day on which none were sent, or whose orders cannot be read.
- *Not checked yet* is a day whose orders were sent and whose close is not stored yet.

**What the tab shows.** Above the review: the "assumed from" line, the "not counted yet" line with
its own **Edit and book**, the line for today's assumed take-profit, what the last settle did, and
**Undo** of the latest settle (undoing an "Edit and book" settle does not bring back the fills it
deleted: its question says so). The review is one group per day, oldest first, buys then sells. The
group of an assumed day with no waiting row shows the day's close and high, a flag when the app
cannot judge the day, and **Edit and book**; a group with waiting rows shows its screenshots by
number. On the left are the waiting screenshot rows of that day, or, on an assumed day with no
waiting row, the orders sent that day (marked "assumed") with a "Nothing filled" box. On the right
are the fills already booked for that day. When a day with waiting rows also has assumed orders, the
rows replace them (the orders are listed, greyed). A waiting row dated after a closed run's close
day is greyed too, with the reason: reject it.

**How a row meets the booked fills.** Each line pairs a row with the booked fill it resembles:

- *New*: paired with no booked fill.
- *Update*: the same order, other figures.
- *Differs*: paired with the booked fill nearest in price, other figures.
- *Same*: already booked. Its box is greyed, and a press of **Confirm checked** clears the row from
  waiting. With nothing ticked and such rows left, the button reads **Clear booked rows (n)** and
  does the same (**Reject** also takes a row off). A row that looks like a booked fill (same side, shares and price,
  and the same fee where one was read) while an order price is missing on either side is *Same* only
  when you typed that fill on the Fills tab (never one from a settle or "Edit and book"), or when
  both are market orders and the booked one did not come from a screenshot; otherwise it is not
  paired with that fill.
- *Booked only*: a booked fill that no row matches. Ticking it deletes that fill.

**Ticking.** The toolbar toggles New, Updates, Differs and Booked only, and has "Match screenshots"
(all four) and "Clear"; each group has its own. The view opens with New and Updates ticked. The
middle column says what each tick does, in amber when it may book something twice. Some boxes are
ticked by hand only, with the reason under them: a row marked as a possible duplicate, a row with
no date read, a row that updates a booked fill on another line or not in this day (a tick books it as
a new fill and leaves that fill alone; reject the row if it is the same order), a line that would
cross another (a crossed mean-reversion correction says to dismiss it and take the screenshot
again), an assumed order the close does not say filled (and every order of a day it cannot judge
whole), a booked fill on an assumed day with no waiting row, and a fill booked from a screenshot or
from the broker that is *Booked only* or on a *Differs* line (on an *Update* line it is ticked like
any other). Some are greyed, with the reason: a date after today, an ended cycle, already booked, no
price, a run closed before that day.

**Possible duplicates.** When a screenshot comes in, a fill equal to one already booked, waiting or
rejected is dropped (the bot's reply counts it), and one that only looks like such an entry is
marked. Later, a fill you typed on the Fills tab (or one booked by a settle or "Edit and book")
marks a waiting row that equals it. So does a booked fill of that day and side that cannot be tied
to one sent order: a day you typed as one total, or, on a day with no orders sent, every booked fill
that did not come from a screenshot. On a day whose orders were sent but whose close is not stored
yet, fills are tied to the orders instead. A fill booked from a screenshot marks no other row. A
marked row on a *New* or *Differs* line is booked only when you tick it by hand; on an *Update* line
it replaces the booked fill it is paired with, and is ticked like any other update. The one
exception: a fill you typed on the Fills tab (never one from a settle or "Edit and book", and never
one that looks like the row itself) at the mark's price and with the row's own shares explains the
mark; the buttons then tick the row again ("New" where it would book a new fill, "Differs" where it
is paired with a booked fill, which it replaces). Two equal rows with no order price, or two
market-order rows, booked in two presses both book. Two equal rows of one order, with the same order
price, can be booked in one press (tick the second, marked row by hand too) or one at a time. Booked
one at a time, the marked twin is never paired with the fill a screenshot booked for its twin.
Beside that fill it shows as *New* (or *Differs*, beside a fill you typed), ticked by hand only,
even when that typed fill explains its mark, and a press that does not tick it neither books nor
clears it. If you book only the marked row, the other row still reads *Same* beside that fill and
the next press clears it: you have judged the two one fill.

**Rows.** Each row has Edit (side, shares, price, fee, the date and which order; a fee left empty is
the automatic fee) and Reject. No row has a Confirm of its own, and there is no "Confirm all".

**The press.** The footer sums each group up and holds **Confirm checked (n)**. Its confirm step
lists, per group, what is booked, deleted, replaced, settled as filled and as not filled, and the
rows already booked that leave the list.

- The press writes day by day, oldest first; each day is written whole or not at all. A refused day
  keeps your ticks, its failing line says why and the day's other lines say they were held; a day
  that changed since you looked is read again; the run's later days are not written. A day that would
  end the cycle is also refused while some of the cycle's days cannot be booked as assumed yet: its
  first refused line lists those days under its sentence; the other lines say they were held by it.
- Before writing a day it may ask: a cycle end (the cycle-end warning, which also names any fills
  that move to the next cycle) or an early take-profit that would stop counting ("Save anyway").
  Accepting presses that run again; cancelling sends nothing more (days already written stay
  written) and keeps your ticks.
- After a press that wrote, the changed orders are sent to you once, and a line says whether they
  reached Telegram.
- A confirmed fill is a fill like a typed one: it must stand on its own (a sell that only an earlier
  assumed buy can carry is refused until you settle that day), and it settles its day while it is
  there, so the day's other assumed fills stop counting, except a fill matched to the take-profit
  order, which stands in for that order only. On a day whose orders were sent and whose close is not
  stored yet, a row still names the order it is for, so that a take-profit fill is booked as one. On
  such a day the group says "No close stored yet": booking a row settles the day now, and its other
  orders count as not filled (a take-profit row does not settle the day).
- The screenshot is deleted once its last row is decided, unless you asked to keep it (see "Keeping
  an Infinite Buying screenshot for review").

The Pending pages of mean reversion (`#/mr/pending`) and VR (`#/vr/pending`) use the same review.

### The take-profit during the day

The "normal" take-profit is a limit sell that works in the pre-market, the regular session and
after hours. The app judges it from the 30-minute candles it stores (see "Price candles"), by the
orders it sent that day: the first candle (any session) whose high reached the take-profit price
while that order was out says when it filled, at its own price and for its own shares. When you
send the orders again during the day (a settle, **Resend to Telegram**, or the app itself, see below) the
order that was out when the price was reached is the one that counts, and a later order's
take-profit is not judged. The app looks in this order, and the first that holds decides: (1) a
pre-market or regular-session candle reached the price (counted before the close fills); (2) once
the day's close is stored, the daily high reached it, in the two cases where the high can be put to
one order: only one take-profit (one price and share count) was out that day, first sent before
09:30, or the day has no stored regular-session candle at all (as a day before collecting began):
counted before the close fills too, so on a day with one such take-profit where the daily high
reached the price but no stored pre-market or regular-session candle did, the sale counts before the
close, even if an after-hours candle reached it; (3) an after-hours candle (from 16:00) reached the
price of the last orders: counted after the day's close fills; (4) otherwise the take-profit is
*uncertain*: counted as not filled, and the app does not say that it did not fill. A day with no
stored candles is judged as it always was.

Before a day is judged, its candles are checked against its stored prices, and candles that
disagree are not used: the regular session's highest high more than 2% above the stored daily high,
the last regular-session candle's close (15:30, or 12:30 on an early-close day) more than 2% off the
stored close, or any candle's close 1.4 times the stored close either way (up or down). Before the
day's close is stored, the candles are checked against the previous stored close instead (again 1.4
times either way), and a day whose candles fail that check has no take-profit counted during the
day. A day whose candles are not used is judged as "a day with no stored candles": case (2), the
daily high, then reads it for any order's time. Only the server log says that a day's candles were
not used.

**During the day.** The take-profit of today's orders is assumed filled, and counted, as soon as a
candle run stores the candle that reached its price (the run that follows the half hour, so up to
about half an hour later). The run page shows what the run holds: its shares drop and its cash rises
at once, and a line under the figures names the position the day was worked out from ("Mode, T, the
star figures, the unit or daily budget and this day's orders are worked out from the position before
today's fills: 98 shares, cash $5,131.20, average $60.86."; no line while the two are the same). The
Orders tab says where (under the take-profit row: "Price reached in the half hour from 10:00
(regular session); assumed filled."); the Pending tab has a line for the day ("2026-12-08:
take-profit assumed filled (price reached in the half hour from 10:00, regular session); the rest is
judged at the close."); the figures carry the note "These figures include assumed fills." Today's
other orders stay as sent, and the sale counts in tomorrow's. The day is not one of the days to
settle yet. Once the day is over, **Edit and book** works on it: from its own button on the "not
counted yet" line until the day's close price is stored, and then from the day's group on the
Pending tab. Telegram's "Filled as assumed" waits for the close. You get one Telegram line per run
and day, the first time the app sees it:

> Main (XYZ): the take-profit price $11.50 was reached in the half hour from 10:00 New
> York (regular session). 74 sh are assumed sold at $11.50. If it filled otherwise, type the
> fill on the run's page. If it did not fill, use "Edit and book" there once the day is over.

(The session reads "pre-market", "regular session" or "after hours"; when only the day's stored high
shows it, the line says "was reached in the regular session (the day's high was $11.60)".) The line
is not repeated by the next run or after a restart, and a send that Telegram fails is not tried
again.

Orders sent again later the same day (a settle, **Resend to Telegram**, or the app itself) are made on the
position before today's fills, so they still list a take-profit. When the day's take-profit is
already assumed or booked, such a message says so in a line right after its first line (and the line
"These replace the orders sent earlier today."):

> Today's take-profit (74 @ $11.50) is already assumed filled: the price was reached in the half hour
> from 10:00 New York (regular session). Place the take-profit below only if that order did not fill.

or, when a take-profit fill is booked for the day, a line that depends on how many shares are booked.
When they are all the shares the take-profit order was for, it says not to place the take-profit
below ("do not place"). When only some are booked, it says to place it only for the shares that
order did not sell ("only for the N shares left"). When the booked shares cannot be told, it says
the take-profit already has a booked fill and to place it only for shares that order did not sell.
This line shows with no stored candle at all, and on `/orders` too.

A sale that does not fit the run's fills gets a line of its own in the orders message:

> Today's take-profit price ($11.50) was reached in the half hour from 10:00 New York (regular
> session), but the run's fills do not hold with that sale, so it is not counted. If it filled,
> book it on the run's page; place the take-profit below only if that order did not fill.

When a candle shows its price you also get one Telegram line:

> Main (XYZ): the take-profit price $11.50 was reached in the half hour from 10:00 New York (regular
> session), but the run's fills do not hold with that sale, so nothing is assumed sold. If the order
> filled, book it on the run's page.

When corrected prices no longer show a take-profit price reached, the line already sent is taken
back with one line.

- **If it filled otherwise**, type the fill on the run's page: a take-profit fill typed (or
  booked from a screenshot) for that day stands in for the assumed one, and the sale counts once.
  A fill of another kind typed for that day settles the day, so the assumed take-profit goes with
  it (the dialog warns). Nothing is assumed when the run's books do not hold
  with the sale (for example you booked a sell for an earlier day, or entered a "fix shares and price"
  correction, after the orders went out, so that the run holds fewer shares than the take-profit
  sells): the Orders tab then
  says "Price reached in the half hour from 10:00 (regular session); nothing is assumed, because it
  does not fit this run's fills." and the two lines above tell you.
- **If it did not fill**, use **Edit and book** once the day is over, on the "not counted yet" line
  if its close price is not stored yet: it records the day before the close is stored, and the
  assumed sale stops counting once the day is marked. Until you
  do, the figures carry the assumed sale, as they carry any assumed fill until you correct it.
- **A day you settled already.** When, on the day itself, the candles show the price reached and you
  have settled that day already (with "Filled as assumed", "Edit and book", **Confirm checked** or a
  fill of another kind) and no take-profit fill is booked for it, nothing is assumed and nothing
  changes; you get one line: "Main (XYZ): the take-profit price $10.38 was reached in the half hour
  from 10:00 New York (regular session), but 2026-12-09 is already settled, so nothing is assumed.
  If the order filled, book it on the run's page." If it filled, book it. (The line is sent only for
  a day from the run's first assumed day, and only if its orders went out that day; candles that
  arrive on a later day send no such line.)
- **"Filled after the close".** A fill has a place in its day: before the close, at the close or after
  it, and the average price depends on the order. The fill dialog, and the take-profit lines of
  "Edit and book", have the box **Filled after the close** for a run whose take-profit is "normal":
  a take-profit fill you type is before the close, unless you tick the box. A fill from "Filled as
  assumed" or one booked from a screenshot gets the place the assumption gave the order (a "normal"
  take-profit that the assumption did not fill counts as before the close); every other fill, every
  old fill and every take-profit of type LOC is at the close, and an edit that does not touch the
  kind or the box never moves a fill. The place is shown only in the fill dialog's box.

**When a past day's candles arrive late.** A candle of an earlier day is stored only when it is
missing, so a day's judgement changes only when missing candles arrive: a gap that heals, a
backfill, the first runs after you update. If such a run stores candles of earlier days and orders
were already sent for today, the app works today's orders out again; when they are not the same as
the ones sent, they are sent again once, with the line "These replace the orders sent earlier
today." Orders that are the same are not sent, nor is anything sent for a day with no orders sent, a
run that waits on a split or is provisional. If the new judgement shows the cycle may be finished
(an assumed take-profit sold the last shares) while today's orders are out, you get one message
instead: "... New price data for an earlier day shows the cycle may be finished: an assumed
take-profit sold the last shares. The orders sent for 2026-12-10 were made before that and belong to
the cycle that looks finished: if the take-profit did fill, cancel them at your broker. Settle the
assumed days on the run page to start the next cycle; if the take-profit did not fill, use "Edit and
book" there." The app does not remember which days gained candles, so after a restart of the server
on a trading day, from 04:30 until the close, it sends each active run its orders again when they
differ from those sent today (not for a provisional or blocked plan). Every orders message records
whether it reached Telegram. When one did not, the Orders tab says "The last orders message for this
day did not reach Telegram", and the 04:30 job's later passes (05:00, 06:00, then every half hour
from 07:00 to 15:00) send it again until one hour before the close; after that, press **Resend to
Telegram**. The first read after you update can move figures: an open assumed day with stored
candles (60 trading days at most) is judged by the new rule, so a take-profit that was "uncertain"
can become "assumed filled".

**Before and after an update that changes how days are judged.** Settle every open assumed day
before the deploy (**Confirm checked** on the Pending tab, **Edit and book**, or Telegram's "Filled
as assumed"), so that nothing is left to be judged by the new rule. After it, open each run's
Pending tab before you press a button under an older Telegram message: the button books the day as
the app judges it now, which can differ from what that message showed.

**The reference price of a day** is, in this order: the one already stored for the day, the
pre-market price the 04:30 job asks the provider for (unchanged), and the close of the day's 04:00
candle (stored by the 04:33 candle run). The first one stored is kept for the day. Yesterday's
close is never stored as a day's reference: when there is no pre-market price at 04:30, the orders
go out **provisional** on the last close (the message and the run page say so) and nothing is
stored. The first real price of the day, stored by the 05:00 or 06:00 pass of the 04:30 job (a
later pass stores it only while a run on the ticker still waits for its orders),
by the candle run that stores the 04:00 candle (from 04:33 on), by "Try fetching the current price"
or by the send that follows when a held-back day is freed (a split recorded or answered, a calendar
entry gone or dismissed), makes the plan final, and **before 09:30 New York** the
orders that replace the provisional ones are sent by themselves, once, saying why. This holds for
every run on the ticker, whichever of these stored the price; a price that looks like a stock split
pauses the runs that hold shares instead. If the new
orders are the same lines, nothing is sent. After 09:30 this replacement is not sent by itself: the
run page shows the new orders and **Resend to Telegram** sends them. ("Try fetching the current
price", when that press is the one that stores the price, sends the pressed run's changed orders at
any hour.) A run that is paused or blocked when the price arrives is not sent later by itself
either; press **Resend to Telegram**. (A paused run's days to settle get the paused line described
above.) The run page and every send after a settle only read the stored price, they never store one.
A ticker whose candles are stopped has no candle of the day: its orders stay provisional until the
05:00 or 06:00 pass or the button gets the provider's price. The Telegram line says "pre-market
price", true for both sources.

What does not change: the 04:30 request, limit-on-close and market-on-close orders (they fill at the
day's close, the last candle is a few cents off it), a take-profit of type LOC (judged at the
close), the price the dashboard values at (the last stored close; an Infinite Buying run's figures there do count the assumed sale: its shares and cash) and the other strategies. A limit order
fills only if someone trades at its price: a candle's high at the price counts as that. The window
of a take-profit starts with the half hour in which the app wrote the orders, which can be before
you placed them.

### Keeping an Infinite Buying screenshot for review

A vision model can misread a broker screenshot, and a screenshot is deleted as soon as the last of
its rows is decided. To check a misread afterwards, you can keep the screenshot. You are offered
that in two places, when the row still has its screenshot and that screenshot is not kept yet:

- **Reject** a row (vision may have read a fill that is not there) and the app asks "Keep the
  screenshot for review?".
- **Confirm checked** has a "Keep the screenshot for review" box in its confirm step for each ticked
  row you edited, that is, changed its side, shares, price, date or fee from what vision read. (The
  date of a row that arrived without one never counts, even if you type another.) The box starts
  unticked every time the step opens.

Booking a row you did not change offers nothing, and neither does a row of a screenshot you kept
already (a kept screenshot stays kept, so the offer could change nothing). On a reject,
**Keep for review** carries on with the reject and keeps the screenshot; **Don't keep** carries on
without keeping it, and a screenshot that is not kept is deleted once its last fill is decided;
closing the question (the close button or Escape) cancels, and the row stays as it was. While the
question is open, no other row action or press starts. Keeping changes nothing that is booked: the
reject, or the press of **Confirm checked**, is refused or accepted exactly as without it. A
decision that is refused keeps nothing.

Every booking or reject of a screenshot row also leaves a small record of what vision read and what
you booked (nothing, for a reject). The records stay in the database when a screenshot is deleted,
at its last decision or later; a kept screenshot also gathers the records of rows decided later (by
**Confirm checked** or **Reject**), and it is never deleted by a later decision or by the server's
clean-up at start. The **Vision review** page (`#/ib/vision-review`) lists the kept screenshots,
newest first: the picture, the run, and for each fill decided from it what vision read next to what
was booked, with the fields you changed marked, or "rejected". A field vision read nothing for is
marked only for a fill you edited (a date it did not read is never marked), and the "auto" tag on a
fee (the app worked it out) is left off when nothing at all was read. **Delete** removes the picture
for good and takes the entry off the page (the records stay); the page refuses to delete a
screenshot whose rows still wait, or one marked as a test sample. The page lists Infinite Buying
screenshots only; mean reversion (`#/mr/vision-review`) and VR (`#/vr/vision-review`) have their
own. A row that was already waiting before the upgrade has no read values: it never counts as
edited, so booking it offers no box, and no record is written for it.

## Screenshot upload (web)

The same fill screenshots can be uploaded from the web UI, with or without the bot
(`POST /api/captures`, `apps/server/src/http/routes/captures.ts`). It needs `VISION_BASE_URL` /
`VISION_MODEL` (or their Settings values); without them the upload answers 503. A run tied to a
broker account takes no screenshots (see [Broker accounts](#broker-accounts)).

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

Telegram and the web word a failed read the same way, except for the end of the time-out line. On
Telegram a photo is first checked for personal data by a call of its own (below), and the messages
here are about the read that follows: when that first call fails, for whatever reason, the only
answer is the "could not be checked" line, and nothing is listed under System notices.
Every message except "No fills were found" and the time-out line is followed by an "In use"
line naming the model, URL and key source that read used, each marked `Settings` or `env` (`not set`
for a missing key). The two setup-related messages (the first two below) then add an advice line and
end with an "Original error" line. That line carries the vision service's own answer after its HTTP
status (`http 401: …`), or the connection error, or, for a reply that is not OpenAI-style and states
no error, the tracker's own short reason. It is always one line, the service's text is cut at 200
characters, and it is never translated. A change saved in Settings applies to the next screenshot,
without a restart. A read that ran out of the vision time limit is the fifth message: one line with
no "In use" line or advice. On Telegram it reads "Vision took too long to answer — nothing was
taken in. Send the screenshot again."; on the web, "Vision took too long to answer — nothing was
booked. Upload the file again."

- **"The vision service did not accept the request."** The service refused the request, could not
  be reached, dropped the connection while answering, or answered with status 200 but stated an
  error instead of a reply (shown as `http 200: …`). The original error says why — for example a
  model name it does not serve, a rejected key, or a rate limit.
- **"The vision service answered, but not as an OpenAI-compatible API."** Something answered at the
  configured URL, but neither with an OpenAI chat-completions reply nor with a stated error (original
  error `response body not json`, `no content`, or `response body too large` for a reply over 1 MiB) —
  typically a base URL that points at a web page or at a different kind of API. Make sure the configured
  vision API is OpenAI-compatible.
- **"The vision model answered, but not in a form the tracker understands — …"**: the reply was
  OpenAI-style, but the model's text was not usable, or there was none (`no content`: for example a
  reasoning model that used up its tokens before answering, or a refusal). Try again; if it keeps
  happening, the model in use is probably not suited to reading screenshots.
- **"No fills were found in this image."**: the tracker found no fill it could use. Usually the
  screenshot does not show the fills list; it also says this when every row the model read was
  unusable. Book the fill manually.

Before a screenshot is stored, the top 18% of the picture is blacked out when the vision model says
an account is shown. On Telegram a separate call asks this as soon as the photo arrives, before it is
parked or read; on the web the read itself answers it. When the answer is missing, or a picture that
needs the band cannot be decoded, nothing is kept. On Telegram the message is the one line "The
screenshot could not be checked for personal data, so it was not kept. Send it again."; on the web it
is "The screenshot could not be checked for personal data, so it was not kept and nothing was added.
Upload it again."

An API key longer than 8 characters is never shown in full. Where the original error echoes it, it
appears as its first 4 and last 4 characters around four dots — `sk-LEAKCHECK-7f3a9c2e` reads
`sk-L....9c2e`. The dots are four whatever the key's length, so the length is not shown. A partial
echo of 8 or more consecutive characters of the key is masked the same way: the characters from the
key's middle become four dots. The dots can come out shorter only where the 200-character limit
cuts the line: they are cut short with it. A key of 8 characters or fewer has no middle and is never
masked, so placeholder keys such as `test`, `local` or `ollama` change nothing. With a longer
word-like placeholder key, an ordinary word that is 8 characters of it is partly dotted: under the key
`sk-no-key-required` the word `required` reads `....ired`. For a vision server that needs no key,
leave the key unset.

## Broker accounts

A run can be tied to a Meritz account (메리츠증권, US stocks and ETFs) instead of mPOP screenshots.
The app then reads the account's orders and fills from Meritz's Open API, and **never places, changes
or cancels an order**: you do that, as before. Cash and holdings are not compared with any run.

### Setting it up

1. Make the key that encrypts the stored credentials: `openssl rand -base64 32`.
2. Put `BROKER_SECRET_KEY=<the output>` in `.env`. With Docker, run `docker compose up -d` again (a
   compose file of your own must pass the variable to the app, as `docker-compose.yml` does);
   without Docker, restart the server from the project root. A value in any other form stops the
   server at start with `invalid environment: BROKER_SECRET_KEY`.
3. Back the key up, but not in the same place as the database backups: the database holds the
   encrypted credentials and this key opens them.
4. Open **Settings** > **Accounts** (`#/settings/accounts`), press **Add account** and fill in:
   - **Nickname**: your name for it, at most 64 characters, unlike your other accounts'.
   - **Platform**: Meritz.
   - **Account number**: the 8 digits, or 10 with the 2-digit suffix (spaces and hyphens are
     ignored). Other lengths of 6 to 20 digits save too, but never match in the test.
   - **App key** and **App secret**: your Meritz Open API keys. One account per app key.
   - **mac_address value**: what Meritz's API takes as `mac_address`; the app does not check it.
5. Press **Save**, then **Test connection**.

A passing test reads `Account number … · USD available $… · … holdings · Live prices …`, with the
New York time of the test below. At first the number is **not checked until the first order notice**.
Once a run uses the account, open its page, and after your next order test again: **matches**, or
**does not match** (your keys belong to another account than the number typed; reads follow the keys).
**Live prices** changes no figure; only the mean-reversion create form warns when they were delayed.

**Edit** keeps what you leave empty (the account number and the two secrets start empty). A new
number, key, secret or `mac_address` value clears the last test, and the live connection reopens by
itself.

**If `BROKER_SECRET_KEY` is lost or changed**, the stored credentials cannot be read. Put the old key
back, or **Edit** each account and enter the account number, app key and app secret again, all at
once. With no key you cannot add, edit or test an account, and no fills are read.

**Remove** is refused while a run that is not closed uses the account (the dialog names them). An
account with history is retired: its credentials and token are erased and closed runs still show it,
but it cannot be restored, only added again. Removing revokes nothing at Meritz.

### Tying a run to an account

Each create form has a **Broker** field: **mPOP (screenshots)** or one of your accounts. Once an
account is stored you must choose, and **the choice is for good**: to move, start a new run. On an
account run:

- There are no screenshots. The run page has no **Upload screenshot**, a photo captioned with the
  run's number is answered "Run #7 gets its fills from Meritz.", and a screenshot without a run
  number is never matched to it.
- The run page has a **Broker** panel. **Add fill** stays, for what the reads miss.
- The rest is as before: you place the orders, and nothing is booked until you confirm it.

### How fills arrive

While a run that is not closed (a paused one counts) uses the account, the app reads it:

- a few seconds after its live connection to Meritz reports an order event, and after a reconnect;
- at 16:20 and 20:10 New York on trading days;
- when the server starts, going back 7 days.

A read goes back to the day of the last good one, or to the day the oldest open run was made if that
is later, 7 days at most, so what was missed while reads failed or the server was off comes in with
the first read that works.

Every order on the account counts, whoever placed it. An order is taken in once it is over: filled,
cancelled, refused, or still unfinished at 20:00 New York (so a partly filled one usually arrives with
the 20:10 read). Its filled shares wait in **Pending** as rows marked **broker**, one per price and
day, and Telegram says `Run #7 SOXL: 3 Meritz fills wait in Pending` (for one: `1 Meritz fill waits
in Pending`). There are no Yes / No buttons: tick the rows on the web and press **Confirm checked**
(see "The Pending tab"). Which run gets an order depends on the runs of that account and ticker that
are not closed and were created on or before the order's day:

- **One**: the order goes to it by itself, your personal trades in that ticker too. **Reject** those.
- **Several**: Telegram asks once, for example "… sold 10 sh TQQQ @ $60.00, order 1741400. Several
  runs trade TQQQ: which run are these fills for? Personal books them to no run." Answer there or on
  the run's panel. Until you do, the order is not in Pending. The first answer wins and stays.
- **None**: the order is booked nowhere.

If Meritz later shows more shares on an order the app has closed, you are told: "Order 1741400 TQQQ:
Meritz now shows 3 more shares filled after the app closed it on 2026-12-18. They were not booked;
book them by hand." The date is the order's day. Use **Add fill**, unless the order was not a run's.

A Value Rebalancing run does not start its next cycle while fills wait. An Infinite Buying run still
assumes fills: **Filled as assumed** books the app's assumption, not what Meritz reported, so confirm
waiting broker rows first. A day on which nothing filled brings no rows; settle it as usual.

### The Broker panel

It sits above the figures and shows what the app has stored, read again when you open the page or
come back to the window:

- **Account**, **Level** (**Manual**) and **Live connection**: **up**, **down** (not connected) or
  **off** (none is kept, as for a closed run whose account no other run uses).
- **Which run?**, only while a question waits, with **This run** and **Personal**. These are its only
  buttons.
- **Today's orders** (or "No broker orders today.") and **Reservations** (or "No reservations."), one
  line each, such as `Buy 3 sh LOC $20.00 · filled 3 · filled · by you`. **not assigned to a run
  yet** marks an order of the ticker that no run owns.

### When something is wrong

Telegram tells you when an account cannot be read, naming the account and the runs whose fills do not
arrive (without an allowed chat, see **System notices** on the MR runs page):

- **Login refused** (Meritz's answer speaks of the key or secret), or stored credentials that
  `BROKER_SECRET_KEY` does not open: at the first failed read.
- **No answer, a refused read, an unexpected answer or an error in the app**: at the second failed
  read in a row (16:20, 20:10, server start). One failure alone, or one of a read that the live
  connection asked for, says nothing.
- **Still failing**: a reminder with the 20:10 read, at most once a trading day.
- **Can be read again**: after a message, with the day from which orders were read.
- **Orders may be missing**: when a read can no longer reach back to the last good one (7 days), the
  days to compare with Meritz; type what is missing with **Add fill**.
- **Broker accounts are off**: at each start without `BROKER_SECRET_KEY`, while a run that is not
  closed uses an account.

The server log (`docker compose logs app`) has `[broker] start-up sweep: 1 accounts, 0 orders final,
0 fills waiting, 0 asks`, and after 16:20 and 20:10 `[jobs] broker sweep close:` and `... evening:`. A
failed account is counted too, so look for a `sweep failed` line before it. `off` means no key,
`closed` a market holiday. **Test connection** does not try the order reads.

| What you see | What to do |
| --- | --- |
| "Accounts cannot be stored: set BROKER_SECRET_KEY on the server and restart it." or "Broker accounts are off on this server (no BROKER_SECRET_KEY)." | Set the key. |
| "The stored credentials cannot be read with this BROKER_SECRET_KEY: …"; log `sweep failed: SecretsUnreadable` | The key changed: see above. |
| "Login refused"; log `sweep failed: login` | Check the app key, app secret and `mac_address` value. |
| Telegram "… orders from … to … may be missing …" | Compare the fills of those days in Meritz with the run and **Pending**; type what is missing with **Add fill**. Some may be in already. |
| Telegram "… refuses the read …" | Run **Test connection**: a refused login or account read shows Meritz's own words. The test does not try the order reads, so it can pass all the same; then wait for the next read. |
| "The broker did not answer"; log `sweep failed: unreachable` | Check the server's network. Later reads try again. |
| "The broker refused a read" or "The broker answered in an unexpected form"; log `sweep failed: refused` or `parse` | The second line of the test result has the code and Meritz's words. |
| "The broker could not be reached to look up the ticker. Try again." | Run **Test connection** to see why. |
| "The broker does not know this ticker." | Check the symbol, then try again: a passing refusal by Meritz reads the same. |
| "This order can no longer go to this run.", or "That answer no longer fits order …" | Answer on the panel of another run of the ticker. |
| "Order … could not be routed. …" | Answer on a run's **Broker** panel. |
| log `live trouble WSC00110` | Too many live sessions on the app key (a second server?). The app retries every ten minutes; timed reads go on. |

For a missing fill: see that the run is not closed, look for `broker order` lines in the log, restart
the server to read the last 7 days again, and else type it with **Add fill**.

### Known limits

- Orders with a fraction of a share, and VWAP or TWAP orders, are not taken in. Type them.
- A broker row you reject on a mean-reversion or Infinite Buying run never comes back; type the fill
  if that was a mistake. Value Rebalancing has **Back to waiting** in its **Rejected** list.
- An order counts for the New York day it was placed. One placed after 20:00, or for a later day's
  session, may be closed by the app before it fills: you get the message above and book it yourself.
- Meritz does not always give the fee; the row then takes the run's cost rate. Check it.
- Telegram tells only of a read that fails as a whole. An order whose fills alone cannot be read is
  logged and read again, with no message.
- Close a run only after its last fills are in Pending: a closed run takes in none.
- Orders older than 7 days are not read back: type those fills.
- **up** can be a connection gone silent. The timed reads still bring the fills.
- Not yet confirmed on a real account: that Meritz's times are Korean time (check the dates of your
  first fills) and how a reservation's fills arrive.

## Price candles

The app collects 30-minute price candles for the pre-market (04:00 to 09:30 New York), the regular
session and the after-market (16:00 to 20:00) and keeps them in its database (the table
`price_bars`). Infinite Buying reads them: its take-profit is judged by them and a morning's
reference price falls back on the 04:00 candle (see "The reference price of a day"); nothing else
reads them yet. Nothing is fetched at start-up: the first scheduled run of a trading day (see
*When* below) starts the collecting.

- **What is collected.** The tickers of every active or paused run of the three strategies, plus the
  tickers you list under **Extra tickers for price candles** on the Settings page (up to 20, letters,
  digits, `.` and `-`, 1 to 10 characters each, separated by commas, spaces or line breaks), plus the
  tickers an Infinite Buying simulation used in the last 60 days. The list is read at every run, so a
  change applies from the next run.
- **Unused candles are removed.** A check at 09:45 New York every day counts a ticker as in use while it
  is on an active or paused run or your list, or on an Infinite Buying run with days to settle or
  screenshot rows waiting; a simulation on it counts as a use that day. A ticker unused for 53 days gets
  a message naming the day, at least 7 days ahead, on which its candles are removed (60 days unused at
  the earliest). Daily prices, recorded splits and split calendar entries are kept.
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
  1-hour candles (about three years). Backfills are large, so they wait until 08:00 New York and run for
  two tickers per run; many new tickers fill in over a few runs. Preparing an Infinite Buying simulation
  is the exception: it fetches the candles the ticker lacks at once. A ticker whose newest stored candle
  is more than 5 days old (the server was down, or the provider failed) is backfilled again, at most
  once in 5 days; what the provider no longer serves is a hole that stays. A 5-day answer is never
  appended beside stored candles it cannot be compared with (none of its candles is stored already): the
  app then asks for 60 days at every run from 08:00 until that answer is stored.
- **Splits.** The provider's candles are adjusted for splits, and a candle cannot be fetched again
  after 60 trading days. When a stock split the provider reports is recorded (see "Bar-cache
  caveat"), the stored candles of that ticker from before the split day are adjusted with it: prices
  divided by the ratio (rounded to 0.0001) and volumes multiplied by it (rounded down to a whole
  number). A split you enter by hand changes
  no candle.
- **The table on Settings > Market data** (under the extra tickers field, **Price candles**) has a row
  per ticker the app stores candles for: its source (*Run* for a ticker of a run, *Listed* for one from
  your list, *Simulation* for one only a simulation used), the number of stored 30-minute and 1-hour
  candles, the oldest and newest stored 30-minute candle (both in New York time, as `YYYY-MM-DD HH:MM
  ET`) and its state. A ticker you save, or whose run you create, appears in the table after the next
  run. The table is read when the Market data section opens, after a save, after a *Start again* is
  made, after any decision on the split calendar (one refresh reads both lists), and when you come back
  to the window or tab (at most once in 30 seconds); it does not reload by itself otherwise. The states,
  in the order they are judged, and what to do:
  - *No longer collected*: the ticker is not on any active or paused run, not on your list and not
    used by a simulation in the last 60 days. Its candles stay until the removal check above takes
    them; once that check's message is in the web's Alerts, the row says "Will be removed on {date}"
    under its state.
  - *Stopped: needs your decision*, *Stopped: waiting for the provider to report a split the calendar
    lists* and *Stopped: waiting for the provider's candles to follow a recorded split*: the ticker is
    held, which means that nothing is stored for it (kept in the database, so a restart does not forget
    it). A ticker is held when the candles the app already holds come back from the provider in other
    terms, so that storing the new candles beside the old ones would mix two share counts. Only candles
    of days before today are compared. Two things hold a ticker. The first: up to some day, more than
    half of the compared candles, and at least three, came back with a close that differs by a factor of
    1.1 or more either way (a change of terms moves every candle before one day and leaves the candles
    from that day on as they were, so the app counts the candles up to that day). The second: more than
    half of the compared candles dated before the day of a split that the split calendar lists (see
    "Split calendar") came back within 1% of the price that split would give them. This catches a split
    too small for the first test (a 21-for-20 split makes prices about 0.95 times what they were). The
    app looks for a listed split this way only while the calendar entry is open and not yet recorded,
    moves prices by 3% or more, and is dated between 60 trading days back and 3 trading days ahead. One
    or two corrected candles are never a stop by the first test: when the candles that differ are too
    few, the app logs them, keeps the stored candles as they are and goes on storing. Under the state
    the table says what the app saw: "Since 2026-12-02: 118 of 120 candles came back at ×4.00." (the
    date is the New York day the stop began; ×0.50 means half the stored price). A stop made before the
    app kept these figures shows only "Since 2026-12-02.". The three texts say what the stop waits for:
    *waiting for the provider to report a split the calendar lists* is a stop whose prices show the
    factor of a split the calendar lists for a day shortly after the days it kept, and the app waits for
    the provider to report it (it waits through the fifth trading day after the listed day); *waiting
    for the provider's candles to follow a recorded split* is a stop after a split the provider reported
    and the app recorded, adjusting the stored candles, while the provider's candles are not adjusted
    yet (it waits through the tenth trading day after the split's day). Both need nothing from you, and
    "Start again" is refused (the server answers that the stop is explained) while they hold. *Needs
    your decision* is a stop that nothing explains, or one whose explanation ran out: it is in the list
    "Needs your decision" above the table, with the button that starts it again (below). The row has no
    button of its own and no hint about what split it looks like. A stop remembers the day its candles
    differed through, and it ends by itself, whatever its age, in two ways. The first is agreement about
    the days up to that day: an answer of the provider overlaps the stored candles of those days and
    more than half of them are within 2% of the stored close (and the change of 1.1 is not seen over
    those days alone, nor a listed split over the answer). That happens when the provider reported the
    split and the app adjusted the stored candles (the app records the split and, when a daily price
    from before the split is stored, tells you; a ticker only you listed usually has none, and its split
    is then recorded without a message), or when its prices came back. The second is for a stop whose
    days the provider no longer serves (it serves 30-minute candles for 60 trading days only): a 60-day
    answer that begins after them ends the stop when a split the provider reported accounts for it. That
    split must be dated one to five trading days after the days the stop kept, its ratio must be the
    change the stop saw (within 2%), the app must have recorded it after the stop began, and no *Start
    again* can have been pressed on its day or later. (A stopped ticker with no stored candle at all is
    released too.) Nothing else ends a stop: the provider's daily prices do not judge it. So a provider
    that changed its prices and never reports the split leaves the ticker stopped. For those stops there
    is **Start again**.
  - **Start again**: the button of a *prices changed* item in the list "Needs your decision". It asks
    first ("Start X again?") and says what it does: it deletes every stored candle of that ticker, both
    sizes, and its backfill marks, and fetches again as for a new ticker: when the next run is before
    08:00 New York it fetches the last 5 days, and from 08:00 on 60 trading days of 30-minute candles and
    about three years of 1-hour candles (a next run after 08:00 does that at once; at most two tickers
    are filled in a run). What comes back is only what the provider still serves, so 30-minute candles
    older than 60 trading days are lost. Until the candles are fetched again, Infinite Buying
    judges the open days of that ticker by the day's high, and orders that change then are sent
    again; the dialog says so. (The next run fetches them: within half an hour during a trading
    day's runs; a run before 08:00 New York brings only the last 5 days, and the rest follows from
    08:00.) Use it when the provider never reports the split. If the
    provider reports the split later, the candles fetched from then on are left as they are: they were
    fetched in the terms the provider already had, so the split is recorded as always and adjusts none
    of them a second time (a split dated after the day you pressed the button adjusts as always). If the
    ticker is no longer stopped when you confirm, or its stop has an explanation by then, the app says so
    and deletes nothing. If a run is in the middle of that ticker while it is started again, it can be
    stopped once more with nothing stored, and the next run ends that stop. When the stop was explained
    by a calendar entry whose split the provider never reported, the entry is a "not seen" item from
    then on (see "Needs your decision").
  - *Nothing fetched yet*: the ticker has no 30-minute candle at all and a run has
    served it (until then such a ticker reads *Filling in history*). Under
    the state the table says why: "The provider does not know this symbol." (a typo, or a symbol the
    provider has no data for: it answers "not found"); "The requests to the provider fail."; "The
    provider answers but has no candles the app can store. Markets outside the US are not supported
    yet." (it answered with a result and no candle: the answer has none of the three US session
    windows, as a symbol of a market outside the US such as `005930.KS` or `VOD.L`, a crypto pair or
    a fund, or the provider knows the symbol and has no candle of it in the range, as a delisted bank
    such as `FRCB`; neither is an unknown symbol; support for other markets is listed in GitHub issue
    #182); or "Catching up by itself at one of the next runs.". Check the symbol on the Settings
    page.
  - *Behind*: it has candles, but its newest one is older than the last finished trading day, whatever
    its backfill. The app tries again at every run. Under the state the table says why: "The provider
    answers but has nothing new: the ticker may not be trading." (the provider does not say whether it
    is halted, suspended or delisted), "The requests to the provider fail.", "The provider does not know
    this symbol." or "Catching up by itself at one of the next runs." (the app waits for a wider fetch
    or for a split to be recorded). The reason is that of the ticker's last run and survives a restart
    of the server. Nothing to do, unless the ticker is suspended or delisted: then take it off the list
    or close its run.
  - *Fetches failing*: its candles are not behind, but its last four runs or more in a row failed.
    The stored candles are kept and the app tries again at every run.
  - *Filling in history*: its first backfill has not been made yet (it waits for 08:00 New York or
    for its turn), or the app is due to ask for the 60 days again after the calendar listed a split
    late. Nothing to do.
  - *Up to date*: the newest candle is from the last finished trading day or later.
- **The daily message.** Once a trading day, after the first run that finds a ticker of the run
  *Behind*, *Fetches failing*, *Stopped* or *Nothing fetched yet*, or one stored again after a stop, or
  when a decision about a split calendar entry is open, or when the split calendar is refused or could
  not be read for more than two days (or never), the app sends one
  message to the allowed chats and lists it under System notices (a ticker that is still *Filling in
  history* does not count). It has a line for each kind that applies, in this order: "Price candles are
  behind for X: nothing new was stored for the last trading day. The app tries again every 30 minutes;
  the Settings page shows each ticker's state."; "Fetching price candles keeps failing for X (four runs
  or more in a row). The stored candles are kept and the app tries again every 30 minutes; the Settings
  page shows why."; "Price candles for X are not being stored: the
  provider's prices changed and neither a reported split nor the split calendar explains it. Decide on
  the Settings page ("Needs your decision")." (for a stop nothing explains); "Price candles for X wait
  for a split to be recorded or for the provider's candles to follow it. Nothing to do." (for a stop
  that is explained); "No price candles have been fetched yet for X. The Settings page shows why;
  the app tries again every 30 minutes."; "Waiting for your decision on the Settings page ("Needs your
  decision"): X (calendar), Y (calendar)." (the tickers of the open calendar items); "Price
  candles are stored again for X: the provider's prices agree with the stored candles."; and, while the
  split calendar is refused (see "Split calendar"), a line saying so, else "The split
  calendar could not be read since 2026-12-02." (or "The split calendar has not been read yet."). A
  ticker only a simulation keeps is not named as behind, failing or without candles.
  A ticker that is *Stopped* is named every day while it lasts, and so is an open decision.
- **Time limit.** Every request to the price provider (these and the existing ones) stops after 15
  seconds and counts as failed, so a hanging request does not stall a job; the pre-market price of
  the 04:30 job falls back to the day's stored 04:00 candle when there is one, else the plan is
  provisional on the last close and nothing is stored.

## Split calendar

The app keeps a calendar of announced stock splits, read from Nasdaq.com's stock splits list (the data
behind nasdaq.com/market-activity/stock-splits: stocks and ETFs of every US exchange, forward and
reverse, announced up to about two weeks ahead; its address is not an official one). It is read three
times a day, at 04:15, 12:15 and 20:15 New York time, every day of the week (the 04:15 read is why the
04:30 job has the day's entries); each read asks for the splits from 14 days back (further back, to 14
days before the last complete read, after an outage; 180 days back the
first time, while the table is empty). A server started on a trading day between 04:15 and the last
Infinite Buying morning pass also reads it at once when the last read is older than the latest of
04:15 and 12:15 that has passed (or there was none); until the first read the Settings page says
"The calendar has not been read yet." A read that cannot be understood (a page that is not the list, a list
with no row from the asked day on) changes nothing: the entries already stored keep counting, and if the
calendar was not read for more than two days the app says so (below). So does an answer that lacks more
than half of ten or more upcoming entries the last reads listed: a list that drops most of its rows at
once has failed, it has not postponed them all (the log says "read refused"; with fewer than ten
entries the answer is read as it is). The app then asks you, on Telegram and in the Market data section
of Settings, to **Accept the new list** (it is read again and used as it is) or **Keep refusing**
(until the missing splits are listed again).

**The calendar never records a split.** Only the price provider's report of a split records it (the
stored prices of the ticker and its stored candles are then adjusted, see "Bar-cache caveat" and "Price
candles"), or a split you enter by hand on an Infinite Buying run. The calendar tells you ahead, makes
the Infinite Buying orders wait, holds mean-reversion and Value Rebalancing runs, tells the candle
collector which factor to look for, says what a stopped ticker waits for, and decides what you are
asked. An entry whose row the list stops showing
twice in a row (postponed or cancelled) is *gone*; a gone or dismissed entry is ignored.

- **Entries and the advance message.** Every row of the list is stored, tracked ticker or not. For a
  ticker you track (a ticker of an active or paused run, on your list of extra tickers, or used by an
  Infinite Buying simulation in the last 60 days) you get one message when its entry appears, if it
  is dated today or later: "Split calendar: TQQQ 2-for-1 on 2026-12-15. Runs on this ticker:
  #3 My run. On 2026-12-15 #3 My run will be held until you answer the split question." (with no
  active or paused run on the ticker, the second sentence reads "No active or paused run trades it.";
  a ratio the app cannot read is shown as the list's own text: "Split calendar: X lists a split on
  2026-12-15 whose ratio could not be read ("2 : 15.5x").", followed by the same runs sentence and
  last sentence). The last sentence names the mean-reversion and Value Rebalancing runs on the ticker
  that were created (New York date) before the day the split holds them from (the entry's day, or the
  next trading day when that is a weekend or a holiday), the runs the split will hold; with no such run it is left
  out. Its date is that day.
  The ratio is new shares for old ones, as the provider writes it: `1 : 4` is "1-for-4", one new share
  for four old ones. Percent entries are read as a stock dividend (`5%` is 21-for-20). When an entry that
  was announced is no longer on the list, one message says so ("Split calendar: the split of X listed for
  2026-12-15 is no longer on the list."). An entry that turns gone on a morning it blocked an Infinite
  Buying run unblocks the run: the read sends the orders that had not gone out yet that day by itself,
  as their own message before the gone message, and the gone message then ends with "The orders of #3
  My run that had not gone out yet today were sent." (only the first gone entry of a ticker in one read
  carries it, and the 20:15 read, after the close, sends no orders). An entry that comes back on the
  list after it was gone is announced again, and told gone again if it goes again. A split the
  calendar lists for a ticker you do not track is stored and never told.
  Mean-reversion and Value Rebalancing runs on the ticker are held for the split from its day until
  you answer it (see "A mean-reversion or Value Rebalancing run on a split" below): the message names
  their runs, as the split announcement does.
- **Needs your decision.** The Market data section of the Settings page has a list of what only you can
  decide, above the table of price candles (not shown while it is empty). Nothing is stored for the list
  itself: it is worked out every time the page asks, and every item has a Telegram message that tells
  you to come here (the text ends with: Decide on the Settings page ("Needs your decision").), sent once
  per item. The items:
  - *Prices changed*: a ticker is stopped (see "Price candles") and nothing explains it, or the
    explanation ran out. It says since when and how many candles came back at what factor, and, when
    the stop had an explanation that ran out, which split the calendar listed or which split was
    recorded. Button: **Start again** (what it does is under "Price candles"), or leave it as it is.
  - *Calendar split not seen*: the calendar listed a split of a ticker the app held prices of before its
    day, two trading days have passed since its day, no split of the ticker was recorded or entered near
    it, no correction on an Infinite Buying run answers it (below), the ticker is not stopped, and the
    provider shows neither a report nor a price change (when the ticker was stopped and started again,
    no earlier than five trading days before the entry's day, the item says that instead: the provider
    has not reported the split, its prices changed and the ticker's candles were started again on that
    day). Buttons: **Keep watching** (the item goes and comes back after five trading days, and is told
    by message again when it comes back) and **Dismiss** (it did not happen, or the calendar is wrong:
    the entry is ignored from then on).
  - *Ratios differ*: the calendar lists a split and the provider reported one for the same day
    (within three trading days) whose ratio differs from the calendar's by more than 2%. The provider's
    is the one recorded. It says to check the shares of your runs on the ticker. Button: **OK**.
  A stopped ticker whose entry is dismissed stays stopped (its candles still differ), and its stop is
  a decision. An entry whose split the provider never reports becomes a *not seen* item once the stop
  has ended (by **Start again**, or on its own) and two trading days have passed: dismiss it (after
  **Start again** its text says that the candles were started again, since the price change it would
  show is no longer in them).
- **Split calendar table.** Under the list, the entries of the tickers the app collects, from 30 days
  back (and every entry that has an open item), newest day first, with their state: *Upcoming*, *Waiting
  for the provider* (its day is today or past), *Recorded* (the provider's split is recorded), *Entered
  by you* (you entered the split on a run, no provider's report), *Answered on a run* (see below),
  *Needs your decision*, *Dismissed* and *Gone from the calendar*. Above it: "Last read 2026-12-02 04:15
  ET" and, when the last read is more than two days old, "The calendar could not be read for more than
  two days; this list may be out of date.". **Dismiss** is on an entry that is upcoming, waiting or
  answered on a run, or whose state is *Needs your decision* with an open *not seen* item (you need not
  wait for an item: the message of an Infinite Buying run offers it on the first morning), **Take back**
  on a dismissed one. A "fix shares and price" correction on one Infinite Buying run unblocks that run
  only; a split you enter on a run is recorded for the ticker, so when it is within three trading days
  of the entry's day it answers the entry for every run. When an active or paused run has a split or a
  "fix shares and price" correction dated on the entry's day or up to three trading days after it, the
  list also takes the entry as answered and does not ask about it.
- **What it does to the candles.** The collector looks for the factor of every open entry whose ratio is
  at least 3% from 1 (a 2% stock dividend is not looked for), dated from 60 trading days back to three
  ahead and not yet recorded: when more than half of the stored candles dated before the entry's day
  come back within 1% of the stored close times the split's factor, the ticker is stopped and nothing is
  stored, also when the factor is under 1.1, which the other test under "Price candles" does not see.
  Once the provider reports the split the app records it, adjusts the stored candles and the stop ends
  by agreement (see "Price candles").
- **The split announcement.** When the provider's split is recorded and announced, the message also says
  "This split is not on the split calendar." when the calendar was read within two days and lists no
  entry of the ticker near that day (a gone or dismissed entry counts as listed, since the calendar did
  list it). Of a split dated more than 120 days before today it says nothing: the calendar does not
  reach back that far.

### An Infinite Buying run on a split morning

A run is *blocked by an expected split* while its ticker has a calendar entry that is dated today or
earlier and on or after the day the run started, that no recorded split (the provider's or yours, within
three trading days) answers, and that the run has no correction of its own to cover (a split or a "fix
shares and price" correction dated on or after the entry's day). An entry whose ratio cannot be read
blocks too, and there is no time limit. While a run is blocked nothing sends orders for it: not the
04:30 job, not "Resend to Telegram" (the run's page does not offer the button then), not the orders that
go out after "Filled as assumed", "Edit and book", **Confirm checked** or a typed fill. The first pass
of the job that finds it blocked (normally 04:30) records a skipped, held day for the run (it does not
count toward reverse mode; the run is not paused) and sends one message: "X (TICKER): the split calendar
lists 2-for-1 for 2026-12-15 and the price provider has not reported it, so no orders were sent yet.
They go out by themselves once the provider reports the split, and at once when you dismiss the calendar
entry on the run's page (if it is wrong), enter the split or fix shares and price there." (it goes on to
say until when the app keeps trying, and that a day on which the orders never go out is held). The later
passes (05:00, 06:00, then every half hour) ask the price provider again, which records a split it
reports, and say nothing while the run stays blocked; the last pass of the day says once that the orders
never went out. The same happens every later morning while the run is blocked. The day's pre-market
price (or, from the 05:00 pass on, the close of the day's 04:00 candle) is stored as the day's reference
price when one is available, so that the orders that follow are final.

The run's page shows a banner saying the same and three ways out: **Enter the split** (the dialog opens
with the calendar's day and ratio filled in), **Fix shares and price**, and **The calendar is wrong:
dismiss**. After any of them the day's orders go out at once, by themselves, to every allowed chat
(until the close). When the provider reports the split before the close of that day, the split is
recorded and announced, and then the orders go out by themselves, once, to every allowed chat, with the
split shown as assumed as on any morning after a recorded split (a run that has been sent since is left
alone, so a second record sends nothing). When the split is recorded after the close, nothing goes out
by itself: the next morning's 04:30 job plans the run. If no reference price is stored and none can be
fetched when a web answer unblocks the run, the orders are provisional and stand on the last close until
a pass of the job, the candle run or the "Try fetching the current price" button stores the day's price
(the run page marks them provisional); after "fix shares and price" that last close is on the old basis
for that day (GitHub issue #141). When the provider reports the split and no price is stored or can be
fetched, the orders that follow the record go out provisional on the last close, and a price stored
before 09:30 replaces them.

### A mean-reversion or Value Rebalancing run on a split

Unlike an Infinite Buying run, which assumes the split, a mean-reversion or Value Rebalancing run is
*held* for a split until you answer it. A run is held from the split's day (the next trading day when
that day is a weekend or a holiday) when the ticker has a recorded split, the provider's or one you
entered by hand, or an open entry on the split calendar. A gone or dismissed entry holds nothing, and a
run created on or after the split's day (New York date) is not held. A paused run is held like an active one. A split
dated before `splitHoldFrom` holds no run: the first start after this update stores that day, so the
splits from before it are never asked about.

A held mean-reversion run plans nothing, and a held Value Rebalancing run takes no cycle step. Each
morning an active held run gets one line saying it is held; a paused one is only asked. A fill dated
on or after the split's day is refused (typed, confirmed from Pending or answered Yes on Telegram),
and a pending row stays pending.

The app answers by itself when the run held no shares before the split's day, has no fill dated on or
after it and has nothing waiting to be booked. It tells you in one message and asks nothing.

Otherwise the app asks once for each run and split, on Telegram, at 07:30 or when the split is
recorded: the split and where it came from (Nasdaq calendar, provider or entered by hand), the run,
"Shares after: 100 (from 50)   Cash in lieu: $12.40   (estimated)" and "To edit the figures, open the
run's page." The buttons are **Confirm** (answers with those figures) and **No split**. When the ratio
cannot be read, the question has **No split** only, and the figures are entered on the run's page.

The run's page shows a banner, "Held for a stock split", with the split, where it came from and the same
figures, and the buttons **Confirm**, **Edit figures** and **No split** (no **Confirm** when the ratio
cannot be read, no **Edit figures** for a run that holds no shares). Edit figures opens the ratio (After
: Before), the shares after and the cash in lieu; changing the ratio fills the other two again. Once
answered, the banner is one line with the figures you answered and **Take back**, for 30 days. Only the
newest answer can be taken back, and only while nothing has changed since: a fill, a mean-reversion pool
edit, a new Value Rebalancing cycle or a mean-reversion order of an earlier day, dated on or after the
day you answered, stops it (today's open orders are cancelled by the take-back).

An answer changes the books once: a mean-reversion run's buckets are adjusted and the cash in lieu
is added to its cash; a Value Rebalancing run reads its cycles and fills through the answers, and no
cycle is rewritten. Then the day is planned again (a mean-reversion run's open orders of the day are
cancelled and new ones sent, on a trading day between 07:30 and the close; otherwise the next morning
plans) or the ladder is sent again (Value Rebalancing). After **No split**, orders already sent for
the day stand, and the ladder is not sent again unless the run's next cycle is due.

A held run is listed in `/status` and `/orders` ("MR run #7 "soxl-mr" (SOXL): held for the split of
2027-03-15.") and has a "Split hold" badge on the run lists.

### What the Telegram messages say

A message that asks for a decision has buttons for it, or says where to make it (the Settings page,
"Needs your decision", or the run's page), or both; the app has no link to itself. In English
(the Korean texts are in `packages/telegram/src/i18n-split-calendar.ts`, `i18n-split-holds.ts`,
`i18n-split-recorded.ts`, `i18n-price-bars.ts` and `i18n-ib.ts`):

- A split appears on the calendar for a ticker you track: "Split calendar: X 5-for-4 on 2026-12-15.
  Runs on this ticker: #3 My run. On 2026-12-15 #3 My run will be held until you answer the split
  question." Once per entry; again as "Split calendar: the split of X listed for 2026-12-15 is no
  longer on the list." if it is gone (ending with "The orders of #3 My run that had not gone out yet
  today were sent." when that read sent the orders of Infinite Buying runs on the ticker).
- A stop that nothing explains: "Price candles for X are not being stored: the provider's prices changed
  and neither a reported split nor the split calendar explains it. Decide on the Settings page ("Needs
  your decision")." Once per stop; the daily message repeats it every day while it lasts.
- A calendar split not seen: "The split calendar listed X 5-for-4 for 2026-12-15; the price provider
  shows neither a report nor a price change. Decide on the Settings page ("Needs your decision")." Once
  per item, and again when "Keep watching" brings it back. For a ticker that was started again around
  the entry's day or after it (no earlier than five trading days before it): "The split calendar listed
  X 5-for-4 for 2026-12-15; the price provider has not reported it, and this ticker's candles were
  started again on 2026-12-10 after its prices changed. Decide on the Settings page ("Needs your
  decision")."
- Ratios that differ: "X: the split calendar lists 5-for-4 for 2026-12-15; the price provider reported
  2-for-1, which is what is recorded. Decide on the Settings page ("Needs your decision")."
- A stop that is explained is told in the daily message only: "Price candles for X wait for a split to be
  recorded or for the provider's candles to follow it. Nothing to do." When its explanation runs out it
  becomes the decision above and is told once.
- The Infinite Buying split morning (normally 04:30): the message above, naming the run's page.

### What the calendar cannot do

- Nasdaq.com's list is not an exchange notice and its address is unofficial. When it cannot be read the
  stored entries keep counting and the app tells you after two days.
- A forward ETF split may not be on the list ahead of its day (not confirmed either way). The provider's
  report still records it; the advance message, the wait of the 04:30 job and the factor to look for
  depend on the list.
- The list reaches back about six months, and a symbol it spells differently from the provider (a class
  suffix) is never matched. It lists no Korean split yet (GitHub issue #182).
- A split you enter by hand up to three trading days off from the provider's later report is merged
  into it by itself when the ratio is the same and nothing stands in the way; otherwise you are asked to
  decide on a run's page, and until then both count and the Infinite Buying runs the two splits touch
  get no orders. With another ratio the two are not paired and both count (the split announcement names
  such a pair).
- A stop with no explanation whose days leave the provider's 60 trading days ends only by **Start
  again**, unless the provider later reports a split that accounts for it (see "Price candles"). When
  the provider adjusts a ticker's prices on the evening before a split under 1.1 and the calendar lists
  the split only the next morning, the evening's candles are stored in the new terms and adjusted once
  more when the split is recorded. The calendar's own limits and what is left open are in
  `docs/superpowers/followups/2026-12-01-split-calendar-followups.md`.

## Web app addresses

The web app's addresses start with the strategy: `#/dashboard` (also the empty address, and where the
app opens), `#/mr`, `#/vr` and `#/ib` (each strategy's runs), then `#/settings` and `#/login`. The
Settings page has four sections: `#/settings/vision` (Screenshot AI; the same as `#/settings`),
`#/settings/telegram`, `#/settings/market` (Market data) and `#/settings/accounts`. Every strategy has
the same four addresses below its own, `/:id` (a run's page), `/pending`, `/vision-review` and `/sim`. A
screen a strategy does not have yet shows a "not available yet" page (today only `#/vr/sim`), so it is
not an address that "is not a page". Each strategy has a Vision review page (`#/mr/vision-review`,
`#/vr/vision-review`, `#/ib/vision-review`). Mean reversion and Infinite Buying also have a simulation's
page, `#/mr/sim/:id` and `#/ib/sim/:id`. A query part picks a tab on a run's page:
`#/mr/:id?tab=pending`, `#/vr/:id?tab=pending` and `#/ib/:id?tab=pending` open a run on its Pending tab,
and `#/mr/:id?tab=notifications` (with `&notice=N` to point at one notice) opens a mean-reversion run on
its Alerts tab.

Any other address is not a page and opens the Dashboard, replacing itself in the address bar by
`#/dashboard`, so Back still leaves the app's previous page. That covers the flat addresses of the
first release (`#/runs`, `#/pending`, ...), unknown words, a run id that is not a positive number
and extra parts. Signed out, such an address goes to the sign-in page like every other, and then to
the Dashboard.

## Schedules

All jobs run on croner with timezone `America/New_York` (`apps/server/src/pipeline/wire.ts`). Most run
Mon–Fri only; the split calendar read, the candle removal check and the split check run every day:

| When (ET) | Job |
| --- | --- |
| 07:30 Mon–Fri | Morning pipeline: digest with buy/sell LOCs, forced sells, notices. On an NYSE holiday it sends a "market closed" note instead of a digest. After mean reversion and VR, the close catch-up re-checks the previous trading day's close of every ticker held only by paused runs and of an Infinite Buying run closed that day, and fetches any close missing among the last five trading days. One line names the tickers still missing a recent close; a ticker with no close for six trading days gets one final line, then nothing more while it is still fetched. |
| 04:30, 05:00, 06:00, then every half hour 07:00–14:30, and 15:00, Mon–Fri | Infinite Buying morning passes: the day's orders, and retries for runs not yet served (see the Infinite Buying sections above). |
| 09:45 every day | Removal check of unused price candles (see "Price candles"). |
| 10:45 every day | Split check: asks the price provider for the last 92 days of splits of each collected ticker, so that a split reaches the books also when no price request reports it. |
| 16:05 Mon–Fri | Fill-capture reminder (skipped on market holidays). |
| 16:20 and 20:10 Mon–Fri | Broker account reads (see [Broker accounts](#broker-accounts)): skipped on market holidays. |
| 17:00, 18:00, 19:00 Mon–Fri | Evening close job: stores the day's closing price for every active or paused run's ticker and for the ticker of an Infinite Buying run closed that day (skipped on market holidays). The 19:00 run sends one line naming the tickers whose close of the day is still missing (one missing for more than five trading days is left out). The only other messages are those that follow a stock split recorded with it — see the bar-cache caveat below. |
| 04:33, 05:03, 05:33 … 20:33 and 21:03 Mon–Fri | Price candle collection: 34 runs a trading day (skipped on market holidays). Its messages: the once-a-day notice described under "Price candles", new decisions described under "Split calendar", what follows a stock split it records and, for Infinite Buying runs, the take-profit line, the orders sent again for a past day that gained candles (both under "The take-profit during the day"), and what follows the day's 04:00 candle: orders that replace provisional ones, or a notice that its price looks like a split. |
| 04:15, 12:15, 20:15 every day, weekends too | Split calendar read: Nasdaq.com's list of announced splits (see "Split calendar"). Its messages: the advance and "no longer on the list" messages, the decision messages, the question about a refused list and what follows it, and the Infinite Buying orders that a vanished entry had held back. |
| Dec 1, 08:00 | Calendar-maintenance nudge (see caveat below). |

Every close request also stores the finished days missing from its ten-day answer, and never overwrites
a stored day.

The digest carries one "⚠️ Unconfirmed orders from <date>: N" line per trade date, oldest first, naming
every order left unresolved that no recorded digest has named yet, each exactly once; if a morning's
digest could not be recorded, or the orders could not be marked afterwards, they are named again the
next morning.

Manual trigger for the morning pipeline: `POST /api/trigger/morning` (authenticated). It is safe to
repeat: a run that already has orders for today is not planned again and gets a notice saying so.
Every other active mean-reversion run is planned, including one whose earlier plan had no orders, which
gets its digest again. A run that failed after its orders were saved is not planned again: look at its
run page. If the pipeline stops before any run is planned, it
sends a global warning and the trigger answers 500 with `{ "error": "pipeline-error" }`.

## Calendar caveat (NYSE data)

The NYSE holiday/early-close calendar is committed **static data covering 2024–2028**
(`NYSE_YEARS` in `packages/calendar/src/nyse-data.ts`). For a year outside that range `dayInfo()`
knows only weekends — every weekday counts as a trading day, so holidays would be missed silently.
That is why the app warns you in two ways. Every **December 1st** it sends all allowed chats a nudge
that names the year the table lacks (in December 2028: "December: the app's NYSE calendar has no
2029. Add 2029 to packages/calendar/src/nyse-data.ts and redeploy before January 1."); nothing is
sent when next year is already covered. And on each trading morning of a year the table lacks, the
07:30 morning sends one warning that the calendar has no such year (every weekday counts as a
trading day) and carries on.

As a second line of defense, the app cross-checks the day's open/closed status against a remote calendar
API (`howmanytradingdays.com`, `packages/calendar/src/crosscheck.ts`) before sending any orders. Both
the 04:30 Infinite Buying passes and the 07:30 morning ask it, one request per trading day in total (a
failed one is asked again), and only while an active or paused run of any strategy exists; it is not
asked on weekends or on a day the table already says is closed. At 07:30 a disagreement sends a warning
to every allowed chat and the morning plans nothing — a loud conflict, never a silent failure. (If the
remote API cannot be reached, or its answer cannot be read, the run proceeds with the local calendar.)
When the remote calendar says "closed" at 04:30 on a day the table calls open, the Infinite Buying
passes send no orders and one message says the market is closed. Its text differs when orders already
went out earlier that day for some runs: it then also tells you to cancel their orders at your broker if
the market is closed. For an unscheduled closure, add the day to `packages/calendar/src/nyse-data.ts`
and redeploy before the next 04:30.

## Bar-cache caveat (corporate actions)

Daily OHLC bars are cached for good: a date range once marked covered in `bar_coverage` is not fetched
again (`apps/server/src/market/bars.ts`), except by the split refresh below. Yahoo restates historical
OHLC after a split or similar corporate action.

**Splits are handled by the server.** Every price request (the morning, evening and 04:30 jobs, the bar
cache and the candle collector) also asks Yahoo for its split events. When an answer reports a split
that is not recorded yet and a stored price of the ticker is dated before it, the server fetches the
ticker's bars again from its oldest stored day through the last finished day and, in one step,
overwrites the stored bars and records the split in `price_splits` (`apps/server/src/market/splits.ts`),
and the stored candles of the ticker from before the split day are adjusted in the same step. The stored
prices of a ticker are therefore on one scale: adjusted for exactly the splits recorded as the
provider's. A recorded split is announced, naming the runs on the ticker. A split the app only comes
across while refreshing stored bars for another one, or while filling a gap in them, is announced only
when it is at most ten trading days old or falls inside a current Infinite Buying cycle, and is
otherwise recorded quietly (one that replaces a split you entered, or corrects a recorded ratio, is
always announced). One with no stored price before it is announced only when such a cycle assumes it.
Infinite Buying runs assume the split until you answer it on the run page; mean-reversion and Value
Rebalancing runs are held until you answer it (see "A mean-reversion or Value Rebalancing run on a
split"). If the refresh fails, the split is not recorded, the close counts as missing and a price
request at least an hour later tries again. Until it is recorded, no Infinite Buying orders go out for
the ticker, also on a morning when the provider cannot be reached.

A split you enter by hand on an Infinite Buying run (one the provider does not report) is recorded
as yours and changes no stored price; the run reads the earlier closes through it. It cannot be
dated before the current cycle of that run began, nor before the earliest day on which the current
cycle of any active or paused Infinite Buying run on the ticker has a fill (a cycle with no fill
counts from its start; for this second rule the app names the earliest date it takes). The split
calendar records nothing (see "Split calendar").

What is left to you is a restatement Yahoo does not report as a split event: a sim spanning it
would mix cached bars on the old scale with fresh ones on the new, silently. Clear the ticker's
coverage so the next read refetches:

```sql
DELETE FROM bar_coverage WHERE ticker = 'NVDA';
DELETE FROM price_history WHERE ticker = 'NVDA';  -- optional; stale rows are overwritten in place
```

Leave the second line out when any Infinite Buying run is on the ticker, a closed one included: the run
works out its days from the stored closes since its first cycle, and the daily jobs only bring back the
most recent ones. The first line alone is enough, as the refetch overwrites the old rows.

Each time the server records a gap the provider had no data for, it logs a `[bars] <ticker>
<from>..<to>: provider returned no data; recorded as covered` warning; that line names the ticker and
range to clear.

## Testing

```sh
bun test                                   # unit + HTTP suites; DB suites self-skip without TEST_DATABASE_URL
bun run typecheck
```

Integration gate (requires the test DB from the quickstart running on 127.0.0.1:3307):

```sh
TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test
```

## Rehearsing a split in staging

This rehearses a split morning on staging with made-up tickers, so that you see the Telegram messages and
the web pages of a real one before it happens. **Staging only, never production.**

A fake market on this Mac answers for the tickers `STGA` to `STGG`, which only it knows. Every other
request staging makes to Yahoo and Nasdaq passes through it to the real ones, so the fake market must run
for as long as staging runs with the rehearsal override (below). The messages go to staging's own Telegram
bot (the comment in `docker-compose.staging.yml` about leaving `TELEGRAM_*` empty is about the production
token). The rehearsal uses the real clock: the morning steps need a trading morning, 04:30 New York.
Spain is six hours ahead of New York except for a few weeks around the clock changes in March and
October/November, when it is five; the Spain times below are for the six.

### One-time setup

1. Add this line to `.env.staging`:

   ```
   MARKET_FAKE_URL=http://host.docker.internal:8790
   ```

2. In every terminal you type steps in, from the repository root:

   ```sh
   alias market="bun --no-env-file $PWD/scripts/staging-market.ts"
   ```

   (The double quotes make the shell write the repository's full path into the alias when you type it, so
   it works from any folder. Put the line in your shell's startup file to keep it, typed with the
   repository root as the current folder. Every `market ...` below is this alias.)

3. In its own terminal, from the repository root, start the fake market and leave it running. `caffeinate`
   keeps the Mac awake for the steps between 04:15 and 05:00 New York:

   ```sh
   caffeinate -i bun --no-env-file scripts/staging-market.ts serve
   ```

   It prints its address, one line saying whether it loaded the state file or found none and starts empty,
   and the `MARKET_FAKE_URL` line. The state file is `.staging-market-state.json` at the repository root
   (not tracked by git). It holds the splits the fake market has already reported, which staging has
   stored as adjusted prices: keep it between rehearsals, and delete it only together with a fresh staging
   database, as `market reset --yes` does. Without it, the next morning holds the runs on the tickers
   that had a split (prices changed).
4. Start staging with the override on top of the staging file:

   ```sh
   docker compose -f docker-compose.staging.yml -f staging-rehearsal.compose.yml --env-file .env.staging up -d --build
   ```

5. Check it took: this shows the `[main] market requests go to the fake market at ...` line:

   ```sh
   docker logs strategy_tracker_staging 2>&1 | grep 'fake market'
   ```

   The web app is at `http://127.0.0.1:8009`.

### The day before

Seed on a trading day, best after 15:00 New York (21:00 in Spain). From the repository root:

```sh
bun --no-env-file scripts/staging-seed.ts
```

What it builds, all on staging (`<morning>` is the next trading day, the day it prints):

- Four Infinite Buying runs of 10,000 each, named `Rehearsal <morning> #...`, each with one buy fill of
  about 250 dated today, so that it holds shares on the morning:

  | Run | Ticker | What it rehearses |
  | --- | --- | --- |
  | `#1 jump after the orders` | `STGA` | The orders go out, then the price jumps and the run is held. |
  | `#2 jump before the orders` | `STGC` | The price has jumped before 04:30, so the run is held with no orders. |
  | `#3 listed split` | `STGB` | The calendar lists the split and the price has jumped: the orders wait for the provider. |
  | `#3b listed split, calendar wrong` | `STGE` | The calendar lists a split that never happens: you dismiss the entry. |

- 60 days of daily prices for these four and for `STGD`, `STGF` and `STGG`, and those last three added to
  "Extra tickers for price candles" on the Settings page (the candle list).
- The morning's steps on the fake market: `STGA` has no pre-market price at all; `STGC` and `STGB` jump
  2-for-1 on `<morning>`; the calendar lists 2-for-1 for `STGB`, `STGE` and `STGF` on `<morning>`, and for
  `STGG` five trading days back. Nothing is reported by the provider yet.

It prints the runs and the commands of the morning. It refuses, and writes nothing, when today is not a
trading day, when the staging address is not on this Mac or is port 8008 (production), when the fake
market does not answer, or when the server does not read its prices from the fake market ("this server
does not read its prices from the fake market ... Nothing was written."). Seeding again on the same day
is fine: it closes its own earlier runs and names the new ones `... (2)`, `... (3)`.

What follows that evening on its own: the candle table under Settings fills in, and the calendar read of
20:15 New York (02:15 in Spain), or of 04:15 the next morning, sends "Split calendar: STGB 2-for-1 on
`<morning>`. Runs on this ticker: ..." and the same for `STGE` and `STGF` (that one with "No active or
paused run trades it."). It also opens `STGG`'s "not seen" item under Settings, "Needs your decision".
After that read, Settings, "Split calendar" lists `STGB`, `STGE` and `STGF` with a "Last read" time since
the seed: as "Upcoming" until midnight New York (06:00 in Spain) before `<morning>`, and as "Waiting for
the provider" from then on.

### The morning

On `<morning>`, New York time (Spain in the second column), what you type and what you should see. The
quotes are shortened with "...".

| New York | Spain | You type | You should see |
| --- | --- | --- | --- |
| 04:30 | 10:30 | nothing | `STGA` (#1): its orders, ending with the provisional line, because the fake market has no pre-market price for it: "Provisional: no pre-market price is stored for this day yet, so the last close stands in. ..." |
| 04:30 | 10:30 | nothing | `STGC` (#2): "⚠️ ... — this morning's pre-market price moved like a stock split from the last close, and the provider reports none. The run is paused.", the last close and the pre-market price, and "No orders today. The run stays paused until you answer on the run's page ...". No line about orders sent earlier, since none were. |
| 04:30 | 10:30 | nothing | `STGB` (#3) and `STGE` (#3b): "... (STGB): the split calendar lists 2-for-1 for `<morning>` and the price provider has not reported it, so no orders were sent yet. They go out by themselves once the provider reports the split, and at once when you dismiss the calendar entry on the run's page (if it is wrong), enter the split or fix shares and price there." |
| Once `STGA`'s orders are in, before 04:55 | Before 10:55 | `market jump STGA 2:1` | Within half an hour (the 04:33 or 05:03 candle run, or the 05:00 pass), `STGA`'s hold message: "⚠️ ... this morning's pre-market price moved like a stock split from the last close, and the provider reports none. The run is paused.", then "The orders sent today at 04:30 New York were computed on the old share count: cancel them at your broker.", then "No orders today. ...". No new orders. The run page shows the banner "Paused: a split may have happened", with the pre-market text, "Enter split ratio", "Fix shares and price" and "No split". |
| After the hold message | After it | `market report STGA` | Within half an hour (the next :03 or :33 candle run): the split notice, "STGA: the provider reports a 2-for-1 split on `<morning>`. The stored prices were refreshed.", then `STGA`'s orders with "These replace the orders sent earlier today." The hold is gone. |
| After the 04:30 messages | After them | `market report STGC` | Within half an hour: the split notice for `STGC`, then `STGC` is released and its orders go out, with no "These replace ..." line (none were sent before). |
| After the 04:30 messages | After them | nothing first | `STGB`: look at the run page. The banner says "The split calendar lists 2-for-1 for `<morning>` and the price provider has not reported it. No orders are sent until this is answered. ..." with "Enter the split", "Fix shares and price" and "The calendar is wrong: dismiss". Press "Enter the split": its dialog is filled with `<morning>` and 2-for-1 (press "Cancel" to leave it). |
| After that | After that | `market report STGB` | Within half an hour: the split notice for `STGB`, and the orders go out by themselves. (Alternative: press "Enter the split" and save it first, then `market report STGB`, to see the provider's record take over yours: "... It replaces the split entered by hand.") |
| After the 04:30 messages | After them | nothing | `STGE`: on the run page press "The calendar is wrong: dismiss". The orders go out at once. Under Settings, "Split calendar", `STGE`'s entry reads "Dismissed", and "Take back" restores it. |

Every `report` must come before the close (16:00 New York, 22:00 in Spain; 13:00 and 19:00 on an
early-close day such as the day after Thanksgiving): after the close no orders are sent until the next
morning.

### Rehearsal 4, the decision screens

Candle runs go at :03 and :33 past each hour from 04:33 to 21:03 New York on trading days, and the
calendar is read at 04:15, 12:15 and 20:15 New York (10:15, 18:15 and 02:15 in Spain). What each part
needs:

- `STGD`: a candle run has stored its candles since the seed (the first run after the seed does), and
  then you type the drift. Type it later and the next run holds the ticker.
- `STGF` and `STGG`: a calendar read since the seed, so from 20:15 New York on the seed's evening (02:15 in
  Spain) on. `STGF` also needs the `report STGF 3:1` on `<morning>` or within three trading days of it
  (`report` dates itself today unless you add `--on`): typed later, the calendar entry is not recorded and
  `STGF` becomes a "not seen" item instead of "ratios differ". `STGG`'s item stays until you decide it.

- `market drift STGD 1.5` (type it once: `drift` multiplies, so typing it twice makes ×2.25). After the
  next candle run (:03 or :33): Telegram says "Price candles for STGD are not being stored: the provider's
  prices changed and neither a reported split nor the split calendar explains it. Decide on the Settings
  page ("Needs your decision")." Under Settings, "Needs your decision" shows "STGD: since `<date>`, ...
  candles came back at ×1.50" with "Start again", which opens its dialog (you need not confirm it), and the
  "Price candles" table shows `STGD` as "Stopped: needs your decision".
- `market report STGF 3:1`. After the next candle run: the split notice for `STGF`, and "Needs your
  decision" shows "STGF: the split calendar lists 2-for-1 for `<morning>`; the provider reported 3-for-1,
  which is what is recorded. Check the shares of your runs on this ticker." with "OK".
- `STGG` needs no step: "STGG: the split calendar listed 2-for-1 for `<date>`; the price provider shows
  neither a report nor a price change." with "Keep watching" and "Dismiss". Its Telegram message reads
  "The split calendar listed STGG 2-for-1 for `<date>`; the price provider shows neither a report nor a
  price change. Decide on the Settings page ("Needs your decision")."
- The "Split calendar" table shows each entry's state: "Upcoming" (the day is after today), "Waiting for
  the provider" (its day is today or past), "Recorded", "Dismissed" (with "Take back"), and "Needs your
  decision" (with "Dismiss" for `STGG`). After a split entered by hand an entry can also read "Entered by
  you", after an answer on a run's page "Answered on a run", and one the calendar dropped reads "Gone from
  the calendar".
- Korean: switch the web app to Korean (the `한국어` button beside the theme button at the top of the page),
  set the digest language to `한국어` on the Settings page, Telegram section ("Message language"), for Telegram, and look at the
  same screens and messages again.

### After the rehearsal

- Close the rehearsal's runs:

  ```sh
  bun --no-env-file scripts/staging-seed.ts --close-only
  ```

- Back to the real market, in this order. `STGD` stays stopped until you press "Start again" under
  "Needs your decision" on the Settings page: press it first, as the button is gone once the ticker is
  taken out. Then take `STGD`, `STGF` and `STGG` out of "Extra tickers for price candles" on the same
  page: Yahoo and Nasdaq do not know them, and the candle table would show them failing. Then start
  staging again without the override, and stop the fake market with Ctrl-C in its terminal:

  ```sh
  docker compose -f docker-compose.staging.yml --env-file .env.staging up -d
  ```
- Another morning: seed again on a trading day. There is no need for `market reset --yes`; it is only for
  a fresh staging database.
  - A seed on a morning on which you reported `STGB`'s split, or on one of the two trading days after it,
    leaves rehearsal 3 out: the recorded split would answer the calendar's entry and the run would be held
    by the price jump instead of being blocked. The seed says so and names the first day on which a seed
    brings rehearsal 3 back; everything else is seeded as usual. The same happens to `STGE`'s run if you pressed
    "Enter the split" on `STGE` that morning, but the fake market cannot see that one, so the seed does not
    warn: seed on a later day for rehearsal 3b, or expect `STGE`'s run to get its orders instead of
    being blocked (its price never jumps).
  - Old listings stay in the fake market. A `STGF` listing you did not report becomes a "not seen" item a
    few days later, and `market unlist <T> <YYYY-MM-DD>` removes a listing from the fake's list.
- Every `quiet`, `normal`, `jump` and `report` you type applies to New York's today unless you add
  `--on YYYY-MM-DD`. A step typed before 04:00 New York applies to the New York date of that moment.

### When something looks wrong

- `market status` shows each ticker's steps, the listings, and when staging last asked the fake market
  for each ticker.
- The fake market's terminal prints each Yahoo and Nasdaq request it gets. Staging's own log:
  `docker logs -f strategy_tracker_staging`.
- If the fake market is stopped, staging's price and calendar requests fail until it runs again.
- If the fake market's terminal prints nothing when staging asks for prices, check that staging took the
  override: `docker logs strategy_tracker_staging 2>&1 | grep 'fake market'` must show the `[main] market
  requests go to the fake market at ...` line (if not, start staging again as in "One-time setup", step 4).
  `market status` shows, per ticker, "last asked by the app at ..." or "never asked by the app".
