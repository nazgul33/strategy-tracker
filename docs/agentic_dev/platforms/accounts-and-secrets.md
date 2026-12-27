# Platforms: Accounts and secrets
Scope: the `BROKER_SECRET_KEY` environment variable, the box that seals and opens stored broker credentials and tokens, what a key that is lost or changed does, and the accounts service (the input rules, the token and session of each account, add, edit, remove and Test connection).
Read with: [README.md](README.md), [interface-and-registry.md](interface-and-registry.md) (the secret masking in messages).
Main code: `apps/server/src/wire/broker/secret-box.ts`, `apps/server/src/wire/deps.ts`, `apps/server/src/wire/broker/accounts.ts`

## The key
`BROKER_SECRET_KEY` is 32 random bytes in standard base64 with padding (`openssl rand -base64 32`), which is exactly 43 base64 characters and one `=`. `parseBrokerKey` accepts only that form and returns the 32 bytes; URL-safe characters, missing padding and any other length give null. `parseEnv` reads it into `EnvConfig.brokerSecretKey`: unset or blank gives null (broker accounts cannot be stored), and a value that `parseBrokerKey` refuses adds `BROKER_SECRET_KEY` to the `invalid environment:` list, so the server does not start; the value itself is never in the message.
- Code: `apps/server/src/wire/broker/secret-box.ts` (`parseBrokerKey`), `apps/server/src/wire/deps.ts` (`parseEnv`, `EnvConfig`)
- Tests: `apps/server/test/broker-secret-box.test.ts`, `apps/server/test/broker-env.test.ts`

## The secret box
`makeSecretBox` takes the key and gives `seal` and `open` over AES-256-GCM through `crypto.subtle`; it imports the `CryptoKey` once, on first use. Each `seal` draws a fresh 12-byte nonce from `crypto.getRandomValues`, so sealing one text twice gives two different outputs. The purpose (`broker-secrets` for an account's credentials, `broker-token` for its stored token) is the additional authenticated data, so a value sealed for one purpose does not open for the other. The output is `v1:` followed by the base64 of the nonce and then the ciphertext with its 16-byte tag.
`open` throws `Error('sealed value unreadable')` for a missing `v1:` prefix, bytes that are too short or not base64, a wrong key, the wrong purpose or any changed byte. The error carries neither the sealed value nor the plain text.
- Code: `apps/server/src/wire/broker/secret-box.ts` (`makeSecretBox`, `SecretBox`, `SealPurpose`)
- Tests: `apps/server/test/broker-secret-box.test.ts`

## A lost or changed key
Nothing re-encrypts stored values: a sealed value opens only with the key that sealed it. After the key is lost or changed, `open` throws for every stored credential and token, and the owner enters the credentials again in Settings. With no key set, accounts cannot be stored at all. The owner is told on Telegram in both cases: of [credentials that do not open](sweeps.md#when-the-owner-is-told-of-a-failed-read) at the first read, and of [a missing key](sweeps.md#without-a-key) at each start.
- Code: `apps/server/src/wire/broker/secret-box.ts` (`makeSecretBox`)
- Tests: `apps/server/test/broker-secret-box.test.ts`

## What is sealed and what stays plain
`secrets_enc` is the box's `broker-secrets` seal of the JSON `{ accountNumber, credentials }`: the full account number and only the credential fields the platform marks `secret`. `settings_json` stays plain: `fields` holds the non-secret fields (the MAC address) and `secretKeys` names the keys that are in `secrets_enc`. `account_last4` is the number's last four digits and is the only part of the number kept in the clear. A session's `AccountSecrets` is the number and `{ ...fields, ...secrets }`. The web wire (`AccountWire`) carries `fields`, `hasSecret` (true for each of `secretKeys`) and `accountLast4`, never a secret value or the full number; a log line names the account id and the operation, never a credential value.
- Code: `apps/server/src/wire/broker/accounts-seal.ts` (`sealAccount`, `openSealed`, `openAccount`), `apps/server/src/wire/broker/accounts-wire.ts` (`toAccountWire`, `AccountWire`)
- Tests: `apps/server/test/broker-accounts.test.ts`

## The input rules
`parseAccountInput` reads a request body for an add (against the platforms that have an orders half, so mPOP gives `invalid-platform`) or an edit (against the account's platform) and answers the input or a refusal. A body that is not an object reads as an empty one. The checks run in this order:
- `platform`: required on add; any `platform` key on edit gives `immutable-field`.
- `nickname`: trimmed, 1 to 64 characters, no control characters; required on add, optional on edit; else `invalid-nickname`.
- `accountNumber`: hyphens and spaces stripped, then six to twenty digits; required on add; absent or `''` on edit keeps the stored number; else `invalid-account-number`.
- `credentials`: an object of strings, each trimmed. A key the platform does not list, a non-string value or a value over the field's `maxLength` gives `invalid-credential` with the key as `field`; a `credentials` that is not an object gives it with the platform's first listed key. On add every listed field is required and non-empty; on edit an absent or blank value is left out of the result, which means keep.
- Code: `apps/server/src/domain/broker/account-input.ts` (`parseAccountInput`, `AccountInput`, `InputRefusal`)
- Tests: `apps/server/test/broker-account-input.test.ts`

## One token for each account
`makeTokenStore` binds a `TokenStore` to one account: `put` seals the token (`broker-token`) into `token_enc` and stores its expiry in `token_expires_at`, `get` opens it, `clear` nulls both columns. A token that cannot be opened (another key, another purpose) logs `token unreadable` and reads as none, so the platform fetches a new one. An error from the repository or the box can carry SQL parameters, and with them the token, so the store rethrows a plain error that names only the operation and the account (`token store put failed for account 3`).
- Code: `apps/server/src/wire/broker/token-store.ts` (`makeTokenStore`)
- Tests: `apps/server/test/broker-token-store.test.ts`

## One session for each account
`makeBrokerSessions` opens a platform session once for each account id and keeps it until `drop(id)` (an edit and a removal drop it). `drop` forgets the cache entry at once, waits for a session that is still opening, and calls its `close()`; a session that never opened is skipped and a `close` that throws is logged (`account <id>: close failed: <error name>`), never rethrown. `closeAll` drops every cached session. A `WebSocket` constructor given to the sessions reaches each platform's deps. An open reads the account's row itself, once its promise is in the cache: an edit either comes before that read or drops this promise, so a caller that holds an older row caches no session of old credentials. A row that is gone (removed or retired) throws `Error('account is gone')`. A session opens with the secrets of that row, the account's token store and a `log` that prefixes `account <id>: `. Secrets that cannot be opened throw `SecretsUnreadable`; a platform with no `open` throws `Error('platform <id> has no orders half')`. A failed open is not kept.
- Code: `apps/server/src/wire/broker/sessions.ts` (`makeBrokerSessions`, `BrokerSessions`, `SecretsUnreadable`)
- Tests: `apps/server/test/broker-sessions.test.ts`, `apps/server/test/broker-sessions-close.test.ts`

## Add, list and the key
`makeBrokerAccounts` is the service the routes call. Every write except remove, and Test connection, needs the box; without it they throw `BrokerAccountError(409, 'broker-key-missing')`. `list` and `remove` work without it, and `list` never opens `secrets_enc`: it answers `storable`, the platforms with an orders half (`id` and their credential fields) and the accounts as `AccountWire`. A refused input on add or edit is a 400 with the refusal's code (and its `field`).
- Code: `apps/server/src/wire/broker/accounts.ts` (`makeBrokerAccounts`, `BrokerAccounts`, `BrokerAccountsDeps`), `apps/server/src/wire/broker/accounts-wire.ts` (`BrokerAccountError`, `AccountsListWire`)
- Tests: `apps/server/test/broker-accounts.test.ts`

## The unique app key
A credential field marked `unique` (Meritz's app key: one token for each app key) may not repeat on another account of the same platform. Add and edit compare each supplied unique field with the same field of the other accounts, opening a secret one's `secrets_enc`; a row that cannot be opened is skipped and logged. A match is 409 `credential-taken` with the `field`. A taken nickname is 409 `nickname-taken` (the duplicate-key error on `NICKNAME_UNIQUE`).
- Code: `apps/server/src/wire/broker/accounts.ts` (`makeBrokerAccounts`)
- Tests: `apps/server/test/broker-accounts.test.ts`, `apps/server/test/broker-accounts-edit.test.ts`

## Edit rules
An unknown id is 404 `not-found`. A blank account number or credential field keeps its stored value (a blank nickname is refused). An edit that supplies no secret field and no account number never opens the account's own `secrets_enc`. One that supplies some of them but not all opens it, and when it cannot be opened the edit is 409 `secrets-unreadable`; an edit that supplies every secret field and the number re-seals without opening the old value (so it counts as a change). After a key change the 409 therefore clears only when the edit gives the account number and every secret field: its texts (`settings.accounts.err.secrets-unreadable`, `settings.accounts.check.fail.secrets-unreadable`) say so, and the dialog shows no keep placeholder for an account whose last check is `secrets-unreadable`. A changed secret field or a changed non-secret field (the MAC address) clears the stored token and the stored check; a changed account number clears the check; a nickname change clears nothing. Every edit drops the account's cached session, and [its live connection reopens](live-connection.md#an-edit-or-a-removal-reopens-at-once).
- Code: `apps/server/src/wire/broker/accounts.ts` (`makeBrokerAccounts`)
- Tests: `apps/server/test/broker-accounts-edit.test.ts`, `apps/server/test/broker-accounts.test.ts`

## The removal check
`remove` answers 404 for an unknown id and 409 `account-in-use` with `{ runs }` when `runsUsing(id)` lists any run (the runs that are not closed). Otherwise it deletes the row, or retires it when `hasRecords(id)` is true (the secrets and the token are wiped, see [account-runs.md](account-runs.md#removing-an-account-retires-it-when-it-has-history)), and drops the session, which closes it, and [its live connection goes](live-connection.md#an-edit-or-a-removal-reopens-at-once). It does not call the platform and never revokes a token. `BrokerAccounts.sessions` is the one `BrokerSessions` (null without a key) that the run create check, the sweeps and the live connections share.
- Code: `apps/server/src/wire/broker/accounts.ts` (`makeBrokerAccounts`, `BrokerAccountsDeps`)
- Tests: `apps/server/test/broker-accounts.test.ts`, `apps/server/test/broker-accounts-remove.test.ts`

## Test connection stores its result
`test(id)` runs the session's `check()` and stores whatever it gets through `putCheck`, answering `{ check, checkedAt }` where `checkedAt` is the stored `last_check_at` as an ISO instant. The stored shape is `CheckWire` (`toCheckWire`: `usdOrderable`, in myriadths, as a string of digits); `readCheckWire` reads a stored value back and answers null for any other shape. Unreadable secrets store `{ ok: false, reason: 'secrets-unreadable', code: 'secrets', detail: '' }` and make no platform call. A `check` that throws is stored as `unexpected` with code `error` and a detail masked and cut at 300 characters: the account's number is replaced whole by `****<last4>`, then `maskSecrets` hides its credentials and token. A platform that answers a failure (login, unreachable) is stored as it is; `test` still resolves.
- Code: `apps/server/src/wire/broker/accounts.ts` (`makeBrokerAccounts`), `apps/server/src/domain/broker/check-wire.ts` (`toCheckWire`, `readCheckWire`, `CheckWire`)
- Tests: `apps/server/test/broker-accounts.test.ts`

## Known limits
- The key is read once at start-up; there is no key rotation and no second key ([followups](../../superpowers/followups/2026-12-20-trading-platforms-pr1-followups.md)).
