# Leftovers cleanup, PR 2 lane C: pages and settings — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the page items of PR 2: W3 (#297.5), W8 (#301.7), X3 (#297.17, #301.21), X6 (#254.8, #197.4, #148.4), U7's time-limit strings (#148.3) and `SplitHoldBanner` (#257.2), and D3's `useHashRoute` (#148.7) and `stripTrailingPunctuation` (#107.8).

**Architecture:** Local changes, no server route, no migration. The IB run page hands its Pending tab a refresh key that it raises with every read of the run it makes for a reason of its own, in place of the panel's `expected` flag (X3). The Settings page keys the refusal banner by the question's token, hides the board while its last read failed, and keeps Save and the key removal busy until the settings are read again (X6). The Undo question of a `manual` settle gains one sentence (W3), the Korean merge banner one particle (W8), the time-limit strings take their range from the core constants (U7), `SplitHoldBanner` leaves the read after an answer to the page's remount (U7), and two pieces of dead code go (D3).

**Tech Stack:** Bun + TypeScript; React web app tested with bun:test and happy-dom over `apps/web/src/testing/fetchStub.ts`; `packages/ingest` with bun:test.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (section "PR 2"), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

**Index plan:** `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2.md`. **Branch and worktree:** `chore/leftovers-pr2-c`, in its own worktree from `chore/leftovers-pr2`; merged back by the controller.

## Files owned

- Web: `apps/web/src/components/ib/IbSettleUndo.tsx`, `apps/web/src/components/ib/IbSettleUndo.test.tsx`, `apps/web/src/components/ib/IbSplitMergeBanner.test.tsx`, `apps/web/src/components/ib/IbPendingPanel.tsx`, `apps/web/src/components/ib/IbReviewRead.test.tsx`, `apps/web/src/testing/ibReviewTab.ts`, `apps/web/src/pages/IbRun.tsx`, `apps/web/src/pages/IbRunPendingTab.test.tsx`, `apps/web/src/pages/Settings.tsx`, `apps/web/src/pages/SettingsDecisions.test.tsx`, `apps/web/src/pages/SettingsInEffect.test.tsx`, the new `apps/web/src/i18n/visionTimeoutRange.test.ts`, `apps/web/src/components/SplitHoldBanner.tsx`, `apps/web/src/components/SplitHoldBanner.test.tsx`, `apps/web/src/testing/splitHoldBanner.ts`, `apps/web/src/components/hooks.tsx`.
- Ingest: `packages/ingest/src/chat-call.ts`, `packages/ingest/test/extract-http-error.test.ts`.
- Lane B's, not edited here: everything under `apps/web/src/components/pending/`, `apps/web/src/components/ib/IbPendingReview.tsx`, `apps/web/src/components/ib/ibReviewAdapter.tsx`, `apps/web/src/components/ib/IbReview.test.tsx`. (`IbReview.test.tsx` mounts through `apps/web/src/testing/ibReviewTab.ts`: Task 3 only adds a fourth, optional parameter to its `mount`.)
- Shared by section: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (keys `ib.undo.bodyManual`, `ib.splitMerge.text`, `ib.splitMerge.mergeConfirm`, `settingsVisionTimeoutHint`, `settingsErr.invalid visionTimeoutSec`), and the doc sections each task names in `docs/agentic_dev/strategies/ib/settles.md`, `docs/agentic_dev/strategies/ib/web-pending.md` (the Pending tab's section and the first "Known limits" bullet; lane B edits the view's sections and the third bullet), `docs/agentic_dev/strategies/ib/web.md`, `docs/agentic_dev/shared/split-decisions-web.md`, `docs/agentic_dev/shared/split-calendar-refusal.md`, `docs/agentic_dev/shared/run-split-holds-web.md`, `docs/agentic_dev/shared/capture-routing.md` (the masked-key paragraph; lane D edits the `maskTop` paragraph), `docs/agentic_dev/shared/settings.md` (the section "The save rule: only changed fields are sent" only; lane D edits the `SettingsPage` paragraph's "Vision API key" phrase).
- Lane D's, not edited here: `README.md`. What it needs from this lane is in Task 9's report.

## Global Constraints

- The index plan's Global Constraints hold (`docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2.md`).
- Commands run from the lane's worktree root. `$DB` is `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`. A `bun test` filter is a path substring.
- W8's particle is the design's: `자로`, as Telegram's `ib-skipped-split-merge` has it.
- Every new or changed string gets its Korean in the same commit; the lane's report lists each for #295 (Task 9).
- A catalog key goes next to its siblings by name (both catalogs are sorted), never at the end of the file.
- Test files stay at about 300 lines: `apps/web/src/pages/Settings.test.tsx` (286) gets nothing; X6's tests go to `apps/web/src/pages/SettingsDecisions.test.tsx` (259) and `apps/web/src/pages/SettingsInEffect.test.tsx` (218).
- No server code, no Telegram text and no notice changes in this lane. D3's `stripTrailingPunctuation` changes the detail the server stores and sends: the texts that show it are checked in Task 8, not edited.

## Review Focus

1. A read of the run the IB page makes for a reason of its own reads the Pending view exactly once, also on a tab opened by its address, and keeps the panel (its ticks); a read the panel or its view asked for reads the view no second time (Task 3: `IbRunPendingTab.test.tsx`, "a pause on a tab opened by its address ..."; `IbReviewRead.test.tsx`, "reads the view again when the page raises its refresh key ...").
2. A newer refusal question never shows the line of the question answered before it, and a board whose re-read failed shows only the error, with no list or button of the earlier read (Task 4: `SettingsDecisions.test.tsx`, both new tests).
3. "Save settings" and the key removal stay busy, and say nothing, until the settings are read again; a re-read that fails after a save that worked is not worded as a failed save (Task 4: `SettingsInEffect.test.tsx`, both new tests).
4. After an answer the split-hold banner is read once, by the page's remount, and a 409 still reads it again in place (Task 6: `SplitHoldBanner.test.tsx`, "a request that works is followed by one read ..." and the existing 409 test).
5. The vision error detail keeps the service's punctuation, the key is still masked before the 200-character cut, a message of white space alone still reads `network error`, and no shown line ends in doubled punctuation (Task 8: `extract-http-error.test.ts`, and the template check of its Step 4).

## Controller rulings (2026-12-20)

- X3: `refreshKey` is optional, as MR's is, so the nine `IbPendingPanel*.test.tsx` files stay unedited (Task 3 as written).
- X6's save-rule sentence in `docs/agentic_dev/shared/settings.md` is this lane's (Task 4 Step 4): the commit that changes the behaviour updates its topic file.

---

### Task 1: The Undo of an "Edit and book" settle says its deleted fills do not come back (W3, #297.5)

**Files:**
- Modify: `apps/web/src/components/ib/IbSettleUndo.tsx`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: `apps/web/src/components/ib/IbSettleUndo.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/settles.md`

**Interfaces:** no prop changes. Catalog (after `ib.undo.body`): `ib.undo.bodyManual`, en `Any fills this settle deleted do not come back with the Undo: book them again if they belong.`, ko `이 확정이 삭제한 체결은 되돌려도 돌아오지 않습니다. 필요한 체결이면 다시 기록하세요.` Shown as a second paragraph `ibSettleUndoManual` of the question, only when the settle's `how` is `manual`.

- [ ] **Step 1: Failing test.** In `apps/web/src/components/ib/IbSettleUndo.test.tsx`, after `asks first, says what it does, and sends nothing on Cancel`:
```ts
  it('the question of an "Edit and book" settle adds that the fills it deleted do not come back; the other kinds do not say it', async () => {
    await mount({ ...LAST, how: 'manual' });
    await h.clickId('ibSettleUndoButton');
    expect(text('ibSettleUndoManual')).toBe('Any fills this settle deleted do not come back with the Undo: book them again if they belong.');
    await h.clickId('ibSettleUndoCancel');
    for (const how of ['assumed', 'close'] as const) {
      await mount({ ...LAST, how });
      await h.clickId('ibSettleUndoButton');
      expect(byId('ibSettleUndoManual')).toBeNull();
      await h.clickId('ibSettleUndoCancel');
    }
    expect(lookup('ko', 'ib.undo.bodyManual')).toBe('이 확정이 삭제한 체결은 되돌려도 돌아오지 않습니다. 필요한 체결이면 다시 기록하세요.');
  });
```
Run `bun test apps/web/src/components/ib/IbSettleUndo`. Expected: FAIL (`ibSettleUndoManual` is not found).
- [ ] **Step 2: Implement.** In the question of `IbSettleUndo`, right after `<p className="text-sm">{t('ib.undo.body', ...)}</p>`:
```tsx
            {target.how === 'manual' && (
              <p data-testid="ibSettleUndoManual" className="text-sm">
                {t('ib.undo.bodyManual')}
              </p>
            )}
```
Add the key to both catalogs. Run Step 1's command and `bun test apps/web/src/i18n`: PASS.
- [ ] **Step 3: Docs.** `docs/agentic_dev/strategies/ib/settles.md`, "The Undo on the web": after `and the button "Undo" with its question.` add `The question of a settle whose how is manual ("Edit and book", or the press's settle of an assumed day) adds "Any fills this settle deleted do not come back with the Undo: book them again if they belong." (ib.undo.bodyManual, ibSettleUndoManual).` (backticks around `how`, `manual` and the two ids). Run `bun test scripts/agentic-docs.test.ts`: PASS.
- [ ] **Step 4: Commit.**
```bash
git add apps/web/src/components/ib/IbSettleUndo.tsx apps/web/src/components/ib/IbSettleUndo.test.tsx apps/web/src/i18n/en.json apps/web/src/i18n/ko.json docs/agentic_dev/strategies/ib/settles.md
git commit -m "feat: the Undo of an Edit-and-book settle says its deleted fills do not come back"
```

### Task 2: The web's Korean merge banner says `자로` (W8, #301.7)

**Files:**
- Modify: `apps/web/src/i18n/ko.json`
- Test: `apps/web/src/components/ib/IbSplitMergeBanner.test.tsx`

**Interfaces:** two Korean strings, no English change:
- `ib.splitMerge.text`: `{ownerOn}자로 {num}대 {den} 분할을 직접 입력했고, 가격 제공처는 {providerOn}에 {num}대 {den} 분할을 보고했습니다. 지금은 둘 다 반영되므로 정할 때까지 주문이 나가지 않습니다.`
- `ib.splitMerge.mergeConfirm`: `모든 런의 답을 {providerOn}자로 옮기고 {ownerOn}자로 입력한 분할을 삭제할까요? 두 날짜 사이에 기록한 체결은 {providerOn}의 분할 기준으로 다시 읽습니다.`

- [ ] **Step 1: Failing test.** In `is in the Korean catalog too`: the `ib.splitMerge.text` expectation begins `2026-12-08자로 2대 1 분할을 직접 입력했고, ...` (the rest unchanged), and add
```ts
    expect(lookup('ko', 'ib.splitMerge.mergeConfirm', { ownerOn: '2026-12-08', providerOn: '2026-12-10' })).toBe(
      '모든 런의 답을 2026-12-10자로 옮기고 2026-12-08자로 입력한 분할을 삭제할까요? 두 날짜 사이에 기록한 체결은 2026-12-10의 분할 기준으로 다시 읽습니다.',
    );
```
Run `bun test apps/web/src/components/ib/IbSplitMergeBanner`. Expected: FAIL (`2026-12-08로`).
- [ ] **Step 2: Implement** the two strings. Run the test and `bun test apps/web/src/i18n`: PASS. `grep -rn "로 옮기고\|{ownerOn}로" docs/agentic_dev apps/web/src` prints nothing (no doc quotes the old Korean: `docs/agentic_dev/strategies/ib/split-pairs.md` names the keys only, so no doc changes).
- [ ] **Step 3: Commit.**
```bash
git add apps/web/src/i18n/ko.json apps/web/src/components/ib/IbSplitMergeBanner.test.tsx
git commit -m "fix: the web's Korean split-merge banner writes the day with 자로"
```

### Task 3: The IB Pending tab takes a refresh key from its page; "Open Pending" lands under the header (X3, #297.17, #301.21)

**Files:**
- Modify: `apps/web/src/pages/IbRun.tsx`, `apps/web/src/components/ib/IbPendingPanel.tsx`, `apps/web/src/testing/ibReviewTab.ts`
- Test: `apps/web/src/components/ib/IbReviewRead.test.tsx`, `apps/web/src/pages/IbRunPendingTab.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/web-pending.md`, `docs/agentic_dev/strategies/ib/web.md`

**Interfaces:**
```ts
// apps/web/src/components/ib/IbPendingPanel.tsx
export interface IbPendingPanelProps {
  runId: number;
  detail: IbRunDetailDto;
  /** Raised by the page with each read of the run it makes for a reason of its own (a status change, a cash change, saved settings): the view is read again. Optional, as MR's is. */
  refreshKey?: number;
  onChanged: () => void;
}
// apps/web/src/pages/IbRun.tsx
/** A read of the run for a reason of the page's own: the open Pending tab reads its view again, in place. */
const reloadOwn = (): Promise<void> => { setPendingKey((k) => k + 1); return reload(); };
// apps/web/src/testing/ibReviewTab.ts
async function mount(detail: IbRunDetailDto, rows: readonly IbPendingDto[] | null = [], opts: IbViewOptions = {}, refreshKey = 0): Promise<void>
```
Rules: the panel reads its view again when `viewKey + refreshKey` changes (both only grow) and never because `detail` is a new object. The page raises the key in `setStatus`, in `IbSummary`'s `onChanged` and in `IbSettingsModal`'s `onSaved`; `selectTab`, `splitAnswered` and `ordersChanged` remount the panel as today; the read the panel asks for (`panelProps.onChanged`) raises nothing.

- [ ] **Step 1: Failing tests.**
  - `apps/web/src/testing/ibReviewTab.ts`: `mount` takes `refreshKey = 0` and passes it to `IbPendingPanel` (the prop does not exist yet: typecheck fails until Step 2).
  - `apps/web/src/components/ib/IbReviewRead.test.tsx`: in `the popup of a press that did not write everything outlives ...`, the closed run is handed with a raised key: `await mount(ibAssumedDetail([IB_DAY_FILLED], { run: { ...IB_RUN, status: 'closed' } }), null, {}, 1);` (its comment: "The page read the run for a reason of its own, closed now: it raises the key, the view is read again, the popup stays."). Replace the test `reads the view again when the page reads the run again for another reason, and not a second time after an action of its own` by:
```ts
  it('reads the view again when the page raises its refresh key, never because the run it is handed is a new one', async () => {
    const rows = [{ ...MAIN, hasImage: false }, { ...IB_PENDING_BY_LABEL['not-expected'], hasImage: false }];
    await mount(ibAssumedDetail([IB_DAY_FILLED]), rows);
    expect(tab.tab.view.gets).toBe(1);
    // A run read again with the same key (the read the page made as it opened the tab, or one the panel asked for): no read of the view.
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null);
    expect(tab.tab.view.gets).toBe(1);
    // The page read the run for a reason of its own (new settings, a pause): one read of the view.
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null, {}, 1);
    expect(tab.tab.view.gets).toBe(2);
    // A reject reads the view itself and has the page read the run: that run, handed with the same key, starts no second read.
    setIbTab([IB_DAY_FILLED], [{ ...MAIN, hasImage: false }]);
    await h.clickId('ibPendingReject-44');
    expect(tab.tab.view.gets).toBe(3);
    expect(tab.state.changed).toBe(1);
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null, {}, 1);
    expect(tab.tab.view.gets).toBe(3);
    // The next read of the page's own raises the key again.
    await mount(ibAssumedDetail([IB_DAY_FILLED]), null, {}, 2);
    expect(tab.tab.view.gets).toBe(4);
  });
```
  - `apps/web/src/pages/IbRunPendingTab.test.tsx`: a counter `let viewGets = 0` beside `detailGets` (reset in `beforeEach`, raised in the `/pending/view` route's `json` getter), and a first route `{ method: 'PATCH' as const, url: '/api/ib/runs/5', json: {} }`. The test `"Open Pending" opens the tab, scrolls it to the middle of the view and focuses it` is renamed `... scrolls it to the top of the view, under the page header, and focuses it`, expects `toHaveBeenCalledWith({ block: 'start' })` and adds `expect(byId('ibTab-pending')!.className).toContain('scroll-mt-28')`. New test:
```ts
  it('a pause on a tab opened by its address reads the view again once and keeps the panel', async () => {
    await render({ initialTab: 'pending' });
    const panel = byId('ibPendingPanel');
    expect(viewGets).toBe(1);
    const runGets = detailGets;
    await h.click('Pause');
    expect(detailGets).toBe(runGets + 1);
    expect(viewGets).toBe(2);
    expect(byId('ibPendingPanel')).toBe(panel);
  });
```
  (`IB_DETAIL` has no warn day for today, so Pause asks nothing, as in `apps/web/src/pages/IbRunActions.test.tsx`.) Run `bun test apps/web/src/components/ib/IbReviewRead apps/web/src/pages/IbRunPendingTab`. Expected: FAIL. In `IbReviewRead`: the key-1 mounts read nothing (today the panel ignores the prop and its `expected` flag swallows the first new run) and the third same-key run reads the view. In the page test: `viewGets` stays 1 (the first outside read is swallowed) and the scroll is `{ block: 'center' }`.
- [ ] **Step 2: Implement the panel.** `IbPendingPanel`: destructure `refreshKey = 0` and `onChanged` (no rename); delete `expected`, `seenDetail`, the `useEffect`, the wrapping `onChanged` and their comment, and the `useEffect` and `useRef` imports when unused; `<IbPendingReview ... refreshKey={viewKey + refreshKey} ...>`. The comment over `viewKey` gains "the page's `refreshKey` is added to it"; the file comment's last sentence becomes "A run the page reads again for a reason of its own (new settings, a pause) comes with a raised `refreshKey`, and the view is read again too."
- [ ] **Step 3: Implement the page.** `IbRun.tsx`: `const [pendingKey, setPendingKey] = useState(0);` beside `panelKey`; `reloadOwn` as above, under `splitAnswered`; `setStatus` awaits `reloadOwn()`; `<IbSummary detail={data} onChanged={() => void reloadOwn()} />`; `<IbSettingsModal ... onSaved={() => void reloadOwn()} />`; `<IbPendingPanel key={`p${panelKey}`} runId={id} detail={data} refreshKey={pendingKey} onChanged={panelProps.onChanged} />`. `openPending`: `scrollIntoView({ block: 'start' })`; its comment: "Either way the tab button comes to the top of the view, under the sticky page header (`scroll-mt-28`), and takes focus." The tab buttons' class string gains `scroll-mt-28` (7rem: the sticky header is about 105px when its menu wraps). Run Step 1's command, then `bun test apps/web/src/components/ib apps/web/src/pages/IbRun` and `bun run typecheck`: PASS. The nine `IbPendingPanel*.test.tsx` files mount without the key and stay as they are.
- [ ] **Step 4: Docs.** `docs/agentic_dev/strategies/ib/web-pending.md`, the Pending tab's section: the sentence `It is also read again when the page hands the panel a run it read for a reason of its own (...): every run the panel is handed is such a one unless the panel expected it, ... (those come beside a read of the view).` becomes `It is also read again when the page reads the run for a reason of its own (a status change, saved settings, a cash change): the page raises the panel's refreshKey with that read (reloadOwn), as MR's page does; a read the panel or its view asked for raises nothing, since it comes beside a read of the view.` (backticks around `refreshKey` and `reloadOwn`). Its `- Code:` line: `expected` becomes `refreshKey`, and `` `apps/web/src/pages/IbRun.tsx` (`reloadOwn`) `` is added; its `- Tests:` line gains `apps/web/src/pages/IbRunPendingTab.test.tsx`. "Known limits": delete the first bullet (`The first run the panel is handed after it mounts ...`). `docs/agentic_dev/strategies/ib/web.md`, "The run page": `scrolls the tab button to the middle of the view and moves focus to it` becomes `scrolls the tab button to the top of the view, under the sticky page header, and moves focus to it`. Run `bun test scripts/agentic-docs.test.ts`: PASS.
- [ ] **Step 5: Commit.**
```bash
git add apps/web/src/pages/IbRun.tsx apps/web/src/components/ib/IbPendingPanel.tsx apps/web/src/testing/ibReviewTab.ts apps/web/src/components/ib/IbReviewRead.test.tsx apps/web/src/pages/IbRunPendingTab.test.tsx docs/agentic_dev/strategies/ib/web-pending.md docs/agentic_dev/strategies/ib/web.md
git commit -m "fix: the IB Pending tab reads its view again on the page's refresh key, and Open Pending lands under the header"
```

### Task 4: Settings: the refusal keyed by its question, no old board under an error, Save waits for the re-read (X6, #254.8, #197.4, #148.4)

**Files:**
- Modify: `apps/web/src/pages/Settings.tsx`
- Test: `apps/web/src/pages/SettingsDecisions.test.tsx`, `apps/web/src/pages/SettingsInEffect.test.tsx`
- Docs: `docs/agentic_dev/shared/split-decisions-web.md`, `docs/agentic_dev/shared/split-calendar-refusal.md`

**Interfaces:** none new. Three rules in `SettingsPage`:
1. `<SplitCalendarRefusal key={board.data.refusal.token} ... />`: a newer question is a new banner, with no line of the old one.
2. The board's block (the decision note, the refusal, "Needs your decision", "Split calendar") is drawn only while `board.error === undefined`; `PriceBarsStatus` stays. (`useAsync` keeps the last `data` beside a failed re-read.)
3. `onSubmit` and `onRemoveKey` `await reload()` before they say anything and before `busy` ends. `reload()` never rejects (`useAsync` keeps the failure in its `error`), so a re-read that fails after a save that worked is shown by the page's own error, not as a failed save.

- [ ] **Step 1: Failing tests, the board.** In `apps/web/src/pages/SettingsDecisions.test.tsx`: a route `refusalAnswer = { method: 'POST' as const, url: '/api/split-calendar/refusal', json: { result: 'accepted-later' } }`, first in the `installFetchStub` list; a builder beside `held`:
```ts
const question = (token: string) => ({ token, since: HELD_SINCE, listed: 12, missing: 9, examples: [{ ticker: 'AAA', effectiveOn: '2026-12-10' }], answer: null, answeredAt: null });
```
and, before `is worded in Korean`:
```ts
  it('the line of an answered refusal question does not stay on a newer question', async () => {
    board.json = splitBoard({ refusal: question('a1b2c3d4e5f6') });
    await render();
    // The acceptance is stored for the next read; the board read after the answer carries a newer question.
    board.json = splitBoard({ refusal: question('0f9e8d7c6b5a') });
    await press('[data-testid="split-refusal"]', 'Accept the new list');
    expect(calls.at(-1)).toMatchObject({ method: 'POST', url: '/api/split-calendar/refusal' });
    expect(container.querySelector('[data-testid="split-refusal"]')).not.toBeNull();
    expect(container.querySelector('[data-refusal-later]')).toBeNull();
  });

  it('a board whose re-read failed shows only its error, with no list of the earlier read; the next read that works brings the lists back', async () => {
    await render();
    expect(titles()).toContain('Needs your decision');
    const good = board.json;
    board.status = 500;
    board.json = { error: 'boom' };
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(titles()).not.toContain('Needs your decision');
    expect(titles()).not.toContain('Split calendar');
    expect(titles()).toContain('Price candles');
    expect(container.querySelector('[data-testid="decision-not-seen-8"], [data-testid="split-entry-8"]')).toBeNull();
    // The window's focus refreshes at most once in 30 seconds: a save of the settings raises the same counter.
    board.status = 200;
    board.json = good;
    await act(async () => setInputValue(textareaByTestId('barTickers'), 'TQQQ, SOXL'));
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flush();
    expect(titles()).toContain('Needs your decision');
    expect(titles()).toContain('Split calendar');
  });
```
(`decision-not-seen-8` and `split-entry-8` are the item and the entry the file's `press` calls use: with them gone, so are their buttons.) Run `bun test apps/web/src/pages/SettingsDecisions`. Expected: both FAIL (the "Accepted; the list is applied at the next read." line is on the new question; the titles of the earlier read are still shown under the error).
- [ ] **Step 2: Failing tests, the save.** In `apps/web/src/pages/SettingsInEffect.test.tsx` (import `holdNext` from `../testing/holdFetch`), after `the confirm sends null, says the key is removed and reads the settings again`:
```ts
  it('Save stays busy and says nothing until the settings are read again', async () => {
    await render();
    await act(async () => setInputValue(inputByTestId('visionTimeoutSec'), '90'));
    const held = holdNext('GET', '/api/settings');
    await save();
    const submit = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(stub).toHaveLength(1);
    expect(submit.disabled).toBe(true);
    expect(container.textContent).not.toContain('Settings saved.');
    await act(async () => held.release());
    await flush();
    expect(submit.disabled).toBe(false);
    expect(container.textContent).toContain('Settings saved.');
  });

  it('the key removal stays busy and says nothing until the settings are read again', async () => {
    getRoute.json = { ...base, hasVisionApiKey: true, inEffect: { ...base.inEffect, visionApiKey: { source: 'settings' } } };
    await render();
    await click('removeVisionApiKey');
    const held = holdNext('GET', '/api/settings');
    await click('confirmRemoveVisionApiKey');
    expect((elementByTestId('confirmRemoveVisionApiKey') as HTMLButtonElement).disabled).toBe(true);
    expect(container.textContent).not.toContain('Saved key removed.');
    getRoute.json = base;
    await act(async () => held.release());
    await flush();
    expect(container.textContent).toContain('Saved key removed.');
    expect(removeKeyButton()).toBeNull();
  });
```
Run `bun test apps/web/src/pages/SettingsInEffect`. Expected: both FAIL (the button is free and the line shows while the read is held).
- [ ] **Step 3: Implement.** `Settings.tsx`: in `onSubmit`, `await reload();` in place of `reload();` (then `setRefresh`, as today); in `onRemoveKey`, `await reload();`. The board block: `{board.error === undefined && board.data !== undefined && (...)}`, with the comment "A board whose last read failed is not shown: its buttons would act on a list that may be out of date." `<SplitCalendarRefusal key={board.data.refusal.token} refusal={board.data.refusal} onChanged={onDecided} />`. Run Steps 1 and 2's commands, then `bun test apps/web/src/pages/Settings apps/web/src/components/SplitCalendar` and `bun run typecheck`: PASS, with no other expected value changed.
- [ ] **Step 4: Docs.** `docs/agentic_dev/shared/split-decisions-web.md`, "The Settings page reads both lists": `a board that failed shows its error instead.` becomes `while the board's last read failed, only its error shows in their place (no list of an earlier read, so no button acts on a list that may be out of date); the candle table stays.` `docs/agentic_dev/shared/split-calendar-refusal.md`, "The web banner": add `SettingsPage keys the banner by the question's token, so the line of an answered question ("Accepted; the list is applied at the next read.", "This question is no longer current.") never shows on a newer one.` (backticks around `SettingsPage` and `token`), with `` `apps/web/src/pages/Settings.tsx` (`SettingsPage`) `` on its `- Code:` line and `apps/web/src/pages/SettingsDecisions.test.tsx` on its `- Tests:` line when they are not there. `docs/agentic_dev/shared/settings.md`, "The save rule: only changed fields are sent": `After a save that sent something the key field is emptied, the settings are read again (so the saved values are the new baseline) and the page's one refresh counter is raised.` becomes `After a save that sent something the key field is emptied, the settings are read again (so the saved values are the new baseline) and the page's one refresh counter is raised; "Save settings" and the key removal stay busy, and say nothing, until that read ends (a read that fails then is the page's own error, not a failed save).`; its `- Tests:` line gains `apps/web/src/pages/SettingsInEffect.test.tsx` when it is not there. Change no other line of that file (lane D edits the `SettingsPage` paragraph). Run `bun test scripts/agentic-docs.test.ts`: PASS.
- [ ] **Step 5: Commit.**
```bash
git add apps/web/src/pages/Settings.tsx apps/web/src/pages/SettingsDecisions.test.tsx apps/web/src/pages/SettingsInEffect.test.tsx docs/agentic_dev/shared/split-decisions-web.md docs/agentic_dev/shared/split-calendar-refusal.md docs/agentic_dev/shared/settings.md
git commit -m "fix: Settings keys the refusal by its question, hides a board whose read failed and waits for the re-read"
```

### Task 5: The time-limit hint and its refusal take the range from the core constants (U7, #148.3)

**Files:**
- Create: `apps/web/src/i18n/visionTimeoutRange.test.ts`
- Modify: `apps/web/src/pages/Settings.tsx`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`

**Interfaces:** the two keys keep their names and their shown text; the numbers become `{min}` and `{max}`, given by `MIN_VISION_TIMEOUT_SEC` and `MAX_VISION_TIMEOUT_SEC` (`packages/core/src/vision-timeout.ts`, already imported by the page):
- `settingsVisionTimeoutHint`: en `{min} to {max}. Applies to the next screenshot, on the web and on Telegram.`, ko `{min}에서 {max}까지. 다음 스크린샷부터 웹과 Telegram 모두에 적용됩니다.`
- `settingsErr.invalid visionTimeoutSec`: en `Enter a whole number of seconds from {min} to {max}.`, ko `{min}에서 {max} 사이의 정수(초)를 입력하세요.`

- [ ] **Step 1: Failing test.** Create `apps/web/src/i18n/visionTimeoutRange.test.ts`:
```ts
import { describe, expect, it } from 'bun:test';
import { MAX_VISION_TIMEOUT_SEC, MIN_VISION_TIMEOUT_SEC } from '@st/core';
import { lookup } from './catalog';
import en from './en.json';
import ko from './ko.json';

const KEYS = ['settingsVisionTimeoutHint', 'settingsErr.invalid visionTimeoutSec'] as const;
const RANGE = { min: MIN_VISION_TIMEOUT_SEC, max: MAX_VISION_TIMEOUT_SEC };

describe('the vision time limit in the catalogs', () => {
  it('holds no number of its own: the range comes from the core constants', () => {
    for (const catalog of [en, ko]) {
      for (const key of KEYS) {
        expect(catalog[key]).toContain('{min}');
        expect(catalog[key]).toContain('{max}');
        expect(catalog[key]).not.toMatch(/\d/);
      }
    }
  });

  it('is worded with the range in English and Korean', () => {
    expect(lookup('en', KEYS[0], RANGE)).toBe('5 to 240. Applies to the next screenshot, on the web and on Telegram.');
    expect(lookup('ko', KEYS[0], RANGE)).toBe('5에서 240까지. 다음 스크린샷부터 웹과 Telegram 모두에 적용됩니다.');
    expect(lookup('en', KEYS[1], RANGE)).toBe('Enter a whole number of seconds from 5 to 240.');
    expect(lookup('ko', KEYS[1], RANGE)).toBe('5에서 240 사이의 정수(초)를 입력하세요.');
  });
});
```
Run `bun test apps/web/src/i18n/visionTimeoutRange`. Expected: the first test FAILS (no `{min}`); the second passes already and pins the shown text.
- [ ] **Step 2: Implement.** The four catalog strings as above. `Settings.tsx`: `const timeoutRange = { min: MIN_VISION_TIMEOUT_SEC, max: MAX_VISION_TIMEOUT_SEC };` at module level; the field's `hint={t('settingsVisionTimeoutHint', timeoutRange)}`; in `onSubmit`'s `catch`:
```ts
      const code = err instanceof ApiError ? err.code : null;
      setSaveError(
        code === 'invalid barTickers' ? t('settings.barTickersInvalid')
          : code === 'invalid visionTimeoutSec' ? t('settingsErr.invalid visionTimeoutSec', timeoutRange)
            : errorText(err, t, 'settingsErr'),
      );
```
Run `grep -rn "'settingsErr'" apps/web/src --include=*.tsx --include=*.ts`: any other caller that can be answered `invalid visionTimeoutSec` (none is known: only the save sends the field) gets the same branch; report it if one is found. Run Step 1's command, `bun test apps/web/src/pages/Settings apps/web/src/i18n` and `bun run typecheck`: PASS, with `Settings.test.tsx`'s two text assertions ("5 to 240. Applies ...", "Enter a whole number of seconds from 5 to 240.") unedited.
- [ ] **Step 3: Docs.** None in this lane: `docs/agentic_dev/shared/settings.md` (lane D's) quotes the shown text, which does not change.
- [ ] **Step 4: Commit.**
```bash
git add apps/web/src/i18n/visionTimeoutRange.test.ts apps/web/src/pages/Settings.tsx apps/web/src/i18n/en.json apps/web/src/i18n/ko.json
git commit -m "refactor: the vision time-limit texts take their range from the core constants"
```

### Task 6: `SplitHoldBanner` leaves the read after an answer to the page's remount (U7, #257.2)

Both pages key the banner on their `panelKey` and raise it in `onChanged` (`apps/web/src/pages/RunDetail.tsx`, `apps/web/src/pages/VrRun.tsx`): the new banner reads the hold, and the old one's `reload()` is a second, wasted request.

**Files:**
- Modify: `apps/web/src/components/SplitHoldBanner.tsx`, `apps/web/src/testing/splitHoldBanner.ts`
- Test: `apps/web/src/components/SplitHoldBanner.test.tsx`
- Docs: `docs/agentic_dev/shared/run-split-holds-web.md`

**Interfaces:** the harness mounts the banner as the pages do and counts the reads:
```ts
// apps/web/src/testing/splitHoldBanner.ts
  /** GETs of the banner's own read (`/api/runs/7/split`) since the hooks ran. */
  viewGets: number;
  // mount renders a Host that keys the banner and raises the key in onChanged, as RunDetailPage and VrRunPage do:
  const Host = ({ closed }: { closed: boolean }) => {
    const [key, setKey] = React.useState(0);
    return d(SplitHoldBanner, { key, runId: 7, closed, onChanged: async () => { h.changed += 1; setKey((k) => k + 1); } });
  };
```

- [ ] **Step 1: Failing test.** In the harness: `Host` as above, `mount` renders `d(LangProvider, null, d(Host, { closed }))`; `viewGets: 0`, reset in `beforeEach`, where after `installFetchStub` the installed fetch is wrapped to count the GETs whose URL ends with `/api/runs/7/split` (the wrapping of `apps/web/src/pages/SettingsDecisions.test.tsx`; `restoreFetch()` still puts the original back). In `apps/web/src/components/SplitHoldBanner.test.tsx`, after the Confirm test (renamed `..., then calls onChanged, and the page's remount reads the hold again`):
```ts
  it('a request that works is followed by one read of the hold, the remount\'s', async () => {
    await mount();
    expect(h.viewGets).toBe(1);
    setView(SPLIT_NOTHING);
    await click('splitHoldConfirm');
    expect(h.changed).toBe(1);
    expect(h.viewGets).toBe(2);
    expect(byId('splitHoldBanner')).toBeNull();
  });
```
and in `a 409 split-stale shows its text and reads the pre-fill again`, after the first click: `expect(h.viewGets).toBe(2)` (the refusal's read, in place: `h.changed` is 0). Run `bun test apps/web/src/components/SplitHoldBanner`. Expected: the new test FAILS with 3 reads; every other test of the three suites passes with the host.
- [ ] **Step 2: Implement.** In `run` of `SplitHoldBanner`, delete `await reload();` after `await onChanged();`; the comment over `run` becomes: "A request that works leaves the next read to the page: `onChanged` reads the run and remounts this banner (the pages key it). A refusal that says the run's state moved (409) is followed by a read here, so the pre-fill and the hold shown are current." Run Step 1's command, then `bun test apps/web/src/pages/VrRunSplitHold apps/web/src/pages/RunDetailSplitHold apps/web/src/pages/RunDetail apps/web/src/pages/VrRun`: PASS. A page test that pinned the count of `/split` reads after an answer takes the count less one; say which in the report.
- [ ] **Step 3: Docs.** `docs/agentic_dev/shared/run-split-holds-web.md`, "The banner": `A request that works calls onChanged (the page reads the run again) and then reads the banner again.` becomes `A request that works calls onChanged: the page reads the run again and raises its panelKey, so the banner is mounted anew and reads the hold once; the banner itself reads again only after a 409.` (backticks around `onChanged` and `panelKey`). Run `bun test scripts/agentic-docs.test.ts`: PASS.
- [ ] **Step 4: Commit.**
```bash
git add apps/web/src/components/SplitHoldBanner.tsx apps/web/src/components/SplitHoldBanner.test.tsx apps/web/src/testing/splitHoldBanner.ts docs/agentic_dev/shared/run-split-holds-web.md
git commit -m "fix: the split-hold banner reads once after an answer, by the page's remount"
```

### Task 7: `useHashRoute` parses the address once (D3, #148.7)

`settle` already replaces an address that is not a page, so the `notFound` branch in the hook's `useMemo` can never run, and the hash is parsed twice.

**Files:**
- Modify: `apps/web/src/components/hooks.tsx`

**Interfaces:**
```ts
/** The page of an address; an address that is not a page is replaced by the Dashboard's, adding no history entry. */
function settle(hash: string): PageRoute {
  const route = parseHash(hash);
  if (route.page !== 'notFound') return route;
  window.history.replaceState(null, '', DASHBOARD_HASH);
  return DASHBOARD;
}

export function useHashRoute(): PageRoute {
  const [route, setRoute] = useState(() => settle(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(settle(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
```

- [ ] **Step 1: Run the covering tests.** `bun test apps/web/src/App apps/web/src/routes`. Expected: 0 fail (among them `an address that is not a page, followed while the app is open, opens the Dashboard without a new history entry` and the two `AppBoundary.test.tsx` tests on the card clearing with the address).
- [ ] **Step 2: Implement** as above; drop `useMemo` from the React import when nothing else in the file uses it and `DASHBOARD_HASH` stays for `settle`. The route object is still a new one for every address change (a `hashchange`), which is what `PageErrorBoundary`'s `resetOn` reads.
- [ ] **Step 3: Run Step 1's command and `bun run typecheck`.** Expected: 0 fail; exit 0.
- [ ] **Step 4: Docs.** None: `docs/agentic_dev/shared/web-shell.md` describes the behaviour, which is unchanged, and its `- Code:` line names `useHashRoute` and `settle`, which both stay. Run `bun test scripts/agentic-docs.test.ts`: PASS.
- [ ] **Step 5: Commit.**
```bash
git add apps/web/src/components/hooks.tsx
git commit -m "refactor: useHashRoute parses the address once and drops its unreachable not-found branch"
```

### Task 8: The vision error detail keeps the service's punctuation (D3, #107.8)

**Files:**
- Modify: `packages/ingest/src/chat-call.ts`
- Test: `packages/ingest/test/extract-http-error.test.ts`
- Docs: `docs/agentic_dev/shared/capture-routing.md`

**Interfaces:**
```ts
// One line, key masked before the cap. The service's own punctuation stays: the detail ends the "Original error" line.
export function normalizeErrorText(text: string, apiKey: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  const msg = maskKey(collapsed, apiKey);
  const cps = [...msg];
  return cps.length > MAX_ERROR_MESSAGE ? `${cps.slice(0, MAX_ERROR_MESSAGE - 1).join('')}…` : msg;
}
```
`stripTrailingPunctuation` and `isSentenceEnd` are deleted.

- [ ] **Step 1: Failing tests.** In `packages/ingest/test/extract-http-error.test.ts` change these expectations and names (the inputs stay):
  - `trailing ? and ! are stripped too` becomes `trailing ? and ! are kept`: `'http 404: Did you mean qwen?'`, `'http 404: No!?.'`, `'http 404: ?!.'`.
  - `trailing periods are trimmed; a message of only periods leaves http <status>` becomes `a trailing period is kept, white space after it is not`: `'http 404: Model not found.'` (both inputs), `'http 404: ...'`.
  - In `empty, whitespace-only, unreadable or missing body keeps http <status>`: the hang-up reads `'socket hang up.'`.
  - `a refused connection reads as one sentence without trailing punctuation` becomes `a refused connection reads as the runtime wrote it`: `'ECONNREFUSED: Unable to connect. Is the computer able to access the url?'`.
  - `a thrown message of only punctuation reads as network error` becomes `a thrown message of only white space reads as network error; punctuation alone is kept`: `expect(await detailOf(throwing(' \n '))).toEqual(['http', 'network error'])` and `expect(await detailOf(throwing('...'))).toEqual(['http', '...'])`.
  - In `the whole key and 8+ character runs of it are masked; ...`: the first expectation ends `... at https://x.`.
  - `a mask at the end of the message loses its dots to the punctuation strip` becomes `a mask at the end of the message keeps its dots`: `'http 401: unknown key sk-L....'`, `'http 401: ....'`, `'....'`.
  - In `masking with a key whose windows repeat is linear`: `'http 401: ....'`.
  The three masked values were worked out from `maskKey`'s rule (the key's middle becomes four dots, whatever its length). If a run shows another masked form there, `maskKey`'s output is the right expectation: the point of the test is that nothing after the mask is cut off; say so in the report. Run `bun test packages/ingest/test/extract-http-error`. Expected: FAIL on each changed line.
- [ ] **Step 2: Implement** as above. Run `bun test packages/ingest`: PASS.
- [ ] **Step 3: The rest of the suite.** Run `bun test`. A test elsewhere that pinned a detail without its final `.`, `?` or `!` (the probe of `POST /api/settings/vision-test`, a capture failure notice, a web upload line) takes the service's text as written; change only such expectations and list them in the report. In a test file lane A also edits (`packages/telegram/test/`, the `apps/server/test/wire-capture*` and `capture*` suites), change only the expected detail line and name it in the report, so that the controller watches that merge.
- [ ] **Step 4: No doubled punctuation.** `grep -rn "{detail}" apps/web/src/i18n/en.json packages/telegram/src | grep -v "detail}\"\|detail}'\|detail}\`"` lists the templates in which text follows `{detail}`. For each, find what fills `{detail}`: only the fixed `unparseable` words may (as today for `upload.badExtractUnparseable`, "— {detail}. Try again"), never the `http` or `incompatible` detail of `normalizeErrorText`, which belongs at the end of a line ("Original error: {detail}", `upload.visionOriginalError`, `capture-vision-original-error`). Expected: none takes it. If one does, do not edit it (the Telegram catalogs are lane A's): report the key.
- [ ] **Step 5: Docs.** `docs/agentic_dev/shared/capture-routing.md`, in the paragraph on the masked key: `The mask runs before the 200-character cut; at the very end of the line the dots are trimmed with the sentence punctuation, and at the cut they are cut short.` becomes `The mask runs before the 200-character cut, where the dots may be cut short; nothing else is trimmed, so the detail keeps the service's own punctuation.` `README.md` line 625 says the same of the dots and is lane D's (its plan already rewrites that sentence): name it in the report. Run `bun test scripts/agentic-docs.test.ts`: PASS.
- [ ] **Step 6: Commit.**
```bash
git add packages/ingest/src/chat-call.ts packages/ingest/test/extract-http-error.test.ts docs/agentic_dev/shared/capture-routing.md
git commit -m "refactor: the vision error detail keeps the service's punctuation"
```
(Also stage any test of Step 3 that changed.)

### Task 9: Lane checks and report

- [ ] **Step 1: Run** from the worktree root: `bun test`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts`, `$DB bun test`, `$DB bun scripts/e2e.ts`. Expected: all pass (the smoke may need one rerun for the known flake #258; record it).
- [ ] **Step 2: Sizes.** `wc -l apps/web/src/pages/SettingsDecisions.test.tsx apps/web/src/pages/SettingsInEffect.test.tsx apps/web/src/components/ib/IbPendingPanel.tsx apps/web/src/pages/IbRun.tsx` (each at about 300 or under) and `wc -c docs/agentic_dev/strategies/ib/settles.md docs/agentic_dev/strategies/ib/web-pending.md` (both under 25,600).
- [ ] **Step 3: Report** to the controller:
  - the commits (`git log --oneline chore/leftovers-pr2..HEAD`);
  - every new or changed Korean string for #295 with its key: `ib.undo.bodyManual` (new); `ib.splitMerge.text` and `ib.splitMerge.mergeConfirm` (`로` became `자로`); `settingsVisionTimeoutHint` and `settingsErr.invalid visionTimeoutSec` (the numbers became `{min}` and `{max}`; the shown text is unchanged);
  - for lane D's `README.md`: the Undo question's new sentence for an "Edit and book" settle (Task 1), "Open Pending" landing under the header (Task 3), the Settings page under a board that cannot be read (Task 4), and the masking sentence at line 625 (Task 8);
  - any expected value of an existing test outside this plan that had to change (Tasks 6 and 8), with the reason; any file of another lane that was wanted and not edited.

## Self-review

- Spec coverage: W3 Task 1; W8 Task 2; X3 Task 3; X6 Task 4; U7's time-limit strings Task 5; U7's `SplitHoldBanner` Task 6; D3's `useHashRoute` Task 7; D3's `stripTrailingPunctuation` Task 8. U7's shared VR Pending set-up and D3's `today` props are lane B's.
- The design's "Testing" line for PR 2 ("W3 (Undo text for `manual` only)", "X1 to X7") is met for this lane by Task 1's test of the three kinds, Task 3's page and panel tests and Task 4's four tests.
- Names used across tasks: `refreshKey` (the panel's prop, the fixture's fourth parameter and the page's `pendingKey`) and `reloadOwn` are defined in Task 3; `timeoutRange` in Task 5. Tasks 4 and 5 both edit `onSubmit` of `apps/web/src/pages/Settings.tsx`, in that order: Task 4 the `await reload()`, Task 5 the `catch`.
- No file here is in lane B's "Files owned": `apps/web/src/components/ib/IbPendingPanel.tsx`, `apps/web/src/pages/IbRun.tsx`, `apps/web/src/testing/ibReviewTab.ts` and `apps/web/src/components/ib/IbReviewRead.test.tsx` are this lane's; `apps/web/src/components/ib/IbPendingReview.tsx` and `apps/web/src/components/ib/IbReview.test.tsx` lane B's.
