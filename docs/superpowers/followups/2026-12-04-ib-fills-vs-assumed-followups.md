# IB fills against assumed fills: followups

Spec: `docs/superpowers/specs/2026-12-04-ib-fills-vs-assumed-design.md`.

## Smoke

`TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` counts, by stage of this work:

- 1346 assertions at main, before this work.
- 1349 after the rewrites of the existing steps.
- 1388 with the new step `scripts/e2e-ib-fills.ts`.
- 1396 after the review's fix round (final): `e2e OK — 1396 assertions passed`.
