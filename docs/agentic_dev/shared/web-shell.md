# Shared: Web shell
Scope: the web app's addresses and how an address that is no page is handled, the two-row menu, the "not available yet" pages, sign-in, the en/ko catalogs of the web and of Telegram, the theme, worded errors and dialogs.
Read with: [dashboard.md](dashboard.md), [vision-review.md](vision-review.md), [notices.md](notices.md), [capture-and-bot.md](capture-and-bot.md).
Main code: `apps/web/src/routes.ts`, `apps/web/src/App.tsx`, `apps/web/src/components/Layout.tsx`, `apps/web/src/components/PageErrorBoundary.tsx`, `apps/web/src/components/hooks.tsx`, `apps/web/src/i18n/index.tsx`, `apps/web/src/i18n/catalog.ts`, `apps/web/src/errortext.ts`, `apps/web/src/zone.ts`, `apps/web/src/displayZone.tsx`, `apps/web/src/components/ZoneSelect.tsx`, `apps/web/src/components/ZonePicker.tsx`

## Addresses
The app uses hash addresses that start with the strategy. `#/dashboard` (also the empty address, and where the app opens and where sign-in leads), `#/mr`, `#/vr` and `#/ib` (each strategy's runs), `#/settings` and `#/login`. Below each strategy: `/:id` (a run's page, a positive whole number), `/pending`, `/vision-review` and `/sim`. Mean reversion also has a simulation's page, `#/mr/sim/:id`; Infinite Buying has the simulator `#/ib/sim` (`?again=<id>`, a positive id, opens the form filled in from that sim) and a sim's page `#/ib/sim/<id>`. A query picks a tab: `#/mr/:id?tab=pending`, `#/vr/:id?tab=pending` and `#/ib/:id?tab=pending` open the Pending tab; `#/mr/:id?tab=notifications` opens the notices tab (labelled "Alerts", `tabNotifications`), with `&notice=N` (a positive whole number) to highlight one notice. Any other `tab` value opens the run's page on its default tab. `parseHash` gives every address a `Route`; `pageFor` maps each to its page, its menu item and its section, and keys the pages that must remount when the address changes (a run's page by id and tab, and mean reversion's also by `notice`; the Vision review page by strategy, the IB simulator by `again`, an IB sim's page by id; mean reversion's sim page is not keyed).
- Code: `apps/web/src/routes.ts` (`parseHash`, `Route`, `PageRoute`), `apps/web/src/App.tsx` (`pageFor`, `App`)
- Tests: `apps/web/src/routes.test.ts`, `apps/web/src/App.test.tsx`
- Spec: `docs/superpowers/specs/2026-11-29-strategy-menus-design.md` (Part 1 and amendment A4)

## An address that is not a page opens the Dashboard
Every address `parseHash` cannot place is `notFound`: an unknown word, a run id that is not a positive whole number, an extra part, and the flat addresses of the first release (`#/runs`, `#/runs/:id`, `#/pending`, `#/vision-review`, `#/sim`, `#/sim/:id`). `useHashRoute` replaces it in the address bar by `#/dashboard` (`history.replaceState`, so no history entry is added and Back still leaves the app's previous page) and shows the Dashboard. There is no "Page not found" page. Signed out, such an address goes to the sign-in page like every other, and then to the Dashboard.
- Code: `apps/web/src/components/hooks.tsx` (`useHashRoute`, `settle`)
- Tests: `apps/web/src/routes.test.ts`, `apps/web/src/App.test.tsx`

## The two-row menu
The first row is Dashboard, MR, VR, IB, Settings, with the app name (a link to `#/dashboard`), the time zone selector, the theme and language buttons and Sign out. On a strategy's screens a second row lists Runs, Pending, Vision review and Sim of that strategy (`#/<strategy>`, `/pending`, `/vision-review`, `/sim`). The current item of each row carries `aria-current="page"`: a run's page marks Runs, a sim's page Sim, a "not available yet" page its own section.
- Code: `apps/web/src/components/Layout.tsx` (`Layout`, `NAV`, `SECTIONS`)
- Tests: `apps/web/src/AppMenu.test.tsx`, `apps/web/src/AppVr.test.tsx`, `apps/web/src/AppIb.test.tsx`

## "Not available yet" pages
A screen a strategy does not have shows a page saying so ("{screen} is not available for {strategy} yet.", `unavailable.body`), under that strategy's menu: `#/vr/vision-review` and `#/vr/sim`. These are pages, not addresses that are no page. Mean reversion and Infinite Buying have every screen.
- Code: `apps/web/src/routes.ts` (`sectionRoute`), `apps/web/src/pages/NotAvailable.tsx` (`NotAvailablePage`)
- Tests: `apps/web/src/AppVr.test.tsx`

## Sign-in and the session
The only sign-in is the owner's password: `POST /api/login` with `{ password }` answers `{ token }` (an HMAC-signed expiry 30 days ahead, also set as the `st_session` cookie) or 401 `invalid password`. Every other `/api` address but `/api/health` needs the token (an `Authorization: Bearer` header or the cookie) and answers 401 `unauthorized` without a valid one. The web keeps the token in `sessionStorage` (`st_token`); without one every page but `#/login` sends the browser to `#/login`, and a 401 answer to any request (a read, a mutation, the screenshot upload) drops the token and does the same, once: `call` does it for every answer but the sign-in request's own 401 (a wrong password) and a 401 for a request that carried a token other than the current one (the operator signed in again meanwhile, so the new session is left alone), and the request still rejects with its `ApiError`. `handleUnauthorized(err)` does the same for an error that did not come through `call`; repeating it changes nothing.
- Code: `apps/server/src/http/app.ts` (`createApp`), `apps/server/src/http/auth.ts` (`authMiddleware`, `makeToken`, `verifyToken`), `apps/web/src/components/hooks.tsx` (`requireAuth`, `handleUnauthorized`), `apps/web/src/api.session.ts` (`expireSession`, `getToken`, `setToken`), `apps/web/src/api.call.ts` (`call`, `LOGIN_URL`), `apps/web/src/pages/Login.tsx` (`LoginPage`)
- Tests: `apps/web/src/api.test.ts`, `apps/web/src/api.unauthorized.test.ts`

## The web catalogs
All web copy is in `apps/web/src/i18n/en.json` and `apps/web/src/i18n/ko.json`, one flat string per key, merged into `{ en, ko }` entries: a key missing in Korean falls back to the English text, and an unknown key shows as itself. `{name}` placeholders are filled in one pass: values are inserted literally and never expanded again, and a placeholder with no value stays as written. The language is English or Korean, chosen with the EN / KO buttons and kept in `localStorage` (`st-lang`, English by default); it also sets the page's `lang`. The catalog tests pin the same keys in both files, each file sorted in `localeCompare` order, the same placeholders per key, no Chinese characters in the Korean values, and every notice code of the planner and the morning pipeline resolving in both.
- Code: `apps/web/src/i18n/catalog.ts` (`catalogs`, `lookup`), `apps/web/src/i18n/index.tsx` (`LangProvider`, `useT`, `useLang`)
- Tests: `apps/web/src/catalog.test.ts`

## The Telegram catalog and the digest language
Every Telegram text is in `packages/telegram/src/i18n.ts` (`CATALOG`, one `{ en, ko }` entry per key, joined with the strategy and feature catalogs `i18n-ib.ts`, `i18n-ib-assumed.ts`, `i18n-ib-capture.ts`, `i18n-ib-take-profit.ts`, `i18n-price-bars.ts`, `i18n-closes.ts` and `i18n-split-calendar.ts`). `t(code, lang, params)` fills `{name}` placeholders and leaves a placeholder with no value empty; an unknown code is sent as itself. The language of every message is the digest language, `digestLang` (`en` or `ko`; where it comes from and that a change applies after a restart: [when a saved value takes effect](settings.md#when-a-saved-value-takes-effect)).
- Code: `packages/telegram/src/i18n.ts` (`CATALOG`, `t`), `apps/server/src/main.ts` (`main`)
- Tests: `packages/telegram/test/i18n.test.ts`

## The theme
Dark by default; the theme button switches to light and back. The choice is kept in `localStorage` (`st-theme`) and toggles the `dark` class on `<html>`.
- Code: `apps/web/src/i18n/index.tsx` (`ThemeProvider`, `useTheme`), `apps/web/src/components/ThemeLangToggle.tsx` (`ThemeLangToggle`)

## The display time zone
The web shows every stored timestamp (a notice's sent time, a run's or sim's created time, a vision review entry's time) in the browser's display zone, kept in `localStorage` under `st-zone`: `utc`, `local` (the browser's own zone), `ny` (`America/New_York`) or an IANA name such as `Asia/Seoul`. Nothing stored, or a value that is none of these (`parseZone`: a name `Intl.DateTimeFormat` refuses), is `utc`, and the provider writes `utc` back on mount. `DisplayZoneProvider` wraps the app in `main.tsx`; `useStamp()` gives the formatter, which every caller uses, and a tree without a provider shows `utc`. `isoDateTime(iso, timeZone)` reads a plain stamp (`2026-12-11 23:03:02`, `T` or a space, seconds and fraction optional) as UTC ([a plain stamp is UTC](timestamps.md#a-plain-stamp-on-the-wire-is-utc)), a stamp with `Z` or an offset as that instant, and writes `YYYY-MM-DD HH:MM` (`h23`) in `timeZone`, in UTC when that is no zone; anything else, or nothing, is `—`. A bare date (`2026-12-11`) is a calendar day, never shifted in any zone, so a trading date is never a stamp. One `Intl.DateTimeFormat` per zone name is kept. The Pending table's Detected cell is the first ten characters of the stamp, the arrival day in the display zone; a row's trade date is not a stamp.
- Code: `apps/web/src/zone.ts` (`ZONE_KEY`, `NY_ZONE`, `parseZone`, `isZone`, `localZone`, `timeZoneOf`), `apps/web/src/displayZone.tsx` (`DisplayZoneProvider`, `useDisplayZone`, `useStamp`), `apps/web/src/format.ts` (`isoDateTime`), `apps/web/src/main.tsx`, `apps/web/src/components/forms/PendingRow.tsx` (`PendingRow`)
- Tests: `apps/web/src/zone.test.ts`, `apps/web/src/displayZone.test.tsx`, `apps/web/src/format.test.ts`, `apps/web/src/components/NoticeList.test.tsx`, `apps/web/src/components/forms/PendingRow.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-12-display-timezone-design.md`

## Event times carry ET
`nyDateTime` answers `YYYY-MM-DD HH:MM ET` and `nyClock` `HH:MM ET` (`ET`, not translated: en and ko both read "ET"), so every text that embeds an event time of the New York clock (a candle's half hour, a sent time, the split calendar's last read, the last settle) names its zone without a word of its own in the catalogs. `nyDate` is a New York calendar day, `YYYY-MM-DD` with no code, and `—` stays `—`. A stored timestamp shown by `useStamp` follows [the display zone](#the-display-time-zone) and has no code. Column heads and prose that name New York ("Newest (New York)", "17:00 New York time") stay as they are.
- Code: `apps/web/src/format.ts` (`ET`, `nyDateTime`, `nyClock`, `nyDate`)
- Tests: `apps/web/src/nyClock.test.ts`, `apps/web/src/format.test.ts`, `apps/web/src/catalog.test.ts`
- Spec: `docs/superpowers/specs/2026-12-12-display-timezone-design.md`

## The time zone selector
The top bar's right group starts with a native select (`data-testid="zoneSelect"`, `aria-label` `zone.label`, `title` `zone.hint`) that names [the display zone](#the-display-time-zone). Its options, by value: `utc` "UTC", `local` "Local · CET" (the word from `zone.local`, then the browser zone's short code at that moment), `ny` "New York" (`zone.ny`), the stored IANA name as its own option while the setting is one, and `pick` "Choose a zone…" (`zone.choose`). `zoneCode` takes the `en-GB` short name of a zone, or the `en-US` one when that starts with `GMT`, so a browser without letters for a zone gives `GMT+9`. Zone codes and IANA names are not translated; every other label is in both catalogs (`zone.*`). `pick` never becomes the value: it asks `Layout` to open the picker, and the select keeps showing the current zone.
`ZonePicker` is a `Modal` ("Choose a time zone", `zone.pickTitle`) with a search field (`data-testid="zoneSearch"`, focused on open) over one button per zone (`data-zone`; the current zone has `aria-current="true"`). `zoneNames` lists `Intl.supportedValuesOf('timeZone')` without `UTC` (none where the browser lacks the function). `searchZones` keeps the names that contain the query, lower-cased with `_` and `/` read as spaces (`america/new` and `new york` both find `America/New_York`); when no name matches, a query that is itself a zone name (`isZone`) is the one result, so a zone can still be typed where the list is missing. A click, or Enter in the field on the first match, stores the zone and closes; Escape closes and changes nothing; no match shows `zone.none`.
`Layout` holds the open state and renders `ZonePicker` after the footer, outside `<header>`: the header's `backdrop-blur` makes it the containing block of a `fixed` child, so a dialog inside it would be clipped to the bar. On a narrow screen the right group wraps (`flex-wrap`) and the select is capped at `max-w-[10rem]` and truncates, so a long zone name cannot push Sign out off the bar; the picker's list scrolls inside `max-h-[50vh]`.
- Code: `apps/web/src/components/ZoneSelect.tsx` (`ZoneSelect`), `apps/web/src/components/ZonePicker.tsx` (`ZonePicker`), `apps/web/src/components/Layout.tsx` (`Layout`), `apps/web/src/zone.ts` (`zoneCode`, `zoneLabel`, `zoneNames`, `searchZones`)
- Tests: `apps/web/src/components/ZoneSelect.test.tsx`, `apps/web/src/components/ZonePicker.test.tsx`, `apps/web/src/zone.test.ts`, `apps/web/src/AppMenu.test.tsx`
- Spec: `docs/superpowers/specs/2026-12-12-display-timezone-design.md`

## Worded errors
Every screen words a failed request with `errorText(err, t, keyPrefix?)`: no connection is `errNetwork`; a server code that the screen's own prefix has copy for (`fillErr.<code>`, `captureErr.<code>`, ...) is that copy; a 5xx answer or an `http-5xx` code is `errServer` ("The server had a problem ({code}). ..."); any other answer is `errRequest` ("The request failed ({code})."), so the code stays visible; anything else is its message. `isRefusal` is true for a 422, which leaves the server's data as it was. `useAsync` words its `error` this way and keeps the raw `failure`. It keeps only the latest call's outcome: a request counter covers a dependency change and `reload` in every mix, so an older answer or failure, or any outcome after unmount, never touches `data`, `error`, `failure` or `loading`, and `loading` ends with the latest call.
- Code: `apps/web/src/errortext.ts` (`errorText`, `isRefusal`), `apps/web/src/components/hooks.tsx` (`useAsync`)
- Tests: `apps/web/src/errortext.test.ts`, `apps/web/src/components/hooksAsync.test.tsx`
- Spec: `docs/superpowers/specs/2026-11-23-web-errors-and-a11y-design.md`

## A render error in a page
The page under the menu is wrapped in `PageErrorBoundary` (in `App`, inside `Layout`, so the menu is outside it). A render error in a page shows a card, "Something went wrong on this page." with "This page could not be shown. The menu still works; reload the page to try again." (`pageError.*`) and a "Reload page" button (`window.location.reload()`), and logs `page render failed:` with the error; the menu stays. The card clears when the route changes (`resetOn` is the route object `useHashRoute` hands over, a new one for every address change); an error in the menu itself or in sign-in is not caught.
- Code: `apps/web/src/components/PageErrorBoundary.tsx` (`PageErrorBoundary`), `apps/web/src/App.tsx` (`App`)
- Tests: `apps/web/src/components/PageErrorBoundary.test.tsx`, `apps/web/src/AppBoundary.test.tsx`

## Dialogs
`Modal` traps focus inside its panel, closes on Escape unless `closeOnEscape` is off, returns focus to its opener, and with `dismissible={false}` turns off the backdrop, the close button and Escape together (work in flight). While it is open the page behind it is `inert`: `holdBackgroundInert` marks every sibling along the dialog's ancestor chain and undoes exactly what it set when the dialog closes (counted per element, so nested dialogs work and an element inert before any dialog is never touched).
- Code: `apps/web/src/components/Modal.tsx` (`Modal`), `apps/web/src/components/inert.ts` (`holdBackgroundInert`)
- Tests: `apps/web/src/components/Modal.test.tsx`, `apps/web/src/components/ModalStack.test.tsx`, `apps/web/src/components/inert.test.ts`

## Known limits
- Clicking the menu item of the page that crashed does not clear the error card: the address does not change, so there is no new route object ([wave 4 followups](../../superpowers/followups/2026-12-12-wave4-followups.md)).
