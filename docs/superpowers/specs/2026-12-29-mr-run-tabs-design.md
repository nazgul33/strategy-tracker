# MR run page, shorter tabs: design

Status: approved by the owner on 2026-12-29.

## Intent
The Orders, Fills and History tabs of a mean-reversion run page list every row, and on the page the oldest comes first. On the production run "28 SOXL" (26 trading days) that is 110 order rows, 69 fills and 23 closed buckets: 5.6, 5.0 and 2.6 screens on a desktop, 8.8 on a phone. Today is at the bottom, 65 of the 110 order rows are orders that were not filled (mostly the same sell placed again each morning), and the tab bar starts one screen down, under the stats, the chart and the buckets.

The owner chose these from a list of proposals: newest first, day groups, repeated orders folded, the same for Fills with day totals, the row actions of a fill in a small menu, a tab bar that does not start below the fold, the tab in the address, and a market sell that does not show "$0.00".

Goals:
- a tab opens on the newest day, and a month of history is a screen of day lines;
- an order that is placed again every morning reads as one order;
- a tab can be switched, reloaded and linked without scrolling back or losing the place.

Non-goals: the VR and IB run pages, any server or API change, cards for a phone (#339), a status filter, a filter by bucket, links between the tabs, a sticky column heading.

Must not happen: an order or fill that exists cannot be found; a fill action (Edit, Move, Delete) is offered where the server refuses it today or missing where it is offered today; a tab click reads more from the server than it does today.

This replaces the paging asked for in #272. Its rows-per-load selector and its "Recent first / Old first" selector are left out: with day groups the newest day is always first and paging counts days (my call; say so if the selectors are still wanted).

## Approaches
- **A. Day groups, newest first, repeats marked (chosen by the owner).** One line per day with a summary; the newest day open. Cuts the noise as well as the length.
- **B. Paging and sorting only (#272 as written).** The smallest change. The page gets short, but 59% of the order rows shown are still repeats.
- **C. A status filter that hides unfilled orders.** Short, but the unfilled orders are what the owner must act on today, and a hidden row is easy to forget.

## What does not change
- The server and its routes. `GET /api/mr/runs/:id/fills` returns the whole list, as today; the Fills tab needs it anyway (Delete is offered on a bucket's newest fill, and the Move fills dialog lists a bucket's fills). Grouping, order and paging are done in the browser.
- One request changes on the web side: the Orders tab reads the whole list (`GET /api/mr/runs/:id/orders` with no `date`) once per mount and again after a cancel or a Retry, and applies the trade date filter in the browser. It also reads the list again, in place, when the window is looked at again and after a write on the page that can change an order; the Fills tab's list is read again on return to the window too (changed after the final review, 2026-12-29, both lists: a tab left open would otherwise say "No orders." for a newer day that has them, or lack a fill booked through Telegram). Today it asks the server again with `?date=` on every date change. The route keeps its `date` parameter; the fill dialog still uses it.
- The dialogs: cancel an order, edit a fill, delete a fill, move fills, the result popups, and every rule of a closed run.
- The Pending and Alerts tabs.

## Orders tab
The figures in the sketches are examples.

```
Trade date [          ] [All]                                  [Open all]

v 2026-12-28 · 7 orders · 1 filled · 6 cancelled
    Bucket  Order          Qty   Limit    Status      Note
    7       Buy · limit    132   $37.61   Filled
    1       Sell · limit   141   $37.97   Cancelled   Broker filled
    2       Sell · market   78   —        Cancelled   Other · same order since 2026-12-16, 8 days
    ...
> 2026-12-24 · 4 orders · 1 filled · 1 not filled · 2 placed again
> 2026-12-22 · 3 orders · 1 filled · 2 placed again
  ...
[Show 10 more days]   10 of 26 days
```

- **Day groups.** One group per trade date, newest date first; inside a day, the orders in id order. The browser sorts: the server returns the orders in no stated order. The Placed column goes; the date is in the day line.
- **The day line** is a button (`aria-expanded`) that opens and folds its day. It shows the date, the number of orders, then the counts that are not zero, in this order: open, filled, cancelled, not filled, placed again.
- **Open and folded.** On arrival the newest day is open and the others are folded. "Open all" opens every day shown and then reads "Fold all".
- **The place is kept through a write.** What is open, what is folded and how many days are shown stay as they are after a cancel, and on the Fills tab after an edit, a delete, a move or an added fill, although the list is read again. They start over only on a tab switch or a reload. (Today such a write remounts the Fills panel; how the place is kept is the builder's choice.)
- **Placed again.** An order B repeats an order A when A is on the run's previous order day (the nearest earlier date on which the run has an order), A and B have the same bucket, kind, shares and limit price, and A is not filled. A chain is a row of such repeats.
  - The last order of a chain of two or more shows "same order since {first date}, {n} days" in its Note, after its reason if it has one. `n` counts the order days of the chain.
  - An earlier order of a chain whose status is Stale is counted as "placed again" in its day line, not as "not filled", and its row is muted with the Note "placed again on {next date}". It is still listed when its day is opened.
  - Chains link days, never two orders of one day. With two matching orders on one day (a twin), B repeats when any of them is unfilled, each stale twin counts as "placed again", and `n` still counts days.
- **Paging.** The newest 10 days are shown. "Show 10 more days" adds the next 10; beside it "{shown} of {all} days". Neither shows when every day is shown.
- **The trade date filter** stays. With a date chosen the tab shows that one day, open, with the same notes (worked out from the whole list), and no paging; "All" clears it. A date with no orders shows today's empty note.
- **A market sell has no price.** Its Limit cell shows "—". The same holds wherever the web prints the price of a mean-reversion order.
- **Cancel** stays on each open order's row.

## Fills tab

```
                                                               [Move fills]
v 2026-12-28 · 2 fills · bought 132 sh $4,964.52 · sold 141 sh $5,353.77 · fees $7.22
    Bucket  Side   Qty   Price        Value       Fee     Source
    7       Buy    132   $37.61       $4,964.52   $3.47   Capture    [...]
    1       Sell   141   $37.97       $5,353.77   $3.75   Capture    [...]
> 2026-12-24 · 1 fill · bought 128 sh $4,972.80 · fees $3.48
v 2026-12-21 · 5 fills · bought 92 sh $3,951.84 · fees $2.76
    5       Buy     92   avg $42.95   $3,951.84   $2.76   manual     5 fills >
[Show 10 more days]   10 of 21 days
```

- **Day groups** by fill date, newest first, with the same open and fold rules, the same kept place, "Open all" and paging as the Orders tab; an opened line of pieces stays open through a write too. The Filled column goes.
- **The day line** shows the date, the number of fills, then "bought {shares} sh {value}", "sold {shares} sh {value}" and "fees {fee}"; a part that is zero is left out.
- **Pieces of one order.** The fills of one day, one bucket and one side are one line. One fill is a plain row. Several are a summary row: total shares, the average price marked "avg" (total value over total shares, rounded to the cent, in integer arithmetic), total value, total fee, the source they share or "mixed", and "{n} fills", which opens the pieces under it. Folded on arrival. Lines are in the order of their oldest fill's id.
- **The actions menu.** Each fill row (a plain row or a piece) ends in one small "..." button, named "Actions for this fill" for a screen reader, that opens a menu: Edit, Move…, Delete.
  - Edit and Move… follow today's rules (Move… only when the run has two or more buckets).
  - Delete is in every menu. It is off unless the fill is its bucket's newest, and then says why: "Only the last fill of a bucket can be deleted." (the wording of `fillErr.not-last`).
  - The menu opens with Enter, Space or a click, moves with the arrow keys, and closes on Escape (focus back on the button), on a click outside and after a choice. It is not cut off by the table's sideways scroll box.
  - A closed run has no actions column, as today.
- The "Move fills" button above the table stays.

## History tab
Newest close first. The first 20 rows are shown; "Show 20 more" adds the next 20, with "{shown} of {all}" beside it. Columns and the Update button are unchanged.

## The page
- **The tab bar sticks** under the top bar while its panel is scrolled, so another tab is always one click away. The top bar's height is not fixed (its two rows wrap on a narrow screen), so the offset follows its real height.
- **A tab click while the bar is stuck** scrolls the new panel's start to just under the bar. A click while it is not stuck scrolls nothing.
- **"Price history" and "Buckets" fold.** Each card's title is a button that folds and opens its card. The two choices are kept in the browser (`localStorage`), are shared by every mean-reversion run, and start open. A folded chart still hands the latest close to the Edit run dialog.
- **An address that names a tab** opens the page scrolled so the tab bar is at the top of the view.

## The tab in the address
- `#/mr/<id>` is the run page from the top, on the Orders tab; links from the runs list and the Dashboard stay like that. `?tab=orders`, `?tab=pending`, `?tab=fills`, `?tab=history` and `?tab=notifications` (with its optional `&notice=<n>`) name a tab, so they open scrolled to the tab bar. An unknown value is read as no tab.
- A click on a tab writes its `?tab=` address, Orders too, so a reload on any tab comes back to the tab bar.
- A tab click replaces the address and adds no history entry: Back leaves the run page, a reload stays on the tab, and coming back to the page lands on it.
- An address changed from outside (typed, or a link) switches the tab.
- A tab click does what it does today (the run is read again; the Pending, Fills and Alerts panels remount and read again) and no more. Today the page is keyed on the id, tab and notice of its address, so an address change remounts the whole page; that must not happen on a tab click.
- Leaving the Alerts tab drops `notice` from the address, as the highlight is dropped today.

## Left to the builder
- The file split (no file over about 300 lines; `apps/web/src/components/mr/RunPanels.tsx` is at 236) and where the grouping and chain rules live, as pure functions with their own tests.
- Whether the day groups are table sections or separate tables, as long as the columns line up between days and a screen reader hears the day line as the group's name.
- How the tab bar learns the top bar's height.
- The exact en and ko wording of the new strings, in the style of the catalogs.

## Checks
- Unit tests for the grouping, the chain rule (two days, a gap day with no orders, a filled order that ends a chain, two orders of one kind for one bucket on one day), the day totals and the average price.
- Component tests for the open and fold state, paging, the date filter, the menu (keyboard, the off Delete, a closed run) and the address (each tab, an unknown value, a tab click that does not remount the page).
- `bun test` and `bun run typecheck` clean.
- A look in a headless browser at desktop and phone width, with the new web build reading production through its API: the Orders, Fills and History tabs of "28 SOXL" before and after. This is done by the session that directs the work, which has the access, with a small proxy outside the repository; the builder only delivers a build. Nothing that writes is pressed. Opening a run page can make the server fetch missing price bars, as it does when the owner opens it.
- Docs in the same change: `docs/agentic_dev/strategies/mr/web.md` (addresses, the Orders and History tabs, the page), `docs/agentic_dev/strategies/mr/web-fills.md` (the Fills tab), `docs/agentic_dev/shared/web-shell.md` (its Addresses section states the `tab` values and the page key), and one line in `docs/agentic_dev/strategies/mr/design-record.md`. The pull request closes #272.
