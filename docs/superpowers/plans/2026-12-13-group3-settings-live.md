# Settings that apply at once (group 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every saved setting applies without a restart (a vision read in flight excepted); clearing a value removes its override; the Settings page shows what is in effect (#149, #113).

**Architecture:** Four tasks in two waves, one worktree each, branching from `fix/group3`. No migration (the `settings` table is key/value; rows are deleted on clear).

**Tech Stack:** Bun, TypeScript, Hono, Drizzle over MariaDB, grammY, React.

**Spec:** `docs/superpowers/decisions/2026-12-13-group3-settings-live.md` (rulings 1–8, R1–R3).

## Global Constraints

- English only in code, comments and docs. Korean goes only in the ko catalogs, and every new user-facing string needs both en and ko. No Hanzi or Cyrillic.
- No source file over about 300 lines. A behavior change updates its `docs/agentic_dev/...` topic file in the same commit, and a `Code:` symbol moves with its code. `bun test` (including `scripts/agentic-docs.test.ts`) must pass on every commit.
- `fetch` is always injectable in tests. Commit style: `feat|fix|docs|test|refactor: ...`.

## Interfaces (binding for every task)

`apps/server/src/wire/live-settings.ts` (S1 builds it):

```ts
export type SettingSource = 'settings' | 'env' | 'none'
export interface VisionNow { baseUrl: string | null; baseUrlSource: SettingSource; model: string | null; modelSource: SettingSource; apiKey: string | null; apiKeySource: SettingSource; timeoutMs: number }
export interface LiveSettings {
  lang(): Lang                      // sync, from the cache
  vision(): Promise<VisionNow>      // reads the settings table once (R2), refreshes the cache, resolves by R1
  refresh(): Promise<void>          // re-reads the table into the cache; never throws (logs)
  snapshot(): SettingsView          // what GET answers (stored overrides + in effect + sources)
}
export function makeLiveSettings(deps: { settingsRepo: SettingsRepo; env: { visionBaseUrl?: string; visionModel?: string; visionApiKey?: string; digestLang: Lang } }): LiveSettings
```

`GET /api/settings` (S1 builds, W1 consumes):

```ts
{ visionBaseUrl: string; visionModel: string; digestLang: '' | 'en' | 'ko'   // the stored overrides ('' when none)
  visionApiKeySet: boolean; visionTimeoutSec: number; barTickers: string[]   // as today
  inEffect: { visionBaseUrl: { value: string | null; source: SettingSource }; visionModel: { value: string | null; source: SettingSource }
              visionApiKey: { source: SettingSource }; digestLang: { value: 'en' | 'ko'; source: 'settings' | 'env' } } }
```

(Keep every field the page reads today; name the existing ones exactly as they are in the code — the above is the shape, not new names for old fields.)

`PUT /api/settings`: an empty or null `visionBaseUrl`, `visionModel` or `digestLang` deletes its row; `visionApiKey: ''` keeps the key, `null` deletes it; values trimmed, the URL's trailing `/` stripped; all writes in one transaction (`settingsRepo.setMany`, `settingsRepo.remove`); then `HttpDeps.settingsSaved?.()` (= `live.refresh`).

`LangSource` (L1 builds in `packages/telegram/src/i18n.ts`): `export type LangSource = Lang | (() => Lang)`, `export const langOf = (s: LangSource): Lang => typeof s === 'function' ? s() : s`.

## Review Focus

1. A save of the model, then the next Telegram and web screenshot uses it, with no restart; a read in flight keeps the old one (V1 test).
2. A save of the language, then the next `/status`, strategy question, IB button reply and morning job message are in it, with no rebuild (L1 tests).
3. Clearing a field deletes the row and the environment value applies; GET shows value and source (S1 tests).

## Waves

| Wave | Tasks (parallel) |
| --- | --- |
| 1 | S1 live settings, repo and route · W1 Settings page |
| 2 | V1 vision per read (after S1) · L1 live language (after S1) |
| 3 | Z1 docs and followups, then the whole-branch review |

---

### Task S1: Live settings, repo and route (rulings 3–7; R1, R2)

**Files:** new `apps/server/src/wire/live-settings.ts` (+ test), `apps/server/src/db/repos.ts` (`settingsRepo.remove`, `setMany` in one transaction) and the fake, `apps/server/src/http/routes/settings.ts` (GET shape, PUT rules, `settingsSaved`), `apps/server/src/http/app.ts` (`HttpDeps.settingsSaved?`, the GET's source of truth), `apps/server/src/wire/deps.ts` (`parseEnv`: the token no longer requires vision env; keep the `DIGEST_LANG` refusal; reuse or move `visionSource`/`resolveVisionApiKey` into live-settings), `apps/server/src/main.ts` (build `live` after the DB opens, `await live.refresh()`, log the warning when the bot is on and no URL/model exists anywhere, pass `settingsSaved: live.refresh`; do NOT yet rewire capture or language consumers — V1 and L1 do). Docs: `docs/agentic_dev/shared/settings.md` (fields, PUT/GET, the resolution rule), `docs/agentic_dev/shared/capture-and-bot.md` (the `parseEnv` requirement).

**Tests:** the resolution rule per field (stored, `''`, whitespace, env, none; language `en`/`ko`/other); PUT deletes on clear, `null` key deletes, `''` key keeps, trimming and slash; one transaction (a failing write stores nothing); GET shape for `settings`/`env`/`none`; `settingsSaved` called after a PUT; `parseEnv` accepts a token without vision env.

Commit: `feat: live settings: one resolution rule, delete on clear, in-effect values (#149, #113)`.

### Task W1: The Settings page (rulings 3, 4)

**Files:** `apps/web/src/pages/Settings.tsx`, `apps/web/src/api.ts`, `apps/web/src/api.types.ts` (the GET shape above), en/ko, tests (`Settings.test.tsx`, `SettingsDecisions.test.tsx`), `docs/agentic_dev/shared/settings.md` (the page section only; S1 owns the route sections — add, do not rewrite theirs).

**Design:** under the URL, model, key and language fields, "In use: {value} ({source})" (key: source only); the fields edit the stored override, the environment value shown as the placeholder; clearing a field sends `''` (deletes); a "Remove saved key" button sends `visionApiKey: null` (shown only when the source is `settings`); the hint "Applies to the next screenshot and the next Telegram message."; no "restart" text on the page. A general "not set" wording (not the key's "API Key 없음").

**Tests:** the in-use lines per source; clearing sends `''`; Remove saved key sends `null`; the hint; the language field.

Commit: `feat: the Settings page shows what is in effect and can remove overrides (#113)`.

### Task V1: Vision per read (ruling 1; R2; after S1)

**Files:** `apps/server/src/wire/capture-route.ts` (`CaptureRouteDeps`: replace `vision`, `getVisionApiKey`, `getVisionTimeoutMs` with `getVision(): Promise<VisionNow>`, called once per read before `extractWithin`; a `vision-not-configured` event before any call when URL or model is missing), `apps/server/src/wire/capture.ts` (the Telegram `vision-not-configured` reply, reusing the key in `packages/telegram/src/i18n-mr.ts` reworded), `apps/server/src/http/routes/captures.ts` (the 503 from the event, not `defaultSettings`), `apps/server/src/main.ts` (`getVision: live.vision`), the "In use" line (`badExtractMessage`, `upload.visionInUse`) from the read's own `VisionNow`, the catalogs' restart sentences (`capture-vision-setup-advice`, `capture-vision-incompatible-advice`, `upload.visionSetupAdvice`, `upload.visionIncompatibleAdvice`, `captureErr.vision-not-configured`) in en/ko and their tests, a `staticVision()` helper in `apps/server/test/wire-capture-fakes.ts` for the ~18 fixtures, `main-boot-order.test.ts` pins changed, scripts (`scripts/e2e-harness.ts`, `scripts/e2e-mr-opening.ts`, `scripts/demo-seed.ts`, `scripts/measure-ib-routes.ts`). Docs: `capture-routing.md`, `capture-upload.md`, `settings.md` ("when a saved value takes effect"), `README.md` restart lines.

**Tests:** a save then the next read uses the new URL/model (web and Telegram), "In use" source; a read in flight keeps its values (delayed fake fetch); one settings read per screenshot; 503 when nothing configured and gone right after a save; the Telegram line.

Commit: `fix: the vision URL and model apply to the next screenshot without a restart (#113, #149)`.

### Task L1: Live language (ruling 2; R3; after S1)

**Files:** `packages/telegram/src/i18n.ts` (`LangSource`, `langOf`), `packages/telegram/src/bot.ts`, `apps/server/src/main.ts` (pass `live.lang` everywhere; no `const digestLang` value passed down; each cron job's start calls `live.refresh()` — find the job wrapper in `apps/server/src/pipeline/wire.ts`), `DayDeps.digestLang` and `HttpDeps.defaultSettings.digestLang` become `LangSource`, the 11 factories that read at construction (`wire/capture.ts`, `capture-queue.ts`, `capture-queue-read.ts`, `capture-expiry.ts`, `capture-queue-parts.ts` question buttons, `capture-confirm.ts`, `capture-status.ts`, `ib-actions.ts`, `split-hold-actions.ts`, `split-calendar-actions.ts`, plus the split notice / IB split merge / after-split deps) read per handler call; functions building one message from several reads take one local `langOf` first. About 75 read sites change mechanically (the compiler lists them). Docs: `settings.md` (language moves to "read on every use"), `web-shell.md` (the Telegram catalog paragraph).

**Tests:** each switches a getter from `en` to `ko` between two actions without rebuilding: `/status`, the strategy question and its buttons, the expiry and confirm replies, `/help` (`createBot`), `makeIbActions`, `makeSplitHoldActions`, `makeSplitCalendarActions`, `makeSplitNotice`, `makeIbSplitMerge`, one `DayDeps` job (`runReminder`), one HTTP route (the close notice), a job start refreshes; a source pin: `main.ts` has no `lang: digestLang` and no `const digestLang`.

Commit: `feat: the Telegram language applies at once without a restart`.

### Task Z1: Docs and followups

`docs/superpowers/followups/2026-12-13-group3-settings-live-followups.md` (built, deploy notes, deferred: the Test button, Korean texts), design-record line in `docs/agentic_dev/shared/design-record.md`, amendments in the decisions file.

Commit: `docs: group 3 design record and followups`.
