# MR wave 2 (fill order type #102, leftovers and order tag #263, move fills #103): followups

Built on `integrate/mr-wave2b`. Specs and plans: `docs/superpowers/specs/2026-12-11-mr-move-sell-design.md`, `docs/superpowers/plans/2026-12-11-mr-move-fills.md`.
Agent docs: [A buy](../../agentic_dev/strategies/mr/booking.md#a-buy), [Moving fills to another bucket](../../agentic_dev/strategies/mr/edits.md#moving-fills-to-another-bucket), [Moving fills](../../agentic_dev/strategies/mr/web-fills.md#moving-fills).

## Known limits recorded, no action planned

- The manual fill dialog shows the lowest-id order of each kind for a bucket; booking flips a manual (untyped) fill's order by the price fit, so with two orders of one kind for a bucket on one day the shown target or stop can differ from the one booked.
- After a buy, a sell and a rebuy into one chosen bucket on one day, `isMergeableBucket` reads the restarted bucket as partly sold, so a second same-day buy does not merge into it.
- A move changes no order: the owner fixes orders by hand (the result popup says so).
