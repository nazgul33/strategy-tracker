# Meritz order ends and trade dates: design

Status: approved by the owner on 2026-12-29. Built on main after pull request #328 (merged the same day).

## Intent
The app decides by its own clock which trading day a Meritz order belongs to and when it has expired. Reads of the owner's real account on 2026-12-28 and 2026-12-29 show both rules are wrong, and that Meritz says these things itself.

What was measured (all orders INTC, Nasdaq):
- **The order date is the trading day.** `oder_date` does not follow the Korea calendar or the New York clock. Order #620794, placed 2026-12-28 17:47 New York (after-market), carries `20261228`. Orders placed from 20:05 New York the same evening (the day market, 10:00 to 18:00 Korea time) carry `20261229`, and so do the orders placed at 04:05, 07:30, 09:35 and 12:00 New York on 12-29 (the last is 02:00 Korea time on 12-30). The date steps forward when the day market opens at 20:00 New York, and today's list empties at the same moment.
- **Meritz ends an unfilled day order itself.** #620794 ended at 19:50:24 New York, when the after-market session closed. Its row in today's list then read `ncnt_qty=0`, `cntg_qty=0`, `cncl_cnfr_qty=0`, `ovrs_stck_oder_stat_cls_code=0` and `ovrs_stck_rfus_reas=Done for day` (before: `ncnt_qty=1`, the text empty). The history row reads state `0` and the same text; it has no unfilled count.
- **An unfilled limit-on-close order ends with another text.** Orders #1166710 and #958511 (limit-on-close, not filled at the close of 2026-12-29) read from 16:01 New York `ncnt_qty=0`, no fill, no cancel, state `0` and `ovrs_stck_rfus_reas=Market is closed`.
- **A refusal by the exchange comes after Meritz's acceptance.** Limit-on-close orders placed at 15:55 and 15:58 New York were answered `0001` (accepted) and then read state `1`, `ncnt_qty=0` and the text `Broker Rejected: The current time does not support this order type.` A cancel sent at 15:50 was answered `0001` too, and its cancel row (#1167688) reads state `1`, `cncl_cnfr_qty=0` and the same text, while its target stayed open until the close.
- **The end is sent on the stream.** One notice with `svc_id` `OVSMEM20004`, `rctf_cncl_cls_code` `1`, `rfus_reas` `Done for day`, `aspr_rfus_reas_code` empty. (`OVSMEM20001`, `20002`, `20003` are new, modify, cancel.)
- **A confirmed cancel carries a text in the same field.** Notice `OVSMEM20003`, `rfus_reas` `Client canceled the order`, `aspr_rfus_reas_code` empty.
- **A modified order's first row also reads `ncnt_qty=0`** with no fill, no cancel and no text (#625975), so a zero unfilled count alone does not mean expired.

What the app does today:
- Meritz's trading day is the New York trading day with one difference: it begins at 20:00 New York the evening before, with the day market. The app instead uses the New York calendar day of a clock time, for an order and for a fill, so everything between 20:00 and midnight New York lands on the day before.
- `storeOrder` (`apps/server/src/domain/broker/order-store.ts`) gives a new order the New York calendar day of its placed time as trade date. An order placed at 20:05 New York gets that evening's date, and `finalityOf` (from 20:00 on its own day) marks it `expired` on the first sync while it is live at Meritz. A final order is never reopened. Checked by running `finalityOf` on #639951.
- The broker read has no status `expired`: #620794 reads `open` with the refusal text `Done for day`, and the app calls it expired only by the clock.
- `noticeOf` (`packages/brokers/src/meritz/notices.ts`) sets `refused` for any text in `rfus_reas`, so a confirmed cancel and an expiry both read as refused. Nothing uses the flag yet; the order automation will.

Production stores no broker order today (no run is tied to the account), so no stored row needs repair.

Goal: the day of an order and of its fills is Meritz's trading day, and an order's end comes from Meritz; the clock only catches what Meritz does not say. The owner asked for the trading day on orders and fills alike on 2026-12-29.

Not goals: the days the sync reads (`readAccount`, `readFrom`), the adjacent-date guard (`sameOnAdjacentDate`), reservations, the clock times shown with an order or a fill (they stay New York clock times), and anything in the web app or Telegram (the Broker panel already has the word "expired").

Must not happen: a live order marked expired. A final order is not reopened and later fills are only warned about, so a wrong "expired" costs the owner hand booking.

## Approaches
1. **Meritz's word first, the clock as backstop (chosen).** The trade date is Meritz's order date; `expired` is read from Meritz's text; the 20:00 rule stays for an order Meritz shows no end for. The owner picked this on 2026-12-29.
2. **A better clock only.** Fix the trade date and move the cut-off to 19:50. It copies Meritz's session hours into the app: they are Korea-time hours, they are measured for one winter day only, and nothing says they hold in summer or on an early close.
3. **Meritz's word only.** No clock rule. An order whose row never gets the text (a type not measured, a read that fails that evening) would stay open for ever, and the read would go back to it on every sync.

## The rules
**1. Trade date.** A new order's trade date is its Meritz order date (`o.ref.orderDate`), whatever its placed time. Routing (`candidatesFor`) and the reservation link (`parentOf`) use it as they do now. Consequence, accepted: an evening order placed before its ticker's run exists is routed again at finality by the trade date, as a same-day order already is.

**2. A fill's day is its order's trade date.** An order lives inside one trading day (Meritz ends it with `Done for day`, and a reservation makes a new order each day), and an execution is read by its order's date and number, so every fill of an order has that order's trade date. `groupFills` (`apps/server/src/domain/broker/pending-rows.ts`) makes one group per price with `filledOn` the order's trade date, and `brokerEvidenceRepo.forFills` (`apps/server/src/db/repos-broker-evidence.ts`) answers the same day; neither takes the New York calendar day of `filled_at` any more. `filled_at` itself and the clock times read from it do not change. No fill has been read from the real account yet, so this rests on the order date, not on a field of the execution row.

**3. The end texts.** One function in `packages/brokers/src/meritz/codes.ts` reads Meritz's end text: `Done for day` and `Market is closed` are `expired`, `Client canceled the order` is `cancelled`, anything else nothing. Trimmed, letter case ignored. The reads and the notice parser both use it, so the two texts are written once.

**4. The broker read says `expired`.** `OrderStatus` (`packages/brokers/src/types.ts`) gains `expired`. `orderStatusOf` takes the row's text and runs its rules in this order: a refused state, an auto-cancel, a confirmed cancel, all filled, **expired (the text is `Done for day` or `Market is closed`)**, some filled, open. So an order that filled in part and then ended reads `expired` with its filled shares, and one that filled in full stays `filled`. Both reads use it (`orderOf` for today's list, `historyOrderOf` for the history). The unfilled count is not read: see the fifth measurement.

**5. Folding amendments.** In `foldAmendments` an `expired` order is no longer open: a later cancel or modify row does not turn it into `cancelled`. An `expired` modify row still ends its target, as a live one does.

**6. The server stores it.** `patchOf` already writes a changed status, and `finalityOf` already treats a stored `expired` as final, so the next sync after Meritz ends an order marks it final with status `expired`. The text stays in `refusal_text` as Meritz's own words; nothing shows it.

**7. The clock stays as it is.** `finalityOf` and `ORDER_EXPIRES_AT` (20:00 New York on the trade date, or any earlier trade date) do not change. With rule 1 the evening order of trade date D+1 is not final on the evening of D.

**8. The notice.** `OrderNotice` gains `expired: boolean`: true when `svc_id` is `OVSMEM20004` or the text is one of the two `expired` texts. `refused` becomes: `aspr_rfus_reas_code` is not empty, or `rfus_reas` holds a text that is not one of the three end texts. A confirmed cancel is told by `kind` `cancel` as before. The server still only asks for a read on a notice.

## Docs (same change)
- `docs/agentic_dev/platforms/orders-and-fills.md`: the trade date rule and its section title (an order's date is the trading day, not one of two Korea dates), "When an order is final" (Meritz's `expired` first, the clock as backstop), and the two "Known limits" lines about the placed time, which go.
- `docs/agentic_dev/platforms/orders-and-fills.md` again: "The evidence of a broker row" and "The intake writes broker rows into Pending" (the fill's day), and the pending review topic if it states the day.
- `docs/agentic_dev/platforms/meritz.md`: the measured facts above and the status rules. The file is at 24,654 of 25,600 bytes: if it goes over, the order status rules move to a topic file of their own with a row in the folder index.
- `docs/agentic_dev/platforms/meritz-notices.md` and `docs/agentic_dev/platforms/interface-and-registry.md`: `expired`, the new `refused` rule, the four `svc_id` values, and the "Known limits" line that says no refused or cancelled notice was ever recorded.
- `docs/agentic_dev/platforms/design-record.md`: one line for this spec and its plan.
- The comment in `packages/brokers/src/meritz/amend.ts` that explains the earlier-date lookup by two Korean dates is corrected; the lookup stays.

## Left to the builder
- The name of the end-text function and where the fake platform (`packages/brokers/src/fake/`) needs the new status and flag.
- Any `switch` or map over `OrderStatus` that the typecheck shows.
- Whether `meritz.md` needs the split.

## Checks
Tests first, each seen failing:
- `packages/brokers/test/meritz-codes.test.ts`: the end-text function; `orderStatusOf` with the text, in every position of the order above (all filled with the text is `filled`; part filled with the text is `expired`; a refused state with the text is `refused`).
- `packages/brokers/test/meritz-reads.test.ts` and `meritz-history.test.ts`: the two recorded rows of #620794 (today's list after the end, the history) read `expired`; the row before the end reads `open`; #625975 after its modify reads `cancelled` as today.
- `packages/brokers/test/meritz-amend.test.ts`: a cancel row after an expired order leaves it `expired`.
- `packages/brokers/test/meritz-notices.test.ts`: the three recorded notices (new, cancel, done for day, account fields replaced): `refused` false on all three, `expired` true only on the last; a notice with a reason code is `refused`.
- `apps/server/test/broker-order-store.test.ts`: an order placed at 20:05 New York with the next day's order date is stored with that trade date; an order placed after Korea midnight keeps its order date.
- `apps/server/test/broker-pending-rows.test.ts` and `apps/server/test/db-broker-evidence.test.ts`: a fill at 20:30 New York of an order dated the next day is dated the next day; two fills of one order either side of New York midnight at one price are one group.
- `apps/server/test/broker-sync.test.ts`: that evening order is not final on its first sync; an order that reads `expired` becomes final with status `expired` and keeps its filled shares; one that never reads `expired` still ends by the clock.
- `bun test`, `TEST_DATABASE_URL=... bun test`, `bun run typecheck`, all clean.
- After the build, read-only on the real account from the branch: the history of 2026-12-28 shows #620794 as `expired`.

## Still to measure
- The order date on a Sunday evening, a Friday evening and around a US holiday. The app takes Meritz's date as it comes, so nothing is computed for these; one log line names an order whose date is not a NYSE trading day (`isTradingDay`).
- A fill: whether the execution row carries a date of its own.
- The notice of a refusal and of `Market is closed`: the stream sent nothing after 10:05 Korea time on 2026-12-29, so neither was seen; `refused` on a notice keeps following the documented fields.
- Other end texts may exist (an early close, a halted stock). An order whose text the app does not know stays open until the clock rule ends it.

## Follow-ups, not in this change
- Today's list, the only read with fees, empties at 20:00 New York, so the 20:10 sweep reads that day's orders from the history, without fees.
