# Leftovers cleanup, PR 2 lane B: the pending review — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the pending-review items of PR 2: W1 (#301.5), W4 (#297.16), W5 (#297.8), W6 (#297.19), W7 (#297.30), X1 (#297.12 to #297.14), X2 (#297.15), X4 (#301.c1), U3 (#297.21, #297.22), D3's `today` props (#297.26), U7's shared VR Pending test set-up (#148.11) and the docs item #301.4.

**Architecture:** Small local changes on the shared view and press, no migration. The pairing (`pairGroup`) reports linked rows it could not place, and `linesOf` makes them hand only (W7); the IB view keeps a marked row apart from a fill a screenshot booked (X4); the press's cycle-end refusal carries its days on the first refused key (W1); the VR mark tag carries the cited order price (W4). On the web: two new hand-only reasons (W5, W7), one head note (W6), a press result that keeps the first press's days, can be dismissed and takes focus (X1), a VR Pending page that reads each run's view on its own (X2), run heads that say what a run holds (U3), and two clean-ups (D3, U7).

**Tech Stack:** Bun + TypeScript; Hono server with the in-memory fakes; React web app tested with bun:test and happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (section "PR 2"), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

**Index plan:** `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2.md`. **Branch and worktree:** `chore/leftovers-pr2-b`, in its own worktree from `chore/leftovers-pr2`; merged back by the controller.

## Files owned

- Core: `packages/core/src/pending-pairing.ts`, `packages/core/test/pending-pairing.test.ts`.
- Server: `apps/server/src/domain/pending-view.ts`, `apps/server/src/domain/pending-press.ts`, `apps/server/src/domain/mr-pending-view.ts`, `apps/server/src/domain/vr/pending-view.ts`, `apps/server/src/domain/ib/pending-view.ts`, `apps/server/src/domain/ib/confirm-checked.ts`, `apps/server/src/domain/ib/confirm-checked-assumed.ts`, `apps/server/src/domain/ib/confirm-checked-names.ts`; tests `apps/server/test/vr-pending-view.test.ts`, `apps/server/test/mr-pending-view.test.ts`, `apps/server/test/ib-pending-twins.test.ts`, `apps/server/test/ib-confirm-checked-asks.test.ts`, `apps/server/test/ib-confirm-checked-ends.test.ts`, `apps/server/test/http-ib-fills-one-step.test.ts`.
- Web: everything under `apps/web/src/components/pending/`; `apps/web/src/components/ib/ibReviewAdapter.tsx`, `apps/web/src/components/ib/ibReviewAdapter.test.ts`, `apps/web/src/components/ib/cycleEndText.ts`, `apps/web/src/components/ib/IbPendingReview.tsx`, `apps/web/src/components/ib/IbReview.test.tsx`; `apps/web/src/components/vr/VrPendingPanel.tsx`, `apps/web/src/components/vr/vrReviewAdapter.tsx`, `apps/web/src/components/vr/VrPendingPanel.test.tsx`, `apps/web/src/components/vr/VrPendingPanelStale.test.tsx`; `apps/web/src/pages/VrPending.tsx`, `apps/web/src/pages/VrPending.test.tsx`, `apps/web/src/pages/VrPendingUpload.test.tsx`; `apps/web/src/components/forms/MrPendingReview.tsx`, `apps/web/src/components/forms/MrReviewPages.test.tsx`; `apps/web/src/testing/pendingReviewPage.ts`, `apps/web/src/testing/vrPending.ts`, `apps/web/src/testing/mrPending.ts`, the new `apps/web/src/testing/vrPendingPage.ts`.
- Lane C's, not edited here: `apps/web/src/components/ib/IbPendingPanel.tsx`, `apps/web/src/pages/IbRun.tsx`, `apps/web/src/testing/ibReviewTab.ts`, `apps/web/src/components/ib/IbReviewRead.test.tsx`.
- Shared by section: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json` (keys `pendingView.why.*`, `pendingView.ib.noCloseRows`, `pendingView.mr.held`, `vr.pendingHeld`), and the doc sections each task names in `docs/agentic_dev/shared/pending-review.md`, `docs/agentic_dev/shared/pending-review-web.md`, `docs/agentic_dev/shared/pending-review-web-result.md`, `docs/agentic_dev/strategies/ib/confirm-checked.md`, `docs/agentic_dev/strategies/ib/web-pending.md` (the view's sections and the third Known limits bullet; lane C edits the Pending tab's section and the first bullet), `docs/agentic_dev/strategies/vr/web-pending.md`, `docs/agentic_dev/strategies/vr/confirm-checked.md`, `docs/agentic_dev/strategies/mr/web-pending.md`, `docs/agentic_dev/strategies/mr/confirm-checked.md`, `docs/agentic_dev/strategies/mr/api.md`, `docs/agentic_dev/testing/unit-and-db.md`.

## Global Constraints

- Every constraint of the index plan (`docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr2.md`) holds.
- Commands run from the lane's worktree root. `$DB` is `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test`. A `bun test` filter is a path substring.
- The design's strings are used verbatim (en): W5 `this correction would cross another line: dismiss it and take the screenshot again`; W6 `No close stored yet: booking a row settles this day now, and its other orders count as not filled`. W1 adds no new reason words: it reuses `ibErr.ib-cycle-end-blocked` and `ib.cycleEnd.why.*`.
- Every new string gets a first Korean version in the same commit; the lane's report lists each for #295 (Task 12).
- A catalog key goes next to its siblings by name (both catalogs are sorted), never at the end of the file.
- `docs/agentic_dev/strategies/ib/confirm-checked.md` is at 25,025 of 25,600 bytes. Tasks 2 and 3 add about 300 bytes in total, with the texts given. If the file would pass 25,500, stop and report: a split needs a row in `docs/agentic_dev/strategies/ib/README.md`, which is lane D's.
- `docs/agentic_dev/strategies/mr/api.md` is at 24,598: Task 11 adds 16 bytes to one row, nothing else.
- `apps/web/src/components/pending/PendingReview.tsx` is 293 lines: Task 8 keeps it at or under 300 (it moves the run head out, as written there).
- A group's version (`groupVersion`) hashes `handOnly` and the tags: W7 and W4 change the version only of a group that holds a linked row with no line or a mark that cites an order price. A page open across the deploy answers one press of such a group "Changed: read again"; nothing else changes.
- Nothing is cleared, booked or ticked for the owner by a rule of this lane (call L-j): W7 and X4 only take a box out of the buttons' reach.

## Review Focus

1. A row the app cannot place is hand only with its reason, and the buttons and an untouched press leave it alone: a linked row whose fill is on another line (Task 1: `vr-pending-view.test.ts`, "a second row that updates the same fill"), a marked twin beside the fill its twin booked (Task 2: `ib-pending-twins.test.ts`, case (i), where an empty press clears 0), a crossed MR correction (Task 5: `pendingReviewText.test.ts`). MR's second correction on one fill stays greyed `correction-unpaired` with no hand-only reason (Task 1, `mr-pending-view.test.ts`).
2. A second press that fails after a first one succeeded keeps the first press's days with the failure under them, in the result and in the popup; Dismiss clears both; focus goes to "Confirm checked", else to the result box, else to the view, never to `<body>` (Task 8, `PendingReviewResult.test.tsx`).
3. One VR run whose view fails shows its error and Retry in its own block, keeps its Rejected and Set aside lists, and the other runs draw and can be pressed; a tab whose first read fails keeps its lists (Task 10, `VrPending.test.tsx`, `VrPendingPanelStale.test.tsx`).
4. The cycle-end refusal names its days once per refused day: on the first refused key, in the result and the popup, with every other key held by it; an answer with no `days` (an older server) reads as today (Task 3, `ib-confirm-checked-asks.test.ts`, `ibReviewAdapter.test.ts`, `IbReview.test.tsx`).
5. The MR Pending page no longer reads `GET /api/runs`, and the edit dialog still shows the automatic fee at the row's own run's cost; a run whose state cannot be read has a head with no holdings (Task 11, `MrReviewPages.test.tsx`, `mr-pending-view.test.ts`).

## Controller rulings (2026-12-20)

- W1: the days go on the first refused key only, every other key held by it (Task 3 as written): the days show once per refused day with no de-duplication on the web.
- X2: a run whose view fails on a page re-read loses its hand ticks until Retry (Task 10 as written, stated in the doc); keeping the last groups is not built (rule 6).
- X4: a marked re-read of a fill a screenshot booked is no longer cleared by the press; the owner rejects it (Task 2 as written; call L-j, the safe direction).
- U3: `held` is `{ buckets, total, shares }`, the shares from `heldShares`; the heads read "2/5 buckets held · 20 sh" and "holds 179 sh · Pool $864.46".
- W1's HTTP test takes the `why` the error carries (Task 3 Step 1 as written).

---

### Task 1: A linked row with no line is hand only (W7, #297.30)

**Files:**
- Modify: `packages/core/src/pending-pairing.ts`, `apps/server/src/domain/pending-view.ts`, `apps/server/src/domain/mr-pending-view.ts`, `apps/web/src/components/pending/pendingViewTypes.ts`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: `packages/core/test/pending-pairing.test.ts`, `apps/server/test/vr-pending-view.test.ts`, `apps/server/test/mr-pending-view.test.ts`, `apps/web/src/components/pending/pendingReviewText.test.ts`
- Docs: `docs/agentic_dev/shared/pending-review.md`

**Interfaces:**
```ts
// packages/core/src/pending-pairing.ts
/** elsewhere: left keys whose link names an item that is not among the rights, that an earlier link took, or that the row is held apart from. They stay `new`. */
export interface PairResult { lines: PairLine[]; why: PairWhy[]; crossed: string[]; elsewhere: string[] }
// apps/server/src/domain/pending-view.ts and apps/web/src/components/pending/pendingViewTypes.ts
export type HandOnly = 'marked' | 'undated' | 'not-judged' | 'crossed' | 'assumed-day-fill' | 'from-screenshot' | 'linked-elsewhere'   // HandOnlyWire the same
```
Catalog (after `pendingView.why.fromScreenshot`): `pendingView.why.linkedElsewhere`, en `it updates a booked fill that is on another line or not in this day: tick it by hand`, ko `다른 줄에 있거나 이 날에 없는 기록된 체결을 갱신하는 행: 직접 선택하세요`.

- [ ] **Step 1: Failing core test.** In `packages/core/test/pending-pairing.test.ts`, in `a linked left whose link is taken or missing stays new`, add `expect(taken.elsewhere).toEqual(['L2'])` and `expect(gone.elsewhere).toEqual(['L1'])`, and a third case: `const apart = pairGroup('buy', [{ ...item('L1', 100_000n, 5, null, null, 'R1'), apart: ['R1'] }], [item('R1', 100_000n, 5)])`, `expect(apart.elsewhere).toEqual(['L1'])`. In `a linked left whose link would cross a link stays new, never pairs elsewhere, and is crossed`, add `expect(res.elsewhere).toEqual([])`. In `a link pairs before order keys`, add `expect(res.elsewhere).toEqual([])`. Run `bun test packages/core/test/pending-pairing`. Expected: FAIL, `elsewhere` is undefined.
- [ ] **Step 2: Implement the pairing.** In step 1b of `pairGroup`: `const elsewhere: string[] = []` beside `crossed`; the early return `if (r < 0 || !rightFree[r] || held(a, rights[r]!)) return` becomes a block that pushes `a.key` to `elsewhere` first; the function returns `{ lines, why, crossed, elsewhere }`. The step's comment gains "(`elsewhere`)" after "with its link taken". Run the test: PASS.
- [ ] **Step 3: Failing server tests.** In `apps/server/test/vr-pending-view.test.ts`, after `a row that updates a fill pairs with it by the ruling-14 link`:
```ts
  test('a second row that updates the same fill finds it taken: it stays new and is hand only linked-elsewhere (W7)', async () => {
    const t = await setup()
    const old = await fill(t, { shares: 4, price: 451_500n, source: 'capture', ...ID })
    await t.s.f.repos.vrCaptureShownRepo.insertMany([8, 9].map((captureId) => ({ captureId, runId: t.id, filledOn: DAY, side: 'buy' as const, fillId: old, updates: true })))
    const first = await t.seed({ captureId: 8, shares: 7, price: 451_500n, ...ID })
    const second = await t.seed({ captureId: 9, shares: 10, price: 451_500n, ...ID })
    const [g] = await groups(t)
    const of = (id: number) => g!.lines.find((l) => l.left?.key === `L${id}`)!
    expect(of(first)).toMatchObject({ kind: 'update', right: { key: `R${old}` } })
    expect(of(second)).toMatchObject({ kind: 'new', right: null, left: { handOnly: 'linked-elsewhere', disabled: null } })
  })
```
In `apps/server/test/mr-pending-view.test.ts`, `two open corrections on one fill: ...`, add `expect(lineOf(g, `C${second}`).left!.handOnly).toBeNull()`. Run `bun test vr-pending-view mr-pending-view`. Expected: the VR test FAILS (`handOnly` null); the MR line passes already.
- [ ] **Step 4: Implement the view.** `HandOnly` gains `'linked-elsewhere'`. In `linesOf`: `const elsewhere = new Set(result.elsewhere)` beside `crossed`; after `if (crossed.has(line.left.key)) line.left.handOnly = 'crossed'` add `else if (elsewhere.has(line.left.key) && line.left.handOnly === null && line.left.disabled === null) line.left.handOnly = 'linked-elsewhere'`. The doc comment of `linesOf` gains "a left row whose link found no line is hand only". In `apps/server/src/domain/mr-pending-view.ts`, the loop that greys a second correction sets both: `line.left.disabled = 'correction-unpaired'` and `line.left.handOnly = null` (a greyed box has no hand-only reason, and MR's versions stay as they are). Run Step 3's command and `bun test mr-confirm-checked`: PASS.
- [ ] **Step 5: Web.** `HandOnlyWire` gains `'linked-elsewhere'`; add the catalog key to both files. In `apps/web/src/components/pending/pendingReviewText.test.ts` add:
```ts
describe('handOnlyText for a linked row with no line', () => {
  test('says where its fill is, in both languages', () => {
    expect(handOnlyText(t, 'linked-elsewhere')).toBe('it updates a booked fill that is on another line or not in this day: tick it by hand');
    expect(handOnlyText(ko, 'linked-elsewhere')).toBe('다른 줄에 있거나 이 날에 없는 기록된 체결을 갱신하는 행: 직접 선택하세요');
  });
});
```
(`handOnlyText` already words a reason by `camel(why)`.) Run `bun test apps/web/src/components/pending apps/web/src/i18n` and `bun run typecheck`: PASS.
- [ ] **Step 6: Docs.** `docs/agentic_dev/shared/pending-review.md`: in "Pairing is one pure function", after the sentence on `crossed`, add `` `elsewhere` lists the linked left keys whose link is not among the rights, was taken by an earlier link, or is held apart: they stay `new`. ``; in "linesOf pairs a view's items and sets the shared flags" add `` A left row in `elsewhere` that is neither greyed nor hand only for another reason is hand only `linked-elsewhere` (VR: a second row that updates one fill). MR greys its second correction `correction-unpaired` instead. ``; in "Greyed and hand-only boxes" add `linked-elsewhere` to the list of reasons with its English text. Run `bun test scripts/agentic-docs.test.ts`: PASS.
- [ ] **Step 7: Commit.**
```bash
git add packages/core/src/pending-pairing.ts packages/core/test/pending-pairing.test.ts apps/server/src/domain/pending-view.ts apps/server/src/domain/mr-pending-view.ts apps/server/test/vr-pending-view.test.ts apps/server/test/mr-pending-view.test.ts apps/web/src/components/pending/pendingViewTypes.ts apps/web/src/components/pending/pendingReviewText.test.ts apps/web/src/i18n/en.json apps/web/src/i18n/ko.json docs/agentic_dev/shared/pending-review.md
git commit -m "fix: a linked row whose fill is on another line is ticked by hand only"
```

### Task 2: A marked twin stays apart from the fill its twin booked (X4, #301.c1; docs #301.4)

**Files:**
- Modify: `apps/server/src/domain/ib/pending-view.ts`
- Test: `apps/server/test/ib-pending-twins.test.ts`
- Docs: `docs/agentic_dev/strategies/ib/confirm-checked.md`

**Interfaces:** none new. In `ibViewRead`, `apartOf` becomes:
```ts
        // Rule 4: a look-alike with an order price missing on either side is never paired, unless the owner typed the fill. X4: nor is a marked
        // row paired with a look-alike a screenshot booked, whatever the order prices: the second twin of an order is the owner's to tick.
        const marked = (item: ViewItem): boolean => item.view.tags.some((t) => t.t === 'mark')
        const apartOf = (item: ViewItem): string[] => sideFills
          .filter((f) => looksAlike(item.view, f) && !ownerTyped(f, settled) && (item.orderKey === null || fillKey(f) === null || (marked(item) && f.source === 'capture')))
          .map((f) => `R${f.id}`)
```
The cost, to state in the doc: a marked row that re-reads a fill a screenshot already booked no longer pairs `same`, so the press does not clear it; the owner rejects it.

- [ ] **Step 1: Failing test.** In `apps/server/test/ib-pending-twins.test.ts`, after case (h) of the first `describe`:
```ts
  test('(i) twins with the same known order price, booked one at a time: the marked twin stays new and hand only beside the fill its twin booked, an untouched press clears nothing, a hand tick books it', async () => {
    const t = await bothBuys()
    const read = { side: 'buy', ticker: A_TICKER, shares: 12, price: '30.00', date: A_DAY, orderPrice: '31.40' } as const
    expect(await intake(t, [read, read])).toMatchObject({ waiting: 2, possibleDuplicates: 1 })
    const rows = await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')
    const plain = rows.find((r) => r.dupPrice === null)!.id
    const marked = rows.find((r) => r.dupPrice !== null)!.id
    const p = pressTools(t)
    expect((await p.press({ [A_DAY]: { take: [L(plain)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
    const fill = t.f.ib.fills.find((f) => f.source === 'capture')!
    const [g] = await p.groups()
    expect(lines(g!)).toEqual([['new', L(marked), null], ['booked-only', null, R(fill.id)]])
    expect(g!.lines[0]!.left!.handOnly).toBe('marked')
    expect((await p.press({})).days[0]).toMatchObject({ booked: 0, cleared: 0 })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, marked))!.status).toBe('pending')
    expect((await p.press({ [A_DAY]: { take: [L(marked)] } })).days[0]).toMatchObject({ status: 'done', booked: 1, cleared: 0 })
    expect(t.f.ib.fills.filter((f) => f.source === 'capture').map((f) => [f.shares, f.price])).toEqual([[12, 300_000n], [12, 300_000n]])
  })

  test('(j) the marked twin booked alone: the other row pairs same with that fill and is cleared (the owner judged the two one fill)', async () => {
    const t = await bothBuys()
    const read = { side: 'buy', ticker: A_TICKER, shares: 12, price: '30.00', date: A_DAY, orderPrice: '31.40' } as const
    await intake(t, [read, read])
    const rows = await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')
    const plain = rows.find((r) => r.dupPrice === null)!.id
    const marked = rows.find((r) => r.dupPrice !== null)!.id
    const p = pressTools(t)
    expect((await p.press({ [A_DAY]: { take: [L(marked)] } })).days[0]).toMatchObject({ status: 'done', booked: 1 })
    const fill = t.f.ib.fills.find((f) => f.source === 'capture')!
    expect(lines((await p.groups())[0]!)).toEqual([['same', L(plain), R(fill.id)]])
  })
```
Run `bun test ib-pending-twins`. Expected: (i) FAILS at the `lines` assertion (today `[['same', L(marked), R(fill.id)]]`). (j) documents today's behaviour and the design's call: if its first press already clears the plain row (`cleared: 1`, no group left), assert that instead: `expect(await p.groups()).toEqual([])` and the plain row's status `cleared`; keep the name. If the intake counts differ from `{ waiting: 2, possibleDuplicates: 1 }`, stop and report: the twin mark is the premise of X4.
- [ ] **Step 2: Implement** the `apartOf` change above. Run `bun test ib-pending-twins ib-pending-view ib-confirm-checked`: PASS, with no other expected value changed. A test that fails here pinned the old pairing of a marked row with a screenshot-booked look-alike: report it before changing it.
- [ ] **Step 3: Docs.** `docs/agentic_dev/strategies/ib/confirm-checked.md`:
  - "A day with screenshot rows pairs its rows with the day's booked fills": `Look-alikes with equal known order prices, and pairs that only resemble each other, pair as before.` becomes `Look-alikes with equal known order prices pair as before, but a marked row never pairs with a look-alike a screenshot booked (source capture): the second twin of an order stays new, hand only marked. Pairs that only resemble each other pair as before.` (with backticks around `capture`, `new` and `marked`).
  - "Known limits", second bullet, whole: `- Of two equal rows of one order with the same known order price the intake marks the second. Booked alone, the marked twin leaves the other row to pair same with its fill and be cleared: the owner judged the two one fill. A marked re-read of a fill a screenshot booked is no longer cleared by the press: reject it. [Decisions](../../../superpowers/decisions/2026-12-17-ib-queue-cleanup.md).` (backticks around `same`).
  - "Known limits", first bullet (#301.4): append ` [Decisions](../../../superpowers/decisions/2026-12-17-ib-queue-cleanup.md).`
  Run `wc -c docs/agentic_dev/strategies/ib/confirm-checked.md` (expected under 25,300) and `bun test scripts/agentic-docs.test.ts`: PASS.
- [ ] **Step 4: Commit.**
```bash
git add apps/server/src/domain/ib/pending-view.ts apps/server/test/ib-pending-twins.test.ts docs/agentic_dev/strategies/ib/confirm-checked.md
git commit -m "fix: a marked IB twin is not cleared against the fill its twin booked"
```

### Task 3: The press's cycle-end refusal names its days (W1, #301.5)

**Files:**
- Modify: `apps/server/src/domain/pending-press.ts`, `apps/server/src/domain/ib/confirm-checked-names.ts`, `apps/server/src/domain/ib/confirm-checked.ts`, `apps/server/src/domain/ib/confirm-checked-assumed.ts`, `apps/web/src/components/pending/pendingViewTypes.ts`, `apps/web/src/components/ib/cycleEndText.ts`, `apps/web/src/components/ib/ibReviewAdapter.tsx`, `apps/web/src/components/pending/ConfirmCheckedResult.tsx`, `apps/web/src/components/pending/ConfirmCheckedAlert.tsx`
- Test: `apps/server/test/ib-confirm-checked-asks.test.ts`, `apps/server/test/ib-confirm-checked-ends.test.ts`, `apps/server/test/http-ib-fills-one-step.test.ts`, `apps/web/src/components/ib/ibReviewAdapter.test.ts`, `apps/web/src/components/ib/cycleEndText.test.ts`, `apps/web/src/components/ib/IbReview.test.tsx`
- Docs: `docs/agentic_dev/strategies/ib/confirm-checked.md`, `docs/agentic_dev/shared/pending-review-web-result.md`

**Interfaces:**
```ts
// apps/server/src/domain/pending-press.ts (type import from './ib/write-errors')
export interface RefusedKey { key: string; error: string; by?: string; on?: string; closedOn?: string; endsOn?: string; days?: IbCycleEndBlockedDay[] }
// apps/server/src/domain/ib/confirm-checked-names.ts
/** A day whose cycle end cannot be booked: the first key carries the code and the days that block the end, every other key is held by it. */
export function endBlocked(e: IbCycleEndBlockedError, keys: readonly string[]): DayRefused
// apps/web/src/components/pending/pendingViewTypes.ts
export interface RefusedKeyWire { key: string; error: string; by?: string; on?: string; closedOn?: string; endsOn?: string; days?: { date: string; why: string; flag?: string }[] }
// apps/web/src/components/ib/cycleEndText.ts
/** One line per day that blocks a cycle end; a reason this version does not know is the date alone. */
export function cycleEndBlockedLines(t: Translate, days: readonly { date: string; why: string }[]): string[]
// apps/web/src/components/ib/ibReviewAdapter.tsx
export function ibPressErrorText(t: Translate, code: string, refused: Pick<RefusedKeyWire, 'on' | 'closedOn' | 'endsOn' | 'days'> = {}): string
```
`endBlocked`: `new DayRefused(keys.length === 0 ? [] : heldBy(new Map([[keys[0]!, e.kind]]), keys).map((r): RefusedKey => (r.error === e.kind ? { ...r, days: e.days } : r)), e.kind)`.

- [ ] **Step 1: Failing server tests.** In `apps/server/test/ib-confirm-checked-asks.test.ts`: in `a blocked end refuses the day ib-cycle-end-blocked, whatever is accepted` the refused key becomes `{ key: L(sell), error: 'ib-cycle-end-blocked', days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] }`; add beside it:
```ts
  test('endBlocked: the first key carries the code and the days, every other key is held by it', () => {
    const days = [{ date: FRI, why: 'flagged' as const, flag: 'no-close' as const }]
    const refusal = endBlocked(new IbCycleEndBlockedError(A_NEXT, 1, days), ['A0', 'A1', 'R7'])
    expect(refusal.error).toBe('ib-cycle-end-blocked')
    expect(refusal.refused).toEqual([
      { key: 'A0', error: 'ib-cycle-end-blocked', days },
      { key: 'A1', error: 'pending-day-held', by: 'A0' },
      { key: 'R7', error: 'pending-day-held', by: 'A0' },
    ])
    expect(endBlocked(new IbCycleEndBlockedError(A_NEXT, 1, days), []).refused).toEqual([])
  })
```
(imports: `endBlocked` from `../src/domain/ib/confirm-checked-names`, `IbCycleEndBlockedError` from `../src/domain/ib/write-errors`, `A_NEXT` from the fixture that has `FRI`). In `apps/server/test/ib-confirm-checked-ends.test.ts` (`a blocked end is refused whatever is accepted, ...`) add the same `days` to the refused key. In `apps/server/test/http-ib-fills-one-step.test.ts` (`the press over a day whose pre day has a waiting row ...`) the refused key becomes `{ key: `L${sell}`, error: 'ib-cycle-end-blocked', days: [{ date: FRI, why: 'rows-waiting' }] }` (the wire carries them). Run `bun test ib-confirm-checked-asks ib-confirm-checked-ends http-ib-fills-one-step`. Expected: FAIL (`endBlocked` is not exported; no `days`). If a `why` differs from the one written here, the test's own set-up says which is right: use what `IbCycleEndBlockedError` carries and say so in the report.
- [ ] **Step 2: Implement the server.** Add `days` to `RefusedKey` and `endBlocked` to `confirm-checked-names.ts` (it imports `DayRefused` and `heldBy` from `../pending-press`). `answered` (`confirm-checked.ts`): `if (e instanceof IbCycleEndBlockedError) throw endBlocked(e, c.ops.map((o) => o.key))`; its comment: "an end that cannot be booked refuses the day on its first op, with the days that block it". `confirm-checked-assumed.ts`: `if (e instanceof IbCycleEndBlockedError) throw endBlocked(e, ticked)`. Run Step 1's command, then `bun test ib-confirm-checked http-ib` and `bun run typecheck`: PASS (a test that pinned every op as `ib-cycle-end-blocked` with two keys now expects the second key `pending-day-held` with `by`).
- [ ] **Step 3: Failing web tests.** `apps/web/src/components/ib/cycleEndText.test.ts`: `expect(cycleEndBlockedLines(en, CYCLE_END_BLOCKED_BODY.days)).toEqual(CYCLE_END_BLOCKED_TEXT.split('\n').slice(1))`. `apps/web/src/components/ib/ibReviewAdapter.test.ts`, a new `it('the blocked cycle end lists its days under its sentence, and reads as before with none')`: `expect(say('ib-cycle-end-blocked', { days: CYCLE_END_BLOCKED_BODY.days })).toBe(CYCLE_END_BLOCKED_TEXT)` and `expect(say('ib-cycle-end-blocked')).toBe(en['ibErr.ib-cycle-end-blocked'])` (widen `say`'s parameter type with `days`; imports from `../../testing/ibCycleEnd`). `apps/web/src/components/ib/IbReview.test.tsx`, after the oldest-first test:
```ts
  it('a blocked cycle end lists its days once, on the line it failed on, in the result and in the popup', async () => {
    await mount(ibAssumedDetail([IB_DAY_NO_CLOSE, DAY_NOTHING]));
    const refused = [{ key: 'N', error: 'ib-cycle-end-blocked', days: CYCLE_END_BLOCKED_BODY.days }];
    tab.tab.press.answers = [{ days: [dayResult(D09, [D09], 'refused', { error: 'ib-cycle-end-blocked', refused })], ask: null }];
    await confirmChecked();
    expect(query(`confirmCheckedAlertDay-5-${D09}`)!.querySelector('p')!.textContent).toBe(`2026-12-09: Refused · ${CYCLE_END_BLOCKED_TEXT}`);
    expect(query(`confirmCheckedAlertDay-5-${D09}`)!.querySelector('p')!.className).toContain('whitespace-pre-line');
    await click(query('confirmCheckedAlertOk')!);
    expect(text(`confirmCheckedDay-5-${D09}`)).toBe(`2026-12-09: Refused · ${CYCLE_END_BLOCKED_TEXT}`);
    expect(query(`confirmCheckedDay-5-${D09}`)!.className).toContain('whitespace-pre-line');
    expect(query(`ibReviewError-${D09}#N`)!.textContent).toBe(CYCLE_END_BLOCKED_TEXT);
  });
```
Run `bun test apps/web/src/components/ib/cycleEndText apps/web/src/components/ib/ibReviewAdapter apps/web/src/components/ib/IbReview.test`. Expected: FAIL (no `cycleEndBlockedLines`; the texts end at "Settle them first:").
- [ ] **Step 4: Implement the web.** `cycleEndText.ts`: `WHY_KEY` is typed `Record<string, string>`; `cycleEndBlockedLines` holds the `days.map(...)` of `cycleEndBlockedText`, which calls it. `RefusedKeyWire` gains `days`. `ibPressErrorText`: `const text = codeText(...)`; `return code === 'ib-cycle-end-blocked' && refused.days !== undefined && refused.days.length > 0 ? [text, ...cycleEndBlockedLines(t, refused.days)].join('\n') : text`; its comment gains "a blocked cycle end the days that block it (`days`)". `ConfirmCheckedResult.tsx`: the day `<li>` class is `` `whitespace-pre-line ${DAY_STATUS[day.status].className}` ``. `ConfirmCheckedAlert.tsx`: the day's first `<p>` likewise. Run Step 3's command, `bun test apps/web/src/components/pending` and `bun run typecheck`: PASS.
- [ ] **Step 5: Docs.** `docs/agentic_dev/strategies/ib/confirm-checked.md`, "A refusal names its line": the last sentence becomes `An end that cannot be booked (IbCycleEndBlockedError) is refused whatever the request accepts: the first op carries ib-cycle-end-blocked and the error's days, every other op is held by it (endBlocked).` (backticks around the four code words); its `- Code:` line names `endBlocked` after `namedRefusals`. `docs/agentic_dev/shared/pending-review-web-result.md`, "The result": add `A refused day's reason may have several lines (IB's blocked cycle end lists its days through cycleEndBlockedLines): the result and the popup keep the line breaks.` with a `- Code:` entry `` `apps/web/src/components/ib/cycleEndText.ts` (`cycleEndBlockedLines`) ``. Run `bun test scripts/agentic-docs.test.ts`: PASS.
- [ ] **Step 6: Commit.**
```bash
git add apps/server/src/domain/pending-press.ts apps/server/src/domain/ib/confirm-checked-names.ts apps/server/src/domain/ib/confirm-checked.ts apps/server/src/domain/ib/confirm-checked-assumed.ts apps/server/test/ib-confirm-checked-asks.test.ts apps/server/test/ib-confirm-checked-ends.test.ts apps/server/test/http-ib-fills-one-step.test.ts apps/web/src/components/pending/pendingViewTypes.ts apps/web/src/components/pending/ConfirmCheckedResult.tsx apps/web/src/components/pending/ConfirmCheckedAlert.tsx apps/web/src/components/ib/cycleEndText.ts apps/web/src/components/ib/cycleEndText.test.ts apps/web/src/components/ib/ibReviewAdapter.tsx apps/web/src/components/ib/ibReviewAdapter.test.ts apps/web/src/components/ib/IbReview.test.tsx docs/agentic_dev/strategies/ib/confirm-checked.md docs/agentic_dev/shared/pending-review-web-result.md
git commit -m "feat: the press's cycle-end refusal names the days that block it"
```
(Also stage any other test of Step 2 that changed.)

### Task 4: The VR mark shows its order price again (W4, #297.16)

**Files:**
- Modify: `apps/server/src/domain/pending-view.ts`, `apps/server/src/domain/vr/pending-view.ts`, `apps/web/src/components/pending/pendingViewTypes.ts`, `apps/web/src/components/vr/vrReviewAdapter.tsx`, `apps/web/src/testing/vrPending.ts`
- Test: `apps/server/test/vr-pending-view.test.ts`, `apps/web/src/components/vr/VrPendingPanel.test.tsx`
- Docs: `docs/agentic_dev/strategies/vr/confirm-checked.md`, `docs/agentic_dev/strategies/vr/web-pending.md`

**Interfaces:**
```ts
// apps/server/src/domain/pending-view.ts: `orderPrice`: the cited entry's order price (VR); left out when it has none.
export type MarkTag = { t: 'mark'; price: bigint; kind: string | null; on: string | null; shares: number | null; orderPrice?: bigint; explained?: true }
// apps/web/src/components/pending/pendingViewTypes.ts: the mark member of ViewTagWire gains `orderPrice?: string`
```

- [ ] **Step 1: Failing tests.** `apps/server/test/vr-pending-view.test.ts`, in `a marked row on a new line is hand only; on an update line it is not`, after the first block: `const cited = await setup()`, `await cited.seed({ shares: 2, price: 436_600n, dupPrice: 436_600n, dupKind: 'booked', dupOn: DAY, dupShares: 2, dupOrderPrice: 440_000n })`, `expect((await groups(cited))[0]!.lines[0]!.left!.tags).toContainEqual({ t: 'mark', price: 436_600n, kind: 'booked', on: DAY, shares: 2, orderPrice: 440_000n })`. The existing `toContainEqual` with no `orderPrice` stays as it is. `apps/web/src/components/vr/VrPendingPanel.test.tsx`, after `an update line explains its own mark, ...`:
```ts
  it('a mark that cites an order price shows it', async () => {
    const cited = structuredClone(VR_REVIEW);
    const tag = cited.groups[2]!.lines[0]!.left!.tags[0]!;
    if (tag.t === 'mark') tag.orderPrice = myr('43.66');
    view.body = cited;
    await remount();
    expect(byId('vrPendingDup-34')!.textContent).toBe('the same fill is booked, waiting or rejected on another day (2026-12-07): 3 @ $43.10 (order price $43.66). Check the date');
  });
```
(`myr` from `../../testing/pendingView`.) Run `bun test vr-pending-view apps/web/src/components/vr/VrPendingPanel.test`. Expected: FAIL (no `orderPrice` in the tag; the text has no "(order price $43.66)").
- [ ] **Step 2: Implement.** VR `leftItem`: `tags.push({ t: 'mark', price: v.dupOf.price, kind: v.dupOf.kind, on: v.dupOf.on, shares: v.dupOf.shares, ...(v.dupOf.orderPrice === null ? {} : { orderPrice: v.dupOf.orderPrice }) })`. Both types gain the field. `markText` (`vrReviewAdapter.tsx`): `orderPrice: kind === 'impossible' ? side.orderPrice : (mark.orderPrice ?? null)`; its comment: "What a mark cites, in the words of the old badge; an impossible price cites the row's own order price." `tagsOf` in `apps/web/src/testing/vrPending.ts` spreads `...(r.dupOf?.orderPrice == null ? {} : { orderPrice: r.dupOf.orderPrice })`. Run Step 1's command, `bun test vr-pending vr-confirm-checked apps/web/src/components/vr apps/web/src/pages/VrPending` and `bun run typecheck`: PASS.
- [ ] **Step 3: Docs.** `docs/agentic_dev/strategies/vr/confirm-checked.md`, "The left side is a waiting row, the right side a booked fill": the `mark` tag is described with "and `orderPrice` when the cited entry has one". `docs/agentic_dev/strategies/vr/web-pending.md`: in "VR's cells and row links in the view" the mark's text is "with its `(order price ...)` part when the tag carries one"; in "Known limits" delete the bullet `The text of a mark in the view loses its "(order price ...)" part, ...`. Docs checker: PASS.
- [ ] **Step 4: Commit.**
```bash
git add apps/server/src/domain/pending-view.ts apps/server/src/domain/vr/pending-view.ts apps/server/test/vr-pending-view.test.ts apps/web/src/components/pending/pendingViewTypes.ts apps/web/src/components/vr/vrReviewAdapter.tsx apps/web/src/components/vr/VrPendingPanel.test.tsx apps/web/src/testing/vrPending.ts docs/agentic_dev/strategies/vr/confirm-checked.md docs/agentic_dev/strategies/vr/web-pending.md
git commit -m "fix: the VR mark in the pending review shows the cited order price"
```

### Task 5: A crossed MR correction has its own reason (W5, #297.8)

**Files:**
- Modify: `apps/web/src/components/pending/pendingReviewText.ts`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: `apps/web/src/components/pending/pendingReviewText.test.ts`
- Docs: `docs/agentic_dev/strategies/mr/web-pending.md`

**Interfaces:** `handOnlyText(t, why, s?)` keeps its signature. Catalog (after `pendingView.why.crossed`): `pendingView.why.crossedCorrection`, en `this correction would cross another line: dismiss it and take the screenshot again`, ko `이 수정 제안은 다른 줄과 교차하게 됩니다: 무시하고 스크린샷을 다시 찍으세요`.

- [ ] **Step 1: Failing test.** In `pendingReviewText.test.ts`:
```ts
describe('handOnlyText for a crossed line', () => {
  test('a correction says to dismiss it; a row keeps the order words', () => {
    const correction = sideWire('C7', { handOnly: 'crossed' });
    const row = sideWire('L41', { handOnly: 'crossed' });
    expect(handOnlyText(t, 'crossed', correction)).toBe('this correction would cross another line: dismiss it and take the screenshot again');
    expect(handOnlyText(ko, 'crossed', correction)).toBe('이 수정 제안은 다른 줄과 교차하게 됩니다: 무시하고 스크린샷을 다시 찍으세요');
    expect(handOnlyText(t, 'crossed', row)).toBe('the same order sits on a line that would cross another: booking it alone would book the order twice');
    expect(handOnlyText(t, 'crossed')).toBe(handOnlyText(t, 'crossed', row));
  });
});
```
(`sideWire` from `../../testing/pendingView`.) Run `bun test apps/web/src/components/pending/pendingReviewText`. Expected: FAIL on the first `toBe`.
- [ ] **Step 2: Implement.** In `handOnlyText`, first line: `if (why === 'crossed' && s !== undefined && isCorrectionKey(s.key)) return t('pendingView.why.crossedCorrection');`. Add the key to both catalogs. Run `bun test apps/web/src/components/pending apps/web/src/components/forms apps/web/src/i18n`: PASS (a test that pinned the old words under a crossed correction takes the new ones).
- [ ] **Step 3: Docs.** `docs/agentic_dev/strategies/mr/web-pending.md`, in the section that words MR's boxes: add `A crossed correction says "this correction would cross another line: dismiss it and take the screenshot again" (pendingView.why.crossedCorrection, handOnlyText).` with a `- Code:` entry `` `apps/web/src/components/pending/pendingReviewText.ts` (`handOnlyText`) ``. Docs checker: PASS.
- [ ] **Step 4: Commit.**
```bash
git add apps/web/src/components/pending/pendingReviewText.ts apps/web/src/components/pending/pendingReviewText.test.ts apps/web/src/i18n/en.json apps/web/src/i18n/ko.json docs/agentic_dev/strategies/mr/web-pending.md
git commit -m "feat: a crossed MR correction says to dismiss it and take the screenshot again"
```

### Task 6: A day with rows and no stored close says so (W6, #297.19)

The design names `apps/server/src/domain/ib/pending-view.ts`; no server change is needed: the run detail the tab already holds gives the day (`detail.plan.notCountedYet`), and a group with rows has `assumed: null`.

**Files:**
- Modify: `apps/web/src/components/ib/ibReviewAdapter.tsx`, `apps/web/src/components/ib/IbPendingReview.tsx`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: `apps/web/src/components/ib/IbReview.test.tsx`, `apps/web/src/components/ib/ibReviewAdapter.test.ts` (the adapter's options)
- Docs: `docs/agentic_dev/strategies/ib/web-pending.md`

**Interfaces:**
```ts
// IbReviewAdapterOptions
  /** The day is the finished day whose close is not stored yet (the run detail's `plan.notCountedYet`). */
  closePending(runId: number, day: string): boolean;
```
Catalog (before `pendingView.ib.noCloseYet`): `pendingView.ib.noCloseRows`, en `No close stored yet: booking a row settles this day now, and its other orders count as not filled`, ko `종가가 아직 저장되지 않음: 행을 기록하면 이 날이 지금 확정되고, 그날의 다른 주문은 미체결로 처리됩니다`.

- [ ] **Step 1: Failing test.** In `apps/web/src/components/ib/IbReview.test.tsx`:
```ts
  it('a day with rows whose close is not stored yet says that booking a row settles it now', async () => {
    const detail = ibAssumedDetail([IB_DAY_FILLED], { plan: ibPlan({ date: '2026-12-10', assumedDays: [IB_DAY_FILLED], notCountedYet: D09, closePendingDay: DAY_PENDING }) });
    await mount(detail, [MAIN, { ...MAIN, id: 62, filledOn: D09 }], { notCountedYet: D09 });
    const note = query(`ibReviewNoClose-5-${D09}`)!;
    expect(note.textContent).toBe('No close stored yet: booking a row settles this day now, and its other orders count as not filled');
    expect(note.className).toContain('text-warning');
    // A day with rows whose close is stored says nothing of it.
    expect(query(`ibReviewNoClose-5-${MAIN.filledOn}`)).toBeNull();
  });
```
and in the file's first test, after the `close not stored yet` assertion: `expect(query(`ibReviewNoClose-5-${D09}`)).toBeNull()` (an assumed day with no rows keeps its own words). Run `bun test apps/web/src/components/ib/IbReview.test`. Expected: FAIL (`note` is null).
- [ ] **Step 2: Implement.** `dayHead`: `const noClose = g.assumed === null && opts.closePending(g.runId, g.day)`; the early `return null` also needs `!noClose`; after the flag span:
```tsx
      {noClose && (
        <span data-testid={`ibReviewNoClose-${gid}`} className="text-warning">
          {t('pendingView.ib.noCloseRows')}
        </span>
      )}
```
The comment over `dayHead` gains "a day with rows that is the day not counted yet says that booking a row settles it now". `IbPendingReview.tsx`: `closePending: (_runId, day) => detail.plan.notCountedYet === day`. `ibReviewAdapter.test.ts`: the options gain `closePending: () => false`. Add the key to both catalogs. Run `bun test apps/web/src/components/ib apps/web/src/i18n` and `bun run typecheck`: PASS.
- [ ] **Step 3: Docs.** `docs/agentic_dev/strategies/ib/web-pending.md`: in "The view: a group per day" add `A day with rows that is the run's day not counted yet (closePending, from plan.notCountedYet) says on its head "No close stored yet: booking a row settles this day now, and its other orders count as not filled" (pendingView.ib.noCloseRows, ibReviewNoClose-<run>-<day>).`; in "Known limits" the third bullet becomes `- The old tab's day-level warning "Confirming a screenshot fill replaces this day's assumption." is gone; the replaced orders of the group and a row's "books with no order kind, which settles {date}" note say it: [the followups file](../../../superpowers/followups/2026-12-14-confirm-checked-followups.md).` Docs checker: PASS.
- [ ] **Step 4: Commit.**
```bash
git add apps/web/src/components/ib/ibReviewAdapter.tsx apps/web/src/components/ib/ibReviewAdapter.test.ts apps/web/src/components/ib/IbPendingReview.tsx apps/web/src/components/ib/IbReview.test.tsx apps/web/src/i18n/en.json apps/web/src/i18n/ko.json docs/agentic_dev/strategies/ib/web-pending.md
git commit -m "feat: an IB day with rows and no stored close says a booked row settles it now"
```

### Task 7: Remove the `today` props nothing reads (D3, #297.26)

**Files:**
- Modify: `apps/web/src/components/pending/PendingReview.tsx` (`PendingReviewProps.today`), `apps/web/src/components/vr/VrPendingPanel.tsx` (`VrPendingReviewProps.today`, its destructuring, both passes), `apps/web/src/pages/VrPending.tsx` (`Shown.today`, the loader's `today:`, the pass), `apps/web/src/components/forms/MrPendingReview.tsx`, `apps/web/src/components/ib/IbPendingReview.tsx`, `apps/web/src/testing/pendingReviewPage.ts`
- Docs: `docs/agentic_dev/shared/pending-review-web.md`

- [ ] **Step 1: Run the covering tests.** `bun test apps/web/src/components/pending apps/web/src/components/vr apps/web/src/components/forms apps/web/src/components/ib apps/web/src/pages`. Expected: 0 fail.
- [ ] **Step 2: Remove.** Delete the prop and every `today={...}` or `today: ...` handed to `PendingReview` or `VrPendingReview` (the six files above; `bun run typecheck` names any other). The views' answers keep their `today` field: only the props go. In `VrPending.tsx` the loader returns `{ runs: ... }`.
- [ ] **Step 3: Run Step 1's command and `bun run typecheck`.** Expected: 0 fail; exit 0. `grep -rn "today=" apps/web/src/components/pending apps/web/src/components/vr/VrPendingPanel.tsx apps/web/src/pages/VrPending.tsx` prints nothing.
- [ ] **Step 4: Docs.** `docs/agentic_dev/shared/pending-review-web.md`, "A page mounts one view over its runs": drop `` `today`, `` from the list of props and delete the sentence `` `today` is passed through for the pages; no shared rule reads it. `` Docs checker: PASS.
- [ ] **Step 5: Commit.**
```bash
git add apps/web/src/components/pending/PendingReview.tsx apps/web/src/components/vr/VrPendingPanel.tsx apps/web/src/pages/VrPending.tsx apps/web/src/components/forms/MrPendingReview.tsx apps/web/src/components/ib/IbPendingReview.tsx apps/web/src/testing/pendingReviewPage.ts docs/agentic_dev/shared/pending-review-web.md
git commit -m "refactor: drop the today props of the pending review that nothing reads"
```

### Task 8: The press result keeps the first press's days, can be dismissed and takes focus (X1, #297.12 to #297.14)

**Files:**
- Create: `apps/web/src/components/pending/PendingReviewResult.test.tsx`, `apps/web/src/components/pending/PendingReviewRunHead.tsx`
- Modify: `apps/web/src/components/pending/pendingPress.ts`, `apps/web/src/components/pending/useConfirmChecked.ts`, `apps/web/src/components/pending/ConfirmCheckedResult.tsx`, `apps/web/src/components/pending/ConfirmCheckedAlert.tsx`, `apps/web/src/components/pending/PendingReview.tsx`
- Test: `apps/web/src/components/pending/pendingPress.test.ts`
- Docs: `docs/agentic_dev/shared/pending-review-web.md`, `docs/agentic_dev/shared/pending-review-web-result.md`

**Interfaces:**
```ts
// pendingPress.ts
/** A run's press: its answer (`failure`: the words of a later press of the same confirm step whose request failed), or the words of the request's failure. */
export type RunAnswer = (PressResultWire & { failure?: string }) | { error: string };
// mergeAnswers(before, after): a failed `after` on a `before` with days answers { ...before, failure: after.error }
// unwritten: a run with `failure` is listed with its days that are not done and that failure
// useConfirmChecked: the returned object gains
  /** Forgets the answers: the result goes. */
  clear(): void;
// ConfirmCheckedResult props gain
  /** Forgets the result; absent, no Dismiss button. */
  onDismiss?: () => void;
  /** A press runs: Dismiss waits. */
  busy?: boolean;
  /** The box itself, for whoever hands focus to it. */
  boxRef?: Ref<HTMLDivElement>;
// PendingReviewRunHead.tsx: the run head row moved out of PendingReview, same markup and test ids
export function PendingReviewRunHead(props: { testIdPrefix: string; runId: number; title: string; head?: ReactNode; groups: number; failure: string | null }): JSX.Element
```
No new string: Dismiss uses the existing key `dismiss` ("Dismiss" / "닫기").

- [ ] **Step 1: Failing unit tests.** `pendingPress.test.ts`: in `the days of a later press replace ...`, `expect(mergeAnswers(first, { error: 'boom' })).toEqual({ error: 'boom' })` becomes `.toEqual({ ...first, failure: 'boom' })`, and add `expect(mergeAnswers({ error: 'closed' }, { error: 'boom' })).toEqual({ error: 'boom' })`; rename the test `...; a failure after an answer is kept under its days`. In `describe('unwritten')` add:
```ts
  test('a run whose later press failed is listed with its days that are not done and the failure', () => {
    const first: RunAnswer = { days: [day(IB_FLAGGED_DAY, 'done', { settled: 1 }), day(IB_NOTHING_DAY, 'not-run'), day(IB_ASSUMED_DAY, 'not-run')], ask: ASK, failure: 'boom' };
    expect(unwritten(answers([7, first]))).toEqual({
      runs: [{ runId: 7, failure: 'boom', days: [day(IB_NOTHING_DAY, 'not-run'), day(IB_ASSUMED_DAY, 'not-run')], askDay: IB_NOTHING_DAY.day, askEnd: null }], done: 1,
    });
    // Every day done and a failure after them: the run is still listed.
    expect(unwritten(answers([7, { days: [day(IB_FLAGGED_DAY, 'done')], ask: null, failure: 'boom' }])).runs).toEqual([{ runId: 7, failure: 'boom', days: [], askDay: null, askEnd: null }]);
  });
```
Run `bun test apps/web/src/components/pending/pendingPress`. Expected: FAIL.
- [ ] **Step 2: Implement the pure part.** `RunAnswer` as above. `mergeAnswers`: `if (before === undefined || isFailure(before)) return after; if (isFailure(after)) return { ...before, failure: after.error };` then as today; its comment: "A failure after an answer is kept under that answer's days; a failure with nothing before it stands alone." `unwritten`: `const failure = answer.failure ?? null` and `if (days.length > 0 || failure !== null) runs.push({ runId, failure, days, askDay, askEnd })`; `UnwrittenRun`'s comment: "the words of its failed request, its days that are not done, or both". Run the test: PASS.
- [ ] **Step 3: Failing view tests.** Create `apps/web/src/components/pending/PendingReviewResult.test.tsx` with the header of `PendingReviewAlert.test.tsx` (its imports, `pendingReviewPage()`, the act flag, `afterAll`, `G`, `D10`/`D11`/`D14`, `id`, `text`, `confirm`, `ibWords`, `ib`, `OLDEST_FIRST`, `oldestFirst`, `ASK`, `asking`), and:
```ts
describe('PendingReview: the result of a press', () => {
  afterEach(() => page.unmount());
  const FAILED = `${en.errServer.replace('{code}', 'boom')} Some of it may have been booked.`;

  it("a second press that fails keeps the first press's days and says its failure under them, in the result and in the popup", async () => {
    await open([D10, D11, D14], { adapter: ib({ askAccept: async () => ({ day: D11.day, acceptEarlyLoss: true }) }) });
    await click(byId(`xReviewBox-${id('N', D10)}`));
    server.answers = [asking(), new ApiError(500, 'boom' as never)];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    // The question, the second press and its re-read run after the first press's.
    await settle();
    expect(server.presses).toHaveLength(2);
    expect(byId(`confirmCheckedAlertDay-7-${D11.day}`).querySelector('p')!.textContent).toBe('2026-12-11: Not run');
    expect(text('confirmCheckedAlertRunError-7')).toBe(FAILED);
    expect(text('confirmCheckedAlertDone')).toBe('1 other day was written.');
    await click(byId('confirmCheckedAlertOk'));
    expect(text(`confirmCheckedDay-7-${D10.day}`)).toBe('2026-12-10: Done · day settled');
    expect(text(`confirmCheckedDay-7-${D14.day}`)).toBe('2026-12-14: Not run');
    expect(text('confirmCheckedRunError-7')).toBe(FAILED);
    expect(byId(`confirmCheckedDay-7-${D14.day}`).compareDocumentPosition(byId('confirmCheckedRunError-7')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Dismiss clears the result, the line alerts stay, and focus goes to Confirm checked', async () => {
    await open([D11, D14], { adapter: ib() });
    server.answers = [oldestFirst()];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    await click(byId('confirmCheckedAlertOk'));
    expect(byId('confirmCheckedDismiss').textContent).toBe('Dismiss');
    await click(byId('confirmCheckedDismiss'));
    expect(query('confirmCheckedResult')).toBeNull();
    expect(text(`xReviewError-${id('N', D11)}`)).toBe(OLDEST_FIRST);
    expect(document.activeElement).toBe(byId('xReviewConfirm'));
  });

  it('with Confirm checked gone, the popup hands focus to the result box, and Dismiss hands it to the view', async () => {
    await open([G], { adapter: stubAdapter({ press: page.press }) });
    server.answers = [new ApiError(409, 'run-closed')];
    server.groups = [];
    await confirm();
    await click(byId('confirmCheckedAlertOk'));
    expect(query('xReviewConfirm')).toBeNull();
    expect(document.activeElement).toBe(byId('confirmCheckedResult'));
    await click(byId('confirmCheckedDismiss'));
    expect(query('confirmCheckedResult')).toBeNull();
    expect(document.activeElement).toBe(byId('xReview'));
  });
});
```
Run `bun test apps/web/src/components/pending/PendingReviewResult`. Expected: FAIL (the first: the days are replaced by the failure; the others: no `confirmCheckedDismiss`).
- [ ] **Step 4: Implement the view.**
  - `useConfirmChecked`: `const clear = () => setResults(new Map());` returned as `clear`.
  - `ConfirmCheckedResult`: the root `<div>` gets `ref={boxRef}` and `tabIndex={-1}` (and `outline-none`); when `onDismiss` is given, a first child `<Button data-testid="confirmCheckedDismiss" className="float-right ml-2 px-2 py-0.5 text-xs" disabled={busy} onClick={onDismiss}>{t('dismiss')}</Button>`. A failure-only answer renders as today. An answer with days renders its `<ul>` and, when `answer.failure !== undefined`, the same `<p data-testid={`confirmCheckedRunError-${runId}`}>` under it (one fragment per run, keyed by run).
  - `ConfirmCheckedAlert`: the `failure !== null ? ... : ...` choice becomes both, in order: the `<ul>` when `days.length > 0`, then the failure `<p>` when `failure !== null`. Its file comment: "per run each day that is not done ... and, under them, the words of a request that failed".
  - `PendingReview`: `failureOf` reads `isFailure(result) ? result.error : (result?.failure ?? null)`. Refs `resultBox` (the result) and `rootRef` (the root `<div data-testid={p}>`, which gets `tabIndex={-1}` and `outline-none`). `const confirmFocus = () => (confirmButton.current !== null && !confirmButton.current.disabled ? confirmButton.current : null)`. The popup's `returnFocus={() => confirmFocus() ?? resultBox.current}`. `<ConfirmCheckedResult ... boxRef={resultBox} busy={pressing} onDismiss={() => { confirm.clear(); (confirmFocus() ?? rootRef.current)?.focus(); }} />`. The line alerts (`held`) are not touched by Dismiss: they explain boxes that are still ticked.
  - Move the run head row (`{(run.head !== undefined || failure !== null) && (<div data-testid={`${p}Run-...`}> ... </div>)}`) into `PendingReviewRunHead.tsx`, markup and test ids unchanged, so `PendingReview.tsx` ends at or under 300 lines (`wc -l`).
  Run Step 3's command, then `bun test apps/web/src/components/pending apps/web/src/components/ib apps/web/src/components/vr apps/web/src/components/forms apps/web/src/pages` and `bun run typecheck`: PASS. A test that read the whole result box's text now also sees "Dismiss": change it to read the days (none is known to).
- [ ] **Step 5: Docs.** `docs/agentic_dev/shared/pending-review-web-result.md`: "The result" gains `A second press of the same confirm step whose request fails keeps the run's days and adds the failure under them (mergeAnswers; RunAnswer.failure); the popup lists the run's days that are not done, then the failure. "Dismiss" (confirmCheckedDismiss, the key dismiss; off while a press runs) forgets the result (clear in useConfirmChecked); the line alerts of refused boxes stay.`; "The popup as a dialog": the focus sentence becomes `When it closes, focus returns to "Confirm checked"; when that button is disabled or gone, to the result box (tabIndex -1). After Dismiss focus goes to "Confirm checked", else to the view's root.`; delete both "Known limits" bullets (keep the heading only if another bullet remains; otherwise delete the section). `docs/agentic_dev/shared/pending-review-web.md`: delete the "Known limits" bullet on the failed second press (same rule for the heading); add `PendingReviewRunHead` with its file to the `- Code:` line of "A page mounts one view over its runs". Docs checker: PASS.
- [ ] **Step 6: Commit.**
```bash
git add apps/web/src/components/pending/pendingPress.ts apps/web/src/components/pending/pendingPress.test.ts apps/web/src/components/pending/useConfirmChecked.ts apps/web/src/components/pending/ConfirmCheckedResult.tsx apps/web/src/components/pending/ConfirmCheckedAlert.tsx apps/web/src/components/pending/PendingReview.tsx apps/web/src/components/pending/PendingReviewRunHead.tsx apps/web/src/components/pending/PendingReviewResult.test.tsx docs/agentic_dev/shared/pending-review-web.md docs/agentic_dev/shared/pending-review-web-result.md
git commit -m "fix: the press result keeps its days under a later failure, can be dismissed and takes focus"
```

### Task 9: The two VR Pending tests share one set-up (U7, #148.11)

**Files:**
- Create: `apps/web/src/testing/vrPendingPage.ts`
- Modify: `apps/web/src/pages/VrPending.test.tsx`, `apps/web/src/pages/VrPendingUpload.test.tsx`
- Docs: `docs/agentic_dev/testing/unit-and-db.md`

**Interfaces:** (the pattern of `apps/web/src/testing/splitHoldBanner.ts`: React and the page load inside the function, after `GlobalRegistrator.register()`)
```ts
export async function vrPendingPage(): Promise<{
  act: typeof import('react').act;
  container: HTMLDivElement;            // a getter: the container of the running test
  stub: FetchCalls;                     // a getter: the calls of the running test
  flush(): Promise<void>;               // six empty acts, as both files have it
  settle(): Promise<void>;              // five timer turns, as VrPendingUpload.test.tsx has it
  render(): Promise<void>;              // root.render(d(VrPendingPage)), then flush
  click(testId: string): Promise<void>;
  byId(id: string): Element | null;
  section(id: number): Element | null;
  sectionIds(): (string | null)[];
  headIds(): (string | null)[];
  lines(): (string | undefined)[];
  /** Registers the beforeEach (resetVrPendingRoutes, installFetchStub(vrPendingRoutes), container, root) and the afterEach (unmount, remove, restoreFetch); call inside the suite's describe. */
  hooks(): void;
}>
```

- [ ] **Step 1: Run both suites.** `bun test apps/web/src/pages/VrPending`. Expected: 0 fail; note the count of tests.
- [ ] **Step 2: Move the set-up.** Create the helper from the code both files repeat (`flush`, `render`, `section`, `sectionIds`, the two hooks; from `VrPending.test.tsx` also `click`, `byId`, `headIds`, `lines`; from the upload file `settle`). Each test file keeps `GlobalRegistrator.register()`, the act flag and its `afterAll`, then `const page = await vrPendingPage()`, destructures what it uses, and calls `page.hooks()` first in its outer `describe`; where a test reads `container` or `stub` it reads `page.container` or `page.stub`. No `it`, no assertion and no expected value changes.
- [ ] **Step 3: Run Step 1's command and `bun run typecheck`.** Expected: the same count, 0 fail; exit 0.
- [ ] **Step 4: Docs.** `docs/agentic_dev/testing/unit-and-db.md`, the web fixtures list: `` `vrPending.ts`; `` becomes `` `vrPending.ts`, `vrPendingPage.ts` (the VR Pending page's mount, helpers and hooks, shared by its two suites); ``. Docs checker: PASS.
- [ ] **Step 5: Commit.**
```bash
git add apps/web/src/testing/vrPendingPage.ts apps/web/src/pages/VrPending.test.tsx apps/web/src/pages/VrPendingUpload.test.tsx docs/agentic_dev/testing/unit-and-db.md
git commit -m "test: the two VR Pending page suites share one set-up"
```

### Task 10: One VR run's failed view does not fail the page or hide the lists (X2, #297.15)

**Files:**
- Modify: `apps/web/src/pages/VrPending.tsx`, `apps/web/src/components/vr/VrPendingPanel.tsx`
- Test: `apps/web/src/pages/VrPending.test.tsx`, `apps/web/src/components/vr/VrPendingPanelStale.test.tsx`
- Docs: `docs/agentic_dev/strategies/vr/web-pending.md`

**Interfaces:**
```ts
// VrPendingReviewRun gains
  /** What the read of this run's view threw: the run has no groups, and its block says so with Retry over its lists. */
  viewError?: unknown;
// VrPending.tsx
interface Shown { runs: (VrRunSummaryDto & { groups: ViewGroupWire[]; viewError?: unknown })[] }
```
Rules: the run list still fails the read as a whole (as today). A run whose view fails has `groups: []` and `viewError`; the pending review is drawn while at least one run has no `viewError`; a failed run's block (`vrPendingRunError-<id>`: `ErrorNote` with `errorText(viewError, t, 'vrErr')` and a Retry that calls `read`, off while `reading`) sits over its Rejected and Set aside lists. On a run's tab a failed first read draws the same block over the lists; a failed re-read on the tab stays as today (the last view under the error, at rest). Known cost, to state in the doc: on the page, a run whose view fails on a re-read leaves the view until Retry, and its hand ticks go with it.

- [ ] **Step 1: Failing tests.** In `apps/web/src/pages/VrPending.test.tsx` replace `a run's view that cannot be read fails the read as a whole` by:
```ts
  it("a run's view that cannot be read shows its error with Retry in its own block, keeps its lists, and the other runs draw", async () => {
    list.body = [run5, run6, run7];
    view5.status = 500;
    view5.body = {};
    await render();
    expect(headIds()).toEqual(['vrReviewRun-7']);
    expect(lines()).toEqual(['L33']);
    const failed = section(5)!;
    expect(failed.querySelector('[data-testid="vrPendingRunError-5"] [role="alert"]')!.textContent).toBe(SERVER_ERROR);
    expect(failed.querySelector('[data-testid="vrRejectedToggle"]')).not.toBeNull();
    expect(failed.querySelector('[data-testid="vrSetAsideToggle"]')).not.toBeNull();
    expect(byId('vrPendingRunError-7')).toBeNull();
    expect(container.textContent).not.toContain('No screenshot fills are waiting.');

    view5.status = 200;
    view5.body = vrViewOf(VR_PENDING.slice(0, 2), 5);
    const retry = [...failed.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retry.click());
    await flush();
    expect(byId('vrPendingRunError-5')).toBeNull();
    expect(headIds()).toEqual(['vrReviewRun-5', 'vrReviewRun-7']);
  });

  it('when the view of every shown run fails, each block says so and no empty view is drawn', async () => {
    view5.status = 500;
    view5.body = {};
    await render();
    expect(byId('vrReview')).toBeNull();
    expect(byId('vrPendingRunError-5')).not.toBeNull();
    expect(section(5)!.querySelector('[data-testid="vrRejectedToggle"]')).not.toBeNull();
  });
```
(`container` is `page.container` after Task 9.) In `apps/web/src/components/vr/VrPendingPanelStale.test.tsx`:
```ts
  it('a first read that fails shows the error with Retry over the Rejected and Set aside lists; Retry brings the view', async () => {
    view.status = 500;
    await mount();
    expect(byId('vrPendingRunError-5')!.querySelector('[role="alert"]')).not.toBeNull();
    expect(byId('vrRejectedToggle')).not.toBeNull();
    expect(byId('vrSetAsideToggle')).not.toBeNull();
    expect(byId('vrReview')).toBeNull();
    view.status = 200;
    await h.click('Retry');
    expect(byId('vrPendingRunError-5')).toBeNull();
    expect(lines().length).toBeGreaterThan(0);
  });
```
(5 is the run id the file mounts; use the file's own if it differs.) Run `bun test apps/web/src/pages/VrPending.test apps/web/src/components/vr/VrPendingPanelStale`. Expected: FAIL (the page shows one error and no block; the tab shows no lists).
- [ ] **Step 2: Implement.**
  - `VrPending.tsx` loader: `const views = await Promise.allSettled(runs.map((r) => vrApi.pendingView(r.id)))`, then `runs.map((r, i) => { const v = views[i]!; return v.status === 'fulfilled' ? { ...r, groups: v.value.groups } : { ...r, groups: [], viewError: v.reason }; })`. The run objects handed to `VrPendingReview` carry `viewError` when set (`...(r.viewError === undefined ? {} : { viewError: r.viewError })`).
  - `VrPendingReview`: `<PendingReview>` is rendered only when `runs.some((run) => run.viewError === undefined)`. For each run, `const failedRead = run.viewError === undefined ? null : (<div data-testid={`vrPendingRunError-${run.runId}`} className="mb-3 flex items-center gap-3"><ErrorNote message={errorText(run.viewError, t, 'vrErr')} /><Button disabled={reading} onClick={() => void read()}>{t('retry')}</Button></div>)`, placed before `lists` in both branches (the tab's `<div>`, and the page's `<section>` after the name).
  - `VrPendingPanel`: the `data === undefined` branch goes; after the spinner it always renders `VrPendingReview` with `runs={[{ runId, ticker, costPpm, closed, groups: data?.groups ?? [], ...(data === undefined ? { viewError: error } : {}) }]}` and `error={data === undefined ? undefined : error}`.
  - The file comments say it: the page's "one run's view that fails shows in that run's block", the panel's "a first read that fails keeps the lists".
  Run Step 1's command, `bun test apps/web/src/pages/Vr apps/web/src/components/vr` and `bun run typecheck`: PASS.
- [ ] **Step 3: Docs.** `docs/agentic_dev/strategies/vr/web-pending.md`: in "The VR Pending page", `One read (usePendingView) gets the run list and then the view of each such run; a failure of any of them fails the read as a whole, shown with Retry.` becomes `One read (usePendingView) gets the run list, then the view of each such run on its own (Promise.allSettled): a run list that fails fails the read as a whole, shown with Retry; a run whose view fails has no groups and says so in its block (vrPendingRunError-{id}, with Retry) over its Rejected and Set aside lists, while the other runs draw. A run whose view fails on a re-read leaves the view until Retry, and its hand ticks go with it.`; in the Pending tab's section add `A first read of the tab that fails shows the same block over the lists.`; in "Known limits" delete the bullets `A failed first read of the tab's view hides the Rejected and Set aside lists.` and `On the VR Pending page one run's failed view fails the whole page.` (with Task 4 the section is then empty: delete it with its lead line). Docs checker: PASS.
- [ ] **Step 4: Commit.**
```bash
git add apps/web/src/pages/VrPending.tsx apps/web/src/pages/VrPending.test.tsx apps/web/src/components/vr/VrPendingPanel.tsx apps/web/src/components/vr/VrPendingPanelStale.test.tsx docs/agentic_dev/strategies/vr/web-pending.md
git commit -m "fix: one VR run's failed view shows in its own block and keeps its lists"
```

### Task 11: The MR and VR run heads say what the run holds (U3, #297.21, #297.22)

**Files:**
- Modify: `apps/server/src/domain/pending-view.ts`, `apps/server/src/domain/mr-pending-view.ts`, `apps/web/src/components/pending/pendingViewTypes.ts`, `apps/web/src/components/forms/MrPendingReview.tsx`, `apps/web/src/pages/VrPending.tsx`, `apps/web/src/testing/mrPending.ts`, `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`
- Test: `apps/server/test/mr-pending-view.test.ts`, `apps/web/src/components/forms/MrReviewPages.test.tsx`, `apps/web/src/pages/VrPending.test.tsx`
- Docs: `docs/agentic_dev/strategies/mr/confirm-checked.md`, `docs/agentic_dev/strategies/mr/api.md`, `docs/agentic_dev/strategies/mr/web-pending.md`, `docs/agentic_dev/strategies/vr/web-pending.md`

**Interfaces:**
```ts
// apps/server/src/domain/pending-view.ts
/** `held`: the buckets that hold shares, of how many, and their shares; null when the run's state cannot be read. */
export interface MrViewRun { runId: number; name: string; ticker: string; status: string; costPpm: number; held: { buckets: number; total: number; shares: number } | null; groups: ViewGroup[] }
export interface MrViewAnswer { today: string; runs: MrViewRun[] }
// apps/server/src/domain/mr-pending-view.ts
/** ... `state`: the run's state when the page read it (null: unreadable); absent, the function reads it when it needs it. */
export interface MrPageRead { pendings: readonly PendingRow[]; opens: readonly CorrectionRow[]; state?: RunState | null }
// web: MrViewAnswerWire's runs gain `costPpm: number; held: { buckets: number; total: number; shares: number } | null`
```
Catalog: `pendingView.mr.held` (after `pendingView.mr.feeHint`), en `{held}/{total} buckets held · {shares} sh`, ko `버킷 {held}/{total} 보유 · {shares}주`; `vr.pendingHeld` (after `vr.pendingEmpty`), en `holds {shares} sh · Pool {pool}`, ko `보유 {shares}주 · Pool {pool}`.

- [ ] **Step 1: Failing server test.** `apps/server/test/mr-pending-view.test.ts`, in `groups by run, then day oldest first, ...` after the `runs.map` assertion:
```ts
    const total = (await t.f.repos.bucketRepo.loadState(t.runId)).buckets.length
    expect(answer.runs.map((r) => [r.costPpm, r.held])).toEqual([[0, { buckets: 2, total, shares: 20 }], [0, { buckets: 0, total, shares: 0 }]])
```
(run r1 is seeded with two buckets of 10 shares, r2 with none) and, in `describe('GET /api/pending/view')`, `expect(body.runs[0]).toMatchObject({ costPpm: 0, held: { buckets: 2, shares: 20 } })`. Add:
```ts
  test('a run whose state cannot be read has no holdings in its head', async () => {
    const t = await setup()
    await t.pending()
    t.f.repos.bucketRepo.loadState = async () => { throw new Error('down') }
    expect((await mrPendingView(t.deps)).runs[0]!.held).toBeNull()
  })
```
Run `bun test mr-pending-view`. Expected: FAIL (`costPpm` and `held` are undefined).
- [ ] **Step 2: Implement the server.** Types as above. `mrPendingView`: per run, `const state = await loadStateOrNull(deps.repos, run.id)`, and the run is pushed with `costPpm: run.costPpm`, `held: state === null ? null : { buckets: state.buckets.filter((b) => b.state !== 'empty').length, total: state.buckets.length, shares: heldShares(state) }` (`heldShares` from `apps/server/src/domain/mr-split.ts`, the balance the split hold checks: the `held` and `force_sell` buckets, so nothing counts shares twice) and `groups: await mrRunGroups(run, deps, undefined, { pendings, opens, state })`. `mrRunGroups` takes the handed state: `read?.state !== undefined ? Promise.resolve(read.state) : rows.length === 0 ? Promise.resolve(null) : loadStateOrNull(repos, run.id)`. Run `bun test mr-pending-view mr-confirm-checked http-pending` and `bun run typecheck`: PASS.
- [ ] **Step 3: Failing web tests.** `apps/web/src/testing/mrPending.ts`: `run12` gains `costPpm: 700, held: { buckets: 2, total: 5, shares: 20 }`, `run14` gains `costPpm: 0, held: null`; `runsList` stays, with the comment "The page no longer reads the runs: the tests assert 0 reads." `MrReviewPages.test.tsx`: in the first test add `expect(text('mrPendingHeld-12')).toBe('2/5 buckets held · 20 sh')` and `expect(byId('mrPendingHeld-14')).toBeNull()`; both `expect(runsList.gets).toBe(1)` become `toBe(0)` (the second one's comment: "The view carries each run's cost: the runs are never read."). `VrPending.test.tsx`, first test: `expect(byId('vrPendingHeld-5')!.textContent).toBe('holds 179 sh · Pool $864.46')`. Run `bun test apps/web/src/components/forms/MrReviewPages apps/web/src/pages/VrPending.test`. Expected: FAIL.
- [ ] **Step 4: Implement the web.** Wire type and both catalog keys. `MrPendingReview.tsx`: delete the `useAsync(api.listRuns ...)` read, its comment and the now unused `useAsync` import; the dialog's `costPpm={runOf(editing.runId)?.costPpm ?? costPpm}`; `head(run)` adds, when `run.held !== null`, `<span data-testid={`mrPendingHeld-${run.runId}`} className="ml-2">{t('pendingView.mr.held', { held: run.held.buckets, total: run.held.total, shares: run.held.shares })}</span>` before the closed note; the file comment's last clause becomes "the view carries each run's cost and holdings"; `MrPendingReviewProps.costPpm`: "the view's cost wins when it has the run". `VrPending.tsx`: `head(r)` adds `<span data-testid={`vrPendingHeld-${r.id}`} className="ml-2">{t('vr.pendingHeld', { shares: r.shares, pool: centsUsd(r.poolCents) })}</span>` (`centsUsd` from `../format`). Run Step 3's command, `bun test apps/web/src/components/forms apps/web/src/pages apps/web/src/i18n` and `bun run typecheck`: PASS.
- [ ] **Step 5: Docs.** `docs/agentic_dev/strategies/mr/confirm-checked.md`, "Runs and groups": the answer's shape becomes `{ today, runs: [{ runId, name, ticker, status, costPpm, held, groups }] }`, with `held is { buckets, total, shares } (the buckets that are not empty, of how many, and their shares; null when the state cannot be read), from the one loadStateOrNull the page hands mrRunGroups (MrPageRead.state).` `docs/agentic_dev/strategies/mr/api.md`: in the `GET /api/pending/view` row only, `status, groups` becomes `status, costPpm, held, groups`. `docs/agentic_dev/strategies/mr/web-pending.md`: in "The Pending tab and the MR Pending page" the sentence on `GET /api/runs` becomes `The page's run head says what the run holds ("2/5 buckets held · 20 sh", pendingView.mr.held; nothing when the state cannot be read), and the edit dialog takes the automatic fee's cost from the view (costPpm): the page reads no run list.`; the "Known limits" bullet keeps only its second half: `- A bucket picker lists the buckets of the read only, so a sell whose bucket an earlier day of the same press creates takes two presses: [the followups file](...)` (the link as it is). `docs/agentic_dev/strategies/vr/web-pending.md`, "The VR Pending page": after the run's name, `what it holds ("holds 179 sh · Pool $864.46", vr.pendingHeld, from the run list)`. Docs checker: PASS; `wc -c docs/agentic_dev/strategies/mr/api.md` under 25,600.
- [ ] **Step 6: Commit.**
```bash
git add apps/server/src/domain/pending-view.ts apps/server/src/domain/mr-pending-view.ts apps/server/test/mr-pending-view.test.ts apps/web/src/components/pending/pendingViewTypes.ts apps/web/src/components/forms/MrPendingReview.tsx apps/web/src/components/forms/MrReviewPages.test.tsx apps/web/src/pages/VrPending.tsx apps/web/src/pages/VrPending.test.tsx apps/web/src/testing/mrPending.ts apps/web/src/i18n/en.json apps/web/src/i18n/ko.json docs/agentic_dev/strategies/mr/confirm-checked.md docs/agentic_dev/strategies/mr/api.md docs/agentic_dev/strategies/mr/web-pending.md docs/agentic_dev/strategies/vr/web-pending.md
git commit -m "feat: the MR and VR Pending run heads say what the run holds"
```

### Task 12: Lane checks and report

- [ ] **Step 1: Run** from the worktree root: `bun test`, `bun run typecheck`, `bun test scripts/agentic-docs.test.ts`, `$DB bun test`, `$DB bun scripts/e2e.ts`. Expected: all pass (the smoke may need one rerun for the known flake #258; record it). The smoke presses "Confirm checked" on all three strategies: a failure there after Tasks 1 to 3 is a real one.
- [ ] **Step 2: Sizes.** `wc -c docs/agentic_dev/strategies/ib/confirm-checked.md docs/agentic_dev/strategies/mr/api.md` (both under 25,600) and `wc -l apps/web/src/components/pending/PendingReview.tsx` (at or under 300).
- [ ] **Step 3: Report** to the controller: the commits (`git log --oneline chore/leftovers-pr2..HEAD`); every new Korean string for #295 with its key (`pendingView.why.linkedElsewhere`, `pendingView.why.crossedCorrection`, `pendingView.ib.noCloseRows`, `pendingView.mr.held`, `vr.pendingHeld`); what lane D's README draft must match (X4 as built in Task 2, both orders; the press result's Dismiss; the VR Pending page's per-run error; the two hand-only reasons; the "No close stored yet" head note; the run heads); any file of another lane that was wanted and not edited; any expected value of an existing test that had to change, with the reason.

## Self-review

- Spec coverage: W1 Task 3; W4 Task 4; W5 Task 5; W6 Task 6; W7 Task 1; X1 Task 8; X2 Task 10; X4 Task 2; U3 Task 11; D3 `today` Task 7; U7 set-up Task 9; #301.4 Task 2. Index Review Focus lines 2, 3 and 4 are this plan's Review Focus 1, 2 and 3.
- The design's "Testing" line for PR 2 ("the hand-only and refusal texts by catalog tests", "the press result by component tests") is met by Tasks 1, 3, 5 and 8.
- Types used across tasks: `HandOnly` / `HandOnlyWire` (Task 1), `RefusedKey.days` / `RefusedKeyWire.days` (Task 3), `MarkTag.orderPrice` (Task 4), `RunAnswer.failure` (Task 8), `VrPendingReviewRun.viewError` (Task 10), `MrViewRun` (Task 11): each is defined in the task that first uses it.
- No file here is in lane C's "Files owned"; `apps/web/src/components/ib/IbPendingReview.tsx` is this lane's, `IbPendingPanel.tsx` lane C's.
