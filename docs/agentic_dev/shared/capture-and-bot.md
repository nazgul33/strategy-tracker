# Shared: Telegram bot and screenshot capture
Scope: the bot (allowed chats, commands, the parked-photo queue in `capture_choices`), the routing of a screenshot to a run or a strategy, the vision read and its failures, stored screenshots and the start-up sweeps.
Read with: [capture-upload.md](capture-upload.md) (the web upload route and popup), [notices.md](notices.md), [vision-review.md](vision-review.md), [runs-and-locks.md](runs-and-locks.md), [web-shell.md](web-shell.md).
Main code: `packages/telegram/src/bot.ts`, `apps/server/src/wire/capture.ts`, `apps/server/src/wire/capture-queue.ts`, `apps/server/src/wire/capture-queue-parts.ts`, `apps/server/src/wire/capture-route.ts`, `apps/server/src/wire/capture-inflight.ts`, `apps/server/src/db/repos-capture-choice.ts`, `apps/server/src/wire/boot-sweeps.ts`

What each strategy does with the fills it is handed is in `docs/agentic_dev/strategies/mr/capture.md`, `docs/agentic_dev/strategies/vr/capture.md` and `docs/agentic_dev/strategies/ib/capture.md`.

## The bot is optional and answers allowed private chats only
With `TELEGRAM_BOT_TOKEN` unset the bot never starts, the allowed chat list is empty and every send only logs; every notice is then recorded with chat `web` ([notices.md](notices.md)). With the token set, `TELEGRAM_ALLOWED_CHAT_IDS`, `VISION_BASE_URL` and `VISION_MODEL` are required too (`parseEnv` names every missing variable at once). `main.ts` starts long polling (no inbound endpoint); a handler error is logged by `bot.catch` and polling goes on. Only allowlisted chat ids get any response. The bot is for the owner's private chat: group chats are not supported, and blocking (below) is per chat, not per member.

Every send made through `makeSend` has a time limit: `sendMessage` gets `AbortSignal.timeout(SEND_TIMEOUT_MS)` (15 seconds; `makeSend`'s third argument replaces it in tests) as its fourth argument, so a send that never answers rejects instead of hanging its caller. `MessageApi.sendMessage` types the signal as `unknown`: grammY types it as its abort-controller shim's `AbortSignal` (the global one is not assignable to it) and accepts at run time any object with `addEventListener`. The reply markup stays the third argument.
- Code: `packages/telegram/src/bot.ts` (`createBot`), `apps/server/src/wire/deps.ts` (`parseEnv`), `apps/server/src/wire/send.ts` (`makeSend`, `SEND_TIMEOUT_MS`, `MessageApi`), `apps/server/src/main.ts` (`main`)
- Tests: `packages/telegram/test/bot.test.ts`, `apps/server/test/send.test.ts`

## Commands
`/start` and `/help` answer catalog texts. `/status` lists every active run: mean-reversion runs with their cash and buckets, then the VR and IB blocks (VR also lists its paused runs, and which VR runs `/orders` lists and when it adds a buy line: [the VR topic](../strategies/vr/telegram.md#status-and-orders)). `/orders` lists today's mean-reversion orders under one `Run #{id} {ticker}` header per run (ascending run id; a run missing from the list gets `orders-run-missing`), then the VR open rungs and the IB orders; with nothing to list it answers `no-runs` or `no-orders`. Blocks are packed into messages of at most 4000 characters, split only between blocks. The VR and IB blocks: `docs/agentic_dev/strategies/vr/telegram.md`, `docs/agentic_dev/strategies/ib/telegram.md`.
- Code: `apps/server/src/wire/capture-status.ts` (`onStatus`, `onOrders`), `apps/server/src/wire/send-blocks.ts` (`packBlocks`, `sendBlocks`)
- Tests: `apps/server/test/wire.test.ts`, `apps/server/test/wire-capture-status.test.ts`

## A chat with a parked photo answers nothing else
While a chat has a parked photo (asked or queued, unexpired), every other update there is answered "Choose a strategy for the screenshot first." (`capture-choice-first`) with the open question's buttons, and has no other effect: every command, plain text, stickers, files (an image sent as a file included) and every button press other than the question's own `cs:` buttons and the split calendar question's `sc:` buttons (mean reversion's Yes / No and the IB buttons included). Photos are not blocked: they queue. `blocked(chatId)` sweeps expired rows, moves the queue on and answers true when a photo is parked (when that very call sent the question, the question is the reply); a failure inside it answers false, so the update goes on. Messages the bot sends on its own are never held.
- Code: `packages/telegram/src/bot.ts` (`createBot`), `apps/server/src/wire/capture-queue.ts` (`blocked`)
- Tests: `packages/telegram/test/bot-blocking.test.ts`, `apps/server/test/wire-capture-blocking.test.ts`

## `capture_choices`: one row per parked photo
A shared table: `chat_id`, `image_base64` (the photo; it stays through a claim and is emptied by `finish` once the take-in has run, or at once by an answer of `cancel`), `image_mime`, `message_id` (the photo's Telegram message; the question replies to it), `pinned_run_id` (null for a photo that needs the question), `read_on` (the day the photo arrived: dates missing from the screenshot are filled with it, not with the day of the answer), `created_at`, `asked_at` (the question was sent), `answer` (`mr`, `vr`, `ib`, `cancel`, or `pinned` for a photo whose caption named a run; null while open) and `answered_at`. A row is asked (question open), queued (waiting its turn) or pinned and queued. A row that is answered but still holds its image is claimed but unfinished: its take-in is running, or the server stopped in it. `front(chatId, cutoff)` is the chat's oldest unanswered row created in the last 24 hours, read without its image.
- Code: `apps/server/src/db/schema.ts` (`captureChoices`), `apps/server/src/db/repos-capture-choice.ts` (`getCaptureChoiceRepos`, `finish`), `apps/server/src/domain/capture-choice.ts` (`CaptureChoiceRepo`)

## An un-pinned photo is parked unread and asked about
A photo whose caption names no run is parked unread. One question is open at a time per chat: "Which strategy is this screenshot for?" (`capture-choice-question`), a reply to its photo, with four buttons in two rows: Mean reversion, VR, IB; then Cancel (callback data `cs:<id>:m`, `:v`, `:i`, `:x`). A photo parked while an older row is ahead of it gets one line, `capture-queued`. After every photo and every press the queue moves on (`advance`, one at a time per chat): pinned rows at the front are taken in, then the oldest un-pinned row is asked unless it was asked already. A question that cannot be sent stays un-asked, and the next blocking reply carries its buttons. A photo that cannot be parked is answered `capture-choice-park-failed` ("Could not save this screenshot. Send it from the web app instead."); one that cannot be downloaded from Telegram `photo-download-failed`, and nothing is parked. Telegram photos are stored as JPEG (its file has no `mime_type`).
- Code: `apps/server/src/wire/capture-queue.ts` (`makeQueueHandlers`, `onPhoto`, `advance`), `packages/telegram/src/bot.ts` (`buildChoiceKeyboard`)
- Tests: `apps/server/test/wire-capture-queue.test.ts`, `apps/server/test/wire-capture-queue-order.test.ts`, `packages/telegram/test/bot-choice-buttons.test.ts`
- Spec: `docs/superpowers/specs/2026-11-29-strategy-menus-design.md` (Part 3)

## A press on the question
The bot takes the question's buttons off the message (`editMessageReplyMarkup` in its callback handler) the moment one is pressed, before `onChoice` handles the press, whatever it turns out to mean (taken in, cancelled, expired, already answered). Only `cs:` buttons and the split calendar question's `sc:` buttons (handled by `onSplitCalendarAnswer` before the parked-screenshot check: [the owner's answer](split-calendar-refusal.md#the-owners-answer)) are taken off; the buttons under an IB orders message and mean reversion's Yes / No stay. `onChoice`: data that is not `cs:<positive id>:<letter>`, or a letter other than `m`, `v`, `i`, `x` and `b`, gets no reply; otherwise it deletes the expired rows, reads the row and claims it (`answer`, a guarded `UPDATE`: true only for the press that moves the row from open). Replies: no row, or the legacy letter `b`, is `capture-choice-expired`; a row already answered `capture-choice-answered`; Cancel `capture-choice-cancelled` ("Screenshot discarded."); a strategy routes the screenshot with that strategy (`mr`, `vr` or `ib` stored as the answer; the claim keeps the image, and `carryOut` empties it with `finish` in a `finally`, whether the take-in worked, failed and was reported, or threw). A failed read is `capture-choice-read-failed`, always carrying the question's buttons again, built from the pressed id (as a reply to the photo when the chat's front row is that row, a plain reply otherwise or when the queue cannot be read). Every press then moves the queue on. The pressing chat is not compared with the row's chat: Telegram delivers a press only from the chat that holds the message.
- Code: `packages/telegram/src/bot.ts` (`createBot`), `apps/server/src/wire/capture-queue.ts` (`onChoice`, `carryOut`), `apps/server/src/wire/capture-queue-parts.ts` (`CHOICES`), `apps/server/src/db/repos-capture-choice.ts` (`answer`)
- Tests: `apps/server/test/wire-capture-choice.test.ts`, `apps/server/test/wire-capture-queue-answering.test.ts`, `packages/telegram/test/bot-split-calendar.test.ts`

## Pinned photos
A caption whose first token is a run id, `7`, `#7` or `/capture 7`, pins the photo; anything else (such as "NVDA 12/25") is un-pinned. With nothing parked in the chat (a failed read of the queue counts as nothing parked) it is taken in at once; otherwise it is parked with its run id and, when it reaches the front, answered `pinned` and taken in without a question.
- Code: `apps/server/src/wire/capture-queue-parts.ts` (`pinnedRunOf`), `apps/server/src/wire/capture-queue.ts` (`takeInPinned`)
- Tests: `apps/server/test/wire-capture-queue-pinned.test.ts`

## Expiry: 24 hours, reported without a timer
A parked row is deleted 24 hours after it arrived (`CHOICE_TTL_MS`). `deleteOlderThan` locks the old rows, deletes them and counts, per chat, the ones never answered; it runs on every photo, blocking check and press (`apps/server/src/wire/capture-queue.ts`) and at server start (`apps/server/src/wire/boot-sweeps.ts`). Each chat with unanswered expired rows gets one line, `capture-expired` ("Screenshots that expired before a strategy was chosen: {n} ... Send them again."), worded by `apps/server/src/wire/capture-expiry.ts`; the start-up sweep's line is sent once the bot exists. There is no scheduled job: the line comes at server start or the next time the owner writes.
- Code: `apps/server/src/db/repos-capture-choice.ts` (`deleteOlderThan`), `apps/server/src/wire/capture-expiry.ts` (`makeExpiryReporter`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/wire-capture-expiry.test.ts`, `apps/server/test/main-boot-order.test.ts`

## A parked photo holds the VR runs it may belong to
`listOpen(cutoff)` lists every unexpired row in any chat that is unanswered or claimed but unfinished, each with its `pinnedRunId` and `claimed` (answered, take-in under way). A row that names no run holds the next cycle step of every active VR run (the strategy is not known yet), and never an IB run; a row pinned to a run holds that run alone, with its own wording; a row pinned to another run holds nothing ([Waiting fills hold the next cycle step](../strategies/vr/capture.md#waiting-fills-hold-the-next-cycle-step)).
- Code: `apps/server/src/pipeline/vr-day-wait.ts` (`holdCauses`), `apps/server/src/db/repos-capture-choice.ts` (`listOpen`)
- Tests: `apps/server/test/vr-day-hold.test.ts`, `apps/server/test/vr-fakes.test.ts`, `apps/server/test/db-vr-pending.test.ts`

## The morning VR step waits for reads in flight
`captureInflight` (`makeCaptureInflight`) counts the screenshots being read and taken in, whatever their strategy: `begin()` returns the function that ends one, `count()` reads the number, `waitIdle(maxMs, sleep)` polls every 1000 ms and answers true when none is left, false once `maxMs` has passed (the last sleep is cut to the cap). `main` builds one and gives it to the routing core and to the morning job (`DayDeps.captureInflight`). The wait itself is [the VR step's](../strategies/vr/capture.md#the-morning-step-waits-for-reads-in-flight).
- Code: `apps/server/src/wire/capture-inflight.ts` (`makeCaptureInflight`, `CaptureInflight`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/capture-inflight.test.ts`

## The reminder about a parked question
`remindParked()` (`makeQueueHandlers`, wired as `DayDeps.remindParked`) goes through each allowed chat and does what the blocking check does: an open question never asked is sent now (and marked asked), an asked one is repeated as `capture-choice-first` with its buttons; a chat with no open question gets nothing; a failure is logged. The morning VR step calls it once per pipeline run when some run is held by a question ([the hold](../strategies/vr/capture.md#waiting-fills-hold-the-next-cycle-step)). It reuses the queue's `blocked` path, so it also sweeps expired rows and may take in a pinned front row.
- Code: `apps/server/src/wire/capture-queue.ts` (`remindParked`, `blocked`)
- Tests: `apps/server/test/wire-capture-queue.test.ts`

## Take-in failures are reported, never thrown
A take-in that throws is answered `capture-choice-failed` ("Could not take in this screenshot for {strategy}. Send the screenshot again."); one that worked but whose reply could not be sent is answered `capture-choice-reply-failed` ("... Check the pending fills in the web app."), since sending it again would only be a duplicate. A reply that cannot be sent is logged; logs carry a short cut of the error, never the image.
- Code: `apps/server/src/wire/capture-queue.ts` (`carryOut`, `safeSend`)
- Tests: `apps/server/test/wire-capture-queue-failures.test.ts`

## An image sent as a file
A document whose `mime_type` starts with `image/` is answered "Send the screenshot as a photo, not as a file." (`photo-as-file`) and nothing is read or parked. While a photo is parked the blocking reply comes instead, and other files get no reply (the `message:document` handler).
- Code: `packages/telegram/src/bot.ts` (`createBot`)
- Tests: `packages/telegram/test/bot-document.test.ts`

## One routing core for Telegram and the web
Every screenshot names one run or one strategy (`mr`, `vr` or `ib`), on the web and on Telegram; `makeCaptureRouting` is the one routing core of both (the bot passes the strategy the owner chose or the pinned run). A pinned id is looked up whatever the run's status: mean reversion first, then VR, then IB (`pinnedCandidate`). An id that is no run emits `unknown-run` and nothing is read. An id that is a closed mean-reversion or VR run emits `run-closed` (`ticker` and `runId`) before the vision key, the vision call and any store: no capture, no pending row ([a closed run is a record](../strategies/mr/edits.md#a-closed-run-is-a-record); for VR, ruling 3 of the VR audit fixes: the web upload answers 200 with that event and Telegram says `capture-run-closed`); a VR run closed during the read emits it from the take-in ([the intake](../strategies/vr/capture.md#the-intake)); an IB pin is unchanged. While a screenshot is routed (the vision read and the take-in, any strategy, web or Telegram) it counts in `captureInflight` (`begin` at the start, the returned end in a `finally`), which the morning VR step waits on ([the wait](#the-morning-vr-step-waits-for-reads-in-flight)). The events come in the order they happen: `unknown-run`, `run-closed`, `bad-extract`, `pin-nomatch`, `pin-skipped`, `no-run`, `ambiguous`, and the take-in of a run, `outcome` (mean reversion), `vr-outcome` or `ib-outcome`. Telegram words each event (`unknown-run`, `capture-run-closed`, `capture-pin-nomatch`, `capture-pin-skipped`, `capture-no-run` and `capture-ambiguous` naming the strategy); the web lists them per file (`run-closed` is an error line, `upload.runClosed`).
- Code: `apps/server/src/wire/capture-route.ts` (`makeCaptureRouting`, `pinnedCandidate`, `CaptureEvent`), `apps/server/src/wire/capture-inflight.ts` (`makeCaptureInflight`), `apps/server/src/wire/capture.ts` (`reply`), `apps/web/src/uploadlines.ts` (`captureEventLines`)
- Tests: `apps/server/test/capture-route.test.ts`, `apps/server/test/wire-capture-routing.test.ts`, `apps/server/test/capture-route-closed.test.ts`, `apps/server/test/capture-inflight.test.ts`, `apps/web/src/uploadlinesClosed.test.ts`

## Pinned: the run's own ticker only
A pinned screenshot books only the fills of the run's own ticker. With none, `pin-nomatch` (the run unchanged); fills of other tickers are ignored and named once by `pin-skipped` before the take-in.
- Code: `apps/server/src/wire/capture-route.ts` (`makeCaptureRouting`)

## Scoped by strategy: each ticker to one active run
A screenshot scoped to a strategy groups its fills by ticker and matches each group against that strategy's active runs only (`activeCandidates`). A group with no such run emits `no-run`, with several `ambiguous`, and the other groups go on. So a ticker shared by an MR, a VR and an IB run is never "several active runs" across strategies; a screenshot holding fills for several strategies is handed in once per strategy. A read with no fill at all is `bad-extract` `empty`.
- Code: `apps/server/src/wire/capture-route.ts` (`activeCandidates`)
- Tests: `apps/server/test/capture-route-strategy.test.ts`

## The vision read and its time limit
The read sends the screenshot to an OpenAI-compatible chat-completions endpoint at the vision URL and model, with the API key (where each comes from, and that a URL or model change applies after a restart while the key applies at the next capture: [when a saved value takes effect](settings.md#when-a-saved-value-takes-effect)). Every read, web or Telegram, stops after one time limit: the settings key `visionTimeoutSec`, whole seconds from 5 to 240, default 60 (a stored value outside the range or not a number counts as the default), set on the web Settings page ([its check](settings.md#put-apisettings)) and read on every capture, so a change applies without a restart. A read that runs out of time takes nothing in (detail `vision timed out`). The HTTP server's `idleTimeout` is 255 seconds, Bun's maximum, so a web upload's answer always arrives whatever the limit is.
- Code: `apps/server/src/wire/deps.ts` (`resolveVisionTimeoutMs`, `parseVisionTimeoutSec`), `apps/server/src/wire/capture-route.ts` (`extractWithin`, `VISION_TIMEOUT_DETAIL`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/vision-timeout.test.ts`, `apps/server/test/wire-capture-queue-timeout.test.ts`

## A failed read: five messages, on Telegram and the web
`extractFills` sorts a failed read into `http` (refused, unreachable, dropped, or a 200 that states an error: `http 200: ...`), `incompatible` (no OpenAI-style reply and no stated error: `response body not json` or `no content`), `unparseable` (an OpenAI-style reply whose text is unusable or missing) and `empty` (no valid fill). The words: "The vision service did not accept the request." (`capture-bad-extract-http`), "The vision service answered, but not as an OpenAI-compatible API." (`capture-bad-extract-incompatible`), "The vision model answered, but not in a form the tracker understands — {detail}. ..." (`capture-bad-extract-unparseable`), "No fills were found in this image. ..." (`capture-bad-extract-empty`) and, for a read that timed out, the single line `capture-vision-timeout` ("Vision took too long to answer — nothing was taken in. Send the screenshot again."), not the setup advice. Every message but the empty one and the time-out line is followed by the "In use" line (model, URL and key source, each `Settings` or `env`, `not set` for a missing key); `http` and `incompatible` then add an advice line and end with "Original error: {detail}". The detail is one line, cut at 200 characters, never translated. Telegram records the reply as a system notice (`capture-bad-extract`, no run) and sends it to the asking chat only; the web words the same events in the upload popup (`upload.*` keys).
- Code: `packages/ingest/src/extract.ts` (`extractFills`, `normalizeErrorText`), `apps/server/src/wire/capture-bad-extract-message.ts` (`badExtractMessage`), `apps/server/src/wire/capture.ts` (`tellBadExtract`), `apps/web/src/uploadlines.ts` (`badExtractLines`)
- Tests: `apps/server/test/capture-bad-extract-message.test.ts`, `apps/web/src/uploadlines.events.test.ts`
- Spec: `docs/superpowers/specs/2026-11-24-capture-error-messages-design.md`

## The API key is masked
A key longer than 8 characters is never shown whole in an error detail. Wherever the detail holds 8 or more consecutive characters of the key, those of them in the key's middle (all but its first 4 and last 4 characters) become four dots, whatever their number, so a full key reads as its first 4 and last 4 characters around `....`. The mask runs before the 200-character cut; at the very end of the line the dots are trimmed with the sentence punctuation, and at the cut they are cut short. A key of 8 characters or fewer has no middle and is never masked.
- Code: `packages/ingest/src/mask-key.ts` (`maskKey`)

## Stored screenshots
`captures` has one row per screenshot taken in for a run (`run_id`, `chat_id`, `image_hash`, `status`; unique by run and hash). `capture_images` holds the bytes, one row per capture (`mime`, `bytes`, `byte_len`, `keep`, `created_at`): `storeCaptureImage` never rejects (it answers false over 8 MB or on a failed write, which is logged), stores a type outside the four allowed ones as `image/jpeg`, and keeps the first bytes of a capture (`insertIgnore`). The `keep` flag and what is shown of a kept screenshot: [vision-review.md](vision-review.md).
- Code: `apps/server/src/db/schema.ts` (`captures`, `captureImages`), `apps/server/src/domain/capture-image.ts` (`storeCaptureImage`), `apps/server/src/db/repos-vision.ts` (`insertIgnore`)
- Tests: `apps/server/test/capture-image.test.ts`

## The start-up sweeps
Before them `main` stores `vrShownFrom` once ([VR's watermark](../strategies/vr/confirm-all.md#screenshots-read-before-shown-records-were-kept)). Before the bot, the cron jobs and the HTTP server start, `runBootSweeps` runs six steps in order, each logging its own failure and never stopping the boot:
1. mean reversion's sim draft sweep (`sweepDrafts`; [what it deletes](../strategies/mr/sim.md#the-draft-sweep-at-start));
2. orphaned screenshots (`sweepOrphans`);
3. the rebuild of the review record of a kept mean-reversion screenshot whose decision crashed before its freeze (`refreezeKept`);
4. the parked photos older than 24 hours, whose per-chat counts `main.ts` reports once the bot exists;
5. every IB orders message row still `pending`, which the server that began it never finished, becomes `none` (`sweepPendingDelivery`; [the delivery of a row](../strategies/ib/day-log.md#row-kinds-and-sent_kinds));
6. every claimed but unfinished parked photo (`requeueUnfinished`: `answer IS NOT NULL AND image_base64 <> ''`, a server that stopped between the claim and the end of the take-in) is reset (`answer`, `answered_at` and `asked_at` back to null) and its per-chat count is returned. After `Bun.serve`, unawaited (errors logged), `main.ts` sends each such chat one `capture-requeued` line ("... is back in the queue ({n}). I'll read it again, asking for its strategy first if it named no run.") and moves its queue on (`reportRequeued`): a pinned photo is read again at once, any other is asked about again as a reply to it. A photo whose take-in had in fact finished is safe to ask again: a second take-in of the same image is a `duplicate`.

The VR idempotency keys older than 24 hours are swept after those six (`vrIdempotencyRepo.sweep`; [the keys](../strategies/vr/books.md#idempotency-keys-on-typed-fills-and-cash)).

`sweepOrphans`, in one transaction, keeps every kept image and every image with a waiting MR, VR or IB row; it deletes any other image together with its capture's MR and IB review records, then the MR records of a capture with no image and no waiting MR row and the IB records of one with no image and no waiting IB row.
- Code: `apps/server/src/wire/boot-sweeps.ts` (`runBootSweeps`), `apps/server/src/db/repos-vision.ts` (`sweepOrphans`), `apps/server/src/db/repos-ib.ts` (`sweepPendingDelivery`), `apps/server/src/db/repos-capture-choice.ts` (`requeueUnfinished`), `apps/server/src/wire/capture-queue.ts` (`reportRequeued`)
- Tests: `apps/server/test/boot-sweeps.test.ts`, `apps/server/test/main-boot-order.test.ts`, `apps/server/test/wire-capture-requeue.test.ts`

## Known limits
- The bot handles one update at a time, so a vision read blocks its other answers; the Telegram photo download has no time limit: `docs/superpowers/followups/2026-11-29-strategy-menus-followups.md`.
- A claimed-unfinished photo whose row passes the 24 h expiry before the next boot is deleted without a notice; an `answer()` that commits and then throws leaves a claimed row holding VR until boot or expiry; a press redelivered after a restart can race the boot re-ask (booking stays safe: a second take-in is a duplicate).
- The capture error words' open points: `docs/superpowers/followups/2026-11-24-capture-error-messages-followups.md`.
