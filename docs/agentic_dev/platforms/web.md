# Platforms: Web
Scope: the web side of broker accounts: the client and its wire types, the Accounts section of the Settings page, the add, edit and remove dialogs, Test connection, what is shown and what is sent, and the catalog keys.
Read with: [README.md](README.md), [accounts-and-secrets.md](accounts-and-secrets.md) (the service behind the routes), [../shared/settings.md](../shared/settings.md#the-accounts-section) (the page it sits on).
Main code: `apps/web/src/api.broker.ts`, `apps/web/src/api.broker.types.ts`, `apps/web/src/components/broker/AccountsSection.tsx`, `apps/web/src/components/broker/AccountDialog.tsx`, `apps/web/src/components/broker/RemoveAccountDialog.tsx`, `apps/web/src/components/broker/accountLine.ts`

## The client
`createBrokerApi(http, { getToken })` (as the split calendar's client) has `list` (`GET /api/broker/accounts`), `add` (`POST`, 201), `edit` (`PATCH /:id`), `remove` (`DELETE /:id`, resolves to nothing) and `test` (`POST /:id/test`, 200 with `{ check, checkedAt }` also when the check failed). `brokerApi` is the one over `fetch`. The wire types are the web's own mirror of the routes (`BrokerAccountsDto`, `BrokerAccountDto`, `BrokerCheckDto`, `BrokerPlatformDto`, `BrokerAccountInput`). A 200 for `list` that is not `{ storable, platforms, accounts }` rejects as `ApiError(200, 'http-200')`, so the section shows its error note. A refusal is an `ApiError` with the server's code; a 409 keeps its body (`body.runs` of `account-in-use`).
- Code: `apps/web/src/api.broker.ts` (`createBrokerApi`, `brokerApi`, `BrokerApi`), `apps/web/src/api.broker.types.ts` (`BrokerAccountsDto`, `BrokerAccountDto`, `BrokerCheckDto`, `BrokerPlatformDto`, `BrokerAccountInput`), `apps/web/src/api.call.ts` (`ApiErrorCode`)
- Tests: `apps/web/src/api.broker.test.ts`

## The Accounts section
`AccountsSection` is the last block of the Settings page: the title, the intro, and for each account its label (`account-<id>`: `{nickname} · {platform} · ****{last4}`), its check (`account-check-<id>`) and the buttons Test connection (`account-test-<id>`), Edit (`account-edit-<id>`) and Remove (`account-remove-<id>`). The check is its lines (`checkLines`: one line when it passed, else the reason, then `{code}: {detail}` when the broker gave a detail) and "Tested {time}" in New York time, or "Not tested yet". When the list says `storable: false` (the server has no `BROKER_SECRET_KEY`) the note `settings.accounts.noKey` replaces Add, and Test and Edit are off; Remove is not. Test posts and shows the answer at once, whether the check passed or failed; a refusal of the request itself is an alert above the list. A read of the list that fails shows its error note instead of the section.
- Code: `apps/web/src/components/broker/AccountsSection.tsx` (`AccountsSection`), `apps/web/src/components/broker/accountLine.ts` (`accountLabel`, `checkLines`), `apps/web/src/pages/Settings.tsx` (`SettingsPage`), `apps/web/src/testing/brokerAccounts.ts` (`brokerAccount`, `accountsList`, `accountsRoute`)
- Tests: `apps/web/src/components/broker/AccountsSection.test.tsx`, `apps/web/src/components/broker/accountLine.test.ts`

## The add and edit dialog
`AccountDialog` has the nickname (`account-nickname`), the platform (`account-platform`, on add only, a select of the platforms the list names), the account number (`account-number`) and one `account-field-<key>` for each credential field of the platform; a secret one is `type="password"` with `autoComplete="new-password"`, `data-1p-ignore` and `data-lpignore="true"` so password managers leave it alone. A secret typed here is sent once and never shown again. Add sends every field (`nickname`, `platform`, `accountNumber`, `credentials`). Edit starts the secret fields and the account number empty (placeholders `secretKeep` and `accountNumberKeep` with the last 4 digits) and the other fields with their stored value, and sends the nickname plus the fields that are not empty and differ from what was shown; an empty secret and an empty account number are left out, so they keep what is stored. When the account's last check is `secrets-unreadable` nothing is kept, so those placeholders are empty. A refusal is worded `settings.accounts.err.<code>` in an alert and the dialog stays open.
- Code: `apps/web/src/components/broker/AccountDialog.tsx` (`AccountDialog`), `apps/web/src/errortext.ts` (`errorText`)
- Tests: `apps/web/src/components/broker/AccountDialog.test.tsx`

## Remove
Remove opens `RemoveAccountDialog`, an alert dialog with `removeTitle`, `removeBody` and the confirm button `removeConfirm` (`account-remove-confirm`; Cancel is `account-remove-cancel`). A 409 `account-in-use` stays in the dialog as "Runs that are not closed use this account:" and the names of `body.runs` joined with `, `. While the request is in flight the dialog cannot be dismissed (`dismissible={!busy}`: Escape does nothing). After a delete the list is read again.
- Code: `apps/web/src/components/broker/RemoveAccountDialog.tsx` (`RemoveAccountDialog`)
- Tests: `apps/web/src/components/broker/AccountsSection.test.tsx`

## The catalog keys
Every text is in both web catalogs: `platform.<id>` names each platform (Korean: `메리츠증권`, `mPOP (스크린샷)`), `settings.accounts.*` the section, and each credential field's `labelKey` (`settings.accounts.field.<platform>.<key>`) comes from the registry. A new platform or credential field adds its keys to `apps/web/src/i18n/en.json` and `apps/web/src/i18n/ko.json`; a test reads the registry and fails when one is missing.
- Code: `apps/web/src/i18n/en.json`, `apps/web/src/i18n/ko.json`, `packages/brokers/src/registry.ts` (`defaultRegistry`)
- Tests: `apps/server/test/broker-registry-catalog.test.ts`, `apps/web/src/catalog.test.ts`
