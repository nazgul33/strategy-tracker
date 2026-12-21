# Trading platforms PR 1 (platforms and accounts): followups

Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`. Plan: `docs/superpowers/plans/2026-12-20-trading-platforms-pr1-accounts.md`. Branch `feat/platforms-pr1`.

## Known limits
- The account number is `unchecked` until PR 3: no read returns it (`packages/brokers/src/meritz/session.ts`).
- No 03:30 token renewal yet: a token is renewed on use within a day of its end.
- A refused exchange probe is always a miss, so a rate limit or a passing gateway code can make `resolve` answer null, or the live price kind `unknown`, for a real ticker (`packages/brokers/src/meritz/prices.ts`).
- A reply whose `data` is not an array reads as no rows (`rowsOf` in `packages/brokers/src/meritz/reads.ts`), so a changed holdings shape reads as an empty account and the check says ok; consider failing with `parse` before these reads drive orders.
- `runsUsing` is a stub (`[]`) until runs reference an account (`apps/server/src/main.ts`).
- PR 3 must reuse the sessions instance that `makeBrokerAccounts` creates inside itself (`makeBrokerSessions` in `apps/server/src/wire/broker/accounts.ts`), or `edit` and `remove` cannot drop its sessions.
- A narrow race: a Test connection in flight during an edit can re-cache a session with the old secrets and re-store a token made with them after the edit cleared it.
- The `credential-taken` check and the insert are not atomic: there is no database constraint.
- `BROKER_SECRET_KEY` is read once at start-up; there is no rotation.
