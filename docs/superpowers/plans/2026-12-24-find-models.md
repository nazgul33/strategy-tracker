# Find models Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Find models" button on Settings > Screenshot AI that lists the vision server's models and fills in the one picked.

**Architecture:** `packages/ingest` gets `listModels` beside `probeVision`, on one shared request path. The settings router gets a read-only route that resolves the typed values as the vision test does. The web gets one component for the model field.

**Tech Stack:** Bun, TypeScript, Hono, React, Tailwind.

**Spec:** `docs/superpowers/specs/2026-12-24-find-models-design.md`

## Global Constraints

- No database change; the route writes nothing and its answer never holds the key.
- `packages/*` never import `apps/*`; `fetch` is injectable.
- No source or test file over about 300 lines; sparse comments.
- Copy only in `apps/web/src/i18n/en.json` and `ko.json` (same folder): same keys, `localeCompare` order, same placeholders, no Chinese or Cyrillic characters.
- `probeVision`, `postChat` and the extractor behave as before: their tests pass unchanged.

## Review Focus

1. A base URL without its `/v1`: 404, worded as "no list at this address", not a bare refusal. (Task 1, Task 2)
2. A server that lists hundreds of models: the page does not grow without end. (Task 2)
3. Rows with no usable `id`, or the same id twice. (Task 1)
4. The key changes while the request runs: the old answer is dropped. (Task 2)
5. A pick while a save runs is kept as an unsaved change, as any typed value is. (Task 2)

---

### Task 1: List the models on the server

**Files:**
- Create: `packages/ingest/src/models.ts`, `packages/ingest/test/models.test.ts`, `apps/server/test/http-settings-vision-models.test.ts`
- Modify: `packages/ingest/src/chat-call.ts`, `packages/ingest/src/probe.ts`, `packages/ingest/package.json` (export `./models`), `apps/server/src/http/routes/settings.ts`

**Interfaces:**
- Produces:

```ts
// @st/ingest/models
export type ModelsResult =
  | { ok: true; models: string[] }
  | { ok: false; reason: 'http' | 'incompatible' | 'timeout' | 'no-list'; detail: string };
export async function listModels(cfg: { baseUrl: string; apiKey: string }, fetchImpl: typeof fetch, signal: AbortSignal): Promise<ModelsResult>;
```

`POST /api/settings/vision-models`, body `{ visionBaseUrl?, visionApiKey? }`, always 200 with `ModelsResult` or `{ ok: false, reason: 'not-configured' }` when no URL is left.

- [ ] **Step 1: Write the failing `listModels` tests** (shape of `packages/ingest/test/probe.test.ts`)

- One `GET http://x/v1/models`, no body, `Authorization: Bearer k`; no header with an empty key.
- `{ data: [{ id: 'b' }, { id: ' a ' }, { id: 'b' }, { id: '' }, { id: 5 }, null] }` answers `{ ok: true, models: ['a', 'b'] }`; `{ data: [] }` answers `{ ok: true, models: [] }`.
- 404 `{ error: { message: 'nope' } }` and 405: `{ ok: false, reason: 'no-list', detail: 'http 404: nope' }` (405 alike).
- 401 naming the key: `http`, the key masked. An unreachable host: `http`.
- 200 with no `data` array: `no-list`, detail `no model list`. 200 `{ error: 'x' }`: `http`, `http 200: x`.
- 200 not JSON: `incompatible`, `response body not json`. Over 1 MB: `incompatible`, `response body too large`.
- A hanging fetch and one that throws on abort: `timeout`, `vision timed out`.

- [ ] **Step 2: Write the failing route tests** (shape of `apps/server/test/http-settings-vision-test.test.ts`)

- 401 without a session. No URL anywhere: `not-configured`, no call. A model is not needed.
- The URL and key in effect; typed ones after a save's trimming; an explicit `''` URL falls to the environment, else `not-configured`; an empty key keeps the one in effect.
- A typed, stored and environment key never appear in the answer's text.
- A hanging fetch is a `timeout` within the limit in effect. No write to `settingsRepo`, no `settingsSaved`. A failed settings read is 500 `internal`.

- [ ] **Step 3: Run and see them fail**

Run: `bun test packages/ingest/test/models.test.ts apps/server/test/http-settings-vision-models.test.ts`
Expected: FAIL.

- [ ] **Step 4: Implement**

- In `chat-call.ts` take the request, body caps and failure words out of `postChat` into one function for both calls. It also reports the HTTP status of a refusal, which `listModels` needs for 404 and 405; `postChat`'s own answer keeps its exact shape.
- Share the abort race of `probeVision` instead of copying it.
- In the router, one helper resolves the typed URL and key for both routes, and one runs a call under the time limit.

- [ ] **Step 5: Run everything and commit**

Run: `bun test && bun run typecheck`
Expected: PASS, the probe, extractor and vision test suites unchanged.
`git commit -m "feat: the vision server's models are listed on request"`

---

### Task 2: The model field and the docs

**Files:**
- Create: `apps/web/src/components/settings/ModelField.tsx`, `apps/web/src/pages/SettingsModels.test.tsx`
- Modify: `apps/web/src/components/settings/VisionSection.tsx`, `apps/web/src/api.ts`, `apps/web/src/api.types.ts`, both catalogs, `docs/agentic_dev/shared/settings.md`, `docs/agentic_dev/shared/capture-routing.md`, `docs/agentic_dev/shared/design-record.md`, `README.md` where it describes the vision model setting

**Interfaces:**
- Consumes: Task 1's route.
- Produces: `api.listVisionModels(values: Pick<VisionTestInput, 'visionBaseUrl' | 'visionApiKey'>): Promise<VisionModelsDto>`; `ModelField(props: { form: SettingsForm; input: Pick<VisionTestInput, 'visionBaseUrl' | 'visionApiKey'> })`.

New copy (en / ko):

| Key | en | ko |
| --- | --- | --- |
| `settings.models.find` | Find models | 모델 찾기 |
| `settings.models.list` | Models on this server | 이 서버의 모델 |
| `settings.models.empty` | The server lists no models. Type the model name. | 서버의 모델 목록이 비어 있습니다. 모델 이름을 직접 입력하세요. |
| `settings.models.noList` | No model list was found at this address. Check the base URL, or type the model name. | 이 주소에서 모델 목록을 찾지 못했습니다. 기본 URL을 확인하거나 모델 이름을 직접 입력하세요. |
| `settings.models.noUrl` | Enter a base URL first. | 기본 URL을 먼저 입력하세요. |

The other failures use the words of Test connection (`upload.badExtractHttp`, `upload.badExtractIncompatible`, `settingsTestTimeout`); `http`, `incompatible` and `no-list` are followed by `upload.visionOriginalError`.

- [ ] **Step 1: Write the failing tests** (`SettingsModels.test.tsx`, setup of `SettingsVisionTest.test.tsx`; test ids `findModels`, `modelList`, `modelsResult`)

- No request and no list until the button is pressed.
- The body holds only a typed URL and key that differ from the saved ones, never the model.
- A click on a name sets `visionModel`, closes the list, shows "Unsaved changes", sends no PUT; Save then sends `{ visionModel: <name> }`.
- The name now in the field carries `aria-current="true"`.
- Each failure's exact text, and the empty list's; the field keeps its value.
- Changing the URL or key clears the list; changing the model does not. An answer to values since edited is dropped.
- The button is off and shows the busy dots while the request runs, and is off while a save runs.
- The input's accessible label is exactly "Vision model".

- [ ] **Step 2: Run and see them fail**

Run: `bun test apps/web/src/pages/SettingsModels.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

`ModelField` renders its own `<label htmlFor>` with `Field`'s look, so that the button and the list are not inside the label. Input and button share a row; under it the "In use" line, then the list: a `<ul>` in a bordered box with `max-h-60 overflow-y-auto`, one `type="button"` per name, long names breaking. Drop stale answers as `VisionTest` does. After a pick, focus returns to the input. Errors use `ErrorNote`.

- [ ] **Step 4: Update the docs**

`settings.md`: the route, the field and its texts; it must stay under 25600 bytes, so tighten the vision-test text where the two routes share a rule. `capture-routing.md`: `listModels` beside the probe and the shared request path. `design-record.md`: one line. Update every `Code:` and `Tests:` line that changed.

- [ ] **Step 5: Run everything and commit**

Run: `bun test && bun run typecheck && bun run --cwd apps/web build`
Expected: PASS.
`git commit -m "feat: Find models on Settings picks the vision model from the server's list"`
