# Settings that apply at once (issue group 3): findings and decisions

Started 2026-12-13 from `main` at `062cdd30`. Issues: #149, #113, and the owner's requirement that every saved setting applies immediately without a server restart, except a vision call already in flight. Source: two read-only audits against current code. Plan: `docs/superpowers/plans/2026-12-13-group3-settings-live.md`.

## Owner rulings (2026-12-13, all recommendations accepted)

1. **Vision values per screenshot.** The vision URL, model, key and time limit are resolved once per screenshot read (one settings read), so a save applies to the next screenshot on the web and on Telegram. A read in flight keeps the values it started with. Every "restart the server" sentence about these values is removed (Telegram and web catalogs, docs, README).
2. **The Telegram language applies at once.** The server keeps the settings in memory (`LiveSettings`) and refreshes them right after every save and at the start of each scheduled job. The language is read at each message, so one message is in one language; a switch while a job sends changes its later messages. Messages already sent and their buttons keep working.
3. **Clearing removes the override.** Clearing the vision URL, model or language on the Settings page deletes its stored row, so the environment value applies again. The API key: an empty field keeps the stored key; a "Remove saved key" button sends `null`, which deletes it.
4. **The page shows what is in effect.** `GET /api/settings` answers each stored override and, per vision field and the language, the value in effect and its source (`settings`, `env`, `none`); the key never, only its source. The Settings page shows that under each field.
5. **Normalised, atomic saves.** URL, model and key are trimmed, a trailing `/` is stripped from the URL (also when reading, for rows stored before), and a save writes all its fields in one transaction.
6. **Start-up.** With `TELEGRAM_BOT_TOKEN` set, the server no longer requires `VISION_BASE_URL` and `VISION_MODEL`; it logs one warning when neither a stored nor an environment value exists, and a screenshot gets the `vision-not-configured` answer (web 503, Telegram line) until they are set.
7. **An invalid `DIGEST_LANG` still stops the server at start.**
8. **A "Test connection" button is deferred** to the followups.

## Controller rulings [REVIEW]

- **R1** One resolution rule for every overridable field: a stored value that is not empty after trim wins, else the environment value, else none. `digestLang`: a stored `en` or `ko` wins, else `DIGEST_LANG`, else `en`.
- **R2** The vision read path calls `LiveSettings.refresh()`-equivalent itself (one `getAll()` per read), so a hand edit of the `settings` table is seen by the next screenshot; the language cache is refreshed on save and at each job start only.
- **R3** `LangSource = Lang | (() => Lang)` with `langOf()` in `packages/telegram/src/i18n.ts`; deps objects keep accepting a constant (test fakes unchanged); `main.ts` passes the live getter everywhere; no factory reads the language at construction.

## Register

| ID | Finding | Task |
| --- | --- | --- |
| 149-1 / 113-c | Cleared URL/model shows empty while another value is used | S1 |
| 149-2 / 113-d | No way to remove an override or the saved key | S1, W1 |
| 149-3 / 113-b | URL/model need a restart; 503 check and "In use" line use start values | V1 |
| 113-a | Page does not show the value in effect or its source | S1, W1 |
| 113-e | No trim; trailing `/` breaks reads | S1 |
| 113-f | Test button | deferred |
| parseEnv | Token requires env vision URL/model | S1 |
| 148-a | Two settings reads per screenshot | V1 |
| N1, N2, N6 | Restart wording; unused Telegram key; "not set" wording | V1, W1 |
| N3 | PUT not in one transaction | S1 |
| N4 / lang | Language frozen at start; `??` vs `\|\|` mismatch | S1, L1 |
| N5 | Boot-order test pins start-time resolution | V1, L1 |

## Amendments during review

- **S1**: R1 first stayed in `LiveSettings` while `main.ts` kept the raw `||` start values; the review made the start values come from the rule, and V1 and L1 then removed them (nothing is copied at start). A refresh is ordered by a sequence number (an older read never replaces a newer one). `GET /api/settings` answers 500 when the database read fails instead of the last cache. `HttpDeps.live` is required.
- **W1**: "Remove saved key" asks first (arm, then confirm) and is disabled while the form has unsaved changes; it shows its own notice ("Saved key removed.").
- **V1**: the web upload's 503 `vision-not-configured` now follows the 413, 400, 415 and no-run 404 answers, because it needs the routing's one settings read.
- **L1**: one language read per message (a notice and its buttons share one read); every scheduled job refreshes the settings at its start.
