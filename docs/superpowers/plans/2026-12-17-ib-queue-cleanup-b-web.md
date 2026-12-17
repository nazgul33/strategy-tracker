# IB Queue Cleanup, Part B (Web) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the design's PR B: the IB Fills tab shows each fill's order price and place in the day, and six small web fixes land with it (#260.10, #260.12, #260.13, #260.14, #260.17, #142.4).

**Architecture:** Web only. Every change is inside `apps/web/src/` and reads fields the server already sends (`IbFillDto.orderPrice`, `IbFillDto.dayPart`); no route, no wire type and no server file changes. Each task is one behaviour with its tests and its agent-doc topic file in one commit.

**Tech Stack:** React, TypeScript, Tailwind; tests with `bun test` and happy-dom, each test file next to its component.

**Spec:** `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md` (Cluster 3, "Small items done as they are", call C-k), with `docs/superpowers/decisions/2026-12-17-ib-queue-cleanup.md`.

## Global Constraints

- Work in the worktree root; every path below is relative to it. No database and no server is needed.
- English only in code, comments and docs. Korean appears only as catalog values in `apps/web/src/i18n/ko.json`. No Hanzi and no Cyrillic anywhere.
- All user-facing copy goes through the en/ko catalogs. Both files hold the same keys, in `localeCompare` order (`apps/web/src/catalog.test.ts` checks both).
- Spec anti-goals: nothing books, deletes or clears a fill without the owner's tick; no new Telegram question; no migration. For this part: no change under `apps/server/` or `packages/`.
- PR A runs in parallel and edits `apps/web/src/components/ib/IbPendingPanel.tsx`, `apps/web/src/api.ib.ts` and parts of `docs/agentic_dev/strategies/ib/web-pending.md`. Do not touch the first two. In `web-pending.md` edit only the sections a task names.
- No source or test file over 300 lines.
- A behaviour change updates its topic file in the same commit, in the fact format of `docs/agentic_dev/README.md`: present tense, repo-root paths in backticks, no line numbers, new test files added to the section's `- Tests:` line. A topic file stays under 25600 bytes. `bun test scripts/agentic-docs.test.ts` must pass.
- Commit style `feat|fix|docs|test|refactor|chore:`; stage the explicit paths each task lists.
- The design-record line for this cleanup in `docs/agentic_dev/strategies/ib/history.md` is one line for all four parts and belongs to the controller; no task here adds it.

## Review Focus

1. A save that is refused, or whose cycle-end question is cancelled, must leave the fill dialog dismissible again; a dialog locked for good traps the owner. Tests in Task 6.
2. An order price with a third or fourth decimal is shown unrounded, and a fill with no order price shows an empty cell, not "—" and not "$0.00". Tests in Task 1.
3. "Open Pending" pressed while the Pending tab is already open scrolls and focuses again without a re-read or a remount of the panel. Test in Task 4.
4. An emptied fee stays empty through a later change of the shares and through a refused "Book". Test in Task 2.
5. The not-counted-yet line is on the page exactly once, whether the Pending tab is open or not, and comes back to the Orders panel when the owner leaves the Pending tab. Test in Task 3.

## File map

| File | Tasks | Change |
| --- | --- | --- |
| `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` | 1 | Five new keys |
| `apps/web/src/components/ib/IbFillsPanel.tsx` | 1 | Two columns |
| `apps/web/src/components/ib/IbFillsPanelColumns.test.tsx` (new) | 1 | Column tests |
| `apps/web/src/components/ib/IbAssumedDialog.tsx` | 2, 5 | Fee rule; keyed steps |
| `apps/web/src/components/ib/IbAssumedLine.tsx` | 2 | Fee placeholder |
| `apps/web/src/components/ib/IbOrdersPanel.tsx` | 3 | `hideNotCountedYet` |
| `apps/web/src/pages/IbRun.tsx` | 3, 4 | Passes the prop; `openPending` scrolls and focuses |
| `apps/web/src/pages/IbRunPendingTab.test.tsx` (new) | 3, 4 | Page tests |
| `apps/web/src/components/ib/IbFillDialog.tsx`, `apps/web/src/components/vr/VrDeleteStep.tsx` | 6 | No dismissal while a write runs |
| `apps/web/src/components/ib/IbFillDialogBusy.test.tsx` (new) | 6 | Busy tests |
| `apps/web/src/pages/Dashboard.tsx` | 7 | IB waiting link |
| `docs/agentic_dev/strategies/ib/web-entries.md` | 1, 5, 6 | Fills tab, fill dialog |
| `docs/agentic_dev/strategies/ib/web-pending.md` | 2, 5, 8 | "Edit and book"; the press's words |
| `docs/agentic_dev/strategies/ib/web.md` | 3, 4 | Orders panel; run page |
| `docs/agentic_dev/shared/dashboard.md` | 7 | The page |

## New catalog keys (for #295)

| Key | en | ko |
| --- | --- | --- |
| `ib.colOrderPrice` | Order price | 주문가 |
| `ib.colPlace` | Filled | 체결 시점 |
| `ib.fillPlace.after-close` | after the close | 장 마감 후 |
| `ib.fillPlace.before-close` | before the close | 장 마감 전 |
| `ib.fillPlace.close` | at the close | 장 마감 시 |

No other task adds copy: Task 2 reuses `pendingFeeAuto` ("auto" / "자동").

## Not in this plan

- **#297, the "—" date of `ib-rebook-ends-next-cycle`: already fixed in #296, no code work and no server change.** The press carries the date (`apps/server/src/domain/ib/confirm-checked.ts`: `{ ...key, endsOn: x.endsOn }`; `RefusedKey.endsOn` in `apps/server/src/domain/pending-press.ts`), the page words it (`ibPressErrorText` in `apps/web/src/components/ib/ibReviewAdapter.tsx` reads `refused.endsOn`), and both ends are tested (`apps/server/test/ib-confirm-checked-asks.test.ts`, `apps/web/src/components/ib/ibReviewAdapter.test.ts`). Only two stale doc lines remain; Task 8 fixes them. Nothing moves to part C.
- "Go to pending" after an upload on `#/ib/pending` (the other half of #260.17's source item) stays as it is: the design names only the dashboard link.
- The typed fill dialog (`IbFillDialog`) keeps refilling an emptied fee: call C-k names only "Edit and book", and an edit there always sends the shown fee.

---

### Task 1: The Fills tab shows the order price and the place in the day (Cluster 3)

**Files:**
- Modify: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Modify: `apps/web/src/components/ib/IbFillsPanel.tsx:70-124`
- Create: `apps/web/src/components/ib/IbFillsPanelColumns.test.tsx`
- Modify: `apps/web/src/components/ib/IbFillsPanel.test.tsx:89-97`
- Modify: `docs/agentic_dev/strategies/ib/web-entries.md` (section "The Fills tab and the fill dialog")

**Interfaces:**
- Consumes: `IbFillDto.orderPrice: string | null` (myriadths), `IbFillDto.dayPart: 'before-close' | 'close' | 'after-close'` (`apps/web/src/api.ib.entries.types.ts`); `readPriceUsd(myriadths: string): string` from `apps/web/src/components/pending/pendingText.ts`.
- Produces: test id `ibFillPlace-{fillId}` on the place text.

- [ ] **Step 1: Write the failing tests**

Create `IbFillsPanelColumns.test.tsx` with the harness of `apps/web/src/components/ib/IbFillsPanelSource.test.tsx` (registrator, dynamic imports, `d`, `h`, `mount`, the `/cycles` and `/fills` stub, `afterEach`). Fixture and helpers:

```ts
const fill = (id: number, over: Partial<IbFillDto>): IbFillDto => ({ ...IB_FILLS[0]!, id, cycleSeq: 2, ...over });
// in beforeEach:
fills = [
  fill(41, { side: 'sell', orderKind: 'take-profit', dayPart: 'before-close', orderPrice: '608650' }),
  fill(42, { dayPart: 'close' }), // orderPrice '718000'
  fill(43, { dayPart: 'after-close', orderPrice: null }),
];
const heads = () => [...container.querySelectorAll('thead th')].map((th) => th.textContent);
const cells = (row: number) => [...container.querySelectorAll('tbody tr')[row]!.querySelectorAll('td')].map((td) => td.textContent ?? '');
const place = (id: number) => document.querySelector(`[data-testid="ibFillPlace-${id}"]`)!;
```

```ts
it('heads the table with the order price after the fee and the place after the order', async () => {
  await mount();
  expect(heads()).toEqual(['Date', 'Side', 'Shares', 'Price', 'Fee', 'Order price', 'Row', 'Filled', 'Actions']);
});

it('says where in its day each fill is, the usual place muted', async () => {
  await mount();
  expect([41, 42, 43].map((id) => place(id).textContent)).toEqual(['before the close', 'at the close', 'after the close']);
  expect(place(42).closest('td')!.className).toContain('text-muted-foreground');
  expect(place(41).closest('td')!.className).not.toContain('text-muted-foreground');
  expect(place(41).closest('td')!.className).toContain('whitespace-nowrap');
});

it('shows the order price unrounded, and an empty cell for a fill with none', async () => {
  await mount();
  expect([0, 1, 2].map((row) => cells(row)[5])).toEqual(['$60.865', '$71.80', '']);
});

it('words the two heads and the places in Korean', async () => {
  // LangProvider with localStorage 'st-lang' = 'ko', as "words the badges in Korean" does in IbFillsPanelSource.test.tsx
  expect([heads()[5], heads()[7]]).toEqual(['주문가', '체결 시점']);
  expect([41, 42, 43].map((id) => place(id).textContent)).toEqual(['장 마감 전', '장 마감 시', '장 마감 후']);
});
```

In `IbFillsPanel.test.tsx` replace the two `slice(0, 6)` assertions of the first test:

```ts
expect(r[0]!.slice(0, 8)).toEqual(['2026-12-08', 'Buy', '3', '$71.80', '$0.15', '$71.80', 'Main buy', 'at the close']);
expect(r[1]!.slice(0, 8)).toEqual(['2026-12-01 Cycle 1', 'Sell', '2', '$73.00', '$0.10', '', '—', 'at the close']);
```

- [ ] **Step 2: Run them to see them fail**

Run: `bun test apps/web/src/components/ib/IbFillsPanelColumns.test.tsx apps/web/src/components/ib/IbFillsPanel.test.tsx`
Expected: FAIL (seven heads, no `ibFillPlace-*`).

- [ ] **Step 3: Add the five catalog keys**

The texts are in "New catalog keys" above, the same keys in both files. Placement: `ib.colOrderPrice` then `ib.colPlace` between `ib.colNow` and `ib.colQty`; the three `ib.fillPlace.*` keys (after-close, before-close, close) between `ib.fillDateHint` and `ib.fillSource.assumed`.

- [ ] **Step 4: Add the two columns to `IbFillsPanel`**

Column order: Date, Side, Shares, Price, Fee, **Order price**, Row, **Filled**, Actions.
- Order price: head `t('ib.colOrderPrice')` right-aligned; cell `className={NUM}`, `f.orderPrice === null ? '' : readPriceUsd(f.orderPrice)`, as `VrFillsPanel` does.
- Filled: head `t('ib.colPlace')`; cell class `whitespace-nowrap`, plus `text-muted-foreground` when `f.dayPart === 'close'`; inside it `<span data-testid={`ibFillPlace-${f.id}`}>{t(`ib.fillPlace.${f.dayPart}`)}</span>`.
- Narrow layout: nothing new. The table stays in `TableWrap` (`overflow-x-auto`) and scrolls sideways on a phone, as `VrFillsPanel`'s does; no column is hidden.

- [ ] **Step 5: Run the tests**

Run: `bun test apps/web/src/components/ib apps/web/src/catalog.test.ts`
Expected: PASS.

- [ ] **Step 6: Update `web-entries.md`**

In "The Fills tab and the fill dialog", the column list becomes: Date, Side, Shares, Price, Fee, Order price (`ib.colOrderPrice`: `orderPrice` up to four decimals by `readPriceUsd`, empty when the fill has none), Kind, Filled (`ib.colPlace`: the fill's `dayPart` as "before the close", "at the close" or "after the close", `ib.fillPlace.*`, "at the close" muted), Edit and Delete. Add: the table scrolls sideways on a narrow screen; a wrong place is corrected with Edit and its "Filled after the close" box. Add the new test file to `- Tests:` and `apps/web/src/components/pending/pendingText.ts` (`readPriceUsd`) to `- Code:`.

- [ ] **Step 7: Verify and commit**

Run: `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`. Expected: both pass.

```bash
git add apps/web/src/i18n/en.json apps/web/src/i18n/ko.json apps/web/src/components/ib/IbFillsPanel.tsx apps/web/src/components/ib/IbFillsPanelColumns.test.tsx apps/web/src/components/ib/IbFillsPanel.test.tsx docs/agentic_dev/strategies/ib/web-entries.md
git commit -m "feat: IB Fills tab shows the order price and the place in the day (#260.7, #260.15, #200.10)"
```

---

### Task 2: An emptied fee in "Edit and book" stays empty (#260.10, call C-k)

**Files:**
- Modify: `apps/web/src/components/ib/IbAssumedDialog.tsx:79-89` (`change`)
- Modify: `apps/web/src/components/ib/IbAssumedLine.tsx` (the `feeTouched` comment, the fee `Input`)
- Modify: `apps/web/src/components/ib/IbAssumedDialog.test.tsx:118-128`
- Modify: `docs/agentic_dev/strategies/ib/web-pending.md` (section "\"Edit and book\" lists every order of the day")

**Interfaces:**
- Consumes: nothing new. A blank fee already leaves the request without `fee` (`ibFillChecks` gives `undefined`, `settleFillBody` in `apps/web/src/api.ib.ts` leaves it out) and the server then books the cycle's rate (`withFee`). Only the dialog's refill is wrong.
- Produces: `IbAssumedLineState.feeTouched` now means "the owner edited the fee field, an emptied field too".

- [ ] **Step 1: Write the failing tests** in `IbAssumedDialog.test.tsx`

Change the last two lines of "the fee follows the shares and the price until one is typed" to expect `''` after the fee is cleared, and add:

```ts
it('an emptied fee stays empty through a change of the shares and a refused Book, and is sent as no fee', async () => {
  await mount();
  await h.type('ibAssumedFee-0', '');
  expect(h.value('ibAssumedFee-0')).toBe('');
  expect(inputByTestId('ibAssumedFee-0').placeholder).toBe('auto');
  await h.type('ibAssumedShares-0', '4');
  expect(h.value('ibAssumedFee-0')).toBe('');
  Object.assign(put, { status: 422, json: { error: 'ib-negative-cash' } });
  await h.submit();
  expect(h.value('ibAssumedFee-0')).toBe('');
  expect(fills()).toEqual([{ side: 'buy', shares: 4, price: '60.0000', orderKind: 'main' }, AVERAGE]);
});

it('a fee of zero is typed as 0 and sent', async () => {
  await mount();
  await h.type('ibAssumedFee-0', '0');
  await h.submit();
  expect(fills()[0]).toEqual({ ...MAIN, fee: '0' });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `bun test apps/web/src/components/ib/IbAssumedDialog.test.tsx`
Expected: FAIL (the fee reads `0.21` / `0.13` after it is cleared).

- [ ] **Step 3: Change the rule in `change`**

Any patch that carries `fee` sets `feeTouched` true and keeps the typed text, empty included. A patch of `shares` or `price` recomputes the fee with `autoFeeUsd` only while `feeTouched` is false. A patch of `fee` never recomputes.

- [ ] **Step 4: Fee placeholder in `IbAssumedLine`**

The fee `Input` gets `placeholder={t('pendingFeeAuto')}`. Reword the `feeTouched` comment to the new meaning: an empty fee is sent as none and the server books the automatic one.

- [ ] **Step 5: Run the tests**

Run: `bun test apps/web/src/components/ib`
Expected: PASS.

- [ ] **Step 6: Update `web-pending.md`**

In "\"Edit and book\" lists every order of the day" add one bullet: a line's fee follows its shares and price until the owner edits the fee field; a typed fee stays; an emptied fee stays empty (placeholder "auto", `pendingFeeAuto`) and is sent as no fee, so the server books the cycle's rate; a fee of zero is typed as 0.

- [ ] **Step 7: Verify and commit**

Run: `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`. Expected: both pass.

```bash
git add apps/web/src/components/ib/IbAssumedDialog.tsx apps/web/src/components/ib/IbAssumedLine.tsx apps/web/src/components/ib/IbAssumedDialog.test.tsx docs/agentic_dev/strategies/ib/web-pending.md
git commit -m "fix: an emptied fee in IB \"Edit and book\" stays empty (#260.10)"
```

---

### Task 3: The not-counted-yet line is shown once (#260.12)

**Files:**
- Modify: `apps/web/src/components/ib/IbOrdersPanel.tsx:16-20,49,116-120`
- Modify: `apps/web/src/pages/IbRun.tsx:165`
- Modify: `apps/web/src/components/ib/IbOrdersPanelAssumed.test.tsx`
- Create: `apps/web/src/pages/IbRunPendingTab.test.tsx`
- Modify: `docs/agentic_dev/strategies/ib/web.md` (section "The Orders panel")

**Interfaces:**
- Produces: `IbOrdersPanelProps.hideNotCountedYet?: boolean` (default `false`): the panel leaves its `ibNotCountedYet` line out. The Pending tab keeps its own line, which carries "Edit and book"; `IbPendingPanel.tsx` is not touched.
- Produces for Task 4: `IbRunPendingTab.test.tsx` with `detail` (the run detail the stub answers), `detailGets`, `byId(id)`, `render(props?: { initialTab?: 'pending' })` and `h`.

- [ ] **Step 1: Write the failing tests**

In `IbOrdersPanelAssumed.test.tsx`:

```ts
it('leaves the not-counted-yet line out when the page shows it on the Pending tab', async () => {
  const detail = { ...IB_DETAIL, plan: ibPlan({ notCountedYet: '2026-12-07' }) };
  await act(async () => root.render(d(LangProvider, null, d(IbOrdersPanel, { detail, onChanged: () => {}, hideNotCountedYet: true }))));
  await h.flush();
  expect(notCounted()).toBeNull();
});
```

Create `IbRunPendingTab.test.tsx` with the harness of `apps/web/src/pages/IbRunPending.test.tsx` (its header comment reworded; `detail`, `detailGets`, `routes()` without `post` and `put`, `byId`, `render`, `beforeEach`, `afterEach`):

```ts
it('shows the not-counted-yet line once: in the Orders panel, and on the Pending tab only there', async () => {
  detail = { ...IB_DETAIL, plan: ibPlan({ notCountedYet: '2026-12-09' }) };
  await render();
  const lines = () => [...document.querySelectorAll('[data-testid="ibNotCountedYet"]')];
  expect(lines()).toHaveLength(1);
  expect(byId('ibOrdersPanel')!.contains(lines()[0]!)).toBe(true);

  await h.clickId('ibTab-pending');
  expect(lines()).toHaveLength(1);
  expect(byId('ibPendingPanel')!.contains(lines()[0]!)).toBe(true);

  await h.clickId('ibTab-fills');
  expect(lines()).toHaveLength(1);
  expect(byId('ibOrdersPanel')!.contains(lines()[0]!)).toBe(true);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `bun test apps/web/src/components/ib/IbOrdersPanelAssumed.test.tsx apps/web/src/pages/IbRunPendingTab.test.tsx`
Expected: FAIL (the line is still in the Orders panel; two lines on the Pending tab).

- [ ] **Step 3: Implement**

`IbOrdersPanel` takes `hideNotCountedYet` and renders the line only when it is false. `IbRunPage` passes `hideNotCountedYet={tab === 'pending'}`.

- [ ] **Step 4: Run the tests**

Run: `bun test apps/web/src/components/ib apps/web/src/pages`
Expected: PASS.

- [ ] **Step 5: Update `web.md`**

In "The Orders panel", after the "not counted yet" line's description: the page leaves this line out of the panel while the Pending tab is open (`hideNotCountedYet`), because the tab shows the same line with its "Edit and book", so the line is on the page once. Add both test files to `- Tests:`.

- [ ] **Step 6: Verify and commit**

Run: `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`. Expected: both pass.

```bash
git add apps/web/src/components/ib/IbOrdersPanel.tsx apps/web/src/pages/IbRun.tsx apps/web/src/components/ib/IbOrdersPanelAssumed.test.tsx apps/web/src/pages/IbRunPendingTab.test.tsx docs/agentic_dev/strategies/ib/web.md
git commit -m "fix: IB run page shows the not-counted-yet line once (#260.12)"
```

---

### Task 4: "Open Pending" scrolls to and focuses the tab (#260.13)

**Files:**
- Modify: `apps/web/src/pages/IbRun.tsx:63-66,170-181`
- Modify: `apps/web/src/pages/IbRunPendingTab.test.tsx`
- Modify: `docs/agentic_dev/strategies/ib/web.md` (section "The run page")

**Interfaces:**
- Consumes: the test file and helpers of Task 3; `installScrollShim`, `restoreScrollShim` from `apps/web/src/testing/scrollShim.ts`; `ibAssumedDetail()` from `apps/web/src/testing/ibAssumed.ts`.
- Produces: `openPending()` of `IbRunPage`, the one handler of both banners and of the Cycles tab's link, now also scrolls and focuses.

- [ ] **Step 1: Write the failing tests** in `IbRunPendingTab.test.tsx`

Install the scroll shim in `beforeEach` and restore it in `afterEach`, import `spyOn` from `bun:test`, and add (each test restores its spy in a `finally`, as `apps/web/src/components/NoticeList.test.tsx` does):

```ts
// Which elements were scrolled into view, and the spy that saw the calls.
const watchScroll = () => {
  const scrolled: Element[] = [];
  const spy = spyOn(window.Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
    scrolled.push(this);
  });
  return { scrolled, spy };
};

it('"Open Pending" opens the tab, scrolls it to the middle of the view and focuses it', async () => {
  const { scrolled, spy } = watchScroll();
  try {
    detail = ibAssumedDetail();
    await render();
    await h.click('Open Pending', byId('ibAssumedBanner')!);
    expect(byId('ibPendingPanel')).not.toBeNull();
    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]).toBe(byId('ibTab-pending')!);
    expect(spy).toHaveBeenCalledWith({ block: 'center' });
    expect(document.activeElement).toBe(byId('ibTab-pending'));
  } finally {
    spy.mockRestore();
  }
});

it('"Open Pending" on the open Pending tab scrolls and focuses again, with no re-read and the same panel', async () => {
  const { scrolled, spy } = watchScroll();
  try {
    detail = ibAssumedDetail();
    await render({ initialTab: 'pending' });
    const panel = byId('ibPendingPanel');
    const before = detailGets;
    await h.click('Open Pending', byId('ibAssumedBanner')!);
    expect(byId('ibPendingPanel')).toBe(panel);
    expect(detailGets).toBe(before);
    expect(scrolled).toHaveLength(1);
    expect(document.activeElement).toBe(byId('ibTab-pending'));
  } finally {
    spy.mockRestore();
  }
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `bun test apps/web/src/pages/IbRunPendingTab.test.tsx`
Expected: FAIL (nothing scrolled, focus on the banner's button).

- [ ] **Step 3: Implement in `IbRun.tsx`**

A `useRef<HTMLButtonElement>(null)` on the `ibTab-pending` button. `openPending` keeps its rule (select the tab only when another one is open), then calls on that button `scrollIntoView({ block: 'center' })` and `focus({ preventScroll: true })`. `center`, as `NoticeList` uses, keeps the tab clear of the sticky page header, whose height varies.

- [ ] **Step 4: Run the tests**

Run: `bun test apps/web/src/pages`
Expected: PASS, `IbRunPending.test.tsx` included.

- [ ] **Step 5: Update `web.md`**

In "The run page", the text on "Open Pending" becomes: it opens the Pending tab, scrolls the tab button to the middle of the view and moves focus to it; an open Pending tab stays as it is, with what it shows, and is only scrolled to and focused. Add `apps/web/src/pages/IbRunPendingTab.test.tsx` to `- Tests:`.

- [ ] **Step 6: Verify and commit**

Run: `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`. Expected: both pass.

```bash
git add apps/web/src/pages/IbRun.tsx apps/web/src/pages/IbRunPendingTab.test.tsx docs/agentic_dev/strategies/ib/web.md
git commit -m "fix: IB \"Open Pending\" scrolls to and focuses the tab (#260.13)"
```

---

### Task 5: Focus goes to each dialog step (#260.14)

**Files:**
- Modify: `apps/web/src/components/ib/IbAssumedDialog.tsx:185-215`
- Modify: `apps/web/src/components/ib/IbAssumedDialogBook.test.tsx`
- Modify: `apps/web/src/components/ib/IbFillDialogFocus.test.tsx`
- Modify: `docs/agentic_dev/strategies/ib/web-pending.md` (section "\"Edit and book\" lists every order of the day"), `docs/agentic_dev/strategies/ib/web-entries.md` (section "The Fills tab and the fill dialog")

**Interfaces:**
- Consumes: `Modal` focuses `[data-autofocus]`, else the first control of its body, only when it mounts (`modalInitialFocus` in `apps/web/src/components/Modal.tsx`).

Background: `IbAssumedDialog` returns a `Modal` at the same place for its form and for the nothing-filled question, so React keeps one `Modal`, the pressed button is removed, and focus falls to `<body>`. `IbFillDialog` swaps a `Modal` for a `VrDeleteStep`, a different component, which remounts and focuses already; it only needs a pin.

- [ ] **Step 1: Write the tests**

In `IbAssumedDialogBook.test.tsx`:

```ts
it('moves focus with the step: to Cancel on the nothing-filled question, to "Add a fill" on the way back', async () => {
  await mount(IB_DAY_QUIET);
  await h.submit();
  expect(document.activeElement).toBe(h.button('Cancel'));
  await h.click('Cancel');
  expect(document.activeElement).toBe(elementByTestId('ibAssumedAddLine'));
});
```

In `IbFillDialogFocus.test.tsx` (reword its header comment to include the steps):

```ts
it('moves focus with the step: to Cancel on the delete step, and back to the side select', async () => {
  await mount({ fill: IB_FILLS[0] });
  await h.clickId('ibFillDeleteBtn');
  expect(document.activeElement).toBe(h.button('Cancel'));
  await h.click('Cancel');
  expect(document.activeElement).toBe(elementByTestId('ibFillSideSelect'));
});
```

- [ ] **Step 2: Run them**

Run: `bun test apps/web/src/components/ib/IbAssumedDialogBook.test.tsx apps/web/src/components/ib/IbFillDialogFocus.test.tsx`
Expected: the `IbAssumedDialog` test FAILS (focus is on `<body>`). The `IbFillDialog` test is a pin and is expected to PASS already. If the pin fails, stop and report it: the background above is then wrong, and `IbFillDialog` is not changed in this task.

- [ ] **Step 3: Key the two steps of `IbAssumedDialog`**

`key="nothing"` on the question's `Modal` and `key="form"` on the form's, so a step change remounts the `Modal`. `data-autofocus` on the question's Cancel button. The form needs no mark: it opens on its first control, which is "Add a fill" when the owner comes back from the question (no line exists then).

- [ ] **Step 4: Run the tests**

Run: `bun test apps/web/src/components/ib`
Expected: PASS.

- [ ] **Step 5: Update the docs**

`web-pending.md`, "\"Edit and book\" lists every order of the day": one sentence: the form and the nothing-filled question are two keyed `Modal`s, so each step takes focus as it opens: Cancel on the question, the form's first control on the way back. Add `apps/web/src/components/ib/IbAssumedDialogBook.test.tsx` to `- Tests:` if it is not listed.
`web-entries.md`, "The Fills tab and the fill dialog": the delete step opens with focus on Cancel, and Cancel returns it to the Side select. Add `apps/web/src/components/ib/IbFillDialogFocus.test.tsx` to `- Tests:` if it is not listed.

- [ ] **Step 6: Verify and commit**

Run: `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`. Expected: both pass.

```bash
git add apps/web/src/components/ib/IbAssumedDialog.tsx apps/web/src/components/ib/IbAssumedDialogBook.test.tsx apps/web/src/components/ib/IbFillDialogFocus.test.tsx docs/agentic_dev/strategies/ib/web-pending.md docs/agentic_dev/strategies/ib/web-entries.md
git commit -m "fix: IB \"Edit and book\" moves focus to each step (#260.14)"
```

---

### Task 6: The fill dialog cannot be dismissed while a write runs (#142.4)

**Files:**
- Modify: `apps/web/src/components/ib/IbFillDialog.tsx:116-140,144,237-249`
- Modify: `apps/web/src/components/vr/VrDeleteStep.tsx`
- Create: `apps/web/src/components/ib/IbFillDialogBusy.test.tsx`
- Modify: `docs/agentic_dev/strategies/ib/web-entries.md` (section "The Fills tab and the fill dialog")

**Interfaces:**
- Consumes: `busy` of `useFillWrite`; `Modal`'s `dismissible` (false turns off the backdrop, the ✕ and Escape); `holdNext(method, urlPart): { release }` from `apps/web/src/testing/holdFetch.ts`; `CYCLE_ENDS_BODY` from `apps/web/src/testing/ibCycleEnd.ts`.
- Produces: `VrDeleteStep` prop `dismissible?: boolean`, default `true`. False passes `dismissible={false}` to its `Modal` and disables its Cancel button. The VR callers pass nothing and behave as before.

- [ ] **Step 1: Write the failing tests**

Create `IbFillDialogBusy.test.tsx` with the harness of `apps/web/src/components/ib/IbFillDialogFocus.test.tsx` and these routes and helpers:

```ts
const post = { method: 'POST' as const, url: '/fills', status: 201, json: { id: 13 } as unknown };
const put = { method: 'PUT' as const, url: '/fills/', status: 204, json: undefined as unknown };
const del = { method: 'DELETE' as const, url: '/fills/', status: 204, json: undefined as unknown };
// beforeEach: Object.assign(post, { status: 201, json: { id: 13 } }); installFetchStub([post, put, del]); closed = 0;
const cross = () => document.querySelector('[role="dialog"] button[aria-label="Cancel"]') as HTMLButtonElement;
const backdrop = () => act(async () => (document.querySelector('[role="dialog"]') as HTMLElement).click());
const fillIn = async () => {
  await h.type('ibFillSharesInput', '3');
  await h.type('ibFillPriceInput', '71.80');
};
const finish = async (held: { release: () => void }) => {
  await act(async () => held.release());
  await h.flush();
};
```

```ts
it('an add cannot be dismissed while it runs, and closes when it ends', async () => {
  await mount();
  await fillIn();
  const held = holdNext('POST', '/fills');
  await h.submit();
  expect(h.button('Cancel').disabled).toBe(true);
  expect(cross().disabled).toBe(true);
  await backdrop();
  expect(closed).toBe(0);
  await finish(held);
  expect(closed).toBe(1);
});

it('an edit that runs also rests the Delete button', async () => {
  await mount({ fill: IB_FILLS[0] });
  const held = holdNext('PUT', '/fills/');
  await h.click('Save');
  expect((elementByTestId('ibFillDeleteBtn') as HTMLButtonElement).disabled).toBe(true);
  expect(h.button('Cancel').disabled).toBe(true);
  await finish(held);
  expect(closed).toBe(1);
});

it('the delete step cannot be dismissed while the delete runs', async () => {
  await mount({ fill: IB_FILLS[0], startOnDelete: true });
  const held = holdNext('DELETE', '/fills/');
  await h.click('Delete for real');
  expect(h.button('Cancel').disabled).toBe(true);
  expect(cross().disabled).toBe(true);
  await backdrop();
  expect(closed).toBe(0);
  await finish(held);
  expect(closed).toBe(1);
});

it('a refused save leaves the dialog dismissible again', async () => {
  Object.assign(post, { status: 422, json: { error: 'ib-negative-cash' } });
  await mount();
  await fillIn();
  await h.submit();
  expect(h.button('Cancel').disabled).toBe(false);
  expect(cross().disabled).toBe(false);
  await backdrop();
  expect(closed).toBe(1);
});

it('a cancelled cycle-end question leaves the dialog dismissible again', async () => {
  Object.assign(post, { status: 409, json: CYCLE_ENDS_BODY });
  await mount();
  await fillIn();
  await h.submit();
  await h.click('Cancel', elementByTestId('ibCycleEnd'));
  expect(h.button('Cancel').disabled).toBe(false);
  expect(cross().disabled).toBe(false);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `bun test apps/web/src/components/ib/IbFillDialogBusy.test.tsx`
Expected: the first three FAIL (Cancel and ✕ enabled, the backdrop closes); the last two pass already and guard the change.

- [ ] **Step 3: Implement**

- `VrDeleteStep`: the `dismissible` prop as in Interfaces.
- `IbFillDialog`: `dismissible={!busy}` on the form's `Modal` and on `VrDeleteStep`; `disabled={busy}` on the form's Cancel and on `ibFillDeleteBtn`, as `IbCashDialog` does for its Cancel.

- [ ] **Step 4: Run the tests**

Run: `bun test apps/web/src/components/ib apps/web/src/components/vr`
Expected: PASS.

- [ ] **Step 5: Update `web-entries.md`**

In "The Fills tab and the fill dialog", next to "Escape does not close it": while a save or a delete runs nothing closes the dialog: the backdrop and the ✕ are off, and Cancel and Delete are disabled (`dismissible`), the delete step included (`VrDeleteStep`'s `dismissible`); a refusal or a cancelled question gives them back. Add `apps/web/src/components/vr/VrDeleteStep.tsx` (`VrDeleteStep`) to `- Code:` and the new test file to `- Tests:`.

- [ ] **Step 6: Verify and commit**

Run: `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`. Expected: both pass.

```bash
git add apps/web/src/components/ib/IbFillDialog.tsx apps/web/src/components/vr/VrDeleteStep.tsx apps/web/src/components/ib/IbFillDialogBusy.test.tsx docs/agentic_dev/strategies/ib/web-entries.md
git commit -m "fix: IB fill dialog cannot be dismissed while a write runs (#142.4)"
```

---

### Task 7: The dashboard's IB link opens the run's Pending tab (#260.17)

**Files:**
- Modify: `apps/web/src/pages/Dashboard.tsx:52`
- Modify: `apps/web/src/pages/Dashboard.test.tsx:100-104`
- Modify: `docs/agentic_dev/shared/dashboard.md` (section "The page")

**Interfaces:**
- Consumes: the address `#/ib/<id>?tab=pending`, which `parseHash` already reads as the run page on its Pending tab. An IB row's `waiting` is its open assumed days plus its waiting rows, and both are on that tab.

- [ ] **Step 1: Change the test**

In `Dashboard.test.tsx` rename the test to `'an IB row reads Cash and links to #/ib/<id>; its waiting count links to the run\'s Pending tab, and zero renders nothing'` and change its first assertion:

```ts
expect(q('dashWaiting-infinite-buying-302')?.getAttribute('href')).toBe('#/ib/302?tab=pending');
```

- [ ] **Step 2: Run it to see it fail**

Run: `bun test apps/web/src/pages/Dashboard.test.tsx`
Expected: FAIL (`#/ib/pending`).

- [ ] **Step 3: Implement**

In `STRATEGY_VIEW['infinite-buying']`: `waitingHref: (id) => `#/ib/${id}?tab=pending``, as the VR entry does.

- [ ] **Step 4: Run the tests**

Run: `bun test apps/web/src/pages`
Expected: PASS.

- [ ] **Step 5: Update `dashboard.md`**

In "The page", the list of where a waiting count links becomes: `#/mr/pending`, the VR run's Pending tab (`#/vr/<id>?tab=pending`), the IB run's Pending tab (`#/ib/<id>?tab=pending`).

- [ ] **Step 6: Verify and commit**

Run: `bun run typecheck` and `bun test scripts/agentic-docs.test.ts`. Expected: both pass.

```bash
git add apps/web/src/pages/Dashboard.tsx apps/web/src/pages/Dashboard.test.tsx docs/agentic_dev/shared/dashboard.md
git commit -m "fix: the dashboard's IB waiting count opens the run's Pending tab (#260.17)"
```

---

### Task 8: The stale "—" note of `ib-rebook-ends-next-cycle` (#297), and the final check

**Files:**
- Modify: `docs/agentic_dev/strategies/ib/web-pending.md` (section "The press, its words and its asks")
- Modify: `docs/superpowers/followups/2026-12-14-confirm-checked-followups.md` (the line "IB web (task I5): a refused line of a press carries no date for `ib-rebook-ends-next-cycle` ...")

No code changes: see "Not in this plan".

- [ ] **Step 1: See the pin pass**

Run: `bun test apps/web/src/components/ib/ibReviewAdapter.test.ts`
Expected: PASS, including "a rebook that would end the next cycle names the morning it ends on, in both languages".

- [ ] **Step 2: Fix the two lines**

`web-pending.md`: the end of the sentence on `ibPressErrorText` becomes: "`ib-run-closed-after` the day the run closed from `closedOn`, `ib-rebook-ends-next-cycle` the morning the next cycle would end on from `endsOn`; a key that carries neither date says "—"."
Followups file: mark the line as that file marks fixed items: "IB web (task I5), FIXED (in #296): a refused line of a press carries `endsOn` for `ib-rebook-ends-next-cycle`, and the page words it with that date."

- [ ] **Step 3: Run the whole check**

Run: `bun test apps/web`, then `bun run typecheck`, then `bun test scripts/agentic-docs.test.ts`.
Expected: all pass, with no file of this plan over 300 lines and no topic file over 25600 bytes.

- [ ] **Step 4: Commit**

```bash
git add docs/agentic_dev/strategies/ib/web-pending.md docs/superpowers/followups/2026-12-14-confirm-checked-followups.md
git commit -m "docs: the press words ib-rebook-ends-next-cycle with its date (#297)"
```
