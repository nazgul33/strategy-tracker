# Capture and Telegram robustness (issue group 1): findings and decisions

Started 2026-12-12 from `main` at `0b106035`. Issues: #146, #114, #127, #100. Source: a read-only audit by three parallel agents against current code. Plan: `docs/superpowers/plans/2026-12-12-capture-bot-fixes.md`.

## Owner rulings (2026-12-12, all recommendations accepted)

1. **Reads off the update loop.** Vision reads run in a per-chat reader lane inside the capture queue (grammY polling stays; no `@grammyjs/runner`). The bot answers other messages and presses while a read runs. Pinned photos are always parked first, so a stop mid-read cannot lose them.
2. **A new photo's strategy question is asked at once**, even while another photo of the chat is being read.
3. **Photo download:** 30 s total time limit (fixed constant) and an 8 MB cap (`photo.file_size` or `content-length`); any failure is `photo-download-failed`. `BotDeps` gets an injectable `fetch`.
4. **Progress:** while a read runs, the bot sends the `typing` chat action every 4 s until it ends; no catalog text.
5. **Vision body caps:** 1 MB for a 200 reply, 64 KB for an error body; an oversized 200 is `incompatible` with detail `response body too large`.
6. **Shutdown** waits for reads in flight up to `min(vision limit, 8 s)` before closing the database.
7. **Fallback reply wording** says whether anything was taken in (`capture-choice-reply-failed` when rows were stored, a new `capture-choice-reply-failed-none` otherwise).
8. **An unasked strategy question** (its send failed) is retried at the end of every morning pipeline run, not only when a VR run is held; the retry only asks, it never takes a pinned row in.
9. **A claimed but unfinished row with no read in flight** (a `finish` that failed, an `answer` that committed then threw) is re-queued by the queue's sweep as soon as no read is in flight in this process.
10. **mPOP's filled quantity (체결수량) is cumulative per order**: built on VR's assumption (R19); to be verified with a real sample (#104).
11. **MR identifies screenshot fills by order identity**: side, date read, order type (raw text), ordered shares, order price **including 0**, order time. Migration 0050 stores the order time on pending rows and fills and stores the identity for buys too.
12. **MR, a grown order:** against a booked fill → a correction proposing the new shares, price and fee on that fill (Apply/Dismiss; `proposed_shares`); fewer shares than the entry → dropped as an older view; against a waiting row → a conflict line citing the row, no second row. Fills booked before the identity existed are left as they are.
13. **IB:** a hint only — a kept row whose mark A cites an entry with the same order price and fewer shares is worded as "N shares of this order are already booked; Confirm books M more; edit the booked fill to M and reject this row instead". No migration.
14. **VR:** a single Confirm of a row that updates a booked fill (a shown record with `updates: true` of the row's capture, found by identity) replaces that fill, as Confirm all does; the web says the row updates the fill.

## Controller rulings [REVIEW]

- **R1** Reads stay one at a time per chat (the lane is a FIFO per chat); different chats read in parallel. Cost: a second photo in the same chat waits for the first.
- **R2** Every capture path counts in `captureInflight` from claim to the end of the take-in (unchanged), so the morning wait and the hold see lane reads. Cost: none.
- **R3** The MR identity pre-pass compares identified fills with identified entries only (booked fills with stored identity, waiting rows with detected identity); everything else keeps today's exact/loose rules. An identified fill is never treated as a duplicate of an identified entry of another identity. Cost: a misread time gives a fresh row instead of a duplicate.
- **R4** The `capture_choices` index on `(chat_id, created_at)` from #148 goes into migration 0050 (one migration for the whole group).

## Register

| ID | Finding | Owner |
| --- | --- | --- |
| 146.a / 114.b | One read blocks every other update | Q1 |
| 146.b | Queued pinned photos read back to back in one update | Q1 |
| NEW-1 | A pinned photo taken in at once is lost on a stop mid-read | Q1 |
| NEW-4 | The morning reminder can run vision reads | Q1 |
| 114.c | No acknowledgement while a pinned photo is read | Q1 |
| 146.c / NEW-5 | Photo download: no limit, no size cap, no injectable fetch | P1 |
| 114.d / 114.g | Vision bodies read whole | P2 |
| NEW-2 | Shutdown does not wait for reads in flight | Q2 |
| 127.a | Fallback says "taken in" when nothing was | Q2 |
| 127.b | One failed MR fill message drops the rest | Q2 |
| 127.c | A failed question send sits unasked up to 24 h | Q2 |
| 127.d | A failing sweep blocks every press | Q2 (index in M1) |
| N1 (127) | A stranded claim holds every VR run up to 24 h | Q2 |
| N2 (127) | `blocked` lets the update through when its reply fails | Q2 |
| 100 MR, N1, N2, N3 | Grown re-capture books extra shares, an older view re-books, a grown sell hits another bucket, buys store no evidence | M1, M2 |
| 100 IB | Grown re-capture: single confirm books the full amount | I1 |
| 100 VR, N5 | Single Confirm of an updating row adds a second fill | V1 |
| 114.a, 114.e, 114.f, 127.e, 127.f, 127.g | Already fixed | X |
| NEW-3, N3 (127), 148 threading, N6 (market orders, #281) | Left as known limits or tracked elsewhere | D |

## Amendments during review

- **R2 counts from the claim.** A read counts in `captureInflight` from the moment its row is claimed, including a read still queued in the lane, so the morning wait and the hold see it (Q1 review).
- **M2 fee at record time.** A grown order's correction stores its proposed fee when it is recorded (the fee read, else the cost computed on the new shares), so the list shows what Apply books.
- **Several booked fills of one order are compared by their sum.** A read with at least that many shares is dropped; fewer is flagged as a conflict with no correction and no share proposal (`capture-conflict-several`).
- **Ruling 8 holds for every morning run.** The unasked-question retry runs in a `finally` of the morning pipeline: weekends, closed days, conflicts and failures included.
- **Ruling 8 amended (2026-12-13).** The morning may start the read of a pinned front row on the lane (not awaited) before it waits for reads and walks the VR runs; `askUnasked` itself still only asks.
- **Stranded claims are re-queued in the morning and on a press.** `requeueStranded()` runs before the pinned take-in, the wait for reads and the VR walk (amended 2026-12-13: it ran after the wait), and `onChoice` runs it before it claims; an open correction counts as stored for the fallback wording.
- **Shutdown reads its limit within 1 s.** The settings read is raced against 1 s and falls back to the 8 s cap.
- **VR taken rows are per capture.** The rows a single Confirm replaces are found per capture, so the list and the Confirm agree (V1 review).
