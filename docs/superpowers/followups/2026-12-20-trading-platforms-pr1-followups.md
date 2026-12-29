# Trading platforms PR 1 (platforms and accounts): followups

Spec: `docs/superpowers/specs/2026-12-20-trading-platforms-design.md`. Plan: `docs/superpowers/plans/2026-12-20-trading-platforms-pr1-accounts.md`. Branch `feat/platforms-pr1`.

## Known limits
- The account number is `unchecked` until PR 3: no read returns it (`packages/brokers/src/meritz/session.ts`).
- No 03:30 token renewal yet: a token is renewed on use within an hour of its end.
- A refused exchange probe is always a miss, so a rate limit or a passing gateway code can make `resolve` answer null, or the live price kind `unknown`, for a real ticker (`packages/brokers/src/meritz/prices.ts`).
- A reply whose `data` is not an array reads as no rows (`rowsOf` in `packages/brokers/src/meritz/reads.ts`), so a changed holdings shape reads as an empty account and the check says ok. Make the reads fail with `parse` on a non-array `data` before they drive intake in PR 3.
- `runsUsing` is a stub (`[]`) until runs reference an account (`apps/server/src/main.ts`).
- PR 3 must reuse the one `BrokerSessions` instance, or `edit` and `remove` cannot drop its sessions. `makeBrokerSessions` is defined in `apps/server/src/wire/broker/sessions.ts`; the one instance is made inside `makeBrokerAccounts` in `apps/server/src/wire/broker/accounts.ts`, so expose it from there.
- A narrow race: a Test connection in flight during an edit can re-cache a session with the old secrets and re-store a token made with them after the edit cleared it.
- The `credential-taken` check and the insert are not atomic: there is no database constraint.
- `BROKER_SECRET_KEY` is read once at start-up; there is no rotation.
- Meritz time strings (`placedAt`, `filledAt`) are kept as given, not parsed: their zone and format are not confirmed (`packages/brokers/src/meritz/reads.ts`).

## For PR 3
- Never log `EnvConfig`: it holds the key bytes.
- The broker accounts repository's `COLUMNS` reads `token_enc` on list and get, which nothing needs there: drop it (`apps/server/src/db/repos-broker.ts`).
- `update` and `putCheck` rely on mysql2's `FOUND_ROWS` (on by default); without it a same-second no-op edit would read as not found.
- A 0/0 order (for example a cancel row with `odqt` 0) reads as `filled`.
- Account-number masking of a very short or a dashed number: `makeMasker` and the service's fallback match the stored digits only, so a dashed echo is not replaced whole.
- A 2xx answer whose `rsp_cd` is an error code reads as success (`accept` in `packages/brokers/src/meritz/client.ts`).
- Add a `close()` to `PlatformSession` that `drop()` calls, before the WebSocket arrives.
- Never extend `get()`'s `EGW00121` retry to POST orders without an idempotency check.
- Session tests to add: concurrent `session()` calls, `remove` drops the session, `unexpected` masks the token.

## Fixed later
- The design assumed a token life of about 7 days and a renewal with under 24 hours left. The owner's account showed `expires_in` 43200 (12 hours) on 2026-12-28, so no token was ever reused and every read asked for a new one. Fixed by renewing with one hour or less left (`TOKEN_RENEW_BEFORE_MS`).
- A read of the owner's account on 2026-12-29, with one open order, showed that today's orders answer `5820` (nothing) without `cntg_cls_code`, although the portal calls it optional, so `todayOrders()` was always empty. Fixed by sending `cntg_cls_code=0` and `seln_byov_clcd=0`.
- The same session showed that `expires_in` is 43200 even for a token that already lives, which comes back unchanged with the same `expires_date` (Korea time), so the stored expiry could be up to 12 hours too late. Fixed by taking the earlier of `expires_date` and now + `expires_in`.
