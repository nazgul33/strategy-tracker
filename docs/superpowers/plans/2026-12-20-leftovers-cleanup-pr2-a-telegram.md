# Leftovers cleanup, PR 2 lane A: Telegram and capture — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build W2 (#301.6), W9 (#291.1), W10 (#148.14) and X7 (#148.13): no "1 shares" on Telegram; the queued VR hold line ends like its siblings; every reply of a screenshot read is threaded to its photo; an album of image files gets one "send it as a photo" line.

**Architecture:** Local changes, no new state, no migration. W2 and W9 are catalog edits with their tests and docs. W10 adds the photo's message id to the read's arrival notes (`Arrived` in `apps/server/src/wire/capture-queue-read.ts`), builds one send extra from it with a helper the strategy question already needs (`replyTo` in `apps/server/src/wire/capture-queue-parts.ts`), and passes it to `reply` (`apps/server/src/wire/capture.ts`) and the two fallback lines; with no id every send is called exactly as today. X7 keeps a bounded in-memory set of answered `media_group_id`s in `createBot` (`packages/telegram/src/bot.ts`).

**Tech Stack:** Bun + TypeScript, grammY, bun:test with the in-memory capture fakes (`apps/server/test/wire-capture-question-fixture.ts`).

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (PR 2: W2, W9, W10, X7), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

**Branch and worktree:** `chore/leftovers-pr2-a`, in its own worktree from `chore/leftovers-pr2`; merged back by the controller.

## Global Constraints

- The index plan's Global Constraints hold (`docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2.md`).
- Commands run from the lane's worktree root.
- Files this lane owns: `packages/telegram/src/i18n-ib.ts`, `packages/telegram/src/i18n-ib-take-profit.ts`, `packages/telegram/src/i18n-mr.ts`, `packages/telegram/src/i18n-vr.ts`, `packages/telegram/src/bot.ts`, `apps/server/src/wire/capture.ts`, `apps/server/src/wire/capture-queue.ts`, `apps/server/src/wire/capture-queue-read.ts`, `apps/server/src/wire/capture-queue-parts.ts`, the tests named below, and these doc sections: `docs/agentic_dev/shared/capture-and-bot.md` (a new section, "An image sent as a file"), `docs/agentic_dev/strategies/ib/telegram-take-profit.md`, `docs/agentic_dev/strategies/ib/telegram.md`, `docs/agentic_dev/strategies/ib/telegram-buttons.md`, `docs/agentic_dev/strategies/mr/telegram.md`, `docs/agentic_dev/strategies/vr/telegram.md` (the quoted lines only).
- `README.md` is lane D's: this lane does not touch it, even where it quotes a line changed here (lane D's plan covers those quotes).
- W2 changes no Korean string. W9 changes one Korean string (`vr-cycle-held-queued`): report it for #295.
- `docs/agentic_dev/shared/capture-and-bot.md` is at 24,026 of 25,600 bytes; this lane adds about 900 bytes. If it ever passes 25,400, stop and report (call L-b).

## Review Focus

1. A screenshot read whose row has no message id sends every reply, fill message and failure notice exactly as today: the same `send` arguments, the notice in its string form (Task 3's "no message id" tests).
2. A read's replies, the fill messages' Yes / No buttons kept, the take-in failure line, the reply-failed line and the failure notice all carry `reply_parameters` with the photo's id and `allow_sending_without_reply: true`; the notice is still recorded once, for the asking chat only (Task 3).
3. The strategy question's extra is unchanged after it moves onto `replyTo` (the existing `reply_parameters` tests stay green unedited).
4. An album of image files gets one line, a second album its own, a file outside an album its own; a non-image file in an album uses up nothing; the remembered albums never pass `ALBUMS_REMEMBERED` (Task 4).
5. The nine W2 lines and only they change in English; no Korean line of them changes (Task 1's `git diff` check).

---

### Task 1: Share counts read "{n} sh" on Telegram (W2, #301.6)

**Files:**
- Create: `packages/telegram/test/share-counts.test.ts`
- Modify: `packages/telegram/src/i18n-ib-take-profit.ts` (`ib-take-profit-assumed`, `ib-take-profit-assumed-high`), `packages/telegram/src/i18n-ib.ts` (`ib-orders-early-booked-part`, `ib-orders-early-booked-all`, `ib-assumed-split`, `ib-assumed-split-owner`, `ib-assumed-split-emptied`, `ib-assumed-split-owner-emptied`), `packages/telegram/src/i18n-mr.ts` (`sell-attributed-why-shares`)
- Test (expected texts only): the files `grep` finds in Step 5
- Docs: `docs/agentic_dev/strategies/ib/telegram-take-profit.md`, `docs/agentic_dev/strategies/ib/telegram.md`, `docs/agentic_dev/strategies/ib/telegram-buttons.md`, `docs/agentic_dev/strategies/mr/telegram.md`

**Interfaces:** none; keys and parameters unchanged.

- [ ] **Step 1: Write the failing test** `packages/telegram/test/share-counts.test.ts`:
```ts
import { describe, expect, test } from 'bun:test'
import { CATALOG, t } from '../src/i18n'

const KEYS = [
  'ib-take-profit-assumed', 'ib-take-profit-assumed-high', 'ib-orders-early-booked-part', 'ib-orders-early-booked-all',
  'ib-assumed-split', 'ib-assumed-split-owner', 'ib-assumed-split-emptied', 'ib-assumed-split-owner-emptied', 'sell-attributed-why-shares',
]

describe('a share count on Telegram reads "{n} sh"', () => {
  test('no English line writes a count followed by "shares"', () => {
    const offenders = Object.entries(CATALOG).filter(([, e]) => /\}\s+shares\b/.test(e.en)).map(([k]) => k)
    expect(offenders).toEqual([])
  })

  test('the nine lines say "{n} sh"', () => {
    for (const key of KEYS) expect(CATALOG[key]!.en).toMatch(/\{(shares|sharesBefore|left)\} sh\b/)
  })

  test('one share reads "1 sh"', () => {
    expect(t('ib-orders-early-booked-part', 'en', { shares: 1, left: 1 })).toBe(
      "Today's take-profit already has booked take-profit fills for 1 sh. Place the take-profit below only for the 1 sh that order did not sell.",
    )
  })
})
```
- [ ] **Step 2: Run** `bun test packages/telegram/test/share-counts.test.ts` → FAIL: the first test lists the nine keys.
- [ ] **Step 3: Implement.** In the English text of the nine keys only, each count followed by "shares" becomes the count followed by "sh":
  - `ib-take-profit-assumed`, `ib-take-profit-assumed-high`: `{shares} shares are assumed sold at {price}` → `{shares} sh are assumed sold at {price}`.
  - `ib-orders-early-booked-part`: `fills for {shares} shares.` → `fills for {shares} sh.`; `only for the {left} shares that order did not sell.` → `only for the {left} sh that order did not sell.`
  - `ib-orders-early-booked-all`: `fills for {shares} shares, all the shares that order was for.` → `fills for {shares} sh, all the shares that order was for.` ("all the shares" has no count and stays).
  - `ib-assumed-split`, `ib-assumed-split-owner`: `Assumed until you answer: {shares} shares at {avg}` → `Assumed until you answer: {shares} sh at {avg}`.
  - `ib-assumed-split-emptied`, `ib-assumed-split-owner-emptied`: `the run's {sharesBefore} shares down to none` → `the run's {sharesBefore} sh down to none`.
  - `sell-attributed-why-shares`: `holding exactly {shares} shares was chosen` → `holding exactly {shares} sh was chosen`.
- [ ] **Step 4: Run** `bun test packages/telegram/test/share-counts.test.ts` → PASS. `git diff -U0 packages/telegram/src | grep '^[-+] *ko:'` → no output (no Korean line changed).
- [ ] **Step 5: Update the tests that pin the old English.** Find them:
```bash
grep -rlnE "shares are assumed sold|fills for [0-9$][^ ]* shares|the [0-9$][^ ]* shares that order|answer: [0-9$][^ ]* shares at|run's [0-9$][^ ]* shares down|exactly [0-9$][^ ]* shares" apps packages scripts --include=*.ts --include=*.tsx | grep -v "/src/i18n-"
```
Expected (2026-12-20): in `apps/server/test/`: `booking-notifier-sell.test.ts`, `ib-after-closes-withdraw.test.ts`, `ib-after-split.test.ts`, `ib-day-assumed-fills.test.ts`, `ib-day-assumed-split.test.ts`, `ib-day-expected-split.test.ts`, `ib-day-retry.test.ts`, `ib-orders-split-button.test.ts`, `ib-take-profit-fixture.ts`, `ib-take-profit-notice.test.ts`, `price-bars-job-take-profit.test.ts`, `wire-ib-status-orders.test.ts`; in `packages/telegram/test/`: `digest.test.ts`, `ib-assumed-days.test.ts`, `ib-orders-early.test.ts`, `ib-take-profit.test.ts`, `ib.test.ts`. In each, apply the same replacements to the expected text (literal counts and `${...}` templates alike; `shares are assumed sold` → `sh are assumed sold`). Change nothing else in them. Then run `bun test apps/server/test packages/telegram/test` → 0 fail; any failure that is not one of these texts stops the task.
- [ ] **Step 6: Docs.** Where the four docs quote the nine English lines, the quote follows the catalog: `docs/agentic_dev/strategies/ib/telegram-take-profit.md` ("The take-profit notice" quote of `ib-take-profit-assumed`), `docs/agentic_dev/strategies/ib/telegram.md` (the `ib-orders-early-booked-all` and `-part` quotes), `docs/agentic_dev/strategies/ib/telegram-buttons.md` (the `ib-assumed-split` quote), `docs/agentic_dev/strategies/mr/telegram.md` ("the bucket holding exactly {shares} shares" → "{shares} sh"). `grep -rnE "\{(shares|sharesBefore|left)\} shares" docs/agentic_dev/strategies/ib/telegram*.md docs/agentic_dev/strategies/mr/telegram.md` → no output (the web strings quoted in `docs/agentic_dev/strategies/ib/web.md` and `docs/agentic_dev/strategies/vr/web.md` are not Telegram's and stay). `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 7: Commit.**
```bash
git add packages/telegram/test/share-counts.test.ts packages/telegram/src/i18n-ib-take-profit.ts packages/telegram/src/i18n-ib.ts packages/telegram/src/i18n-mr.ts docs/agentic_dev/strategies/ib/telegram-take-profit.md docs/agentic_dev/strategies/ib/telegram.md docs/agentic_dev/strategies/ib/telegram-buttons.md docs/agentic_dev/strategies/mr/telegram.md <the test files of Step 5>
git commit -m "fix: Telegram writes a share count as \"{n} sh\", never \"1 shares\""
```

### Task 2: The queued VR hold line ends like its siblings (W9, #291.1)

**Files:**
- Modify: `packages/telegram/src/i18n-vr.ts` (`vr-cycle-held-queued`)
- Test: `apps/server/test/vr-day-hold.test.ts` (`HELD_QUEUED`, the Korean test)
- Docs: `docs/agentic_dev/strategies/vr/telegram.md` ("The hold and the warnings")

**Interfaces:** none; key and parameters (`name`, `ticker`) unchanged.

- [ ] **Step 1: Write the failing test.** In `apps/server/test/vr-day-hold.test.ts`, `HELD_QUEUED` becomes:
```ts
const HELD_QUEUED =
  'Q  TQQQ — VR: a screenshot for this run is queued and being read, so this morning\'s cycle step is held; orders already placed still stand. '
  + 'A later morning run continues once it is in. Once nothing waits, \'Run morning pipeline\' in the web app continues today.'
```
and the test "the queued wording is said once a day, and in Korean" gains, after `expect(text).not.toContain('{')`:
```ts
    expect(text).toContain('아침 파이프라인 실행')
```
- [ ] **Step 2: Run** `bun test apps/server/test/vr-day-hold.test.ts` → FAIL: the tests that expect `HELD_QUEUED`, and the Korean one.
- [ ] **Step 3: Implement** `vr-cycle-held-queued` in `packages/telegram/src/i18n-vr.ts`:
```ts
  'vr-cycle-held-queued': {
    en: '{name}  {ticker} — VR: a screenshot for this run is queued and being read, so this morning\'s cycle step is held; orders already placed still stand. A later morning run continues once it is in. Once nothing waits, \'Run morning pipeline\' in the web app continues today.',
    ko: '{name}  {ticker} — VR: 이 런의 스크린샷이 대기열에 있고 읽는 중이라 오늘 아침 사이클 진행을 보류했으며, 이미 낸 주문은 그대로 유효합니다. 반영되면 이후 아침 실행에서 이어서 진행합니다. 대기 항목이 모두 없어지면 웹 앱에서 \'아침 파이프라인 실행\'을 눌러 오늘 바로 이어서 진행할 수 있습니다.',
  },
```
- [ ] **Step 4: Run** `bun test apps/server/test/vr-day-hold.test.ts apps/server/test/vr-day-wait.test.ts` → PASS.
- [ ] **Step 5: Docs.** `docs/agentic_dev/strategies/vr/telegram.md`, the `vr-cycle-held-queued` item: the quote becomes the new English line. `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 6: Commit.**
```bash
git add packages/telegram/src/i18n-vr.ts apps/server/test/vr-day-hold.test.ts docs/agentic_dev/strategies/vr/telegram.md
git commit -m "fix: the queued VR hold line says the step is held and how to continue today"
```

### Task 3: A screenshot read's replies are threaded to its photo (W10, #148.14)

**Files:**
- Create: `apps/server/test/wire-capture-thread.test.ts`
- Modify: `apps/server/src/wire/capture-queue-parts.ts` (`replyTo`, `questionExtra`), `apps/server/src/wire/capture-queue-read.ts` (`Arrived`, `arrivedOf`, `ReadDeps`, `carryOut`), `apps/server/src/wire/capture-queue.ts` (`QueueDeps.reply`, the two `read` calls), `apps/server/src/wire/capture.ts` (`reply`, `sendOutcome`, `tellBadExtract`)
- Test (expectations only): the capture suites that Step 6 finds failing
- Docs: `docs/agentic_dev/shared/capture-and-bot.md` (a new section after "Take-in failures are reported, never thrown")

**Interfaces:**
- Produces: `replyTo(messageId: number | null): Record<string, unknown> | undefined` (`capture-queue-parts.ts`): `undefined` for null, else `{ reply_parameters: { message_id, allow_sending_without_reply: true } }`.
- Produces: `Arrived` gains `messageId: number | null` (the photo's Telegram message id; null for a row stored without one); `arrivedOf(row: Pick<CaptureChoiceRow, 'masked' | 'imageHash' | 'messageId'>): Arrived` (`capture-queue-read.ts`), used by both `read` calls in place of their object literals.
- Changes: `ReadDeps.reply(chatId, event, extra?)`, `ReadDeps.safeSend(chatId, text, extra?)`, `QueueDeps.reply(chatId, event, extra?)`; `reply(chatId, event, extra?)` in `capture.ts`.
- Unchanged: `RouteCaptureRequest` (the message id never goes to the route), `broadcastNotice` and `NoticeText`.

- [ ] **Step 1: Write the failing tests** `apps/server/test/wire-capture-thread.test.ts`:
```ts
import { describe, expect, test } from 'bun:test';
import { PNG_B64 } from './wire-capture-fakes';
import { MR_FAILED, asker, silenced } from './wire-capture-question-fixture';
import type { Asker } from './wire-capture-question-fixture';

const THREAD = (id: number) => ({ reply_parameters: { message_id: id, allow_sending_without_reply: true } });
const MR_REPLY_FAILED = 'The screenshot was taken in for Mean reversion, but the reply could not be sent. Check the pending fills in the web app.';
const pinned = (a: Asker, messageId?: number) => a.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, '#1', messageId);
async function answered(a: Asker, messageId: number): Promise<void> {
  await a.photo(messageId);
  a.sent.length = 0;
  await a.press('cs:1:m');
}

describe('a screenshot read replies to its photo', () => {
  test('every outcome message of a pinned photo replies to it, and the fill messages keep their buttons', async () => {
    const a = await asker();
    await pinned(a, 11);
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
    expect(a.sent.length).toBeGreaterThan(0);
    for (const m of a.sent) expect(m.extra).toMatchObject(THREAD(11));
    expect(a.sent.some((m) => m.extra?.reply_markup !== undefined)).toBe(true);
  });

  test('the replies to a strategy answer reply to the photo the question was about', async () => {
    const a = await asker();
    await answered(a, 42);
    expect(a.pending).toHaveLength(3);
    expect(a.sent.length).toBeGreaterThan(0);
    for (const m of a.sent) expect(m.extra).toMatchObject(THREAD(42));
  });

  test('a failed read: the notice replies to the photo and is recorded once, for the asking chat', async () => {
    const a = await asker({ fills: [] });
    await pinned(a, 11);
    expect(a.sent).toHaveLength(1);
    expect(a.sent[0]!.extra).toEqual(THREAD(11));
    expect(a.notifications).toEqual([{ runId: null, chatId: '777', text: a.sent[0]!.text }]);
  });

  test('a take-in that throws: the failure line replies to the photo', async () => {
    const a = await asker();
    a.repos.pendingRepo.insert = async () => { throw new Error('db-down'); };
    await silenced(() => answered(a, 42));
    expect(a.sent).toEqual([{ chatId: '777', text: MR_FAILED, extra: THREAD(42) }]);
  });

  test('a reply that cannot be sent: the fallback line replies to the photo', async () => {
    const a = await asker();
    await a.photo(42);
    a.sent.length = 0;
    a.fail.next = 1;
    await silenced(() => a.press('cs:1:m'));
    expect(a.sent.at(-1)).toEqual({ chatId: '777', text: MR_REPLY_FAILED, extra: THREAD(42) });
  });
});

describe('a row with no message id is answered as before', () => {
  test('no reply_parameters on any message; a fill message carries its buttons alone', async () => {
    const a = await asker();
    await pinned(a);
    await a.handlers.settled();
    expect(a.pending).toHaveLength(3);
    for (const m of a.sent) expect(m.extra === undefined || Object.keys(m.extra).join() === 'reply_markup').toBe(true);
  });

  test('the failure notice is sent in its plain form', async () => {
    const a = await asker({ fills: [] });
    await pinned(a);
    expect(a.sent).toEqual([{ chatId: '777', text: a.notifications[0]!.text, extra: undefined }]);
  });
});
```
- [ ] **Step 2: Run** `bun test apps/server/test/wire-capture-thread.test.ts` → the five tests of the first `describe` FAIL (no `reply_parameters`); the two of the second PASS. If a test fails for another reason (a fixture name, a different reply count, `fills: []` not reaching `tellBadExtract`), read the fixture and the route and fix the test, not the code, before going on; keep what each test checks.
- [ ] **Step 3: Implement.**
  - `capture-queue-parts.ts`: add, above `questionExtra`:
    ```ts
    // A reply to the photo when its message id is known; a deleted photo still gets the message.
    export const replyTo = (messageId: number | null): Record<string, unknown> | undefined =>
      messageId === null ? undefined : { reply_parameters: { message_id: messageId, allow_sending_without_reply: true } };
    ```
    and `questionExtra` returns `{ reply_markup: buildChoiceKeyboard(String(front.id), labels), ...replyTo(front.messageId) }` (its two-line build of `extra` goes; its comment stays).
  - `capture-queue-read.ts`: `Arrived` becomes `{ masked: boolean | null; imageHash: string | null; messageId: number | null }`; export `arrivedOf` (`import type { CaptureChoiceRow } from '../domain/capture-choice'`):
    ```ts
    export const arrivedOf = (row: Pick<CaptureChoiceRow, 'masked' | 'imageHash' | 'messageId'>): Arrived =>
      ({ masked: row.masked ?? null, imageHash: row.imageHash ?? null, messageId: row.messageId });
    ```
    `ReadDeps.reply(chatId: string, event: CaptureEvent, extra?: Record<string, unknown>): Promise<void>` and `ReadDeps.safeSend(chatId: string, text: string, extra?: Record<string, unknown>): Promise<void>`. In `carryOut`, after `const notes = ...`: `const thread = replyTo(arrived.messageId);` (import `replyTo` from `./capture-queue-parts`); `deps.reply(chatId, event, thread)`; both `deps.safeSend(...)` calls gain `thread` as their third argument. The `read` docstring's `arrived` note adds "and the photo's message id (`null`: not known), which the replies are threaded to".
  - `capture-queue.ts`: `QueueDeps.reply(chatId: string, event: CaptureEvent, extra?: Record<string, unknown>): Promise<void>`; both `read(...)` calls pass `arrivedOf(choice)` (import it from `./capture-queue-read`) as their last argument.
  - `capture.ts`: inside `makeCaptureHandlers`, a local helper (comment: a row with no message id is sent exactly as before, with two arguments):
    ```ts
    const sendTo = (chatId: string, text: string, extra: Record<string, unknown> | undefined): Promise<void> =>
      extra === undefined ? deps.send(chatId, text) : deps.send(chatId, text, extra);
    ```
    `reply(chatId: string, event: CaptureEvent, extra?: Record<string, unknown>)`: every `deps.send(chatId, X)` in its switch becomes `sendTo(chatId, X, extra)`; `case 'bad-extract'`: `tellBadExtract(chatId, event, extra)`; `case 'outcome'`: `sendOutcome(chatId, event.outcome, extra)`.
  - `sendOutcome(chatId, outcome, extra?: Record<string, unknown>)`: `duplicate` uses `sendTo(chatId, t('duplicate-capture', lang), extra)`; `rejected` calls `tellBadExtract(chatId, {...}, extra)`; `attempt(text, more?)` sends `deps.send(chatId, text, more === undefined && extra === undefined ? undefined : { ...extra, ...more })`, so today's three-argument call with `undefined` is kept for a row with no id; the fill message's `more` is `{ reply_markup: buildPendingKeyboard(String(row.id)) }` as now.
  - `tellBadExtract(chatId, event, extra?: Record<string, unknown>)`: `const text = badExtractMessage(event, lang);` and it passes `extra === undefined ? text : { record: text, send: [text], extra }` to `broadcastNotice` (same deps, run id `null`, log). Its comment adds "threaded to the photo when its message id is known".
- [ ] **Step 4: Run** `bun test apps/server/test/wire-capture-thread.test.ts` → PASS. `bun run typecheck` → exit 0.
- [ ] **Step 5: Run the capture suites:** `bun test apps/server/test/wire-capture apps/server/test/capture apps/server/test/day-ask-unasked apps/server/test/live-lang-capture apps/server/test/vr-day-hold apps/server/test/mr-decisions-wire apps/server/test/boot-sweeps`.
- [ ] **Step 6: Update the expectations that now see the threading.** A test whose photo has a message id and compares a read's reply with `toEqual` now sees `extra: { reply_parameters: { message_id: <its id>, allow_sending_without_reply: true } }` (with `reply_markup` beside it on a fill message). Add exactly that to the expected entry; change nothing else. A failure of any other kind (a text, an order, a count, a test whose photo had no id) is a bug in Step 3: fix the code. List every test changed in the report. Rerun Step 5 → 0 fail.
- [ ] **Step 7: Docs.** In `docs/agentic_dev/shared/capture-and-bot.md`, after the section "Take-in failures are reported, never thrown", add:
```markdown
## A read's replies are threaded to its photo
Every message a screenshot read sends goes as a reply to the photo it read: the outcome messages (the fill messages keep their Yes / No buttons beside it), the take-in and reply-failed lines of `carryOut` and the failure notice, which is still recorded once, for the asking chat only. The extra is `reply_parameters` with the parked row's `messageId` and `allow_sending_without_reply`, so a photo deleted meanwhile still gets the message (`replyTo`, which the strategy question uses too). A row with no message id is answered exactly as before, with no extra.
- Code: `apps/server/src/wire/capture-queue-parts.ts` (`replyTo`, `questionExtra`), `apps/server/src/wire/capture-queue-read.ts` (`Arrived`, `arrivedOf`, `carryOut`), `apps/server/src/wire/capture.ts` (`reply`, `sendOutcome`, `tellBadExtract`)
- Tests: `apps/server/test/wire-capture-thread.test.ts`
```
`bun test scripts/agentic-docs.test.ts` → PASS; `wc -c docs/agentic_dev/shared/capture-and-bot.md` → about 24,700.
- [ ] **Step 8: Commit.**
```bash
git add apps/server/test/wire-capture-thread.test.ts apps/server/src/wire/capture-queue-parts.ts apps/server/src/wire/capture-queue-read.ts apps/server/src/wire/capture-queue.ts apps/server/src/wire/capture.ts docs/agentic_dev/shared/capture-and-bot.md <the test files of Step 6>
git commit -m "feat: a screenshot read's replies are threaded to its photo"
```

### Task 4: One "send it as a photo" line per album (X7, #148.13)

**Files:**
- Modify: `packages/telegram/src/bot.ts` (`ALBUMS_REMEMBERED`, `createBot`)
- Test: `packages/telegram/test/bot-document.test.ts`
- Docs: `docs/agentic_dev/shared/capture-and-bot.md` ("An image sent as a file")

**Interfaces:**
- Produces: `export const ALBUMS_REMEMBERED = 100` (`bot.ts`).

- [ ] **Step 1: Write the failing tests** in `packages/telegram/test/bot-document.test.ts`. The import line becomes `import { ALBUMS_REMEMBERED, createBot } from '../src/bot'`; the harness's `file` takes an album id:
```ts
  const file = (mimeType: string | undefined, chat = 111, album?: string) =>
    bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: chat, type: 'private', first_name: 'u' },
        document: { file_id: 'd', file_unique_id: 'du', ...(mimeType === undefined ? {} : { mime_type: mimeType }) },
        ...(album === undefined ? {} : { media_group_id: album }),
      },
    } as never)
```
and a new `describe` at the end:
```ts
describe('an album of image files', () => {
  const LINE = 'Send the screenshot as a photo, not as a file.'

  test('gets one line; a second album its own; each file outside an album its own', async () => {
    const h = harness()
    for (let i = 0; i < 3; i++) await h.file('image/png', 111, 'A')
    await h.file('image/png', 111, 'B')
    await h.file('image/jpeg', 111, 'B')
    await h.file('image/png')
    await h.file('image/png')
    expect(h.sent).toEqual([LINE, LINE, LINE, LINE])
  })

  test('a file that is not an image uses up nothing of its album', async () => {
    const h = harness()
    await h.file('application/pdf', 111, 'A')
    await h.file('image/png', 111, 'A')
    await h.file('image/png', 111, 'A')
    expect(h.sent).toEqual([LINE])
  })

  test('while the chat is blocked nothing is remembered', async () => {
    const h = harness({ blocked: true })
    await h.file('image/png', 111, 'A')
    expect(h.sent).toEqual([])
  })

  test('at most ALBUMS_REMEMBERED albums are remembered: the oldest is forgotten first', async () => {
    const h = harness()
    await h.file('image/png', 111, 'first')
    for (let i = 0; i < ALBUMS_REMEMBERED; i++) await h.file('image/png', 111, `album-${i}`)
    await h.file('image/png', 111, 'first')
    expect(h.sent).toHaveLength(ALBUMS_REMEMBERED + 2)
    await h.file('image/png', 111, `album-${ALBUMS_REMEMBERED - 1}`)
    expect(h.sent).toHaveLength(ALBUMS_REMEMBERED + 2)
  })
})
```
- [ ] **Step 2: Run** `bun test packages/telegram/test/bot-document.test.ts` → FAIL: `ALBUMS_REMEMBERED` is not exported, then the album tests count one line per file.
- [ ] **Step 3: Implement** in `packages/telegram/src/bot.ts`: above `createBot`,
```ts
/** How many albums of image files the bot remembers having answered, so that an album gets one photo-as-file line. */
export const ALBUMS_REMEMBERED = 100
```
In `createBot`, before the handlers: `// The albums (chat and media_group_id) already answered, oldest first; in memory, so a restart may answer one again.` and `const albumsAnswered = new Set<string>()`. In the `message:document` handler, after the `image/` check and before the `try`:
```ts
    const album = ctx.message?.media_group_id
    if (album !== undefined) {
      const key = `${chatId}:${album}`
      if (albumsAnswered.has(key)) return
      albumsAnswered.add(key)
      if (albumsAnswered.size > ALBUMS_REMEMBERED) albumsAnswered.delete(albumsAnswered.values().next().value as string)
    }
```
- [ ] **Step 4: Run** `bun test packages/telegram/test` → PASS. `bun run typecheck` → exit 0.
- [ ] **Step 5: Docs.** `docs/agentic_dev/shared/capture-and-bot.md`, "An image sent as a file": after its first sentence add
```markdown
The image files of one album (one `media_group_id`) get one line between them: the bot remembers the last 100 albums it answered (`ALBUMS_REMEMBERED`), in memory, so a restart may answer an album once more; a file that is not an image, or one sent while the chat is blocked, remembers nothing.
```
and `- Code:` becomes `` `packages/telegram/src/bot.ts` (`createBot`, `ALBUMS_REMEMBERED`) ``. `bun test scripts/agentic-docs.test.ts` → PASS; `wc -c docs/agentic_dev/shared/capture-and-bot.md` → under 25,400.
- [ ] **Step 6: Commit.**
```bash
git add packages/telegram/src/bot.ts packages/telegram/test/bot-document.test.ts docs/agentic_dev/shared/capture-and-bot.md
git commit -m "fix: an album of image files gets one send-it-as-a-photo line"
```

### Task 5: Lane checks

- [ ] **Step 1:** `bun test` → 0 fail (the DB-gated files skip).
- [ ] **Step 2:** `bun run typecheck` → exit 0.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 4:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` → 0 fail.
- [ ] **Step 5:** from the worktree root, `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → ends `e2e OK — <n> assertions passed` (one rerun allowed for the known flake #258, recorded). A smoke assertion that pins one of the W2 texts or a capture reply's send arguments is updated like Task 1 Step 5 or Task 3 Step 6, and listed.
- [ ] **Step 6:** `git log --oneline chore/leftovers-pr2..HEAD` → the four commits. Report: the commits, the check results, the tests whose expectations changed (Tasks 1, 3 and 5), the one changed Korean string (`vr-cycle-held-queued`) for #295, and the size of `docs/agentic_dev/shared/capture-and-bot.md`.
