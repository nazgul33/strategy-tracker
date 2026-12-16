# IB queue cleanup: every open item's disposition

Started 2026-12-17 from `main` at `801c8de0`. Design: `docs/superpowers/specs/2026-12-17-ib-queue-cleanup-design.md` (the owner's decisions 1 to 6, the calls C-a to C-h, the clusters C1 to C6 and the principles P1 to P4). Source: a holistic re-triage of the 2026-12-14 reassessment of the 27 open IB issues (about 195 items), read against the code at `801c8de0`.

## Legend

- **Drop**: obsolete (removed by #296, a past deploy), or about tests, code layout or a feature a single owner does not need; closed with a pointer here.
- **C1 to C6**: built in that cluster of the design.
- **Accept**: harmless and left as it is; **Accept P1 to P4**: covered by that written principle (design, Cluster 6).
- **Manual**: the owner acts by hand on what the app shows (table below).
- **Keep (PR x)**: a small item done as it is, in that PR.
- **OC**: an owner check, with its state.

## Manual actions

| Items | What you see | What you do |
| --- | --- | --- |
| #244.2, #260.6, #242.5 (with #242.6) | A write by Telegram's settle, "Filled as assumed" or a correction makes an earlier early sale stop counting. The Orders tab says "nothing is assumed, because it does not fit this run's fills" (`ib.early.misfit`), and the Pending tab flags the day `misfit` (`ib.assumed.flag.misfit`) with "Edit and book". | Rebook that day, or leave it. No new ask on Telegram. (owner decision 5) |
| #240.2, #225.4, #238.1 | An orders message that never arrived, a replacement not retried, or a morning the server never served. The Orders tab shows the day's delivery state, and no 04:30 message comes. | Press Resend on the run page. |
| #249.6 | A day settled on the 17:00 close whose close the morning corrected. | Undo that settle and settle again, or use "Edit and book". |
| #202.5 | A take-profit booked `before-close` that filled after it. The new place column shows it (Cluster 3). | Edit the fill and tick "Filled after the close". |
| #247.2 | A photo with no caption is matched only to active runs. | Put the run id in the caption to pin it to a paused run. |
| #181.3 | A broker that dates fills in Korean time shows a row a day late. | Edit the row's date before you tick it. |
| #244.5 | A cycle-end question while screenshot rows of its book days still wait. The ask lists the days. | Cancel, book those rows, and press again. |
| #251.9 | An unscheduled closure that is missing from the calendar. The 04:30 job warns `ib-market-closed`. | Add the day to `packages/calendar/src/nyse-data.ts` and redeploy, as `AGENTS.md` says. |
| #236.1 | A split the recorder can never record skips the run each morning, and the skip text names it. | See call C-e. |

## Owner checks

Of the 41:
- **Moot (14):**
  - the old Pending tab: #180.1 to #180.5, #199.3, #199.9, #260.20;
  - past deploys and the single image: #199.1, #199.2, #199.4, #225.2, #228.3, #228.1.
- **Covered by daily use (13; closed, call C-c):**
  - real trading days: #199.5, #199.6, #199.7, #225.1;
  - web pages: #199.8, #199.10, #199.11, #199.12, #180.7, #185.1;
  - the real bot: #180.8, #180.9, #180.10.
- **Korean read (1):** #199.13 goes to #295.
- **README (6):** one review (call C-d).
- **Still meaningful (7):**
  - #228.4: watch the first live pre-market split jump. It is rare, so check it when it happens.
  - #228.2, #236.4, #247.5, #247.6, #169.1: five read-only queries on production in one sitting (old split markers, old-basis closes, answers after a backfilled close, the estimated close dates, a null `assume_from`). The queries are in their followups files.
  - #251.1: tick #190 and #194.

## Every open item

| Item | Decision |
| --- | --- |
| #260.1 | C1 |
| #260.2 | C1 |
| #260.3 | C1 |
| #260.4 | C1 |
| #260.5 | C1 |
| #260.6 | Manual (owner decision 5) |
| #260.7 | C3 |
| #260.9 | Accept |
| #260.10 | Keep (PR B, call C-k) |
| #260.11 | C2 (owner decision 4) |
| #260.12 | Keep (PR B) |
| #260.13 | Keep (PR B) |
| #260.14 | Keep (PR B) |
| #260.15 | C3 |
| #260.16 | Accept |
| #260.17 | Keep (PR B) |
| #260.18 | Drop (#296) |
| #260.19 | Drop (#296) |
| #260.20 | OC moot → Drop |
| #260.21 | Accept |
| #260.22 | Accept |
| #251.1 | OC meaningful |
| #251.2 | Accept P1 |
| #251.3 | Accept P1 |
| #251.4 | Accept P1 |
| #251.6 | Accept P1 |
| #251.7 | Accept P3 |
| #251.8 | Accept P2 |
| #251.9 | Manual |
| #251.10 | Accept |
| #251.11 | C5 |
| #251.12 | C4 |
| #251.13 | OC → the README draft (call C-d) |
| #249.3 | Accept P1 |
| #249.4 | Accept P3 |
| #249.5 | Accept P3 |
| #249.6 | Manual |
| #249.7 | Accept P1 |
| #249.8 | Accept P1 |
| #249.9 | Accept P2 |
| #249.10 | Accept P1 |
| #249.11 | Accept P2 |
| #249.12 | Accept P1 |
| #249.13 | Accept P1 |
| #249.14 | OC → the README draft (call C-d) |
| #249.16 | Drop |
| #249.17 | Drop |
| #247.1 | Accept |
| #247.2 | Manual |
| #247.3 | Keep (PR A) |
| #247.4 | Accept P4 |
| #247.5 | OC meaningful |
| #247.6 | OC meaningful |
| #247.7 | Accept |
| #247.9 | OC → the README draft (call C-d) |
| #247.11 | Accept P4 |
| #244.2 | Manual (owner decision 5) |
| #244.3 | C4 |
| #244.4 | Accept |
| #244.5 | Manual |
| #244.6 | Accept P4 |
| #244.7 | OC → the README draft (call C-d) |
| #244.8 | Accept |
| #244.9 | Drop |
| #244.10 | Drop (call C-b) |
| #242.1 | OC → the README draft (call C-d) |
| #242.2 | Accept P1 |
| #242.3 | Accept P3 |
| #242.4 | Accept P1 |
| #242.5 | Manual (owner decision 5), C2 |
| #242.6 | Accept P1 |
| #242.7 | Accept P2 |
| #242.10 | C4 |
| #240.1 | Accept P2 |
| #240.2 | Manual |
| #240.3 | Accept P2 |
| #240.4 | Accept P2 |
| #240.6 | OC → the README draft (call C-d) |
| #240.7 | Keep (PR C) |
| #240.9 | Accept P2 |
| #238.1 | Manual |
| #238.2 | Accept P3 |
| #238.3 | Accept P4 |
| #238.5 | C4 |
| #238.6 | Accept P4 |
| #238.8 | C4 |
| #236.1 | Accept P4 until it happens (call C-e) |
| #236.2 | C5 |
| #236.3 | C4 |
| #236.4 | OC meaningful |
| #236.5 | Accept P4 |
| #236.9 | Accept P4 |
| #236.10 | Drop |
| #236.11b | Drop (call C-b) |
| #228.1 | OC moot → Drop |
| #228.2 | OC meaningful |
| #228.3 | OC moot → Drop |
| #228.4 | OC meaningful |
| #228.7 | Accept P1 |
| #228.9 | Accept P4 |
| #228.10 | C5 |
| #228.12a | Accept P3 |
| #228.12b | Accept P3 |
| #228.13 | C5 |
| #228.14 | Accept P4 |
| #228.19 | Keep (PR C) |
| #225.1 | OC closed as covered by daily use (call C-c) |
| #225.2 | OC moot → Drop |
| #225.3 | Accept P2 |
| #225.4 | Manual |
| #225.5 | Accept P2 |
| #225.9 | Drop |
| #225.12 | Drop |
| #221.1 | Accept |
| #221.2 | Accept |
| #221.4a | Accept P1 |
| #221.7b | Keep (PR C) |
| #221.7c | Drop (call C-b) |
| #221.8 | Drop |
| #221.9e | Drop |
| #221.9f | Drop |
| #221.12 | Accept P1 |
| #221.13 | Accept P1 |
| #221.14 | Accept P1 |
| #221.15 | Accept P1 |
| #202.5 | Manual (via C3) |
| #202.10 | Drop (call C-b) |
| #200.10 | C3 |
| #200.15 | Accept P1 |
| #200.17 | Accept P1 |
| #199.1 | OC moot → Drop |
| #199.2 | OC moot → Drop |
| #199.3 | OC moot → Drop |
| #199.4 | OC moot → Drop |
| #199.5 | OC closed as covered by daily use (call C-c) |
| #199.6 | OC closed as covered by daily use (call C-c) |
| #199.7 | OC closed as covered by daily use (call C-c) |
| #199.8 | OC closed as covered by daily use (call C-c) |
| #199.9 | OC moot → Drop |
| #199.10 | OC closed as covered by daily use (call C-c) |
| #199.11 | OC closed as covered by daily use (call C-c) |
| #199.12 | OC closed as covered by daily use (call C-c) |
| #199.13 | OC → #295 Korean read |
| #185.1 | OC closed as covered by daily use (call C-c) |
| #185.5 | Keep (PR A, call C-i) |
| #185.9 | Accept |
| #184.2 | Accept |
| #181.3 | Manual |
| #181.6 | Drop |
| #180.1 | OC moot → Drop |
| #180.2 | OC moot → Drop |
| #180.3 | OC moot → Drop |
| #180.4 | OC moot → Drop |
| #180.5 | OC moot → Drop |
| #180.7 | OC closed as covered by daily use (call C-c) |
| #180.8 | OC closed as covered by daily use (call C-c) |
| #180.9 | OC closed as covered by daily use (call C-c) |
| #180.10 | OC closed as covered by daily use (call C-c) |
| #179.1 | Drop (#296) |
| #179.5 | Drop (call C-b) |
| #179.9 | Drop (call C-b) |
| #174.1 | C1 (call C-a) |
| #174.2 | C1 |
| #174.3 | C1 |
| #174.4 | C1 |
| #174.5 | C1 (call C-a) |
| #174.6 | Drop (#296) |
| #171.4 | Drop |
| #171.5 | Drop |
| #171.6 | Drop |
| #170.1 | Drop (call C-b) |
| #170.3 | Drop |
| #170.5 | Drop (call C-b) |
| #169.1 | OC meaningful |
| #169.4 | Drop |
| #161.27 | Keep (PR C) |
| #161.38 | Drop |
| #161.45 | Accept |
| #161.46 | Accept |
| #161.59 | Drop (call C-b) |
| #143.5 | Drop |
| #143.7 | Drop |
| #143.8 | Drop |
| #143.9 | Drop |
| #143.10 | Drop |
| #143.11 | Accept |
| #143.13 | Drop |
| #143.14 | C4 |
| #143.16 | Drop (call C-b) |
| #143.19 | Drop (call C-b) |
| #142.1 | Keep (PR C, call C-j) |
| #142.3 | Drop (#296, call C-l) |
| #142.4 | Keep (PR B) |
| #142.8 | Drop |
| #142.11 | Keep (PR C) |

#297, IB lines only:
- Removing `settledByHand` from the list goes into C2.
- The `ib-rebook-ends-next-cycle` "—" is Keep (PR B).
- The other IB behaviour and web lines are Accept: they are already the known limits in `docs/agentic_dev/strategies/ib/web-pending.md` and `docs/superpowers/followups/2026-12-14-confirm-checked-followups.md`.
- The shared code and test lines (copied press helpers, the second `listIbPendingPlaced` read, files at their limits) are done when that code is next touched.
