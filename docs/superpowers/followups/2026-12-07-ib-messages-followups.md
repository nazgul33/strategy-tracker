# IB messages and resends (G6): followups

Spec: `docs/superpowers/specs/2026-12-07-ib-messages-design.md`.
Plan: `docs/superpowers/plans/2026-12-07-ib-messages.md`.

Issues: no issue closes with G6 alone (the closing list below, with its evidence). #224 (the Korean texts) is referenced, not closed.

## Deploy notes

Read before a deploy on a trading day: the start-up check may resend.

- **Migration 0041**: one nullable column on `ib_day_logs` (`delivery`), applied at start-up. Server, web and bot change; no `IB_ENGINE_VERSION` change.
- **A deploy on a trading day between 04:30 and the close runs the start-up check**: a run whose final orders differ from today's sent ones gets them again, headed "These replace the orders sent earlier today." That is the point of D1 (a rule change of the release, a lost gained-candle step); a typed fill's change rides along. Watch `[jobs] ib orders (start-up check): N sent again`. The check runs after the start-up pass and also between the cutoff and the close, when the pass does not.
- **Rows before the deploy read as delivered** (delivery null): no earlier day is retried, and the run page shows no undelivered line for them.
- **What the owner sees on the first undelivered message**: the run page's orders card reads `ib.ordersUndelivered` ("The last orders message for this day did not reach Telegram; press Resend to Telegram. Until one hour before the close the app also sends it again every half hour."); the web answers of a settle, a confirm, the settings and "Resend" read "logged but not delivered" where they used to read "sent to Telegram"; the passes send the orders again every half hour until the cutoff, the first message that reaches a chat without the replace head.
- **The start-up sweep**: a row left `pending` by a stopped process becomes `none` at start-up (`[main] marked N unfinished IB orders message(s) undelivered`), so a message cut off by a restart is sent again and may arrive twice.
- **The owner's answers on a skipped morning send at once**: entering a split, "fix shares and price", a pair decided, a split answered on Telegram, and the split removed with `DELETE /runs/:id/splits/:date`, on a skipped morning send the orders then (not at the next pass).
- **A Telegram outage** shows on the run page and the passes resend every half hour until the cutoff.

## Where the build departs from the design

The nine points the plan lists ("Where the spec cannot be built as written"):

1. **The send turns are kept per repositories object**, not per run id alone: `takeSendTurn(scope, runId, timer?)`, a `WeakMap` as `noticeOnce` keeps its keys. One chain per run id across independent repository sets hung 40 tests for 5 s each. Production has one repositories object, so the behaviour is the spec's; a spread copy of the repositories is another scope.
2. `sendIbOrders` answers `{ delivery, recorded }` and `sendChangedOrders` answers the delivery when a notice row was recorded or a chat got the message (`recorded > 0 || delivery === 'telegram'`), else null (the final review: the spec's "null when nothing was recorded" gives way to the stronger fact that a chat got it, so the routes say `resent: true, delivered: true`); the Resend route answers `sent: recorded > 0`.
3. **The first 04:30 send counts `sent` whatever its delivery**, as today (the day is a sent day); only the undelivered retry counts by delivery (`telegram` or `web` sent, else `failed`). No pass count changed in the measuring.
4. `ensureCycle` answers `waitingClose` beside `waiting`; `planView` takes it as an input and sets it on an `unsettled` plan.
5. The Telegram split answer: `answerSplit` answers `Reply & { answered?: IbRunRow }`; `onIbAction` sends the reply first, then the waiting orders.
6. `ibOrdersBlocks(repos, lang, today, orderDate)` takes the order day; its one caller passes `orderDay(nyNowOf(deps))`.
7. IBSY: the two assertions after `POST /splits` change (the page reads `sent: 'same'`, one orders message, rows `['resend', 'skipped']`, no hold) and the two "Resend" assertions after them are removed (1472 to 1470).
8. `ibMorningIdle` stays for the reference press and the collect route; only the two waits in `resendAfterCandles` and `referenceAfterCandles` go.
9. `apps/server/test/ib-fakes.ts` takes its two fake methods in one line each and stays at about 300 lines.

The controller's rulings and authorised changes while the plan ran (`.superpowers/sdd/2026-12-07-ib-messages/progress.md` is the record):

- **Task 3's review**: `planRun` reads the stored reference inside the run lock (a reference stored between the read and the lock could be lost to a replacement; `apps/server/test/ib-pass-ref-race.test.ts`), and `sendIbOrdersFrom` builds its arguments inside the same guard as the turn wait and the send, so a throw there leaves the row `none`, not `pending` (`apps/server/test/ib-orders-delivery.test.ts`). The Task 3 test of a throwing pass now expects the pass not to reject and the row `['morning','none']`.
- **`apps/server/test/http-ib-log.test.ts`, "when no copy of the notice could be recorded, the row is written and sent is false"**: `{ logId, sent: false }` becomes `{ logId, sent: false, delivered: true }` (only the notice record fails; chat 42 still gets the message).
- **The undelivered retry decides its replace head against the newest row that reached the owner** (spec decision 3, amended after Task 5's review): a replacement that failed and is retried keeps its head, orders the owner already holds carry none (`apps/server/test/ib-resend-retry-head.test.ts`).
- **`apps/server/test/ib-after-candles-pass.test.ts`, "a pass that throws does not hold the step"** (:87): the morning row is `none`, so there is no replace line; the assertion is `not.toContain(REPLACES)`.
- **The start-up resend's window**: from 04:30 to before the real close (`sessionCloseOf`) on a trading day with `orderDay(now) === today`; it never rejects and holds no lock.
- **The owner's answers** include `DELETE /runs/:id/splits/:date` (a split taken back); a `none` answer of a corrections route does not unblock a `split-books` skip (`apps/server/test/http-ib-owner-answers-send.test.ts`).
- **`apps/server/test/ib-assumed-days.test.ts` :173**: the prefix `Today's orders` becomes `These orders b` (the same intent as the listed :176).
- **Confirm all**: the newest resending press decides `delivered` of the answer.
- **`ib.fetchRef.storedLogged`** has the warning tone in `IbOrdersPanel.tsx` (the orders are final but not delivered).
- **`/status and /orders`** moved from `docs/agentic_dev/strategies/ib/telegram.md` to `docs/agentic_dev/strategies/ib/telegram-days.md` (the first passed 25,600 bytes); the links followed.
- **Task 11**: the `/orders` tests were given a fixed clock (`now: MORNING`); the one existing assertion changed is in `apps/server/test/wire-ib-status.test.ts`, "a run without a row today, with a row of another kind or with no orders adds nothing": run B's row `'provisional'` becomes `'skipped'` (a provisional row is listed now).
- **The final review's rulings**: a throw between an orders row's insert and its send turn writes `none` (`guardPending`), so the next pass sends it again and the page shows the undelivered line; `ib.settingsSavedLogged` has the warning tone; `checkLog` passes `waitingClose`; `deliveryOf` lives in `apps/server/src/wire/ib-orders.ts` so the domain does not import the wire layer; the Telegram split answer gets `fetchPreMarketPrice` and stores the reference like the web answer.

## Known limits

The spec's "Left open" list:

- The Notices feed lists an undelivered orders message as any other (N2); the cycle view's "resent {time}" does not mark delivery.
- Only orders messages record delivery: a lost skipped-day, waiting, final or split message is in the log only.
- After the cutoff an undelivered day is not retried: the page line and "Resend" remain until the close.
- A message cut off by a restart is marked `none` and sent again: it may arrive twice.
- The replace head counts a `pending` earlier row as reached (decision 3): if that send then fails, the replacement says it replaces orders the owner never got; the page shows `undelivered` only if the replacement failed too.
- An undelivered provisional row (an evening "Resend" for tomorrow) is not retried; the 04:30 pass's message supersedes it.
- A row swept to `none` at start-up, or timed out to `none`, may in fact have reached the owner; if the orders change before the retry, the replacement has no replace line (no sent row of the day reached the owner as far as the log knows), so the owner may hold both sets.
- Send-turn order depends on every sender passing the one repositories object built in `main.ts` (`takeSendTurn` keeps its turns per object); a sender handed a copy would not wait for the others. A comment at that spot in `main.ts` says so.
- A turn that hangs holds the run's next message 2 minutes, then the order is no longer guaranteed (one log line).
- The reference press and the collect route still await `ibMorningIdle` (bounded by a pass).
- The Korean of every new or changed text goes to the owner's review (#224).

What the plan's reviews and the execution added:

- Between the cutoff and the close, an undelivered row whose orders equal the plan is sent by nobody: the passes' retry stops at the cutoff and the start-up check answers `same`. "Resend" sends it.
- A `setDelivery` that fails (logged) leaves the row `pending`, so it is not retried until the next start-up sweep turns it into `none` ([the day log](../../agentic_dev/strategies/ib/day-log.md#known-limits)).
- The chain of the start-up pass and the start-up check relies on the pass never rejecting (pinned by `apps/server/test/main-boot-order.test.ts`).
- The DB suite flaked once in `apps/server/test/db-price-splits-owner.test.ts` (two "mergeOwner" failures in one full run; it passed alone three times and on the rerun; G3 saw a similar unreproduced flake). Not investigated; watch it.
- The `/status` tests in `apps/server/test/wire-ib-status.test.ts` still read the real hour through `orderDay` (the `/orders` ones have a fixed clock since Task 11).
- `apps/server/test/boot-sweeps.test.ts` is 304 lines and `apps/server/test/ib-fakes.ts` about 303 (the "about 300" limit).
- **For the owner, `README.md` (the owner's document) is stale in two places and is the owner's to change**: around line 759 it says **Resend** sends the orders after a web answer on a skipped morning (they go out at once since G6, and since G4 by themselves once the provider reports the split); around lines 366 to 370 it says the changed orders are not sent again after a restart and that the page reads "sent" after a Telegram failure (the start-up check, the delivery state and the retries now cover both).

## Measured

At 86be619 (the head of Tasks 1 to 13), `export PATH=$HOME/.bun/bin:$PATH`:

| Run | Baseline (`main` dca38ed plus the spec) | G6 |
| --- | --- | --- |
| `bun run typecheck` | clean | clean |
| `bun test` | 8176 pass, 416 skip, 0 fail | 8310 pass, 420 skip, 0 fail (8730 tests, 856 files) |
| DB suite (`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test`) | 8540 pass, 0 fail | 8677 pass, 0 fail (856 files) |
| Smoke (`scripts/e2e.ts`) | 1472 | 1480 (1470 after Task 7, the IBDL story of Task 12 adds 10); not rerun by Task 14 |
| Demo seed | 195 checks | 195 checks (Task 13, `st_demo_ib_g6`, absent first, dropped after) |

The blast radius, as the plan measured it with a throw-away prototype (see "How the blast radius was measured" in the plan): 88 existing tests failed before the listed edits (48 for the `delivered` key missing from the route answers, 40 the route-body assertions of Task 4), the DB suite the same 88 and no DB-only failure, the smoke 17 assertions in Task 4 and 2 changed and 2 replaced in IBSY (Task 7). Migration 0041 was never applied to `st_test` by hand: the DB suite, the smoke and the demo seed applied it through the app's migrator.
- **Final checks** (after the final review's fixes, `18d161a`): `bun run typecheck` clean; `bun test` 8320 pass / 420 skip / 0 fail; the DB suite 8687 pass / 0 fail (three clean runs; one earlier run of the fix round had two unidentified failures, see the flake under Known limits); the smoke `e2e OK — 1480 assertions passed`; the demo seed 195 of 195 checks (scratch database `st_demo_ib_g6` dropped).

## The PR's closing list, with evidence

No issue closes with G6 alone. The items are the triage's numbering of each issue's list, in order.

- **#201** (candles: orders not sent again by themselves, a replacement that can overtake, the reference price and the clocks).
  - G6 built: **201.1** (a restart loses the gained days) and **201.3** (a deploy moves the plan): the start-up check, `apps/server/test/ib-startup-resend.test.ts`, `apps/server/test/main-boot-order.test.ts`. **201.2** (a Telegram failure reads "sent"): delivery is recorded, shown on the page and retried, `apps/server/test/ib-orders-delivery.test.ts`, `apps/server/test/ib-day-undelivered.test.ts`. **201.4** (a gained-candle resend carries other changes): by design, a doc line in `docs/agentic_dev/strategies/ib/telegram.md`. **201.5** (a replacement overtakes): the send turns, `apps/server/test/send-turns.test.ts`, `apps/server/test/ib-send-order.test.ts`. **201.6** (the unbounded wait after a candle run): `apps/server/test/ib-after-candles-pass.test.ts`. **201.16** (reads without the run lock): by design, as `/status`.
  - Built by G1 earlier: 201.7 to 201.9. Open: 201.10 to 201.15 (the clocks, splits and candles: G11).
- **#165** (assumed fills: a past day's assumption can move, provisional-only days, "sent" means logged).
  - G6 built **165.4** ("sent" means logged: the delivery column, the page line and the retry, `apps/server/test/ib-day-undelivered.test.ts`, `apps/server/test/http-ib-runs-undelivered.test.ts`). 165.5 is #208's. Open: 165.1 to 165.3 (G7).
- **#168** (assumed fills: web and message wording).
  - G6 built **168.1** ("sent to Telegram" for a logged message: `delivered` in the route answers, `apps/server/test/http-ib-delivered.test.ts`, and the web's "logged but not delivered" texts, `apps/web/src/components/ib/IbOrdersPanelDelivery.test.tsx`, `apps/web/src/components/ib/IbPendingPanelLogged.test.tsx`) and **168.3** ("Settle them" when only a close is missing: `ib.blocked.unsettledClose`, `apps/web/src/components/ib/IbOrdersPanelBlocked.test.tsx`, `apps/server/test/ib-day-waiting-close.test.ts`). Open: 168.2 and 168.4 to 168.10 (G12).
- **#167** (waiting runs, paused runs and the 07:00 pass).
  - **167.1** and **167.3** were fixed by G4: `apps/server/test/ib-day-first-block.test.ts` ("unsettled and no-funds get the skip and one message, no hold"; "a run skipped unsettled and settled at 10:00 without a send is sent by the 10:30 pass"). G6 built **167.2** (the waiting text for a close that is not stored yet: `waitingClose`, `ib-skipped-unsettled-close`, `apps/server/test/ib-day-waiting-close.test.ts`, `apps/server/test/ib-cycles-waiting-close.test.ts`, `packages/telegram/test/ib-skipped-close.test.ts`). Open: 167.4 to 167.7 (G7).
- **#161** (small leftovers from the reviews of #151). **161.21** (the 07:00 pass decides a skipped day under one lock and writes it under another) was fixed by G4: `apps/server/test/ib-day-skip-race.test.ts` ("a press queued behind the plan settles first: the skip replans and sends the next cycle's orders"). Open: the rest (G2, G3, G12, G14).
- **#200** (messages and figures that can mislead).
  - G6 built **200.4** (`/orders` says what the take-profit is: `apps/server/test/wire-ib-status-orders.test.ts`, `packages/telegram/test/ib-orders-block-early.test.ts`) and **200.12** (the waiting message's notice label `ib-waiting`; the feed stores no kind, so only the label changed). Open: 200.1 to 200.3, 200.5 to 200.7, 200.9, 200.10 and 200.14 to 200.17 (G7 and G12).
- **#171** (small leftovers from the reviews of #162). G6 built **171.11** ("These orders build on this", `ib-assumed-days-how` and `-nobutton`: `packages/telegram/test/ib-assumed-days.test.ts`, `apps/server/test/ib-day-assumed-fills.test.ts`). Open: 171.1 to 171.9 and 171.12 (G14); 171.9 ("check that every orders send goes through `sendIbOrders`") is met in the code by G6's senders but its checkbox stays with the issue's other items.
- **#238** (G4 leftovers). G6 ticks **"Message order"** (the send turns) and **"Owner answers on a skipped morning wait up to 30 minutes"** (`apps/server/test/http-ib-owner-answers-send.test.ts`, `apps/server/test/wire-ib-actions-split-send.test.ts`). The rest stays: a day never served, early-close days after the close, the sent row and the hold removal in one transaction, the Settings `run` state, the gone sentence, quiet record merge notices, the `waiting` count, `noticeOnce` pruning, the `planRun`/`skippedDay` near-copies (G14) and the Korean particles (#224).
- **#224** (the Korean texts): the new and changed keys go to the owner's review: `ib-skipped-unsettled-close`, `ib-skipped-split-expected`, `ib-skipped-split-merge`, `ib-skipped-split-books`, `ib-assumed-days-how`, `ib-assumed-days-how-nobutton`, `ib.ordersUndelivered`, `ib.assumed.resultLogged`, `ib.fetchRef.storedLogged`, `ib.settingsSavedLogged`, `ib.resendLogged`, `ib.blocked.unsettledClose`, `ib.expected.text`.
