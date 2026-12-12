# Shared: Settings route and page
Scope: the `settings` table, `GET` and `PUT /api/settings` (each field, its check and its error), when a saved value takes effect, the default cost the forms read, and the Settings page's form and its save rule.
Read with: [candles-ui.md](candles-ui.md), [capture-and-bot.md](capture-and-bot.md), [split-decisions.md](split-decisions.md), [split-decisions-web.md](split-decisions-web.md), [web-shell.md](web-shell.md).
Main code: `apps/server/src/http/routes/settings.ts`, `apps/server/src/wire/deps.ts`, `apps/server/src/main.ts`, `apps/web/src/pages/Settings.tsx`, `apps/web/src/defaultcost.ts`

## The settings table
`settings` is a shared key-value table (`key`, at most 64 characters, the primary key; `value`, text). `settingsRepo.getAll` reads every row as one map and `set(key, value)` inserts a row or overwrites its value; nothing deletes a row. Besides the owner's fields below, the app writes five keys of its own: `splitCalendarReadAt` ([the last read](split-calendar.md#the-last-read-and-stale)), `barNoticeDay` ([the notice's day](candles-health.md#the-notices-day-is-kept-only-when-a-copy-was-recorded)), `splitCalendarRefusal` (a JSON text, `''` once removed: [the refusal state](split-calendar-refusal.md#the-state)) `splitHoldFrom` ([the day the split holds start from](run-split-holds.md#splitholdfrom-the-first-day-a-split-can-hold-a-run)) and `vrShownFrom` ([the last screenshot without shown records](../strategies/vr/confirm-all.md#screenshots-read-before-shown-records-were-kept)).
- Code: `apps/server/src/db/schema.ts` (`settings`), `apps/server/src/db/repos.ts` (`settingsRepo`), `apps/server/src/domain/split-calendar-refusal.ts` (`SPLIT_CALENDAR_REFUSAL`), `apps/server/src/domain/run-split-types.ts` (`SPLIT_HOLD_FROM`)
- Spec: `docs/superpowers/specs/2026-12-10-candle-health-design.md` (decision 13)

## GET /api/settings
`GET /api/settings` (signed in, [the session](web-shell.md#sign-in-and-the-session)) answers `{ visionBaseUrl, visionModel, digestLang, defaultCostPpm, visionTimeoutSec, hasVisionApiKey, barTickers }`:
- `visionBaseUrl`, `visionModel` and `digestLang`: the stored value when the key has a row (an empty text included), else the value the server started with ([when a saved value takes effect](#when-a-saved-value-takes-effect));
- `defaultCostPpm`: [the default cost](#the-default-cost);
- `visionTimeoutSec`: the stored limit when it is usable, else 60 (`resolveVisionTimeoutMs`);
- `hasVisionApiKey`: true when a `visionApiKey` row is stored; the key itself is never answered;
- `barTickers`: the owner's list as an array, empty for none or a stored value that is not a list ([the list's rule](candles-ui.md#the-owners-list-bartickers)).
- Code: `apps/server/src/http/routes/settings.ts` (`settingsRouter`), `apps/server/src/wire/deps.ts` (`resolveVisionTimeoutMs`), `apps/server/src/domain/bar-tickers.ts` (`parseBarTickers`)
- Tests: `apps/server/test/http-settings.test.ts`, `apps/server/test/http-settings-bar-tickers.test.ts`

## PUT /api/settings
`PUT /api/settings` takes any of the six fields `visionBaseUrl`, `visionModel`, `digestLang`, `visionApiKey`, `visionTimeoutSec` and `barTickers`; any other field (`defaultCostPpm` included) is ignored, and a body that is not JSON reads as empty. It checks first, in this order, and a refused request writes nothing:
1. `digestLang`, when present and not null, must be `en` or `ko`, else 400 `invalid digestLang`;
2. `visionTimeoutSec`, when present, must be a whole number, or a string of digits, from 5 to 240 (`parseVisionTimeoutSec`), else 400 `invalid visionTimeoutSec`;
3. `barTickers`, when present, must pass [the list's rule](candles-ui.md#the-owners-list-bartickers), else 400 `invalid barTickers`.

Then each field the body carries is written as its own row, one statement each and not in one transaction: `visionBaseUrl`, `visionModel` and `digestLang` as text with no further check (a `null` stores an empty text, which the next start reads as no value); `visionApiKey` only when it is neither empty nor null, so the route never clears a stored key; `visionTimeoutSec` as its digits; `barTickers` as the list joined by a comma. The answer is 200 `{ ok: true }`.
- Code: `apps/server/src/http/routes/settings.ts` (`settingsRouter`), `apps/server/src/wire/deps.ts` (`parseVisionTimeoutSec`), `packages/core/src/vision-timeout.ts` (`MIN_VISION_TIMEOUT_SEC`, `MAX_VISION_TIMEOUT_SEC`, `DEFAULT_VISION_TIMEOUT_SEC`; the server and the web settings form share them)
- Tests: `apps/server/test/http-settings.test.ts`, `apps/server/test/http-settings-bar-tickers.test.ts`

## When a saved value takes effect
Read on every use, so a change applies without a restart: `visionApiKey` (every vision read: the stored key when not empty, else `VISION_API_KEY`, else none; `resolveVisionApiKey`), `visionTimeoutSec` (every vision read) and `barTickers` (every run of the candle job and every read of the status, the split board and the notices). Read once, when the server starts (`main`), so a change applies after a restart: `visionBaseUrl` and `visionModel` (a non-empty stored value wins over `VISION_BASE_URL` and `VISION_MODEL`; `visionSource` says which one is in use) and `digestLang` (a stored `en` or `ko` wins over the environment's `DIGEST_LANG`, which is `en` when unset; any other environment value stops the server at start, `parseEnv`). Until the restart the server, the web upload's 503 `vision-not-configured` check and the "In use" line of a failed read included, uses the values it started with, while `GET /api/settings` already answers the stored ones. What the vision values do: [the vision read](capture-routing.md#the-vision-read-and-its-time-limit); what the language does: [the digest language](web-shell.md#the-telegram-catalog-and-the-digest-language).
- Code: `apps/server/src/main.ts` (`main`), `apps/server/src/wire/deps.ts` (`parseEnv`, `resolveVisionApiKey`, `resolveVisionTimeoutMs`, `visionSource`), `apps/server/src/http/routes/captures.ts` (`capturesRouter`)
- Tests: `apps/server/test/wire.test.ts`, `apps/server/test/vision-timeout.test.ts`, `apps/server/test/main-boot-order.test.ts`

## The default cost
`defaultCostPpm` is the environment's `DEFAULT_COST_PERCENT` converted to ppm at start (700, that is 0.07%, when unset; [its rule](../strategies/mr/engine.md#run-settings-and-their-checks)); no settings field changes it and the Settings page does not show it. The web reads it once per page load (`loadDefaultCostText`; a failed read is forgotten, so the next form that opens asks again), and `useDefaultCostText` fills the cost field of the forms that take one with it: the mean-reversion, VR and IB create forms and the two simulators' forms. A cost the owner typed before it arrived is never overwritten, and `loadFailed` is true while the read failed and the owner has typed nothing ([the New run dialog's words](../strategies/mr/web.md#the-new-run-dialog)).
- Code: `apps/server/src/wire/deps.ts` (`parseEnv`), `apps/web/src/defaultcost.ts` (`loadDefaultCostText`, `peekDefaultCostText`), `apps/web/src/components/hooks.tsx` (`useDefaultCostText`)
- Tests: `apps/server/test/http-settings.test.ts`, `apps/web/src/defaultcost.test.ts`, `apps/web/src/components/hooksCost.test.tsx`

## The Settings page's form
`SettingsPage` (`#/settings`) reads `GET /api/settings` and shows a spinner until it has, or the error alone when the read failed. The form (`noValidate`: the server checks, so an out-of-range value is sent as typed) has, in order: "Vision API base URL", "Vision model", "Vision API key" (a password field, always empty; its placeholder "A key is stored. Leave blank to keep it." while `hasVisionApiKey`), "Vision read time limit (seconds)" (a number field, 5 to 240, with the hint "5 to 240. Applies to the next screenshot, on the web and on Telegram."), "Digest language" (English or Korean, `langEn` and `langKo`) and the extra tickers field ([the candle list's field](candles-ui.md#the-settings-field-and-the-candle-table)). Under the form come the split decisions, the calendar table and the candle table ([the Settings page reads both lists](split-decisions-web.md#the-settings-page-reads-both-lists)).
- Code: `apps/web/src/pages/Settings.tsx` (`SettingsPage`), `apps/web/src/api.ts` (`getSettings`), `apps/web/src/api.types.ts` (`SettingsDto`)
- Tests: `apps/web/src/pages/Settings.test.tsx`

## The save rule: only changed fields are sent
"Save settings" sends only the fields whose value differs from the last one read (`visionTimeoutSec` as a number), and the key only when one is typed; a field changed and put back is not sent. With nothing to send it makes no request and still says "Settings saved." (`settingsSaved`). After a save that sent something the key field is emptied, the settings are read again (so the saved values are the new baseline) and the page's one refresh counter is raised. A refusal keeps what was typed and is worded: a refused list as [its field](candles-ui.md#the-settings-field-and-the-candle-table) says, any other by `errorText` with the prefix `settingsErr` (`settingsErr.invalid visionTimeoutSec`: "Enter a whole number of seconds from 5 to 240."; [worded errors](web-shell.md#worded-errors)).
- Code: `apps/web/src/pages/Settings.tsx` (`SettingsPage`), `apps/web/src/api.ts` (`saveSettings`), `apps/web/src/errortext.ts` (`errorText`)
- Tests: `apps/web/src/pages/Settings.test.tsx`
