# Meritz Order Ends and Trade Dates Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The day of a Meritz order and of its fills is Meritz's order date, and an order Meritz ended with "Done for day" reads `expired`, in the reads and on the notice stream.

**Architecture:** One function in the Meritz code maps reads Meritz's two end texts; the order status rule and the notice parser both use it. The server takes the trade date from the order date and a fill's day from its order's trade date. The clock rule of `finalityOf` is not touched.

**Tech Stack:** Bun, TypeScript, `bun test`. Packages `@st/brokers` (`packages/brokers/`) and the server (`apps/server/`).

**Spec:** `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`. Read it first; this plan argues from it.

## Global Constraints

- Read `AGENTS.md` and follow it. English only; no Hanzi or Cyrillic character anywhere, tests and fixtures included.
- Test first: every new test is seen failing before the code that passes it.
- Never call the real Meritz API, never read or print a `.env*` file, never start a server.
- `packages/*` never import `apps/*`. No source file over about 300 lines.
- The end texts are exactly `Done for day` and `Market is closed` (both `expired`) and `Client canceled the order` (`cancelled`), compared trimmed and with letter case ignored. The notice service id of an expiry is exactly `OVSMEM20004`.
- `finalityOf`, `ORDER_EXPIRES_AT`, `readAccount`, `readFrom`, `sameOnAdjacentDate` and everything about reservations stay as they are. Nothing changes in `apps/web/` or `packages/telegram/`.
- Docs follow the fact format and the size caps of `AGENTS.md` (topic file 25,600 bytes, index 8,192). A behaviour change and its topic file go in the same commit. `bun test` runs the docs checker; it must pass.
- Commit style `fix:` / `docs:` / `test:`. One commit per task. Do not push; the directing session opens the pull request.

## Review Focus

Each line has its test in the task named.

1. Meritz sends an end text with other letter case or spaces around it (`DONE FOR DAY `): it still reads `expired` (Task 1, Step 1).
2. A part-filled order that expired, followed in the history by a cancel row in state 0: it stays `expired` with its filled shares, and the cancel row is still dropped (Task 1, Step 5).
3. A notice with no `svc_id` field at all (the older recorded samples): `expired` is false and the frame is not an error (Task 2, Step 1).
4. An order stored earlier under the old rule (trade date one day before its order date) is read again: the same row is updated, its trade date stays, no second row (Task 3, Step 1).
5. Meritz gives an order date that is not a NYSE trading day (a Saturday): the order is stored under that date with one log line and nothing throws (Task 3, Step 1).

---

### Task 1: The broker read says `expired`

**Files:**
- Modify: `packages/brokers/src/types.ts` (`OrderStatus`), `packages/brokers/src/meritz/codes.ts`, `packages/brokers/src/meritz/reads.ts` (`orderOf`), `packages/brokers/src/meritz/history.ts` (`historyOrderOf`), `packages/brokers/src/meritz/amend.ts`, `packages/brokers/src/fake/fake-cues.ts`
- Test: `packages/brokers/test/meritz-codes.test.ts`, `packages/brokers/test/meritz-reads.test.ts`, `packages/brokers/test/meritz-history.test.ts`, `packages/brokers/test/meritz-amend.test.ts`
- Docs: `docs/agentic_dev/platforms/meritz.md`, new `docs/agentic_dev/platforms/meritz-orders.md`, `docs/agentic_dev/platforms/README.md`

**Interfaces:**
- Produces: `endOf(text: string): 'expired' | 'cancelled' | null` exported from `packages/brokers/src/meritz/codes.ts`.
- Produces: `OrderStatus = 'open' | 'partly' | 'filled' | 'cancelled' | 'refused' | 'expired'`.
- Produces: `orderStatusOf(r: { stat: string; shares: number; filled: number; cancelled: number; reason: string }): OrderStatus` (`reason` is required, so no caller forgets it).

- [ ] **Step 1: Write the failing tests for the code maps** in `meritz-codes.test.ts`:

```ts
test('endOf reads the end texts, trimmed and in any letter case', () => {
  expect(endOf('Done for day')).toBe('expired')
  expect(endOf('Market is closed')).toBe('expired')
  expect(endOf(' market IS closed ')).toBe('expired')
  expect(endOf(' DONE FOR DAY ')).toBe('expired')
  expect(endOf('Client canceled the order')).toBe('cancelled')
  expect(endOf('client canceled the order')).toBe('cancelled')
  for (const other of ['', 'Not enough orderable amount', 'Done', 'Done for day.', 'Broker Rejected: The current time does not support this order type.']) expect(endOf(other)).toBeNull()
})
```

Extend the table of the existing `orderStatusOf` test with a `reason` column: every existing case gets `''` and keeps its status, and these are added (stat, shares, filled, cancelled, reason, status):

```ts
['0', 10, 0, 0, 'Done for day', 'expired'], ['0', 10, 4, 0, 'Done for day', 'expired'], ['0', 10, 10, 0, 'Done for day', 'filled'],
['1', 10, 0, 0, 'Done for day', 'refused'], ['3', 10, 0, 0, 'Done for day', 'cancelled'], ['0', 10, 4, 6, 'Done for day', 'cancelled'],
['0', 10, 0, 0, 'Client canceled the order', 'open'], ['0', 10, 0, 0, 'Not enough orderable amount', 'open'],
['0', 10, 0, 0, 'Market is closed', 'expired'], ['0', 10, 10, 0, 'Market is closed', 'filled'],
['1', 10, 0, 0, 'Broker Rejected: The current time does not support this order type.', 'refused'],
```

- [ ] **Step 2: Run** `bun test packages/brokers/test/meritz-codes.test.ts`. Expected: FAIL (`endOf` is not exported; the new cases read `open` or `partly`).

- [ ] **Step 3: Implement** `endOf` and the new `orderStatusOf` in `codes.ts`, and add `'expired'` to `OrderStatus`. The rules of `orderStatusOf` run in this order: a refused state (`1`, `2`, `4`), an auto-cancel (`3`), a confirmed cancel (`cancelled > 0`), all filled, **`endOf(reason) === 'expired'`**, some filled, open. Pass `reason` from the row's `ovrs_stck_rfus_reas` in `orderOf` and `historyOrderOf`, and `''` in `fake-cues.ts`. Update the doc comment of `orderStatusOf`.

- [ ] **Step 4: Write the failing tests for the two reads**, from the rows recorded on the real account on 2026-12-29. Build each row on the fixture's first row (`fixture('orders-today').data[0]`, `pages[0].data[0]`), overriding the fields below; a today row also sets `ovrs_stck_symb_iscd: 'INTC'` and `iscd: 'INTC.OQ'`, a history row `iscd: 'INTC.OQ'`. Every row: `seln_byov_clcd: '2'`, `aspr_type_code: '2'`, `oder_date: '20261228'`, `ovrs_stck_oder_stat_cls_code: '0'`, no fill.

Today's list (`odqt: 1`, `cntg_qty: 0`):

| `oder_no` | `orgl_oder_no` | price | `ncnt_qty` | `cncl_cnfr_qty` | `rctf_cnfr_qty` | `oder_rctf_cncl_cls_code` | `oder_exec_ymdh` | `ovrs_stck_rfus_reas` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 626067 | 626029 | `31.00000000` | 0 | 1 | 0 | `2` | `2026-12-29 08:27:19` | `Client canceled the order` |
| 626029 | 625975 | `31.00000000` | 0 | 0 | 1 | `1` | `2026-12-29 08:27:04` | (empty) |
| 625975 | 0 | `30.00000000` | 0 | 0 | 0 | `0` | `2026-12-29 08:26:46` | (empty) |
| 620794 | 0 | `55.00000000` | 0 | 0 | 0 | `0` | `2026-12-29 07:47:25` | `Done for day` |

In `meritz-reads.test.ts`, test `"an order Meritz ended reads expired, and a modified order still reads cancelled"`: `readTodayOrders` over these four rows answers three orders, `626029` `cancelled`, `625975` `cancelled`, `620794` `{ status: 'expired', refusal: 'Done for day', filledShares: 0, cancelledShares: 0, ref: { orderNo: '620794', orderDate: '2026-12-28' } }`. A second assertion: the same `620794` row as it read before the end (`ncnt_qty: 1`, the text empty) is `open`.

Also in `meritz-reads.test.ts`, test `"an unfilled limit-on-close order reads expired after the close, and a refused cancel row changes nothing"`, from the rows of 2026-12-29 (`oder_date: '20261229'`, `aspr_type_code: '5'`, `oder_cond_cls_code: '7'`, price `30.00000000`, `odqt: 1`, no fill):

| `oder_no` | `orgl_oder_no` | `ncnt_qty` | `cncl_cnfr_qty` | `oder_rctf_cncl_cls_code` | state | `ovrs_stck_rfus_reas` |
| --- | --- | --- | --- | --- | --- | --- |
| 1170065 | 0 | 0 | 0 | `0` | `1` | `Broker Rejected: The current time does not support this order type.` |
| 1167688 | 1166710 | 0 | 0 | `2` | `1` | the same text |
| 1166710 | 0 | 0 | 0 | `0` | `0` | `Market is closed` |

`readTodayOrders` answers `1170065` `refused` with that text as `refusal`, the cancel row `1167688` still in the list with `kind: 'cancel'` and status `refused`, and `1166710` `{ status: 'expired', type: 'loc', refusal: 'Market is closed', cancelledShares: 0 }`. With `1166710` as it read before the close (`ncnt_qty: 1`, the text empty) it is `open`.

In `meritz-history.test.ts`, test `'a history row with Done for day reads expired'`: the same four orders as history rows (`oder_dqty: '1.0000000000'`, `cntg_dqty: '0.0000000000'`, the same numbers, kinds, times and texts; the history has no `ncnt_qty`, `cncl_cnfr_qty` or `rctf_cnfr_qty` to set) read through `readOrderHistory(client, '2026-12-28', '2026-12-28')` as three orders with the same three statuses.

- [ ] **Step 5: Write the failing tests for the fold** in `meritz-amend.test.ts`, with the file's `order` helper:

```ts
test('an expired order is not open: a later cancel row leaves it expired and is still dropped', () => {
  const rows = [order('1', { status: 'expired', shares: 10, filledShares: 4 }), order('2', { kind: 'cancel', originalOrderNo: '1', shares: 10 })]
  const out = foldAmendments(rows, 'history')
  expect(out).toHaveLength(1)
  expect(out[0]).toMatchObject({ status: 'expired', filledShares: 4, cancelledShares: 0 })
})

test('an expired order is not ended by a later modify row, and an expired modify row still ends its target', () => {
  const kept = foldAmendments([order('1', { status: 'expired' }), order('2', { kind: 'modify', originalOrderNo: '1' })], 'today')
  expect(kept.map((o) => o.status)).toEqual(['expired', 'open'])
  const ended = foldAmendments([order('1'), order('2', { kind: 'modify', originalOrderNo: '1', status: 'expired' })], 'today')
  expect(ended.map((o) => o.status)).toEqual(['cancelled', 'expired'])
})
```

(Adjust the helper calls to its real parameters; the assertions stand.)

- [ ] **Step 6: Run** `bun test packages/brokers`. Expected: the Step 4 and Step 5 tests fail only where the fold is involved (the first amend test: the order reads `cancelled`); the read tests pass if Step 3 is complete.

- [ ] **Step 7: Implement the fold** in `amend.ts`: `open` also excludes `'expired'`; `live` does not change. Correct the comment that explains the earlier-date lookup by two Korean dates: Meritz's order date is the trading day (measured), so an amendment normally carries its target's date; the lookup of the nearest earlier date stays as a guard.

- [ ] **Step 8: Docs.** `docs/agentic_dev/platforms/meritz.md` is at 24,654 of 25,600 bytes, so the order reads get their own topic file:
  - Create `docs/agentic_dev/platforms/meritz-orders.md` (header in the fact format: `# Platforms: Meritz order reads`, `Scope:`, `Read with:`, `Main code:`) and move into it the sections "Today's orders and executions", "The order history read" and "Modify and cancel rows are folded" (and "The rows of a read" if it reads better there), with the "Known limits" lines that belong to them. Add its row to `docs/agentic_dev/platforms/README.md` and fix every link the checker reports.
  - Add to it one section "The order date is the trading day" and one "Meritz ends an unfilled order with Done for day", stating the measurements of the spec's Intent about the order date, the two `expired` texts, the refusal that follows an acceptance and the modified order's zero count as facts about Meritz, then the status rule order and `endOf`, each with its `- Code:` and `- Tests:` lines.
  - In `meritz.md`, the section on the code maps names `endOf` and the new rule order of `orderStatusOf`.

- [ ] **Step 9: Run** `bun test packages/brokers` (all pass), `bun test scripts/agentic-docs.test.ts` (pass), `bun run typecheck` (clean; a `switch` or map over `OrderStatus` that it reports gets its `expired` case).

- [ ] **Step 10: Commit** `fix: a Meritz order ended with "Done for day" reads expired`.

---

### Task 2: A notice says `expired`, and an end text is not a refusal

**Files:**
- Modify: `packages/brokers/src/types.ts` (`OrderNotice`), `packages/brokers/src/meritz/notices.ts` (`noticeOf`), `packages/brokers/src/fake/fake-stream.ts` and any other place the typecheck shows building an `OrderNotice` (`apps/server/test/broker-live.test.ts`, `apps/server/test/broker-wiring-live.test.ts`)
- Test: `packages/brokers/test/meritz-notices.test.ts`
- Docs: `docs/agentic_dev/platforms/meritz-notices.md`, `docs/agentic_dev/platforms/interface-and-registry.md`

**Interfaces:**
- Consumes: `endOf` from Task 1.
- Produces: `OrderNotice.expired: boolean` (required, beside `refused`).

- [ ] **Step 1: Write the failing tests** in `meritz-notices.test.ts`. Three bodies recorded on 2026-12-29, each built on `ACCEPT_BODY` (so the account fields are the sample's):

```ts
const INTC = { iscd: 'INTC.OQ', symb: 'INTC', deal_cls_code: '2', tlms_aspr_qty: '1', cntg_prc: '0', cntg_qty: '0' }
const NEW_BODY = { ...ACCEPT_BODY, ...INTC, svc_id: 'OVSMEM20001', oder_date: '20261229', oder_no: '639951', orgl_oder_no: '0', mbcr_oder_time: '100503000', rctf_cncl_cls_code: '1', aspr_prc: '30', aspr_cond_clcd: '8', rfus_reas: '' }
const CANCEL_BODY = { ...NEW_BODY, svc_id: 'OVSMEM20003', oder_no: '639968', orgl_oder_no: '639951', mbcr_oder_time: '100506000', rctf_cncl_cls_code: '3', rfus_reas: 'Client canceled the order' }
const DONE_BODY = { ...NEW_BODY, svc_id: 'OVSMEM20004', oder_date: '20261228', oder_no: '620794', mbcr_oder_time: '074725000', aspr_prc: '55', aspr_cond_clcd: '0', rfus_reas: 'Done for day' }

test('the recorded new, cancel and done-for-day notices: none is refused, only the last is expired', () => {
  expect(notice(frame(NEW_BODY))).toMatchObject({ orderNo: '639951', kind: 'new', refused: false, expired: false, orderDate: '2026-12-29' })
  expect(notice(frame(CANCEL_BODY))).toMatchObject({ orderNo: '639968', originalOrderNo: '639951', kind: 'cancel', refused: false, expired: false })
  expect(notice(frame(DONE_BODY))).toMatchObject({ orderNo: '620794', kind: 'new', refused: false, expired: true, orderDate: '2026-12-28', price: 550_000n })
})

test('expired follows the service id or the text; refused follows the reason code or any other text', () => {
  expect(notice(frame({ ...DONE_BODY, rfus_reas: '' })).expired).toBe(true)
  expect(notice(frame({ ...DONE_BODY, svc_id: 'OVSMEM20001', rfus_reas: ' done for day ' }))).toMatchObject({ expired: true, refused: false })
  expect(notice(frame({ ...DONE_BODY, aspr_rfus_reas_code: '0123' }))).toMatchObject({ expired: true, refused: true })
  expect(notice(frame({ ...NEW_BODY, rfus_reas: 'no funds' }))).toMatchObject({ expired: false, refused: true })
  expect(notice(frame({ ...NEW_BODY, rfus_reas: 'Market is closed' }))).toMatchObject({ expired: true, refused: false })
  expect(notice(frame({ ...NEW_BODY, rfus_reas: 'Broker Rejected: The current time does not support this order type.' }))).toMatchObject({ expired: false, refused: true })
  const { svc_id: _gone, ...noService } = NEW_BODY
  expect(notice(frame(noService))).toMatchObject({ expired: false, refused: false })
})
```

The existing test `'a refusal, a market price and a ticker from iscd'` stays and must still pass.

- [ ] **Step 2: Run** `bun test packages/brokers/test/meritz-notices.test.ts`. Expected: FAIL (`expired` is undefined; the cancel and done bodies read `refused: true`).

- [ ] **Step 3: Implement** in `noticeOf`: `expired` is true when `svc_id` is `OVSMEM20004` (a named constant) or `endOf(rfus_reas) === 'expired'`; `refused` is true when `aspr_rfus_reas_code` is not empty, or `rfus_reas` is not empty and `endOf(rfus_reas)` is null. Add `expired: boolean` to `OrderNotice` and give every other builder of an `OrderNotice` its `expired: false`.

- [ ] **Step 4: Docs.** `meritz-notices.md`: the `refused` line of "A frame is an ack, an error, a notice or nothing" becomes the two rules, a line names the four service ids (`OVSMEM20001` new, `OVSMEM20002` modify, `OVSMEM20003` cancel, `OVSMEM20004` done for day), and the "Known limits" line saying no refused or cancelled notice was recorded is corrected (a cancel and an expiry are recorded; a refusal still is not). `interface-and-registry.md`: `OrderNotice` gains `expired`.

- [ ] **Step 5: Run** `bun test packages/brokers apps/server/test/broker-live.test.ts apps/server/test/broker-wiring-live.test.ts scripts/agentic-docs.test.ts` and `bun run typecheck`. Expected: all pass, clean.

- [ ] **Step 6: Commit** `fix: a Meritz notice says expired, and an end text is not a refusal`.

---

### Task 3: The trade date and the fill's day are Meritz's order date

**Files:**
- Modify: `apps/server/src/domain/broker/order-store.ts` (`storeOrder`), `apps/server/src/domain/broker/pending-rows.ts` (`groupFills`), `apps/server/src/db/repos-broker-evidence.ts` (`forFills`)
- Test: `apps/server/test/broker-order-store.test.ts`, `apps/server/test/broker-pending-rows.test.ts`, `apps/server/test/db-broker-evidence.test.ts`, new `apps/server/test/broker-sync-ends.test.ts` (`apps/server/test/broker-sync.test.ts` is already at 330 lines)
- Docs: `docs/agentic_dev/platforms/orders-and-fills.md`, `docs/agentic_dev/platforms/design-record.md`, new `docs/superpowers/followups/2026-12-29-meritz-order-ends-followups.md`; `docs/agentic_dev/shared/pending-review.md` only if it states how a broker fill's day is worked out

**Interfaces:**
- Consumes: `OrderStatus` with `expired` from Task 1 (an `OrderState` may now carry `status: 'expired'`; `patchOf` writes it and `finalityOf` already ends on it).
- Produces: nothing new by name. `groupFills` and `forFills` keep their signatures.

- [ ] **Step 1: Write the failing tests for the trade date** in `broker-order-store.test.ts`, with the file's `order`, `read` and `setup` helpers (the stored rows are read back from the fake repo the way the file's other tests do):
  - `'a new order takes Meritz\'s order date as its trade date, whatever its placed time'`: an order with `ref.orderDate` `'2026-12-18'` placed at `'2026-12-18 10:05:03'` Korea time (20:05 New York on 12-17) is stored with `tradeDate` `'2026-12-18'`; one with order date `'2026-12-18'` placed at `'2026-12-19 02:00:03'` Korea time (12:00 New York on 12-18) is stored with `'2026-12-18'`; one with `placedAtMs: null` is stored with its order date.
  - `'an order stored under the old trade date is updated in place when read again'` (Review Focus 4): the repo already holds the first order above with `tradeDate` `'2026-12-17'`, not final; the read shows it with 1 filled share. One row remains, its `tradeDate` is still `'2026-12-17'` and `filledShares` is 1.
  - `'an order date that is not a trading day is stored as it comes, with one log line'` (Review Focus 5): order date `'2026-12-19'` (a Saturday) is stored with `tradeDate` `'2026-12-19'`, and the log holds exactly one line ending `: order date is not a NYSE trading day`; reading it again adds no line.

- [ ] **Step 2: Write the failing tests for the fill's day.**
  - In `broker-pending-rows.test.ts`, replace `'a group splits by New York day'` with `'a fill is dated by its order\'s trade date, and one price is one group across New York midnight'`:

```ts
const order = orderRow({ tradeDate: '2026-12-21' })
// 20:30 New York on Friday 12-18, 23:59:59 and 00:00:00 around New York midnight
const evening = fills([{ filledAt: T('2026-12-19T01:30:00Z') }, { filledAt: T('2026-12-19T04:59:59Z') }, { filledAt: T('2026-12-19T05:00:00Z') }])
expect(groupFills(order, evening).map((g) => [g.filledOn, g.shares, g.price, g.firstFillId, g.feeCents])).toEqual([
  ['2026-12-21', 6, 600_000n, 101, 5], ['2026-12-21', 4, 600_500n, 103, 0],
])
```

  (The fee column follows the file's own `orderRow` fee set-up, as the replaced test did.) The other tests of the file keep passing: their order's trade date is the New York day of their fills.
  - In `db-broker-evidence.test.ts`, test `'the evidence of a fill is dated by its order\'s trade date'`: an order with `tradeDate` `'2026-12-21'` and a fill at `2026-12-19T01:30:00Z` answers `filledOn` `'2026-12-21'`. Fix the file's other expectations only where their order's trade date differs from the New York day of the fill.

- [ ] **Step 3: Write the failing sync tests** in the new `broker-sync-ends.test.ts`, with a set-up modelled on `setup` of `broker-sync.test.ts` (share it by import or by a helper in `apps/server/test/broker-domain-fakes.ts`; do not copy more than the tests need). One SOXL run, one account:
  - `'an evening order dated the next trading day is not final on its first sync'`: order date `'2026-12-18'`, placed `'2026-12-18 10:05:03'`, status `open`; `syncAccount` at `T('2026-12-18T01:06:00Z')` (20:06 New York on 12-17) stores it with `tradeDate` `'2026-12-18'` and `finalAt` null, and the result's `final` is 0.
  - `'an order Meritz ended is final at once with status expired and its filled shares are taken in'`: order date `'2026-12-18'`, 3 shares, 2 filled, status `expired`, two executions of 1 share; `syncAccount` at `T('2026-12-19T00:52:00Z')` (19:52 New York, before the clock rule) leaves it with `finalAt` set, status `expired`, `filledShares` 2, and the run's pending rows hold 2 shares dated `'2026-12-18'`.
  - `'an order Meritz never marks still ends by the clock'`: the same order with status `partly` is not final at 19:52 and is final with status `expired` at `T('2026-12-19T01:00:00Z')` (20:00 New York).

- [ ] **Step 4: Run** `bun test apps/server/test/broker-order-store.test.ts apps/server/test/broker-pending-rows.test.ts apps/server/test/broker-sync-ends.test.ts` and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-broker-evidence.test.ts`. Expected: the new tests FAIL (trade date `2026-12-17`; no log line; groups split by day; `filledOn` `2026-12-18`; the evening order final on its first sync). Tests that pin behaviour the code already has may pass at once (the null placed time, the order stored under the old date, the second and third sync tests); name each in the report.

- [ ] **Step 5: Implement.**
  - `storeOrder`: `const tradeDate = o.ref.orderDate`. When `!isTradingDay(tradeDate)` (`@st/calendar`), log `` `${tag}: order date is not a NYSE trading day` `` once, at the insert only. Drop the import that is no longer used.
  - `groupFills`: one group per price, in the order of the first fill of each; `filledOn` is `order.tradeDate`. Update its doc comment.
  - `forFills`: select the order's `tradeDate` and answer it as `filledOn`; `filledAt` is no longer needed for the day (keep it in the query only if something else reads it).

- [ ] **Step 6: Run the whole suite.** Other tests that build an order whose order date differs from the New York day of its placed time will now see another trade date: fix the fixture (give the order the date the test means), never the rule, and list each one in the report.

Run, from the repo root:
  - `bun test` (0 fail)
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` (0 fail)
  - `bun run typecheck` (clean)
  - `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` (passes)

- [ ] **Step 7: Docs.**
  - `orders-and-fills.md`: "A sync reads both Korea dates of a session" is retitled and corrected (an order's date is Meritz's trading day, which begins at 20:00 New York the evening before; the read's date range stays as it is and why it still covers it; a new order's trade date is its order date; the non-trading-day log line); "When an order is final" (Meritz's `expired` first, the clock as the backstop for an order Meritz shows no end for); "The evidence of a broker row" and "The intake writes broker rows into Pending" (a fill's day is its order's trade date; one group per price); the two "Known limits" lines about the placed time are removed. Fix every link to a retitled heading.
  - New `docs/superpowers/followups/2026-12-29-meritz-order-ends-followups.md`: the spec's "Still to measure" and "Follow-ups" items, one line each. New "Known limits" lines link to it.
  - `design-record.md`: one line naming this spec, this plan and the followups file.
  - Run `bun test scripts/agentic-docs.test.ts` (pass).

- [ ] **Step 8: Commit** `fix: a Meritz order and its fills are dated by Meritz's order date`.

---

## After the tasks (the directing session, not a builder)

- Whole-branch review, then the read-only check on the real account from the branch: the history of 2026-12-28 shows order #620794 as `expired`, and the evening test orders of 2026-12-28 carry order date 2026-12-29.
- Open the pull request; it is merged only on the owner's word.
