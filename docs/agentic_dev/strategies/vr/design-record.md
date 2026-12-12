# VR: Design record
Scope: the specs, plans and followups behind Value Rebalancing, and the later shared changes that reach it. The rules as built are in the topic files; where a spec and the code disagree, the topic files say what the code does.
Read with: [README.md](README.md), [the shared design record](../../shared/design-record.md).
Main code: none: this file is the design record; each topic file names its code.

## Specs, plans and followups
- VR core (piece 2a: maths, tables, the cycle message, the pages, typed fills): `docs/superpowers/specs/2026-11-25-vr-core-design.md`, plan `docs/superpowers/plans/2026-11-25-vr-core.md`.
- VR screenshot intake (piece 2b: waiting rows, the order-price matcher, the hold): `docs/superpowers/specs/2026-11-26-vr-capture-design.md`, plan `docs/superpowers/plans/2026-11-26-vr-capture.md`, followups `docs/superpowers/followups/2026-11-26-vr-capture-followups.md`.
- Later shared changes that reach VR: every screenshot names a run or a strategy, which replaced the spec's MR-or-VR question (`docs/superpowers/specs/2026-11-29-strategy-menus-design.md`); the dashboard (`docs/superpowers/specs/2026-11-26-runs-dashboard-design.md`).
- The overall design of the app, all strategies: `docs/superpowers/specs/2026-11-10-strategy-tracker-design.md`.
- The VR split pause (G15: the books, the current cycle and the ladder read through the owner's split answer, the step held, the ladder sent again; #158): `docs/superpowers/specs/2026-12-10-mr-vr-split-pause-design.md`, `docs/superpowers/plans/2026-12-10-mr-vr-split-pause.md`, `docs/superpowers/followups/2026-12-10-mr-vr-split-pause-followups.md` (read before a deploy)
- The VR audit fixes (closed runs, Confirm all by day and side with its preview, screenshot identity and what a screenshot showed, once-a-day messages, idempotency keys, cycle drift, #122 to #128, #145, #178 and others): decisions `docs/superpowers/decisions/2026-12-12-vr-fixes.md`, plan `docs/superpowers/plans/2026-12-12-vr-fixes.md`, followups `docs/superpowers/followups/2026-12-12-vr-fixes-followups.md` (read before a deploy: migrations 0048 and 0049)
- A single Confirm of an updating row replaces the fill it updates (#100, V1): `docs/superpowers/decisions/2026-12-12-capture-bot-fixes.md`, plan `docs/superpowers/plans/2026-12-12-capture-bot-fixes.md`, followups `docs/superpowers/followups/2026-12-12-capture-bot-fixes-followups.md` (read before a deploy: migration 0050)
