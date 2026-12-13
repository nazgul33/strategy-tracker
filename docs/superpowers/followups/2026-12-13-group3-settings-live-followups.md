# Group 3 (settings that apply at once): followups

Decisions and rulings: `docs/superpowers/decisions/2026-12-13-group3-settings-live.md`. Plan: `docs/superpowers/plans/2026-12-13-group3-settings-live.md`. Issues: #149, #113, and the owner's requirement that a saved setting applies at once.

## What was built

- **S1** (#149 1 and 2, #113 a, c, d, e; the `parseEnv` and transaction findings): `LiveSettings` (`apps/server/src/wire/live-settings.ts`) resolves every overridable field by one rule (stored and not blank after trim, else the environment, else none; the URL loses a trailing `/`); `PUT /api/settings` deletes the row when a URL, model or language is cleared, keeps the key on an empty field, deletes it on `null`, and writes in one transaction; `GET /api/settings` answers `inEffect` (value and source per field); `parseEnv` no longer needs `VISION_BASE_URL` and `VISION_MODEL` with the bot token.
- **W1** (#149 2, #113 a, d): the Settings page shows an "In use" line per field, the environment value as the placeholder, a "no saved value" language option, "Remove saved key" (asks first, disabled while the form has unsaved changes) and the "applies to the next screenshot and message" hint.
- **V1** (#149 3, #113 b, the 148-a double read): the vision URL, model, key and time limit are read once per screenshot (`getVision`), so a save applies to the next screenshot on both channels; missing URL or model gives the `vision-not-configured` answer (web 503, Telegram line), nothing stored; the restart sentences are gone from the catalogs and the README.
- **L1** (the owner's requirement, `??` vs `||` language mismatch): the Telegram language is a `LangSource` read per message (one message, one language); every scheduled job refreshes the settings at its start.

## Deploy notes

- No migration.
- A row stored before with a trailing `/` or surrounding whitespace now reads normalised (URL without `/`, values trimmed); a blank row counts as no value. Nothing is rewritten.
- `VISION_BASE_URL` and `VISION_MODEL` are no longer required with `TELEGRAM_BOT_TOKEN`; with neither a stored nor an environment value the server logs one warning at start and a screenshot is refused until they are set.
- Reload the web bundle: the Settings page needs `inEffect` from the new GET answer.
- The GET answer gained `inEffect`; `visionBaseUrl`, `visionModel` and `digestLang` in it are now the stored overrides (`''` when none).
- An invalid `DIGEST_LANG` still stops the server at start.

## Deferred

- ~~**A "Test connection" button** (#113-f)~~ done (T1, #113): `POST /api/settings/vision-test` and the button under the key field ([the rules](../../agentic_dev/shared/settings.md#post-apisettingsvision-test)).
- **The morning wait's cap** (`apps/server/src/pipeline/vr-day-wait.ts`) reads the current time limit, while a read in flight keeps the limit it started with; lowering the limit while a read runs can make the wait stop short of it. Rare; the wait only waits (V1 review, Minor 4). **Done** (group 3 followups commit: the wait's cap is at least the longest limit among the reads in flight, `captureInflight.maxLimitMs()`).
- **A hand edit of the `settings` table** reaches the language at the next save, job start or Settings page load; the vision values see it at the next screenshot. Kept as a known limit, written in `docs/agentic_dev/shared/settings.md` (Known limits); no code.
- **Several reads queued in one chat** each count once with one limit, so the morning wait's cap does not add up the limits of reads that run one after another (T2 review, noted).
- **Shutdown** waits with the current limit, capped at 8 s (T2 review, noted).
- **A stale refresh** is guarded by a sequence number; an older read never replaces a newer one.
- `apps/server/src/wire/capture-queue.ts` is 302 lines, at the size limit. **Done** (group 3 followups commit: the boot and morning steps moved to `apps/server/src/wire/capture-queue-morning.ts`, 276 lines left).

## Korean texts for the owner's review

| Table key | en | ko |
| --- | --- | --- |
| web `captureErr.vision-not-configured` | Vision is not set up: set the vision base URL and model in Settings, then upload the screenshot again. | 비전이 설정되지 않았습니다. 설정에서 비전 기본 URL과 모델을 입력한 뒤 스크린샷을 다시 업로드하세요. |
| web `settingsApplies` | Applies to the next screenshot and the next Telegram message. | 다음 스크린샷과 다음 Telegram 메시지부터 적용됩니다. |
| web `settingsInUse` | In use: {value} ({source}) | 사용 중: {value} ({source}) |
| web `settingsInUseKey` | In use: {source} | 사용 중: {source} |
| web `settingsInUseNone` | In use: not set | 사용 중: 설정 안 됨 |
| web `settingsKeyRemoved` | Saved key removed. | 저장된 키를 삭제했습니다. |
| web `settingsNoOverride` | No saved value (use the default) | 저장된 값 없음 (기본값 사용) |
| web `settingsRemoveKey` | Remove saved key | 저장된 키 삭제 |
| web `settingsRemoveKeyAsk` | Remove the saved key? | 저장된 키를 삭제할까요? |
| web `settingsRemoveKeyConfirm` | Remove | 삭제 |
| web `settingsTestConnection` | Test connection | 연결 테스트 |
| web `settingsTestOk` | Connected: {model} answered in {ms} ms. | 연결됨: {model}이(가) {ms} ms 만에 응답했습니다. |
| web `settingsTestNotConfigured` | Vision is not set up: enter a base URL and a model first. | 비전이 설정되지 않았습니다. 기본 URL과 모델을 먼저 입력하세요. |
| web `settingsTestTimeout` | The vision service did not answer within the time limit. | 비전 서비스가 제한 시간 안에 응답하지 않았습니다. |
| web `upload.visionIncompatibleAdvice` | Make sure the configured vision API is OpenAI-compatible. | 설정된 비전 API가 OpenAI 호환인지 확인하세요. |
| web `upload.visionSetupAdvice` | This is a vision setup problem, not the screenshot. | 스크린샷 문제가 아니라 비전 설정 문제입니다. |
| Telegram `capture-vision-setup-advice` | This is a vision setup problem, not the screenshot. | 스크린샷 문제가 아니라 비전 설정 문제입니다. |
| Telegram `capture-vision-incompatible-advice` | Make sure the configured vision API is OpenAI-compatible. | 설정된 비전 API가 OpenAI 호환인지 확인하세요. |
| Telegram `vision-not-configured` (reworded in the group 3 followups commit) | Vision is not set up — this screenshot was not kept and nothing was read. Set the vision URL and model on the Settings page, then send the screenshot again. | 비전이 설정되지 않아 이 스크린샷은 보관하지 않았고 아무것도 읽지 않았습니다. 설정 페이지에서 비전 URL과 모델을 입력한 뒤 스크린샷을 다시 보내 주세요. |

## From the whole-branch review

- `HttpDeps.defaultSettings.digestLang` and `HttpDeps.live` are two sources for one value: production wires both to `live.lang` (pinned in `apps/server/test/main-boot-order.test.ts`), but `apps/server/test/http-fakes.ts`, `scripts/e2e-harness.ts` and `scripts/demo-seed.ts` pass a constant `'en'`. Suggested: derive the HTTP routes' language from `deps.live.lang` and drop `defaultSettings.digestLang`. **Done** (group 3 followups commit: every HTTP route reads `deps.live.lang`; `defaultSettings` holds only `defaultCostPpm`).
- With no vision URL or model, an un-pinned Telegram photo is first asked the strategy question and only then answered `vision-not-configured` (the photo is not kept). Suggested: check `getVision()` before asking, or say in the line that the screenshot was not kept. **Done** (group 3 followups commit: both; a photo, pinned or not, is checked before it is parked).
