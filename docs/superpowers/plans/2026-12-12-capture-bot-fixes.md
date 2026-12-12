# Capture and Telegram robustness (group 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix issues #146, #114, #127 and #100: a bot that stays responsive while screenshots are read, bounded downloads and bodies, strategy-question failures that are worded right and retried, and re-captured orders whose filled quantity grew.

**Architecture:** Nine tasks in five lanes. Each task gets its own worktree, branching from `fix/capture-bot`. The only migration (0050) is in M1.

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB, grammY, React.

**Spec:** `docs/superpowers/decisions/2026-12-12-capture-bot-fixes.md` (owner rulings 1–14, R1–R4).

## Global Constraints

- English only in code, comments and docs. Korean goes only in the ko catalogs, and every new user-facing string needs both en and ko. No Hanzi or Cyrillic.
- Money is bigint myriadths or integer cents, never floats. No source file over about 300 lines.
- A behavior change updates its `docs/agentic_dev/...` topic file in the same commit, and a `Code:` symbol moves with its code. `bun test` (including `scripts/agentic-docs.test.ts`) must pass on every commit.
- `fetch` is always injectable in tests. Telegram sends go through the existing `send` with its timeout.
- Commit style: `feat|fix|docs|test|refactor: ...`.
- VR and IB behavior is unchanged except where a task says otherwise.

## Review Focus

1. **A stop mid-read.** A photo (pinned or not) being read when the server stops is asked about or read again at the next boot, never lost (Q1 test).
2. **Concurrency.** While a read runs in one chat, a button press and `/status` in the same chat are answered before the read ends. Two photos in one chat are read in order (Q1 tests).
3. **MR, a grown order** (4 then 10 shares of one stop order). The result is one correction on the booked fill, not a second fill and not a sale from another bucket (M2 tests).
4. **MR, an older view** (10 then 4). The 4 is dropped (M2 test).
5. **VR, a single Confirm of an updating row** leaves one fill with the new values (V1 test).

## Lanes and waves

| Wave | Tasks (parallel) |
| --- | --- |
| 1 | Q1 reader lane · P1 photo download · P2 body caps · M1 MR identity storage · I1 IB hint · V1 VR single-confirm replace |
| 2 | Q2 strategy-question failures and shutdown (after Q1) · M2 MR identity matching and corrections (after M1) |
| 3 | Z1 docs, followups, smoke, then the whole-branch review |

---

### Task Q1: Reads off the update loop (rulings 1, 2, 4; R1, R2)

Closes 146.a, 146.b, NEW-1, NEW-4, 114.b and 114.c.

**Files:** `apps/server/src/wire/capture-queue.ts` and `apps/server/src/wire/capture-queue-parts.ts` (split further to stay under about 300 lines), `apps/server/src/main.ts` (wire `chatAction` from `bot.api`), `apps/server/src/wire/send.ts` (a `chatAction` sender with the 15 s signal). Tests: a new `apps/server/test/wire-capture-queue-lane.test.ts`, plus updates to `apps/server/test/wire-capture-queue-pinned.test.ts`. Docs: `docs/agentic_dev/shared/capture-and-bot.md` ("A press on the question", "Pinned photos", "Known limits"), and items 7 and 8 marked done in `docs/superpowers/followups/2026-11-29-strategy-menus-followups.md`.

**Design:**
- A per-chat FIFO promise chain (`lane`) runs `carryOut`. Handlers (`onPhoto`, `onChoice`, `blocked`, `advance`, `remindParked`, `reportRequeued`) only claim a row and queue its read, so they return without waiting for vision.
- The lane catches and logs its own errors.
- Inject `QueueDeps.lane?`. The default is the real lane; tests use an inline lane that awaits, and a `settled()` hook lets tests wait for the lane to drain.
- A pinned photo is always parked first, then advanced. The "Queued" line still goes only to a photo that waits behind an older row.
- While a read runs, `chatAction(chatId, 'typing')` is sent at once and then every 4 s, and the timer is cleared in a `finally`.

**Tests:**
- `a press and /status are answered while a read is in flight`: the vision fake never resolves until it is released.
- `two pinned photos are read in order, one at a time`.
- `onChoice returns before any of three queued pinned reads finishes`.
- `a pinned photo is parked before it is read and is re-queued at boot when the server stopped mid-read`.
- `typing is sent during a read and stops after it`.
- `inflight count is 1 during a lane read`.

Commit: `fix: screenshot reads run off the Telegram update loop`.

### Task P1: Photo download limit and size cap (ruling 3)

Closes 146.c and NEW-5.

**Files:** `packages/telegram/src/bot.ts` (the `message:photo` handler; `BotDeps.fetchImpl?`; `PHOTO_DOWNLOAD_TIMEOUT_MS = 30_000`; `MAX_PHOTO_BYTES` equal to the web upload's 8 MB, imported or mirrored with a comment), `packages/telegram/test/bot-photo-failed.test.ts`, and the "parked unread" and Known limits sections of `docs/agentic_dev/shared/capture-and-bot.md`.

**Design:** one `AbortSignal.timeout` shared by `getFile(file_id, signal)` and the fetch, cast the way `apps/server/src/wire/send.ts` does. Refuse when `photo.file_size` or `content-length` is over the cap, or when the body grows past it. Every failure gets `photo-download-failed`.

**Tests:**
- `a download that never resolves times out with photo-download-failed and no onPhoto`, with a short limit injected.
- `a photo over 8 MB by file_size is refused without downloading`.
- `a body over the cap is refused`.

Commit: `fix: the Telegram photo download has a time limit and a size cap`.

### Task P2: Vision body caps (ruling 5)

Closes 114.d and 114.g.

**Files:** a new `packages/ingest/src/read-capped.ts` with `readCapped(res, maxBytes): Promise<{ text: string; over: boolean }>`, `packages/ingest/src/extract.ts` (use it on both paths), a new `packages/ingest/test/extract-body-cap.test.ts`, and the "A failed read" section of `docs/agentic_dev/shared/capture-and-bot.md`.

**Design:**
- Refuse up front when `content-length` is over the cap; otherwise read through `res.body.getReader()` and `cancel()` once over.
- When `res.body` is missing (test fakes with `json()` / `text()`), fall back to those methods.
- 200 path: 1 MB. Over the cap gives `{ reason: 'incompatible', detail: 'response body too large' }`; otherwise `JSON.parse`, keeping the `response body not json` distinction.
- Error path: keep the first 64 KB.

**Tests:**
- `an endless 200 stream gives incompatible / response body too large and is cancelled`.
- `a 1 MB error body still gives a detail of at most 200 chars`.
- `an oversized content-length reads nothing`.
- `a fake without body still works`.

Commit: `fix: vision response bodies are read with a size cap`.

### Task M1: MR identity storage (rulings 11, 12; R4)

Prepares #100 for MR and closes its N3 (buys stored no order evidence).

**Files:** `apps/server/src/db/schema.ts` (`mrPendingFills.detected_order_time` char(8); `mrFills.order_time` char(8); `mrFillCorrections.proposed_shares` int nullable; a `capture_choices` index on `(chat_id, created_at)`), the generated `apps/server/db/migrations/0050_*.sql` and its snapshot, `apps/server/src/domain/booking.ts` (`ingestCapture` writes the detected order time; `fillEvidence` adds the order time), `apps/server/src/domain/confirm-pending.ts` (evidence for buys too), `apps/server/src/domain/order-type.ts` (`OrderEvidence.orderTime`), `apps/server/src/domain/repo-types.ts`, `apps/server/src/db/repos.ts`, the fakes.

**Tests:**
- DB: the columns round-trip.
- `a confirmed buy stores its order evidence and order time`.
- `ingestCapture stores the detected order time`.
- A migration pin, only if a statement is hand-edited.

**Docs:** `docs/agentic_dev/strategies/mr/booking-orders.md` (what a booked fill remembers), the extractor section of `docs/agentic_dev/strategies/mr/capture.md` (MR now stores `orderTime`), `docs/agentic_dev/shared/migrations.md`.

**Produces:**
- `MrFillRow.orderTime: string | null`.
- `MrPendingRow.detectedOrderTime: string | null`.
- Buys get `orderType`, `orderedShares`, `orderPrice` and `orderTime` when booked from a screenshot.
- `MrFillCorrection.proposedShares: number | null`.

Commit: `feat: MR stores the order identity of screenshot fills (migration 0050)`.

### Task M2: MR identity matching and grown-order corrections (rulings 10–12, R3)

Closes #100 for MR and its N1 (an older view re-booked) and N2 (a grown sell booked into another bucket). Starts after M1 is merged.

**Files:** `apps/server/src/domain/capture-dedup.ts` (`matchCapturedFills`, an identity pre-pass), `apps/server/src/domain/capture-corrections.ts`, `apps/server/src/domain/corrections.ts`, `apps/server/src/domain/correction-types.ts` (the stale check covers shares; `applyCorrection` uses `proposedShares ?? fill.shares` through `rebookFillUnlocked`), `apps/server/src/wire/capture.ts` (a new `capture-conflict-grew` line), the `packages/telegram` en/ko catalog, `apps/web/src/components/forms/CorrectionList.tsx` (shows the change in shares), the web en/ko catalogs. Tests: `apps/server/test/capture-dedup*.test.ts`, the corrections tests, `apps/web/src/components/forms/CorrectionList.test.tsx`.

**Design:**
- The identity is (side, date read, raw order type, ordered shares, order price including 0, order time). It applies only when every part was read or stored.
- Same identity, same shares and same price: a duplicate, as today.
- Fewer shares than the largest entry of that identity: dropped as an older view.
- More shares, or another price, against a booked fill: a correction with the proposed shares, price and fee. No row is written.
- More shares against a waiting row: a conflict line citing the row. No row is written.
- An identified fill never matches an identified entry of another identity.
- Unidentified fills keep today's rules.

**Tests:**
- `a buy of 4 then 10 gives a correction and no new row`.
- `10 then 4 is dropped`.
- `a stop with order price 0 is identified`.
- `two stops with different times are not merged`.
- `a grown read against a waiting row writes no row and sends the line`.
- `applying a sell correction from 4 to 10 empties the bucket and retires its legs`.
- `the stale check covers shares`.
- `an unidentified fill keeps today's rules`.

**Docs:** `docs/agentic_dev/strategies/mr/capture.md` (an identity section), `edits.md` ("cannot empty a bucket" is no longer true), `telegram.md`, `web-pending.md`.

Commit: `fix: MR matches a re-captured order by its identity; a grown order is a correction`.

### Task I1: IB grown-order hint (ruling 13)

Closes #100 for IB (hint only).

**Files:** the IB pending labels (grep `answerOrders`, `already-booked` and `looseMarks` in `apps/server/src/domain/ib/`), the label's wording in the IB web catalogs (en/ko) and possibly Telegram, and `docs/agentic_dev/strategies/ib/pending.md`.

**Design:** a kept row whose mark A cites a booked entry with the same order price and fewer shares gets a `grown` hint: "{booked} shares of this order are already booked; Confirm books {n} more. Edit the booked fill to {n} and reject this row instead."

**Tests:**
- `a re-read with more shares of a booked order gets the grown hint`.
- `equal shares do not`.

Commit: `fix: IB words a re-read of a partly booked order`.

### Task V1: VR single Confirm of an updating row replaces the fill (ruling 14)

Closes #100 for VR (N5).

**Files:** `apps/server/src/domain/vr/pending.ts` (`confirmVrPending`), `apps/server/src/domain/vr/pending-support.ts`, the repo method that books the row and deletes the updated fill in one transaction (reuse `confirmReplacing` with one row and one fill if it fits), `apps/web/src/components/vr/VrPendingRowTable.tsx` (or the row badge: "updates the booked fill of {n} shares"), the web en/ko catalogs, and `docs/agentic_dev/strategies/vr/capture.md` / `confirm-all.md`.

**Design:** the row's capture has a shown record with `updates: true`. Find its updating row by identity among that capture's rows, as R17 does in Confirm all. If the updated fill still exists, the confirm books the row and deletes that fill atomically. The list view exposes `updatesFill: { id, shares } | null`.

**Tests:**
- `a single confirm of an updating row leaves one fill with the new values`.
- `the web row says it updates the booked fill`.

Commit: `fix: VR single Confirm of an updating row replaces the fill it updates`.

### Task Q2: Strategy-question failures and shutdown (rulings 6–9; after Q1)

Closes 127.a, 127.b, 127.c, 127.d, the 127 N1 and N2, and NEW-2.

**Files:** `apps/server/src/wire/capture-queue*.ts`, `apps/server/src/wire/capture.ts` (`sendOutcome` catches each send, continues, counts failures and throws once at the end), `apps/server/src/db/repos-capture-choice.ts` (`answer(id, answer, cutoff)` claims only rows created at or after the cutoff; the sweep on a press is best-effort), `apps/server/src/domain/capture-choice.ts`, `apps/server/src/pipeline/day.ts` (an ask-only retry of unasked questions at the end of the morning pipeline), `apps/server/src/main.ts` (`shutdown` awaits `captureInflight.waitIdle(min(limit, 8 s))` before `closeDb`), `packages/telegram/src/i18n-capture.ts` (`capture-choice-reply-failed-none`), the fakes and tests, and `docs/agentic_dev/shared/capture-and-bot.md`.

**Design:**
- **Fallback reply:** `carryOut` tracks whether any outcome stored rows. With rows it keeps `capture-choice-reply-failed`; with none it uses `-none`.
- **Ask-only retry:** a new `askUnasked()` on the queue handlers asks every un-asked front row, and never takes a pinned row in.
- **Stranded claims:** the queue's `sweep()` re-queues claimed-but-unfinished rows when `captureInflight.count() === 0`, keyed by row id so a claim whose read is just starting is not taken (the lane marks the id it runs).
- **`blocked`:** returns true whenever a front row exists, even when its reply failed.

**Tests:**
- `a duplicate whose reply fails gets the none wording`.
- `the second of three MR fill messages fails: fills 1 and 3 still arrive, then the fallback`.
- `a failed question send is asked at the end of the morning run with no VR run`.
- `a failing sweep still takes a press in; a row older than 24 h left by the failed sweep is expired, not claimed`.
- `a stranded claim with no read in flight is re-queued`.
- `blocked holds the update when its reply fails`.
- `shutdown waits for a read in flight up to the cap`.

Commit: `fix: strategy-question failures are worded and retried; shutdown drains reads`.

### Task Z1: Docs, followups, smoke

**Files:** `docs/superpowers/followups/2026-12-12-capture-bot-fixes-followups.md` (what was built, deploy notes for 0050, deferred items, Korean texts for review), one design-record line each in the shared and MR design records, and `scripts/e2e*.ts` where a smoke story covers a pinned upload or an MR re-capture (extend it for the grown order if cheap).

Commit: `docs: capture and bot fixes design record and followups`.
