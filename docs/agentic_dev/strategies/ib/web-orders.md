# IB: Web, the Orders panel
Scope: the "Orders for {date}" card of the Infinite Buying run page: what stands in the orders' place, its lines and buttons, and what it says of a voided or replaced list.
Read with: [web.md](web.md), [day-cancel.md](day-cancel.md), [second-list.md](second-list.md), [the split pause's web pieces](../../shared/split-pause-web-parts.md).
Main code: `apps/web/src/components/ib/IbOrdersPanel.tsx`, `apps/web/src/components/ib/IbDayCancelNote.tsx`

## The Orders panel
"Orders for {date}" (`ib.ordersFor`). What stands for the day's orders depends on the run detail's `fixed` ([what is fixed for the day](api.md#runs)) and, with no part fixed, on the plan:

| The day | In the orders' place |
| --- | --- |
| a cancel mark (`fixed.cancelled`), whatever the run's status | [the voided day](#a-voided-day), no table |
| a cancel mark and no voided order to name | "No orders went out for this day, ..." (`ibCancelledNone`, `ib.cancelled.none`) |
| a part fixed and every part readable, the plan blocked or not | the fixed orders, `close` before `limit` (`fixedOrders`), never `plan.orders`; `ib.noOrders` for a day fixed with none |
| a part fixed, one whose orders cannot be read | "The stored orders of this day cannot be read." (`ibOrdersUnreadable`), no table |
| nothing fixed, the plan not blocked | `plan.orders`, or `ib.noOrders` |
| nothing fixed, the plan blocked | why (`blockedText`, `ib.blocked.*`). An `unsettled` plan whose `waitingClose` is set says `ib.blocked.unsettledClose`: "Edit and book" settles that day now, and once its close is stored the Pending tab's "Confirm checked" does (New ticks it when the close judges the day); the orders go out once the day is settled or its close is stored. A `no-price` plan's star price is in [the summary](web.md#the-summary) |

On a fixed day a plan blocked `unsettled` or `no-funds` still says so (`ibBlocked`) above the orders, because the owner has to act: the `unsettled` texts of the last row, or `ib.blocked.noFundsSent` ("... so no further orders are placed. Close this run and start a new one."). Under it, when orders are listed, "The orders below were sent before this and stay as sent." (`ibOrdersStay`, `ib.ordersStay`). Any other block says nothing on a fixed day. A day with only the `limit` part lists that part alone. Above the orders stands the "not counted yet" line (`notCountedYetText`: `ib.assumed.notCountedYet`, or `ib.assumed.notCountedYetEarly` when that day's take-profit is assumed filled already), which the page leaves out while the Pending tab is open (`hideNotCountedYet`), because the tab shows it with its "Edit and book".

The order day's early take-profit (`earlyOnPlanDay`, the early entry dated the plan's day; [the day itself](assumed.md#the-day-itself-early-take-profits)) is marked under its own row (the listed row equal to `early.order` in side, type, kind, price and shares): "Price reached in the half hour from {time} ({session}); assumed filled." (`ib.early.assumed`) or "...; nothing is assumed, because it does not fit this run's fills." (`ib.early.misfit`); nothing for `booked`. When no listed row is that order, the note stands in a line of its own after the orders' place, with the order named first: "Take profit {shares} @ {price}." (`ib.early.order`).
- Code: `apps/web/src/components/ib/IbOrdersPanel.tsx` (`IbOrdersPanel`), `apps/web/src/components/ib/ibText.ts` (`fixedOrders`, `blockedText`), `apps/web/src/components/ib/ibSeenText.ts` (`earlyOnPlanDay`, `earlyNote`, `notCountedYetText`), `apps/web/src/components/ib/IbOrderTable.tsx` (`IbOrderNote`)
- Tests: `apps/web/src/components/ib/IbOrdersPanel.test.tsx`, `apps/web/src/components/ib/IbOrdersPanelFixed.test.tsx`, `apps/web/src/components/ib/IbOrdersPanelEarly.test.tsx`, `apps/web/src/components/ib/ibText.test.ts`

## The Orders panel's lines and buttons
While the detail's `marketClosed` is true ([the press](market-closed.md#the-market-is-open)), the panel's top says "The outside calendar says the market is closed today, so no orders were sent." (`ib.marketClosed`) with the button "The market is open" (`ib.marketOpen`, `ibApi.openMarket`), whose note is "The orders were sent." (`ib.marketOpen.sent`), "No orders could be sent; ..." (`ib.marketOpen.noOrders`) or "Nothing was sent. This no longer applies: ..." (`ib.marketOpen.notNeeded`).

Under the orders' place, each with `role="status"` in the warning tone:
- `ib.ordersDiffer` ("The books changed after these orders were sent. They stay as sent; ...") when [`sent`](day-plan.md#when-the-sent-orders-no-longer-match) is `differs` and orders are listed (an unreadable part counts as differing, and only its own line shows), but not under an `unsettled` or `no-funds` reason, which has `ib.ordersStay`;
- `ib.ordersUndelivered` ("... did not reach Telegram; press "Resend to Telegram".") when `undelivered` is true and "Resend to Telegram" shows;
- `ib.ordersNotSent` ("These orders were not sent.") when `sent` is `none` and `plan.orders` is what is listed;
- `ib.closedOrdersOut` ("This run was closed after the orders of {date} went out: cancel them at your broker if they still stand.") for a closed run with a part fixed and no cancel mark, unless the day was fixed with no orders.

Then the plan's warnings (none while it is blocked) and the explanation (a blocked plan keeps its assumed-day steps). Both are the current plan's, so a fixed day whose `sent` is `differs` has neither.

"Resend to Telegram" shows while the run is active, a part is fixed, every part can be read and the day has no cancel mark, whatever the plan's block; elsewhere [the route](day-plan.md#the-resend-route) would answer 409. Its note carries the entry id: `ib.resendSent` when `sent` and `delivered`, `ib.resendLogged` "Logged but not delivered to Telegram" in the warning tone when `sent` only, `ib.resendNoSend` when not `sent`. An answered press of either button reads the run again and remounts the open tab.
- Code: `apps/web/src/components/ib/IbOrdersPanel.tsx` (`IbOrdersPanel`, `MARKET_KEY`), `apps/web/src/api.ib.ts` (`openMarket`, `resend`), `apps/web/src/pages/IbRun.tsx` (`ordersChanged`)
- Tests: `apps/web/src/components/ib/IbOrdersPanelFixed.test.tsx`, `apps/web/src/components/ib/IbOrdersPanelNotes.test.tsx`, `apps/web/src/components/ib/IbOrdersPanelActions.test.tsx`, `apps/web/src/pages/IbRunPendingTab.test.tsx`

## A voided day
While the day has its cancel mark, `IbVoidedDayNote` says why the orders are void (`ibCancelled`: `ib.cancelled.split`, or `ib.cancelled.pause`, which holds after a resume the same day too), in the warning tone. Then the orders to cancel, from the detail's [`dayCancel`](second-list.md#what-the-run-page-says-of-a-voided-list): while [the split banner](web-split-banner.md#the-ib-banner) is on the page it has the list and the card only points at it ("The orders to cancel are listed at the top of this page.", `ib.cancelled.above`, not for a list that cannot be read); else the card carries [the cancel list](../../shared/split-pause-web-parts.md#the-cancel-list) itself. The last line (`ibCancelledNext`), the first that applies:

| The day | `ib.cancelled.next.*` |
| --- | --- |
| a closed run | no line |
| cause `pause` | `.pause`: nothing more is sent for this day |
| a fill of today (`fillToday`) | `.fill`: no new list today, place by hand; on an active run also `.fillThen`, the next orders come on the next trading morning |
| the run is paused | `.resume`: a new list follows the answer or Resume, if the market is still open |
| else | `.maybe`: unless a new list follows, the next orders come on the next trading morning |

While the run is read again, and after a failed read, there is no last line. With `dayCancel` null (after the day's close) there is no list and no pointer, and the line is worked out without `fillToday`. With no order in the named lists (or, with `dayCancel` null, none fixed) the card has the `ib.cancelled.none` line alone. The `next.pause` and `next.maybe` lines are the cancel message's last lines, held together by `scripts/split-pause-texts.test.ts`.
- Code: `apps/web/src/components/ib/IbDayCancelNote.tsx` (`IbVoidedDayNote`), `apps/web/src/components/ib/IbOrdersPanel.tsx` (`IbOrdersPanel`), `apps/web/src/api.ib.types.ts` (`IbDayCancelDto`)
- Tests: `apps/web/src/components/ib/IbOrdersPanelDayCancel.test.tsx`, `scripts/split-pause-texts.test.ts`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md`

## A list that replaced a voided one
A list that a blocking price held back has why it came late above it (`ibLateList`, from `lateList`: [the rule](split-after.md#a-blocking-price-is-asked-for-again)).

With `dayCancel.replacesAt` set, `IbAgainNote` (`ibAgain`) stands above the orders, as [the head of the new list's message](second-list.md#the-message-starts-with-what-it-replaces) does: "These orders replace the list of {time}." (`ib.again.head`, the server's "04:30" with "ET"), "Cancel first, if they are still at the broker:" (`ib.again.cancel`) over the orders, and what to do if one filled (`ib.again.filled`). With no order to cancel, the first line alone (and the page's note of today's orders does not name the replaced list); with `unreadable`, `splitPause.cancel.unreadable` in place of the orders. With `same`: "These orders are the ones of the list of {time}: nothing changed." (`ib.again.same`) and `ib.again.filledSame`, the latter not when the new list is empty.
- Code: `apps/web/src/components/ib/IbDayCancelNote.tsx` (`IbAgainNote`)
- Tests: `apps/web/src/components/ib/IbOrdersPanelDayCancel.test.tsx`
