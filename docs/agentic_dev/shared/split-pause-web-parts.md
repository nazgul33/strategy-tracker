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
`CancelOrders({ list })` takes a `CancelListDto`: "Cancel at your broker, if they are still there:" (`splitPause.cancel.lead`), the orders, then "If one of them has filled already, book that fill first." (`.filled`), in `data-testid` `cancelOrders`. With `unreadable`, "The orders cannot be read back; cancel every open order of this run sent today." (`.unreadable`) and the filled line, in `cancelOrdersUnreadable`. A null list, or one with no order that is not unreadable, renders nothing.
- Code: `apps/web/src/components/SplitPauseParts.tsx` (`CancelOrders`), `apps/web/src/api.splitpause.types.ts` (`CancelListDto`), `scripts/split-pause-texts.test.ts`
- Tests: `apps/web/src/components/SplitPauseParts.test.tsx`, `apps/web/src/components/SplitHoldBannerCancel.test.tsx`

## Resume
`SplitResume({ onResume, testId, disabled, text, children })` is "The run stays paused until you resume it." (`splitPause.untilResume`, or the banner's `text`; `data-testid` `splitUntilResume`) over the banner's one primary button, Resume, busy while `onResume` runs; `children(resuming)` are the buttons beside it.
- Code: `apps/web/src/components/SplitPauseParts.tsx` (`SplitResume`)
- Tests: `apps/web/src/components/SplitPauseParts.test.tsx`

## The run is read before the banner
`useRereadRun(reload)` answers `bannerKey`, which a run page keys its split banner on, and `reread`, which reads the run and only then raises the key. So a banner is never mounted over the run as it was, which would word an answered split as "Paused by a split, nothing left to answer" with a Resume. The MR and VR pages call `reread` after a banner answer or take-back, a Resume or another status change, a 409 on either, a tab press, and where a fill or an upload changes the run; the panels that read themselves are remounted at once. The look at the page on focus (MR) reads the run alone and keeps the banner, with what is typed in it. A read that fails resolves too: the banner then reads its own view again under the page's error (`runReadError`, with Retry). The IB page's banners read nothing of their own, so it keys none: it hands them `stale` while it reads after a change, and after a failed read ([the IB banner](run-split-holds-web.md#the-ib-banner)).
- Code: `apps/web/src/components/hooks.tsx` (`useRereadRun`), `apps/web/src/pages/MrRun.tsx` (`MrRunPage`), `apps/web/src/pages/VrRun.tsx` (`VrRunPage`)
- Tests: `apps/web/src/pages/MrRunSplitHold.test.tsx`, `apps/web/src/pages/VrRunSplitHold.test.tsx`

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
| A split closed between the page's read and the banner's, the owner's own pause | none until the page reads again (focus on MR, a tab press) | none |

- Code: `apps/web/src/components/SplitPauseParts.tsx` (`bannerOwnsResume`), `apps/web/src/pages/IbRun.tsx` (`IbRunPage`), `apps/web/src/pages/MrRun.tsx` (`MrRunPage`), `apps/web/src/components/mr/RunHeader.tsx` (`MrRunHeader`), `apps/web/src/pages/VrRun.tsx` (`VrRunPage`)
- Tests: `apps/web/src/pages/MrRunSplitHold.test.tsx`, `apps/web/src/pages/VrRunSplitHold.test.tsx`, `apps/web/src/pages/IbRunSplitPause.test.tsx`
