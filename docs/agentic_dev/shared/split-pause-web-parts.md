# Shared: Split pause, the shared web pieces
Scope: what the split banners, the note of today's orders and the run pages share: an order as text, the list of orders to cancel at the broker, the banner's Resume, which Resume a run page shows and the order a run page re-reads in.
Read with: [Run split holds, the web](run-split-holds-web.md), [The split that stops a run](split-pause.md).
Main code: `apps/web/src/components/SplitPauseParts.tsx`

## An order as text
`splitOrderText(t, order)` writes an order as the Telegram messages do, "BUY LOC 25 @ 39.99" (a market order has no price, a price no "$"). `OrderLines({ orders })` lists them one to a line, monospace and selectable; above 6 orders two to a line where both fit whole (an order never breaks, so on a phone a long one takes the line).
- Code: `apps/web/src/components/SplitPauseParts.tsx` (`splitOrderText`, `orderPrice`, `SplitOrder`, `OrderLines`)
- Tests: `apps/web/src/components/SplitPauseParts.test.tsx`
- Spec: `docs/superpowers/specs/2027-01-01-platforms-pr4-p1a-split-pause-design.md`

## The cancel list
`CancelOrders({ list, filledKey })` takes a `CancelListDto`: "Cancel at your broker, if they are still there:" (`splitPause.cancel.lead`), the orders, then the filled line, in `data-testid` `cancelOrders`: "If one of them has filled already, book that fill first." (`.filled`), and on the MR and VR banner while it asks, "..., book a fill from before the split's day; for a fill of that day or later, send its screenshot" (`.filledShot`) or, for a run he paused himself, "book a fill from before the split's day before you answer, and a fill of that day or later after" (`.filledAfter`): a fill of the split's day is refused until the answer, one from before it after it. With `unreadable`, "The orders cannot be read back; cancel every open order of this run sent today." (`.unreadable`) and the filled line, in `cancelOrdersUnreadable`. A null list, or one with no order that is not unreadable, renders nothing.
- Code: `apps/web/src/components/SplitPauseParts.tsx` (`CancelOrders`), `apps/web/src/api.splitpause.types.ts` (`CancelListDto`), `scripts/split-pause-texts.test.ts`
- Tests: `apps/web/src/components/SplitPauseParts.test.tsx`, `apps/web/src/components/SplitHoldBannerCancel.test.tsx`

## Resume
`SplitResume({ onResume, testId, disabled, said, text, children })` is "The run stays paused until you resume it." (`splitPause.untilResume`, `data-testid` `splitUntilResume`), then the banner's `text`, over the banner's one primary button, Resume, busy while `onResume` runs; `children(resuming)` are the buttons beside it. With `said` (a run he paused himself: the heading says already that it stays paused) the first sentence is left out, and with no `text` the line.
- Code: `apps/web/src/components/SplitPauseParts.tsx` (`SplitResume`)
- Tests: `apps/web/src/components/SplitPauseParts.test.tsx`

## The run is read before the banner
`useRereadRun(reload)` answers `bannerKey`, `rereading` and `reread`, which reads the run: `rereading` is true until that has ended, and only then is the key raised. All three run pages call `reread` after a banner answer or take-back, a Resume or another status change, a 409 on either, and where a fill or an upload changes the run; the panels that read themselves are remounted at once. MR and VR key their split banner on `bannerKey`, so it is never mounted over the run as it was, which would word an answered split as "Paused by a split, nothing left to answer" with a Resume. IB keys none: its banners read nothing of their own, and a remount would wipe a refused press's words. A tab press, and a return to the window (`useRefreshOnFocus`, on all three), read the run alone (`reload`) and keep the banner, with what is typed in it. A read that fails resolves too: the page keeps what it had, and the MR or VR banner then reads its own view again under the page's error (`runReadError`, with Retry). `reload` (`useAsync`) resolves only once its read, or a newer one that overtook it, has ended, so a focus or a second tab press does not end `rereading` early.

While `rereading`, what is on screen may already be done, the orders to cancel too, so:
- a split banner keeps a refusal's words only: no pause line, finding, question, order, button or Resume (with no refusal, no banner). MR's and VR's banner does the same after a refused press until it has read again;
- IB's split card does the same (its `stale` prop); a card or banner with a dialog open stays behind it, so that what is typed there is not lost;
- VR's ladder card of a run [on a split](../strategies/vr/web.md#the-summary-and-the-ladders) is not shown;
- IB's orders card leaves out [what comes next](../strategies/ib/web-orders.md#a-voided-day) and a voided day's list.

IB does the same after a failed read that followed a `reread` (until a read is good), its banners having no newer view; a tab press or a return to the window that fails strips nothing.
- Code: `apps/web/src/components/hooks.tsx` (`useRereadRun`, `useAsync`), `apps/web/src/components/SplitHoldBanner.tsx` (`SplitHoldBanner`), `apps/web/src/pages/MrRun.tsx` (`MrRunPage`), `apps/web/src/pages/VrRun.tsx` (`VrRunPage`), `apps/web/src/pages/IbRun.tsx` (`IbRunPage`)
- Tests: `apps/web/src/pages/MrRunSplitHold.test.tsx`, `apps/web/src/pages/VrRunSplitHold.test.tsx`, `apps/web/src/pages/IbRunSplitPause.test.tsx`, `apps/web/src/components/hooksAsync.test.tsx`

## Which Resume a run page shows
`bannerOwnsResume(run, splitHold)` is true for a paused run with an open split or `pauseCause` `split` (of the page's read): the page's header then has no Resume, and only then has the banner one. The IB page follows it too. The MR and VR pages give the header its Resume back while their banner's read has failed (`onReadFailed`). So a page shows one Resume, or none while a split waits for an answer.

| The run | Header | Banner |
| --- | --- | --- |
| Active or closed | none | none |
| Paused by the owner, no open split | Resume | none |
| Paused, a split to answer | none | none |
| Paused, an open split with nothing to answer | none | Resume |
| Paused by a split, none open | none | Resume |
| Paused, the banner's read failed (MR, VR) | Resume | Retry |
| The page's re-read failed after an answer or a Resume | as its older run says | none; the page has Retry |
| A split closed between the page's read and the banner's, the owner's own pause | none until the page reads again (a return to the window, a tab press) | none |

- Code: `apps/web/src/components/SplitPauseParts.tsx` (`bannerOwnsResume`), `apps/web/src/pages/IbRun.tsx` (`IbRunPage`), `apps/web/src/pages/MrRun.tsx` (`MrRunPage`), `apps/web/src/components/mr/RunHeader.tsx` (`MrRunHeader`), `apps/web/src/pages/VrRun.tsx` (`VrRunPage`)
- Tests: `apps/web/src/pages/MrRunSplitHold.test.tsx`, `apps/web/src/pages/VrRunSplitHold.test.tsx`, `apps/web/src/pages/IbRunSplitPause.test.tsx`
