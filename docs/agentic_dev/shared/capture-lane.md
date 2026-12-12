# Shared: The reader lane
Scope: where a parked photo's vision read runs (the per-chat reader lane), what the update handlers do and do not wait for, the typing signal and what the lane exposes to the code around it.
Read with: [capture-and-bot.md](capture-and-bot.md) (the queue, the question, the press, pinned photos, the start-up sweeps), [the morning wait](capture-and-bot.md#the-morning-vr-step-waits-for-reads-in-flight).
Main code: `apps/server/src/wire/capture-lane.ts`, `apps/server/src/wire/capture-queue-read.ts`, `apps/server/src/wire/capture-queue.ts`, `apps/server/src/wire/send.ts`

## Reads run on a per-chat lane, off the update loop
The bot handles updates one at a time (grammY polling), so a read awaited inside a handler would answer nothing else for up to the vision time limit. The handlers (`onPhoto`, `onChoice`, `blocked`, `advance`, `remindParked`, `reportRequeued`) therefore only claim a row and queue its read on the lane (`enqueue`), then return; the read, `carryOut`, runs on the lane. The lane is a FIFO promise chain per chat: reads of one chat run one at a time in the order they were claimed (the read is queued right after the claim), reads of different chats run in parallel. A job never throws out of the lane: its failure is logged (`[capture] a screenshot read failed in the lane:`) and the next job runs; `carryOut` reports its own failures to the chat ([take-in failures](capture-and-bot.md#take-in-failures-are-reported-never-thrown)). A new photo's strategy question is asked at once, even while another photo of the chat is being read.
- Code: `apps/server/src/wire/capture-lane.ts` (`makeLane`, `Lane`), `apps/server/src/wire/capture-queue-read.ts` (`makeReader`), `apps/server/src/wire/capture-queue.ts` (`makeQueueHandlers`, `advance`, `takeInPinned`)
- Tests: `apps/server/test/wire-capture-queue-lane.test.ts`, `apps/server/test/wire-capture-queue-pinned.test.ts`
- Spec: `docs/superpowers/decisions/2026-12-12-capture-bot-fixes.md` (rulings 1 and 2, R1)

## A row is claimed before its read is queued
A read is queued only for a row the caller claimed with `answer` (a press, or `pinned` for a photo whose caption named a run); the claim keeps the image until `finish`, so a server that stops while the read is queued or running leaves a claimed row that the next boot re-queues ([the start-up sweeps](capture-and-bot.md#the-start-up-sweeps)). Every photo is parked first, a pinned one too, and `advance` then claims it and queues its read when it reaches the front: a pinned photo with nothing ahead is read at once, and the "Queued" line (`capture-queued`) goes only to a photo that waits behind an older unanswered row (a pinned row `advance` just claimed is never "queued"). `advance` claims every pinned row at the front in one pass and queues each read, so three queued pinned photos are three queued reads and the handler returns before the first one finishes.
- Code: `apps/server/src/wire/capture-queue.ts` (`onPhoto`, `onChoice`, `advance`, `takeInPinned`)
- Tests: `apps/server/test/wire-capture-queue-lane.test.ts`, `apps/server/test/wire-capture-queue-pinned.test.ts`

## Typing while a read runs
When a job starts, the bot sends the `typing` chat action to the chat at once and again every 4 s (`TYPING_EVERY_MS`) until the read ends; the timer is cleared in a `finally`, so it stops after a read that threw. There is no catalog text. A failed signal is logged and never stops the read. `makeChatAction` (`apps/server/src/wire/send.ts`) sends it through `bot.api.sendChatAction` with the same 15 s abort signal as `makeSend`; `main` wires it as `chatAction`, and without a bot it does nothing.
- Code: `apps/server/src/wire/capture-queue-read.ts` (`TYPING_EVERY_MS`, `makeReader`), `apps/server/src/wire/send.ts` (`makeChatAction`, `ChatActionApi`), `apps/server/src/main.ts` (`main`)
- Tests: `apps/server/test/wire-capture-queue-lane.test.ts`, `apps/server/test/send.test.ts`

## What the lane exposes
`laneIds()` (on the queue handlers and on `makeCaptureHandlers`'s result) is the set of row ids the lane is running or has queued, in any chat; a row leaves it when its job ends. `settled()` resolves once every job queued so far has run. A row that is claimed but not in `laneIds()` has no read behind it in this process. A read counts in `captureInflight` from its claim: `makeReader`'s `read` begins the count before `lane.enqueue` and the lane job ends it in a `finally`, whether the take-in worked, failed or threw, so a claimed read that waits behind another of its chat is counted too (2 while one runs and a second waits), and [the morning wait](capture-and-bot.md#the-morning-vr-step-waits-for-reads-in-flight) and the VR step's skip of claimed rows (`holdCauses(..., 'skip')`) can rely on it. The queue's own route is built without `inflight` (`makeCaptureHandlers`), so a read counts once; the web upload's route keeps the counted one. `QueueDeps.lane` (also `CaptureDeps.lane`) injects a lane; tests inject `makeInlineLane()`, whose `enqueue` waits for the job, so a handler there returns after the read.
- Code: `apps/server/src/wire/capture-lane.ts` (`makeInlineLane`, `Lane`), `apps/server/src/wire/capture-queue-read.ts` (`makeReader`), `apps/server/src/wire/capture-queue.ts` (`QueueDeps`, `makeQueueHandlers`), `apps/server/src/wire/capture.ts` (`makeCaptureHandlers`)
- Tests: `apps/server/test/wire-capture-queue-lane.test.ts`

## Known limits
See also `docs/superpowers/followups/2026-11-29-strategy-menus-followups.md`.
- A second photo of a chat waits for the first one's read (reads of one chat are one at a time); a stop mid-read leaves the claimed row for the boot, which asks or reads again, and a second take-in of the same image is a `duplicate`.
- A queued read holds its photo's bytes in memory until it runs.
