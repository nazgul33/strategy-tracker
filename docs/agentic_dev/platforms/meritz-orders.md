# Platforms: Meritz order reads
Scope: what Meritz says about an order (its trading day, its end, its status) and the reads of orders built on it: today's orders, executions, the order history and the folding of modify and cancel rows.
Read with: [README.md](README.md), [meritz.md](meritz.md) (the client, paging, the code maps, the rows of a read and Meritz's times), [interface-and-registry.md](interface-and-registry.md#a-session-reads-one-account) (`OrderState`).
Main code: `packages/brokers/src/meritz/reads.ts`, `packages/brokers/src/meritz/history.ts`, `packages/brokers/src/meritz/amend.ts`, `packages/brokers/src/meritz/codes.ts`

## The order date is the trading day
`oder_date` follows neither the Korea calendar nor the New York clock. As measured on the account (INTC, 2026-12-28 and 2026-12-29):
- An order placed on 12-28 at 17:47 New York (after-market) carries `20261228`.
- Orders placed from 20:05 New York that evening (the day market, 10:00 to 18:00 Korea time) carry `20261229`, as do those placed on 12-29 at 04:05, 07:30, 09:35 and 12:00 New York (the last is 02:00 Korea time on 12-30).
- The date steps forward when the day market opens at 20:00 New York, and today's list empties at the same moment.
- Code: `packages/brokers/src/meritz/reads.ts` (`orderOf`), `packages/brokers/src/meritz/history.ts` (`historyOrderOf`)
- Tests: `packages/brokers/test/meritz-reads.test.ts`
- Spec: `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`

## Meritz ends an unfilled order with Done for day
As measured on the account (the same days):
- An unfilled day order ended at 19:50:24 New York, when the after-market session closed. Its row in today's list then read `ncnt_qty` 0, `cntg_qty` 0, `cncl_cnfr_qty` 0, `ovrs_stck_oder_stat_cls_code` 0 and `ovrs_stck_rfus_reas` `Done for day` (before: `ncnt_qty` 1 and no text). The history row has state 0 and the same text, and no unfilled count.
- An unfilled limit-on-close order reads the same way from 16:01 New York, with the text `Market is closed`.
- An exchange refusal comes after Meritz's acceptance: limit-on-close orders sent at 15:55 and 15:58 New York were answered `0001` (accepted) and then read state 1, `ncnt_qty` 0 and `Broker Rejected: The current time does not support this order type.` A cancel sent at 15:50 was accepted too; its cancel row read state 1, `cncl_cnfr_qty` 0 and the same text, and its target stayed open until the close.
- A confirmed cancel carries a text in the same field: `Client canceled the order`.
- The first row of a modified order also reads `ncnt_qty` 0, with no fill, cancel or text. So a zero unfilled count does not mean expired, and the count is not read.
- Code: `packages/brokers/src/meritz/codes.ts` (`endOf`), `packages/brokers/src/meritz/reads.ts` (`orderOf`)
- Tests: `packages/brokers/test/meritz-reads.test.ts`, `packages/brokers/test/meritz-history.test.ts`
- Spec: `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`

## The status of an order
`endOf` reads an end text, trimmed and in any letter case: `Done for day` and `Market is closed` are `expired`, `Client canceled the order` is `cancelled`, and any other text is null. `orderStatusOf` takes the first rule that holds: stat 1, 2 or 4 is `refused`; stat 3 is `cancelled` (even with fills); confirmed cancelled shares above 0 are `cancelled`; filled equal to ordered, with ordered above 0, is `filled`; an `expired` text is `expired` (also with some shares filled, which the order keeps); filled above 0 is `partly`; otherwise `open` (so a 0/0 row is open). A cancel is told by the state and the shares, never by the text. Today's list and the history both pass `ovrs_stck_rfus_reas`, which also stays the order's `refusal`.
- Code: `packages/brokers/src/meritz/codes.ts` (`endOf`, `orderStatusOf`), `packages/brokers/src/meritz/reads.ts` (`orderOf`), `packages/brokers/src/meritz/history.ts` (`historyOrderOf`)
- Tests: `packages/brokers/test/meritz-codes.test.ts`, `packages/brokers/test/meritz-reads.test.ts`, `packages/brokers/test/meritz-history.test.ts`
- Spec: `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`

## Today's orders and executions
`readTodayOrders` pages `GET /trading/v1/overseas/orders/today` with `cntg_cls_code=0` (every state; 1 filled, 2 not filled) and `seln_byov_clcd=0` (both sides; 1 sell, 2 buy). The portal calls both optional, but without `cntg_cls_code` Meritz answers `5820` (nothing). `oder_date` is [the trading day](#the-order-date-is-the-trading-day). `ref` is `oder_no` as text and `isoOf(oder_date)`; `originalOrderNo` is null when `orgl_oder_no` is 0, empty or absent. `price` is null for market, MOO and MOC, otherwise `ovrs_stck_oder_prc`; `avgFillPrice` is `cntg_crnc_prc` when `cntg_qty` is above 0, else null; `filledAmount` is `cntg_camt`; `fee` is `oder_cfee` plus `acpl_oder_cexpn` (the commission plus the local costs, myriadths) with both in `feeParts`, and `fee` is null (and `feeParts` null) when the row has neither field, never `0n`; `refusal` is `ovrs_stck_rfus_reas` or null; `placedAt` is `oder_exec_ymdh` as given and `placedAtMs` its instant ([times](meritz.md#meritz-times-are-read-as-the-korean-clock)). The shares are the whole parts of `odqt`, `cntg_qty` and `cncl_cnfr_qty`, with `fraction` true when any had a remainder; [the status](#the-status-of-an-order) reads them with their fractions, so 10.55 ordered and 10 filled is `partly`. `readExecutions` pages `GET /trading/v1/overseas/orders/detail` with `oder_sta_date` (compact) and `oder_no`, keeps the rows whose `cntg_no` is above 0 and maps `cntg_no`, `cntg_dqty`, `cntg_crnc_prc`, `cntg_camt` and `cntg_ymdh` (as given, with `filledAtMs` its instant); each execution is for one fill, not a running total. `readTodayOrders` returns its rows through `foldAmendments(rows, 'today')`.
- Code: `packages/brokers/src/meritz/reads.ts` (`readTodayOrders`, `readExecutions`, `rowsOf`)
- Tests: `packages/brokers/test/meritz-reads.test.ts`

## The order history read
`readOrderHistory(from, to)` (the session's `ordersBetween`, Meritz order dates, both ends included) pages `GET /trading/v1/overseas/orders/history` (TR `obtro_oder_201r`, 10 requests a second) with `oder_sta_date` and `oder_fin_date` (`YYYYMMDD`; a start after the end is `3174`), `cntg_cls_code=0` and `seln_byov_clcd=0` (every side; an unlisted value silently gives `5820`). Later pages send `tr_cont=1` and `tr_cont_key` back byte for byte in the query string. `5762` is more, `5766` done and `5820` nothing; an error is HTTP 500 with `rsp_cd` and `rsp_msg` and no `data`. A row is read from `oder_date`, `oder_no`, `orgl_oder_no` (0 for a new order, else the order just before), `iscd`, `seln_byov_clcd`, `oder_dqty`, `cntg_dqty`, `ovrs_stck_oder_prc`, `ovrs_stck_oder_stat_cls_code`, `oder_rctf_cncl_cls_code`, `oder_exec_ymdh`, `aspr_type_code` (today's codes), `ovrs_stck_rfus_reas` and `entm_onsl_intg_clcd`. `ncnt_odqt` is unreliable, and `cntg_no`, `oder_amt` and `oder_unpr` are always 0; the row has no fee and no confirmed cancel quantity.
- The ticker is `iscd` before its last dot and the order exchange comes from the suffix through `US_EXCHANGES` (`OQ` 0537, `NY` 0321, `AX` 0066); any other suffix gives `''` and the row is kept.
- Shares are `oder_dqty` and filled shares `cntg_dqty` (whole parts; `fraction` is true for a remainder or for `entm_onsl_intg_clcd` `30`); `cancelledShares` is 0, `avgFillPrice` null, `filledAmount` 0 and `fee` and `feeParts` null.
- [The status](#the-status-of-an-order) is read with no cancelled shares, as a row has none.
- The rows go through `foldAmendments(rows, 'history')`.
- Code: `packages/brokers/src/meritz/history.ts` (`readOrderHistory`), `packages/brokers/src/meritz/prices.ts` (`US_EXCHANGES`), `packages/brokers/src/meritz/session.ts` (`openMeritz`)
- Tests: `packages/brokers/test/meritz-history.test.ts`
- Spec: `docs/superpowers/plans/2026-12-21-trading-platforms-pr3-account-runs.md`

## Modify and cancel rows are folded
Meritz lists a modify or a cancel as a row of its own, and a modify takes a new order number. `foldAmendments(rows, source)` makes a confirmed cancel row mark its target `cancelled` (followed back through its modify chain, so a cancel of a modified order reaches the first order too), keeps the target's filled shares and drops the cancel row. A confirmed modify row ends its target as `cancelled` and stays as an order of its own (`kind` `modify`, `originalOrderNo` the target). A modify row that is refused or cancelled changes nothing; an `expired` one ends its target as a live one does. A target that is `filled` or `expired` is no longer open: a later modify or confirmed cancel leaves it as it is, and that cancel row is still dropped. Today's read confirms a cancel by its confirmed shares above 0, which become the target's `cancelledShares`. The history has no such quantity, so a cancel row that is neither refused nor cancelled counts as confirmed and cancels the target's shares not yet filled. A cancel row that is not confirmed stays in the list, and a confirmed one with no target in the rows is dropped. A target is the order of the named number on the amending row's own order date, else on the nearest earlier date; a later date is never searched. As [the order date is the trading day](#the-order-date-is-the-trading-day), an amendment normally carries its target's date, and the earlier date is only a guard. A target is looked up by order date and number. The rows given are not changed.
- Code: `packages/brokers/src/meritz/amend.ts` (`foldAmendments`)
- Tests: `packages/brokers/test/meritz-amend.test.ts`

## Known limits
- The history has no fee, no execution number and no average fill price; only today's read gives a fee, and the history's cancel confirmation is a rule, not a quantity.
- The order date is not measured for a Sunday evening, a Friday evening or around a US holiday ([followups](../../superpowers/followups/2026-12-29-meritz-order-ends-followups.md)).
- A modify Meritz accepts and the exchange then refuses can leave its still live target stored as final `cancelled`, so a later fill of it gives only the late-fill warning ([followups](../../superpowers/followups/2026-12-29-meritz-order-ends-followups.md)).
- Other end texts may exist (an early close, a halted stock): an order with an unknown one keeps the status its state and shares give ([followups](../../superpowers/followups/2026-12-29-meritz-order-ends-followups.md)).
