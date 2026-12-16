# Confirm checked: the owner's walkthrough of the demo server

Branch `feat/confirm-checked`. This is a guide to try every decision of the feature in a browser before the PR. Plan: `docs/superpowers/plans/2026-12-14-confirm-checked.md` (the coverage matrix this file follows). Your answers to the two open questions are built in: [the spec's decisions 14 to 18](../specs/2026-12-14-confirm-checked-design.md#the-owners-answers-after-the-first-try-2026-12-15).

## The server

| | |
| --- | --- |
| Address | `http://10.33.32.33:8090/` (this machine's LAN address; `http://127.0.0.1:8090/` on the machine itself) |
| Password | `demo` |
| Database | `st_demo_pending` (a scratch database; no production data, no Telegram, no real vision key) |
| Data stay right until | **2026-12-16 16:00 New York** (22:00 in Central Europe). After that the "order day" moves on and the days shown no longer line up. |
| Stop | `kill 49872 49880` (the serve script, then the server) |
| Rebuild (after a stop, or after the time above) | stop the server first (the seed drops and recreates the database), then from the repo root: `bun --no-env-file scripts/demo-pending.ts st_demo_pending`, then `bun --no-env-file scripts/demo-pending-serve.ts st_demo_pending --port 8090` (the seed prints `140 checks passed` or stops on the first wrong one) |
| Log | `.superpowers/sdd/2026-12-14-confirm-checked/serve.log` |

This machine's LAN address changed once while I was working (it was 10.33.32.33, then 172.16.69.55, and is 10.33.32.33 again on Dec 16): if the address does not answer, run `ipconfig getifaddr en0` on this machine. The server itself listens on all interfaces. If another machine cannot reach the page while this machine can, macOS may be asking to allow incoming connections for `bun`: answer that prompt. The server listens on all interfaces (`*:8090`).

Picture links for uploads are served by the same server, `http://10.33.32.33:8090/demo-uploads/<file>` (list at the end). Open the link, save the picture, upload it on the run's Pending tab. The fake vision endpoint "reads" each picture from a fixed answer, so the rows you get are the ones this file says.

### What changed since your first try

You decided the two open questions with the controller's proposals and asked for four-decimal input to be blocked. All of it is built, and the data here is rebuilt to show it:

- **Q1, decided (decision 14): "New" ticks a ladder day again.** A typed fill (one with no order price) marks every row of its own shares as a possible duplicate. The view now explains such a mark when the typed fill it cites is on the same day, at the mark's price, with the row's own shares: the row keeps its note, but it is no longer hand only, and "New" ticks it. A mark the view cannot explain keeps its row hand only: another day's fill (near-day), a mark against a fill a screenshot booked (a re-read with a misread order price), and every other kind. DEMOV has the real 2-share rungs again (the 3-share workaround is gone). Try it in [Test Q1](#test-q1-new-ticks-the-ladder-day-again).
- **Q2, decided (decisions 15 and 16): the buttons never delete what a screenshot already booked.** Two different known orders never pair as `Differs` (a fill of an earlier screenshot beside a new row of another order is `Booked only` and `New`), and a fill a screenshot booked is hand only on a `Booked only` or `Differs` line: "Booked only", "Differs" and "Match screenshots" never tick it, and a hand tick still deletes or replaces it. A fill you typed is ticked as before. A new run, DEMOX, is a day whose first screenshot is already booked: [Test Q2](#test-q2-a-day-whose-first-screenshot-is-booked).
- **Two-decimal boxes (decision 17):** every dollar box takes two decimals as you type; [Test two-decimal boxes](#test-two-decimal-boxes).
- **A press that did not write everything opens a popup first (decision 18, from your second try):** [Test the press popup](#test-the-press-popup).
- **The IB press after an oldest-first refusal** was tried end to end on a throwaway copy of this data: [Test the IB press after an oldest-first refusal](#test-the-ib-press-after-an-oldest-first-refusal).

The old warnings about "Match screenshots" deleting correct fills are gone for fills a screenshot booked. A day you press in steps keeps working too: [Test Q1 after a partial press](#test-q1-after-a-partial-press) shows it. The server was restarted on that code (15:53 CET).

## Where things are

Addresses are hash addresses of the web app. A run's Pending tab is `#/<strategy>/<run id>?tab=pending`; each strategy also has a Pending page with all its runs, and the nav has "Pending".

| Run | Name | Pending tab | Pending page |
| --- | --- | --- | --- |
| VR #1 | `DEMOV: 30 rungs and a sell day` | `#/vr/1?tab=pending` | `#/vr/pending` |
| VR #2 | `DEMOW: one waiting row` | `#/vr/2?tab=pending` | `#/vr/pending` |
| IB #3 | `DEMOK: four decisions, oldest first` | `#/ib/3?tab=pending` | `#/ib/pending` |
| IB #4 | `DEMOL: two presses that ask first` | `#/ib/4?tab=pending` | `#/ib/pending` |
| MR #5 | `DEMOM: seven lines and a sell` | `#/mr/5?tab=pending` | `#/mr/pending` |
| MR #6 | `DEMON` (bucket story) | `#/mr/6?tab=pending` | `#/mr/pending` |
| VR #7 | `DEMOX: a day whose first screenshot is booked` | `#/vr/7?tab=pending` | `#/vr/pending` |

The days: the order day is Wed 2026-12-16. DEMOV, DEMOX, DEMOM and DEMON buy on **Mon 2026-12-14** and sell on **Tue 2026-12-15**. DEMOK's days are 2026-12-09, 12-10, 12-14 and 12-15; DEMOL's are 12-10, 12-14 and 12-15.

How a group reads: a head (`DEMOV · Mon 2026-12-14`), the toolbar (`New (n)`, `Updates (n)`, `Differs (n)`, `Booked only (n)`, `Match screenshots`, `Clear`), then three columns: **Screenshots (take)**, the middle word (`Same`, `Update`, `Differs`, `New`, `Booked only`) and **Booked (delete)**. The page opens with "Opens with New and Updates on. Differs and Booked only start off." The sticky footer says `Confirm checked (n)` and what it would do; pressing it opens the "Confirm checked" step (Books, Deletes, Replaces, Applies, "already booked: they leave the list"), whose button is "Confirm". The result shows per day: `Done`, `Refused`, `Changed: read again` or `Not run`, with "{n} booked", "{n} deleted", "{n} cleared".

A press writes to the demo database. To get the first state back, rebuild (above).

---

---

## Test Q1: "New" ticks the ladder day again

- **Open:** `#/vr/1?tab=pending` (VR run #1, Pending tab), group `DEMOV · Mon 2026-12-14` (the 30-rung buy day, highest price first).
- **Click:** `Clear`, then `New`. Read the sentence the page says. Then look at four lines: the first rung (20.00), the line at 19.50, the line at 18.80 and the line at 18.45. Finally press `Clear` again.
- **You should see:**
  - The toolbar reads `New (23)`, `Updates (2)`, `Differs (1)`, `Booked only (1)`. The rungs are the real ladder's 2 shares each (the earlier 3-share rungs are gone).
  - After `New`: "New: 23 of 23 ticked." The footer says `+23 fills`. Each ticked rung still shows its note, "possible duplicate of a booked fill: 2 @ ...", and its outcome reads "may be a duplicate" in amber. That is on purpose: the typed fills of 2 shares (19.80, 19.70, 19.60, 18.77) carry no order price, so every other 2-share rung is marked against one of them; the view explains the mark (a typed fill of the same day with the row's own shares), keeps the note and lets `New` tick the row.
  - Three new lines are **not** ticked and their box can only be ticked by hand:
    - **18.45, 3 shares**: "possible duplicate: tick it by hand". Its mark cites the typed fill of the day before (the near-day mark), which is not a fill of this day.
    - **16.50, 1 share**: "no date read: put on 2026-12-14 with the other rows of shot 3" (the undated row, hand only).
    - **19.50, 2 shares, order 19.55**: "possible duplicate: tick it by hand". A first screenshot booked this order (19.50); a later screenshot read it again with the order price misread as 19.55, so its mark cites a fill a screenshot booked, not a typed one. Beside it, a `Booked only` line holds that booked fill at 19.50 (see [Test Q2](#test-q2-a-day-whose-first-screenshot-is-booked) for its delete box).
  - The three lines `Same` at 19.80, 19.70 and 19.60 stay greyed ("already booked"); `Update` lines 17.90 and 17.60 are ticked by `Updates`; the 18.80 line against the typed 18.77 fill (`Differs`, "$0.03 apart") is no longer hand only: its box is tickable and `Differs` ticks both of its boxes.
  - `Match screenshots` here says "30 boxes ticked": the 23 new rungs, the two update pairs, the 18.80 / 18.77 pair, and the delete box of the typed 19.65 fill (`Booked only (1)`). It never ticks the delete box of the 19.50 fill a screenshot booked.
- Then press `Clear`. Nothing was written.

## Test Q2: a day whose first screenshot is booked

DEMOX is built the way your first try went wrong: a first screenshot (rungs 1 to 14, buys of 2 shares from 20.00 down to 18.70, and one fill whose order was not read, 3 shares at 17.22) was uploaded and booked through the press before you arrived; you then typed a buy of 2 shares at 18.37; and a second screenshot (rungs 10 to 24 and a row of 4 shares at 17.25) is waiting. Rungs 10 to 14 were dropped at upload as the fills already booked, so 11 rows wait.

- **Open:** `#/vr/7?tab=pending` (VR run #7, Pending tab), group `DEMOX · Mon 2026-12-14`.
- **Click:** read the group. Then press `Match screenshots`. Then press `Clear`. Then tick, by hand, the right box of one `Booked only` line (say the one at 18.70) and read the footer; untick it. Last, press `Match screenshots` again and press `Confirm checked`, read the step, and press `Back` (do not confirm, unless you want to rebuild afterwards).
- **You should see:**
  - The group shows 14 `Booked only` lines (20.00 down to 18.70), one screenshot (11 rows), and the toolbar `New (9)`, `Updates (0)`, `Differs (1)`, `Booked only (0)`. Every delete box of the 14 lines says "booked from a screenshot: tick it by hand to delete or replace it": no button ticks them.
  - The next line, 18.60 (rung 15), is `New`, with no pairing to the 18.70 fill (before, it paired `Differs` with it). Its box is ticked by `New`.
  - The typed 18.37 fill is paired with the 18.40 row (`Differs`, "$0.03 apart"); both boxes are tickable.
  - At the bottom, the 17.25 row (4 shares) is paired with the 17.22 fill of the first screenshot (`Differs`): the fill's box is hand only for the same reason (`from-screenshot`), so no button ticks this pair. That is the screenshot-booked fill on a `Differs` line.
  - `Match screenshots` says "11 boxes ticked": the 9 `New` rungs (18.60 to 17.70 except 18.40) and the 18.40 / 18.37 pair. No fill of the first screenshot is ticked. The footer says `Confirm checked (11)` and `+10 fills · −1 fill` (the minus is your typed 18.37 fill, replaced by the 18.40 row). The Confirm step lists `Books (9)` and `Replaces (1)`, no `Deletes`, and nothing of the first screenshot.
  - After the hand tick of the 18.70 right box: `Confirm checked (1)`, the footer says `−1 fill` and the Confirm step lists it under `Deletes (1)`. This is how you delete a booked fill by hand if you want to. `Clear` unticks it.
  - What I saw when I pressed Match screenshots on a copy: `Done`, "10 booked, 1 deleted". The day then had 24 `Booked only` lines (the 14 and the 10 just booked), every delete box hand only, and the one `Differs` line at 17.25 / 17.22 left. A press of the 18.70 box alone (a hand tick) then said "1 deleted". Rebuild to get the first state back.

## Test the IB press after an oldest-first refusal

I could not click through a browser, so I drove the same requests the page makes (the bodies come from the web's own tick code, `pressBodies` over the view) against a throwaway copy of this data on a second server, then dropped it. Run #3 (`DEMOK`) has four days. `2026-12-09` is flagged "close not stored yet": its orders and its "Nothing filled" box are hand only. `2026-12-10` has two buys ticked by `New`. `2026-12-15` has "Nothing filled" ticked by `New`.

- **Open:** `#/ib/3?tab=pending`.
- **Click (one press with everything):** leave the ticks as they open, press `Confirm checked`, `Confirm`. Read the result. Then, on `2026-12-09`, tick the box `Nothing filled` by hand (its note says "the close does not say it filled: tick it by hand"), press `Confirm checked` and `Confirm` again.
- **You should see:**
  - First press: nothing is written. `2026-12-10` says `Refused`: "Settle 2026-12-09 first: assumed days are settled oldest first." The line of its first order names that; the other order says "Not written: another line of the same day was refused (a day goes through whole)." The days after it (`2026-12-14` and `2026-12-15`) say `Not run`. All ticks stay.
  - Second press (the ticks plus the hand tick): all four days are `Done`, oldest first: `2026-12-09` "day settled" (nothing filled), `2026-12-10` "2 booked, day settled", `2026-12-14` "1 booked, 1 deleted" (the take-profit update line), `2026-12-15` "day settled". Only the `Differs` line of `2026-12-14` (the main row against the typed buy) stays in the list; no assumed day is left.
- **Click (the same in steps):** rebuild first (see "The server"). Press as above, then `Clear`; tick only `Nothing filled` on `2026-12-09`, press `Confirm checked`, `Confirm`: `2026-12-09` is `Done` ("day settled", 0 booked) and leaves the list. Then tick the two buys on `2026-12-10` (`New`) and press again: `Done`, "2 booked, day settled".
- **Careful:** do not tick the three orders of `2026-12-09` instead of "Nothing filled": a hand tick on an order says it filled, and the press books all three as filled fills (I tried it: 3 fills). "Nothing filled" is the answer when nothing filled that day.

The answers I recorded are in the task report (`.superpowers/sdd/2026-12-14-confirm-checked/task-T3-report.md`).

## Test the press popup

A press that did not write everything (a day refused, changed or not run, a run refused as a whole, or "Some of it may have been booked.") opens a popup before anything else. A question you cancel opens none.

- **Open:** `#/ib/3?tab=pending` (DEMOK). Do this before the IB test above, or rebuild first (see "The server").
- **Click:** leave the ticks as they open, press `Confirm checked`, then `Confirm`. Read the popup, then press `OK` (or Escape).
- **You should see:**
  - A popup "Not everything was written" (Korean: "일부가 기록되지 않았습니다") opens first, with the focus on `OK`. It lists `2026-12-10` `Refused` with "Settle 2026-12-09 first: assumed days are settled oldest first." and a "Failed on: …" line naming the line it stopped on, then `2026-12-14` and `2026-12-15` `Not run`, "An earlier day of this run stopped."
  - After `OK` the popup is gone, the focus is back on `Confirm checked`, and the result above the toolbar and the notes under the lines are still there.
  - Go on as in [the IB test above](#test-the-ib-press-after-an-oldest-first-refusal): tick `Nothing filled` on `2026-12-09` and press again. Every day goes through, so no popup opens.
- **Cancel opens none:** on `#/ib/4?tab=pending` (DEMOL), do press 1 of [Dec 9](#dec-9-ib-asks-demol): the cycle-end question opens. Press Cancel. No popup opens; the result on the page still shows the day as not run.

## Test two-decimal boxes

- **Open:** `#/vr/1?tab=pending`.
- **Click:** `Edit` on a waiting row (the first rung, 20.00). In the Price box select everything and type `42.0312` one digit at a time (or paste it); do the same in the Fee box with `0.4567`. Then close with `Cancel`. Optionally open any "Add fill" box (the Fills tab of a run) and type a price.
- **You should see:** the box ends at `42.03` and `0.45`: the third and fourth decimals are dropped as you type, before anything is sent. A value that already has more decimals (a price a screenshot gave, shown in an Edit box) is shown as it is and is never made longer; you can shorten it. The stored prices of screenshots keep their four decimals (the same rule as before).

---

## Dec 1: one view in all three strategies

- **Open:** `#/vr/pending`, `#/ib/pending`, `#/mr/pending` (the strategy Pending pages), then each run's Pending tab.
- **Click:** nothing; read the run heads and the groups.
- **You should see:** one section per group under a head per run ("VR run #1 · DEMOV", "2 groups waiting"; "VR run #2 · DEMOW", "1 group waiting"; MR is grouped by run first: DEMOM 2 groups, DEMON 2 groups). Only days with a waiting row are groups (plus IB's assumed days). There is no "Confirm all" and no per-row Confirm button any more; the one button is `Confirm checked (n)`. DEMOW's only row is a buy of 3 sh at 12.30 on 2026-12-15. "VR run #7 · DEMOX" has one group (the day whose first screenshot is booked).

## Dec 2, Dec 3, Dec 4, Dec 5, Dec 6: DEMOV, the 30-rung buy day

- **Open:** `#/vr/1?tab=pending` (VR run #1, Pending tab). Group `DEMOV · Mon 2026-12-14` (buys, highest price first) and `DEMOV · Tue 2026-12-15` (sells, lowest price first). Buys come before sells.
- **Click:** nothing yet; read the group head and the toolbar. Then click `Clear`, then `New`, `Updates`, `Differs`, `Booked only`, `Match screenshots` one at a time and read the sentence the page says ("New: 23 of 23 ticked.", "Match screenshots: 30 boxes ticked.", "Cleared every tick."). [Test Q1](#test-q1-new-ticks-the-ladder-day-again) has the details of this group.
- **You should see:** the buy group is 3 screenshots (`shot 1: 14 rows`, `shot 2: 10 rows`, `shot 3: 8 rows`; rungs read twice were dropped at upload) with `Same 3`, `Update 2`, `Differs 1`, `Booked only 2`, `New 26`, and 30 rungs in all. Prices run 20.00 down to 17.10. The `Same` lines are rungs 3, 4, 5 (19.80, 19.70, 19.60), both boxes greyed "already booked" (the typed fills of 2 shares, which Confirm clears from waiting, not books). `New (23)`; the other 3 new lines are hand only (near-day 18.45, undated 16.50, the misread order at 19.50). `Updates (2)`, `Differs (1)`, `Booked only (1)`. The sell group has `Update 1` and `New 4`, with `New (4)` and `Updates (1)`. The nearest-price pairing never crosses a line: the typed fill of 1 share at 19.65 (the owner's example: a typed fill that every line would cross) is `Booked only`, not paired; the 19.50 fill a screenshot booked is `Booked only` too and its delete box is hand only.
  - The owner's example layout (Dec 3, Dec 4): look at 18.80 against the typed 18.77 (`Differs`, "$0.03 apart", both boxes tickable now) and rung 22 at 17.90 against the booked 1 share (`Update`, "1 → 2 sh").
  - Dec 2 ("books it twice"): at rung 22 (17.90, `Update`, `Update` ticks both boxes), untick the right box only. The footer says "1 line would book the same order twice" and the line says "books it twice" in amber.
  - Dec 5: `Match screenshots` ticks all four button kinds and leaves the hand-only boxes; `Clear` unticks every box including hand ticks. Hand-only and greyed boxes are never ticked by a button.
  - Dec 6: plan tags on IB rows (see Dec 7) are notes; VR has none here.

### Test Q1 after a partial press

A day pressed in steps used to go back to hand only (the stamp a press puts on a typed fill hid the explanation of the other rows' marks, and the cleared typed fills became tickable `Booked only` lines). This is fixed; I ran the steps below on a fresh copy of this data with the web's own tick code and the current server code. The server now runs this code on fresh data.

- **Open:** `#/vr/1?tab=pending`, group `DEMOV · Mon 2026-12-14`. Read it first as in [Test Q1](#test-q1-new-ticks-the-ladder-day-again).
- **Click:** `Clear`, tick the left box of the first six rungs `New` offers (20.00, 19.90, 19.40, 19.30, 19.20, 19.10), `Confirm checked`, `Confirm`. Then read the group again, press `Match screenshots`, read the footer, and press `Clear`. (The press writes to the demo database; rebuild afterwards.)
- **You should see:**
  - `Done`, "6 booked, 3 cleared": the three `Same` rows (19.80, 19.70, 19.60) leave the list. The group reads `Booked only 10`, `Differs 2`, `New 19`, `Update 2`.
  - The toolbar reads `New (17)`, `Updates (2)`, `Differs (1)`, `Booked only (0)`. All 17 rungs that are not hand only are ticked by `New`; the 19 new lines less the near-day 18.45 row and the undated 16.50 row. The remaining rows keep a note only where it cites the typed 18.77 fill, which the view explains, so they are not hand only.
  - **`Booked only (0)`:** the three typed fills you had (19.80, 19.70, 19.60) now carry the order of the rows the press cleared, so they read "booked from a screenshot: tick it by hand to delete or replace it", like the six fills the press booked. No button ticks their delete boxes.
  - `Match screenshots` says "23 boxes ticked": the 17 new rungs, the two update pairs (4 boxes) and the 18.80 / 18.77 pair. It ticks no fill of the first six, no stamped fill and no booked fill of a screenshot.
  - One line you may notice: the typed 19.65 fill of 1 share is now paired `Differs` with the 19.50 row read with a misread order price (the cleared rows no longer stand between them); that row is hand only, so no button ticks the pair.
  - If you continue a day in steps, read the Confirm step before pressing `Confirm`: it lists `Deletes (n)`.

## Dec 7: IB assumed days (DEMOK)

- **Open:** `#/ib/3?tab=pending` (IB run #3, Pending tab).
- **Click:** read the four day groups, oldest first: `2026-12-09`, `2026-12-10`, `2026-12-14`, `2026-12-15`. On `2026-12-10` click `New`; on `2026-12-09` hover or read the grey note.
- **You should see:** `2026-12-09` is flagged `no-close` ("close not stored yet"): its three orders (`A0` 1 sh at 45.51, `A1` 2 sh at 40.00, `A2` 3 sh at 46.00) and its "Nothing filled" are hand only ("the close does not say it filled: tick it by hand"). `2026-12-10` is assumed with close 40.00 and high 40.40 ("close 40.00 · high 40.40"): the two LOC buys (1 sh and 2 sh at 40.00, note "close ≤ limit") are ticked by `New` (2 of 3), the take-profit sell of 3 sh at 46.00 is hand only ("high < limit"). A day with screenshot rows (`2026-12-14`) lists its assumed orders under "Assumed, replaced by the screenshot rows". Ticked orders are booked at the assumed fill; unticked ones are settled as not filled ("assumed orders settled as not filled").
  - Oldest first (Dec 7): press `Confirm checked` with the default ticks (`New` and `Updates` on): `2026-12-10` is the first day with a tick, and the result says `Refused` with "Settle 2026-12-09 first: assumed days are settled oldest first." The ticks stay, nothing is written, and the later days show `Not run`. To go on, tick "Nothing filled" on `2026-12-09` by hand and press again: [Test the IB press after an oldest-first refusal](#test-the-ib-press-after-an-oldest-first-refusal) has what each press shows (I ran it on a copy).
  - Call 1: "Filled as assumed (n days)" is still a button above the view.

## Dec 8: MR corrections (DEMOM)

- **Open:** `#/mr/5?tab=pending` (MR run #5 on its tab) or `#/mr/pending` (both MR runs).
- **Click:** read the buy group `2026-12-14` (two screenshots, 4 and 2 rows) and tick the left and right boxes of the two `Update` lines.
- **You should see:** `Update` lines `C1` (46.00, 3 → 5 sh, fee $0.14 → $0.23) and `C2` (45.10 against the booked 45.00) with source "correction": a correction is an update line and both boxes apply it; there is no separate Corrections list.

## Dec 9: IB asks (DEMOL)

- **Open:** `#/ib/4?tab=pending` (IB run #4).
- **Click:** `Clear`. Press 1: on `2026-12-14` tick the left box of the sale of 14 sh at 41.00, `Confirm checked`, `Confirm`. Press 2: on `2026-12-10` tick only the right (delete) box of the typed buy of 4 sh at 38.00, `Confirm checked`, `Confirm`.
- **You should see:** press 1 asks about the cycle end (the sale sells all 14 shares); press 2 asks about the early loss: deleting that buy would stop `2026-12-15`'s early take-profit (11 sh at 45.35) counting. (Words: the page's ask dialogs, which are the Fills tab's cycle-end and early-sale-lost steps; I did not render them.) Neither writes before you answer; Cancel leaves everything as it was, Accept presses again. Call 2: `rebookLater` is only offered on a day whose only write is a delete, which `2026-12-10` is when you tick only that box.

## Dec 10: the press, day by day

- **Open:** `#/vr/1?tab=pending`, and in a second browser tab the same address (a stale page); `#/mr/6?tab=pending` for a refused day; `#/ib/3?tab=pending` for stops.
- **Click:** one press per case: (a) VR: with the default ticks, press in the first tab, then press in the second tab without reading it again; (b) MR DEMON: see KL1; (c) IB DEMOK: see Dec 7 (oldest first).
- **You should see:** one "Confirm checked (n)" step lists, per group, what it books, deletes, replaces, applies, settles and clears; the days run oldest first and each is all or nothing. A press writes a day whole or not at all ("a day goes through whole"): other lines of a refused day say "Not written: another line of the same day was refused (a day goes through whole)." and keep their ticks. (a) In the first tab: `Done`, "25 booked, 2 deleted" and "3 cleared" on the buy day (the 23 new rungs and the 2 update lines; the 2 deletes are the old fills of the updates). In the second tab: `Changed: read again`, nothing of the day is written, and the page reads the group again with its ticks kept. Unticked rows stay waiting ("n unticked rows stay waiting"); cleared `Same` rows leave the list.

## Dec 11: this server

- **Open:** `http://10.33.32.33:8090/` and the picture links below.
- **Click:** upload a picture or a sample on a run's Pending tab; log in with `demo`.
- **You should see:** "Uploads to try" at the end of this file: a picture's rows join the story day it names, and the sample screenshots land on days no story uses.

## Dec 12: IB "Nothing filled" (DEMOK)

- **Open:** `#/ib/3?tab=pending`, group `2026-12-15` (the day before the order day).
- **Click:** read it, then `New`, then `Confirm checked`, then (before confirming) read the step.
- **You should see:** the day's close is 48.2450 and high 48.3450, so the three orders (1 sh at 48.24, 2 sh at 42.26, 2 sh at 48.61) are hand only and "Nothing filled" is ticked by `New`: the footer and the step say "settles the day with nothing filled" / "settled with nothing filled". "Nothing filled" is exclusive with the order boxes: ticking an order box unticks it. With the default ticks, `2026-12-10` is refused first (Dec 7) and `2026-12-15` is `Not run`. On `2026-12-09` "Nothing filled" is hand only.

## Dec 13: MR Edit (DEMOM)

- **Open:** `#/mr/5?tab=pending`, the buy group `2026-12-14`, the `New` line at price 0.00 (2 sh).
- **Click:** `Edit` on that row, enter the price 41.00, leave the fee empty, `Save`.
- **You should see:** before: the row is greyed "a field was not read: edit it first" (the price was not read; no upload can make this row, the seed wrote it). The dialog is titled "Edit waiting fill · DEMOM" with the screenshot beside the fields and no inline fields in the line; the fee hint says "Leave empty to book the automatic fee at the run's trade cost." After `Save` the page reads again and the row is a normal `New` row with its bucket picker, and the "a field was not read" grey is gone.

---

## Call 1: "Filled as assumed" above the IB view

- **Open:** `#/ib/3?tab=pending`.
- **Click:** read above the groups; do not press it (it books the assumed fills of the unflagged days: the confirmation says "Book the assumed fills of these days as they stand? Uncertain orders are not booked.").
- **You should see:** "Filled as assumed (n days)" is above the view, as before the feature.

## Call 2: `rebookLater` only on a single-delete day

- **Open:** `#/ib/4?tab=pending`, group `2026-12-10`.
- **Click:** tick only the delete of the typed buy (4 sh at 38.00) and press; read the early-loss ask for a "book it again later" choice.
- **You should see:** that choice only because the day's whole write is that one delete (a day that also books or deletes other fills has none: KL2).

## Call 3: a cleared `Same` row

- **Open:** `#/vr/1?tab=pending`, rungs 3 to 5 (`Same`, greyed "already booked"), and `#/mr/5?tab=pending` (the 44.50 `Same` line).
- **Click:** press with the defaults and read the step: "n already booked: they leave the list".
- **You should see:** the three VR rows and the MR row are cleared from waiting; no new fill is made for them (the reading was right, so it counts as confirmed, not as a misread).

## Call 4: the undated row (VR)

- **Open:** `#/vr/1?tab=pending`, the buy group's last line, 1 sh at 16.50.
- **Click:** read it; tick its left box by hand and press.
- **You should see:** the row is put on `2026-12-14` with the other rows of its screenshot ("no date read: put on 2026-12-14 with the other rows of shot 3" or, when it cannot be placed, "no date read: tick it by hand"), hand only; booked on the group's day. The other hand-only new line is 3 sh at 18.45, marked as a possible duplicate of a typed fill of the day before (the near-day mark).

## Call 5: the single-confirm routes stay

- **Open:** nothing.
- **Click:** nothing.
- **You should see:** no screen: the routes remain for tests and API callers; the web no longer has "Confirm all" nor a per-row Confirm.

## Call 6: MR `not-last`

- **Open:** `#/mr/5?tab=pending`, the buy group.
- **Click:** read the right box of the `Booked only` line at 47.00 (bucket 3) and of the 45.10 correction line (bucket 2).
- **You should see:** the 47.00 fill (2 sh) is greyed "can't delete: not the newest fill of bucket 3" because a fill added after it is newer. The 45.10 correction's fill is "can't delete alone: not the newest fill of bucket 2; it goes with the left box": ticking the left box applies the correction and the right box follows it; the fill is not deleted.

## Call 7: MR replace in place; the four-decimal price

- **Open:** `#/mr/5?tab=pending`, the `Differs` line (42.03 against the typed 42.00, bucket 3, "$0.03 apart").
- **Click:** tick both boxes; read the step ("Replaces (1)" and "replaces it in place"); `Confirm`. To try four decimals (not seeded): before pressing, `Edit` that row, set the price to 42.0312, `Save`, then tick both boxes and `Confirm`.
- **You should see:** the fill keeps its id and bucket and takes the row's price: 42.03, or 42.0312 exactly with the edit (server tests pin 12.3456; this edit is a suggestion that I did not run in a browser).

## Call 8: MR version hashes figures only (DEMON, two days)

- **Open:** `#/mr/6?tab=pending`.
- **Click:** see KL1.
- **You should see:** pressing the buy day first changes the bucket choices of the sell day; a later day's bucket choices are not part of its version, so the sell is refused `choose-bucket` rather than shown as "Changed: read again".

## Call 9: VR cleared rows stamp the typed fills

- **Open:** `#/vr/1?tab=pending`.
- **Click:** press the buy group once (any press of it clears the three `Same` rows), then upload `vr-next-shot.png` on the same tab.
- **You should see:** the upload says three rows were dropped (`dropped 3`) and one waits (rung 31 at 17.00, 2 shares, its note explained so `New` ticks it): rungs 3 to 5 do not come back, marked or not, because the typed fills took the rows' order identity.

## Call 10: the fee rule on rung 25

- **Open:** `#/vr/1?tab=pending`, the buy group, 2 sh at 17.60.
- **Click:** read the line.
- **You should see:** `Update` (not `Same`) with the note "fee $0.39 → $0.41" and the tag `edited` (the row's price was put right, so only its fee differs from the booked fill). A row that read a fee is cleared as `Same` only when the fee is the same.

---

## KL1: an MR sell whose bucket only the same press's buy creates takes two presses (DEMON)

- **Open:** `#/mr/6?tab=pending`.
- **Click:** keep both days ticked, `Confirm checked`, `Confirm`. Then pick a bucket for the sell and press again.
- **You should see:** the buy on `2026-12-14` (5 sh at 20.00) starts an empty bucket; the sell on `2026-12-15` (3 sh at 21.00) shows one held bucket to take it from ("bucket 1, 3 sh"). The first press books the buy (`Done`) and refuses the sell (`Refused`, code `choose-bucket`), the sell keeps its tick; pick a bucket on the sell and press again: it books.

## KL2: `rebookLater` not offered on a day that also books or deletes

- **Open:** `#/ib/4?tab=pending`, group `2026-12-10`.
- **Click:** see Call 2 (the delete together with the new row).
- **You should see:** a plain refusal on the line, no ask.

## KL3: a replace keeps the fill's bucket (DEMOM)

- **Open:** `#/mr/5?tab=pending`, the 42.03 `Differs` line.
- **Click:** tick both boxes and look at the bucket picker of the left row.
- **You should see:** the picker is fixed to "Bucket 3, as booked": a row that belongs in another bucket is booked left only and the old fill deleted in a second press.

---

## Uploads to try

Each picture adds to the story day it names, on the run's Pending tab. Upload the ones marked "last" last (each changes its story's own rows). The seed's own run of the six, one after the other on a fresh copy, matched these lines (see the report).

| File | Page | What it adds |
| --- | --- | --- |
| `vr-next-shot.png` | `#/vr/1?tab=pending` | Rungs 3 to 5 again (dropped: 3 dropped, 1 waiting) and rung 31 at 17.00: one new row of 2 shares in the buy group, its note explained so `New` ticks it (its mark cites the typed 18.77 fill, which the view explains); the group becomes 4 screenshots, `New 27`. |
| `vr-late-sell.png` | `#/vr/1?tab=pending` | A sixth row of the sell day: a sell of 2 shares at 22.50 (`New`, no mark); `New 5` on the sell group. |
| `ib-average-row.png` | `#/ib/3?tab=pending` | A buy of the average row (2 sh at 40.00) on `2026-12-14`: `New`, marked as a possible duplicate and hand only. Upload before `ib-take-profit-rest.png`. |
| `ib-take-profit-rest.png` (last) | `#/ib/3?tab=pending` | The take-profit read for 3 shares: it pairs with the 2 booked as `Update`; the 5-share row that waited before becomes a `New`, marked, hand only. |
| `mr-new-row.png` | `#/mr/5?tab=pending` | A buy of 6 sh at 44.00 on `2026-12-14` (`New`; the picker offers the 3 held buckets and the 7 empty ones). Upload before `mr-grown-order.png`. |
| `mr-grown-order.png` (last) | `#/mr/5?tab=pending` | The 46.00 order read again at 4 shares: a correction that pairs with the fill booked with 3 as `Update`; the older correction of 5 shares turns greyed "pairs with no booked fill: dismiss it". |

The twelve sample screenshots (`/demo-uploads/mpop/IMG_2109.jpg`, `IMG_2110.jpg`, `IMG_2111.jpg`, `IMG_2146.jpg` for VR run #1; `IMG_2103.PNG`, `IMG_2112.jpg`, `IMG_2113.jpg` and `stop/IMG_2140.jpg` (reads empty) for IB run #3; `stop/IMG_2141.jpg` to `stop/IMG_2144.jpg` for MR run #5) are rows dated on days no story uses (VR and MR: 2026-12-11 and 2026-12-10; IB: 2026-12-11), so each makes a new group and spoils no story. The IB sample `IMG_2103.PNG` shows an account, so the kept picture has its top band blacked out.
