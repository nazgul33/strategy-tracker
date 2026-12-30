# Platforms: Design record
Scope: the specs and plans behind the platforms folder. The rules as built are in the topic files; where a spec and the code disagree, the topic files say what the code does.
Read with: [README.md](README.md), [interface-and-registry.md](interface-and-registry.md).
Main code: none: this file is the design record; each topic file names its code.

## Specs, plans and followups
- Trading platforms (the `@st/brokers` package, accounts, the Meritz client, orders): `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`, `docs/superpowers/plans/2026-12-20-trading-platforms-pr1-accounts.md`, `docs/superpowers/followups/2026-12-20-trading-platforms-pr1-followups.md`
- Trading platforms, PR 3 account runs at Manual (run links, broker orders and fills, finality, intake and routing, close sweeps, screenshots off, the Broker panel, the live connection): spec `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`, plan `docs/superpowers/plans/2026-12-21-trading-platforms-pr3-account-runs.md`, `docs/superpowers/followups/2026-12-21-trading-platforms-pr3-followups.md`
- Broker read alerts (the last good read an account keeps, the catch-up, the Telegram messages): spec `docs/superpowers/specs/2026-12-27-broker-read-alerts-design.md`, plan `docs/superpowers/plans/2026-12-27-broker-read-alerts.md`, `docs/superpowers/followups/2026-12-27-broker-read-alerts-followups.md`
- Meritz order ends and trade dates (an end Meritz states read as `expired`, the notice's `expired` flag, the order date as the trade date and as a fill's day): spec `docs/superpowers/specs/2026-12-29-meritz-order-ends-design.md`, plan `docs/superpowers/plans/2026-12-29-meritz-order-ends.md`, `docs/superpowers/followups/2026-12-29-meritz-order-ends-followups.md`
