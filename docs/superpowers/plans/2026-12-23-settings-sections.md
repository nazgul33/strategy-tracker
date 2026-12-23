# Settings sections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the flat Settings page into four sections with their own addresses, a Save per topic, and a banner for waiting split decisions.

**Architecture:** `SettingsPage` stays mounted while the section in the address changes. It owns the settings form (`useSettingsForm`: the saved values plus a sparse draft of typed ones), the split board and the refresh counter, and renders one section component beside a menu. The server is not touched.

**Tech Stack:** React, TypeScript, Tailwind, `bun test` with happy-dom.

**Spec:** `docs/superpowers/specs/2026-12-23-settings-sections-design.md`

## Global Constraints

- Web only: no server, database or Telegram change. Saves go through the existing `api.saveSettings` (`PUT /api/settings`).
- No source or test file over about 300 lines.
- All copy in `apps/web/src/i18n/en.json` and `apps/web/src/i18n/ko.json`: the same keys, `localeCompare` order, the same placeholders, no Chinese or Cyrillic characters.
- Keep the existing `data-testid` values of moved controls.
- Run commands from the repo root of the worktree. A commit that changes behavior updates its agent docs before the branch is merged (Task 4).

## Review Focus

1. A save fails or is slow while another section has typed values: those values stay. (Task 1)
2. A value typed in a field while its own save is running is kept as unsaved, not overwritten. (Task 1)
3. Back and Forward between sections keep typed values, an API key included. (Task 2)
4. Pressing Enter in a field with nothing changed sends nothing and does not say "Settings saved." (Task 2)
5. A refusal the owner chose to keep does not leave the banner up for good. (Task 3)

## File Structure

| File | Responsibility |
| --- | --- |
| `apps/web/src/settingsdraft.ts` (new) | Pure: the form's fields, groups, and what a group's save sends |
| `apps/web/src/components/settings/useSettingsForm.ts` (new) | Reads the settings, holds the draft, saves and discards a group, removes the key |
| `apps/web/src/components/settings/SettingsMenu.tsx` (new) | The four links, the unsaved dot, the count |
| `apps/web/src/components/settings/SettingsSaveBar.tsx` (new) | Notice, error, "Unsaved changes", Discard, Save |
| `apps/web/src/components/settings/InUseLine.tsx` (new) | The "In use" line, moved from the page |
| `apps/web/src/components/settings/VisionSection.tsx`, `TelegramSection.tsx`, `MarketSection.tsx` (new, same folder) | One section each |
| `apps/web/src/components/settings/WaitingBanner.tsx` (new) | The banner that links to Market data |
| `apps/web/src/pages/Settings.tsx` | The frame: form, board, refresh counter, menu, current section |
| `apps/web/src/routes.ts`, `apps/web/src/App.tsx` | The addresses |

---

### Task 1: The per-group settings form

**Files:**
- Create: `apps/web/src/settingsdraft.ts`, `apps/web/src/components/settings/useSettingsForm.ts`
- Test: `apps/web/src/settingsdraft.test.ts`, `apps/web/src/components/settings/useSettingsForm.test.tsx`

**Interfaces:**
- Consumes: `api.getSettings`, `api.saveSettings`, `useAsync`, `errorText`.
- Produces:

```ts
// settingsdraft.ts
export type SettingsGroup = 'vision' | 'telegram' | 'tickers';
/** Every field as its input's text; visionApiKey is '' until typed. */
export interface SettingsFields {
  visionBaseUrl: string; visionModel: string; visionApiKey: string; visionTimeoutSec: string;
  digestLang: string; barTickers: string;
}
export type SettingsDraft = Partial<SettingsFields>;
export type SettingsChanges = Parameters<typeof api.saveSettings>[0]; // type-only import of `api`
export const GROUP_FIELDS: Record<SettingsGroup, readonly (keyof SettingsFields)[]>;
export function savedFields(d: SettingsDto): SettingsFields;
export function groupChanges(group: SettingsGroup, d: SettingsDto, draft: SettingsDraft): SettingsChanges;
/** The draft without the group's fields that still hold the value in `sent`. */
export function dropSent(group: SettingsGroup, draft: SettingsDraft, sent: SettingsDraft): SettingsDraft;

// useSettingsForm.ts
export interface GroupStatus { notice: string | null; error: string | null }
export interface SettingsForm {
  data: SettingsDto | undefined; loading: boolean; error: string | undefined;
  values: SettingsFields;                       // draft over saved
  set(field: keyof SettingsFields, value: string): void;
  changes(group: SettingsGroup): SettingsChanges;
  dirty(group: SettingsGroup): boolean;
  status(group: SettingsGroup): GroupStatus;
  busy: SettingsGroup | null;                   // one request at a time for all groups
  save(group: SettingsGroup): Promise<void>;
  discard(group: SettingsGroup): void;
  removeKey(): Promise<void>;                   // busy 'vision'
  clearNotices(): void;                         // success notices only
}
export function useSettingsForm(onSaved: () => void): SettingsForm;
```

Groups: `vision` = the four `vision*` fields, `telegram` = `digestLang`, `tickers` = `barTickers`.

- [ ] **Step 1: Write the failing pure tests**

With `d` = a saved `SettingsDto` (`visionModel: 'm'`, `visionTimeoutSec: 60`, `digestLang: 'en'`, `barTickers: ['TQQQ', 'SOXL']`):

```ts
expect(savedFields(d)).toMatchObject({ visionModel: 'm', visionTimeoutSec: '60', visionApiKey: '', barTickers: 'TQQQ, SOXL' });
expect(groupChanges('vision', d, { visionTimeoutSec: '90', digestLang: 'ko' })).toEqual({ visionTimeoutSec: 90 });
expect(groupChanges('vision', d, { visionModel: 'm', visionApiKey: '' })).toEqual({});   // put back
expect(groupChanges('vision', d, { visionModel: '' })).toEqual({ visionModel: '' });     // cleared
expect(groupChanges('telegram', d, { digestLang: 'ko', visionModel: 'x' })).toEqual({ digestLang: 'ko' });
expect(groupChanges('tickers', d, { barTickers: 'spy' })).toEqual({ barTickers: 'spy' });
expect(dropSent('vision', { visionModel: 'b', visionApiKey: 'k', digestLang: 'ko' }, { visionModel: 'a', visionApiKey: 'k' }))
  .toEqual({ visionModel: 'b', digestLang: 'ko' });
```

- [ ] **Step 2: Write the failing hook tests**

A small probe component exposes the hook's return. Use `installFetchStub` and `holdNext` as `apps/web/src/pages/SettingsInEffect.test.tsx` does. Tests:
- `save('vision')` with drafts in all three groups: one PUT with the vision fields only; afterwards `values.digestLang` and `values.barTickers` are still the drafts, `dirty('vision')` is false, `status('vision').notice` is "Settings saved.", `onSaved` was called once.
- A PUT answered 500 for `vision`: every draft stays, `status('vision').error` is set, `status('telegram').error` is null.
- `visionModel` set to `'b'` while the PUT of `'a'` is held: after the release `values.visionModel` is `'b'` and `dirty('vision')` is true.
- While a save is held, `save` of another group sends nothing.
- `save` of a group with no change: no request, `notice` null.
- `discard('vision')` restores the vision fields, keeps the `digestLang` draft, clears the vision error.
- `set` clears the notice and the error of that field's group only.
- `removeKey()` sends `{ visionApiKey: null }`, keeps the `barTickers` draft, notice "Saved key removed."
- 400 `invalid barTickers` and 400 `invalid visionTimeoutSec` are worded as today (`settings.barTickersInvalid`, `settingsErr.invalid visionTimeoutSec` with the range).

- [ ] **Step 3: Run and see them fail**

Run: `bun test apps/web/src/settingsdraft.test.ts apps/web/src/components/settings`
Expected: FAIL, modules not found.

- [ ] **Step 4: Implement both files**

Move the save, the key removal and the error wording from `apps/web/src/pages/Settings.tsx`. The order of a save is kept: PUT, await `reload()`, then drop the sent draft fields, call `onSaved`, set the notice, end busy. Guard re-entry with a ref, as `useSplitDecision` does. The page is not switched over yet.

- [ ] **Step 5: Run tests and typecheck**

Run: `bun test apps/web/src/settingsdraft.test.ts apps/web/src/components/settings && bun run typecheck`
Expected: PASS, no type error.

- [ ] **Step 6: Commit**

`git commit -m "feat: a settings form that saves one group at a time"`

---

### Task 2: Addresses, menu and sections

**Files:**
- Create: `SettingsMenu.tsx`, `SettingsSaveBar.tsx`, `InUseLine.tsx`, `VisionSection.tsx`, `TelegramSection.tsx`, `MarketSection.tsx` in `apps/web/src/components/settings/`
- Modify: `apps/web/src/pages/Settings.tsx`, `apps/web/src/routes.ts`, `apps/web/src/App.tsx`, `apps/web/src/uploadlines.ts`, both catalogs
- Test: create `apps/web/src/pages/SettingsSections.test.tsx`; modify the four `apps/web/src/pages/Settings*.test.tsx`, `apps/web/src/routes.test.ts`, `apps/web/src/AppMenu.test.tsx`, `apps/web/src/uploadlines.events.test.ts`, `apps/web/src/uploadlines.errors.test.ts`, `apps/web/src/components/forms/UploadDialogUpload.test.tsx`

**Interfaces:**
- Consumes: Task 1's `useSettingsForm`, `SettingsForm`, `SettingsGroup`.
- Produces:

```ts
// routes.ts
export type SettingsSection = 'vision' | 'telegram' | 'market' | 'accounts';
//   | { page: 'settings'; section: SettingsSection }
// pages/Settings.tsx
export function SettingsPage(props: { section: SettingsSection }): JSX.Element;
// SettingsMenu.tsx
export function SettingsMenu(props: { current: SettingsSection; unsaved: readonly SettingsSection[]; waiting: number }): JSX.Element;
// SettingsSaveBar.tsx
export function SettingsSaveBar(props: { form: SettingsForm; group: SettingsGroup }): JSX.Element;
```

New copy (en / ko):

| Key | en | ko |
| --- | --- | --- |
| `settings.menu.label` | Settings sections | 설정 항목 |
| `settings.menu.vision` | Screenshot AI | 스크린샷 AI |
| `settings.menu.telegram` | Telegram | Telegram |
| `settings.menu.market` | Market data | 시장 데이터 |
| `settings.menu.accounts` | Accounts | 계좌 |
| `settings.unsaved` | Unsaved changes | 저장하지 않은 변경 사항 |
| `settings.discard` | Discard | 되돌리기 |
| `settings.applies.telegram` | Applies to the next Telegram message. | 다음 Telegram 메시지부터 적용됩니다. |

`settingsDigestLang` becomes "Message language" / "메시지 언어". Remove `settingsApplies`: the time limit's hint already says when vision values apply.

- [ ] **Step 1: Write the failing route tests**

```ts
expect(parseHash('#/settings')).toStrictEqual({ page: 'settings', section: 'vision' });
for (const section of ['vision', 'telegram', 'market', 'accounts'] as const)
  expect(parseHash(`#/settings/${section}`)).toStrictEqual({ page: 'settings', section });
for (const h of ['#/settings/x', '#/settings/vision/x']) expect(parseHash(h).page).toBe('notFound');
```

- [ ] **Step 2: Write the failing section tests** (`SettingsSections.test.tsx`)

Render the whole `App` with a token, as `AppMenu.test.tsx` does, and move by setting the hash. Tests:
- Each address shows only its own controls: `visionBaseUrl`, `testVision` and `visionTimeoutSec` on vision; `digestLang` on telegram; `split-calendar`, `barTickers` and the candle table on market; `accounts-section` on accounts.
- `#/settings` marks Screenshot AI with `aria-current="page"`, keeps its address, and the menu's hrefs are `#/settings/vision`, `#/settings/telegram`, `#/settings/market`, `#/settings/accounts`.
- A model and an API key typed on vision are still there after going to telegram and back; meanwhile `settings-unsaved-vision` is shown in the menu, with "Unsaved changes" as its text for screen readers.
- Saving on telegram while vision has a typed model sends `{ digestLang: 'ko' }` only, and the typed model is still there on return.
- Discard restores the saved values, hides "Unsaved changes" and sends nothing.
- With nothing changed Save is disabled, and a dispatched form submit sends nothing and shows no "Settings saved."
- "Settings saved." is gone after leaving the section and returning.
- The market section's order in the document is: decisions, split calendar, `barTickers`, candle table.

- [ ] **Step 3: Run and see them fail**

Run: `bun test apps/web/src/routes.test.ts apps/web/src/pages/SettingsSections.test.tsx`
Expected: FAIL.

- [ ] **Step 4: Implement the routes, menu, save bar, sections and frame**

Decisions the tests do not fix:
- `pageFor` gives `SettingsPage` no `key`: a key would remount it and lose the drafts.
- The frame holds `useSettingsForm`, `board`, `refresh`, `useRefreshOnFocus` and `useSplitDecision`, so a decision in flight survives a section change. It calls `form.clearNotices()` in an effect on `section`.
- Section headings use `SectionTitle`: "Screenshot AI" and "Telegram"; market and accounts keep the headings of their parts.
- Layout: `md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-8`; the menu is `flex flex-wrap` and `md:flex-col`, with `Layout`'s subnav link styling. The forms keep `max-w-lg`.
- `SettingsSaveBar` renders inside each group's own `<form noValidate>`; Save is `type="submit"` and reads `settingsSave`. Save and Discard are off while nothing changed or `form.busy` is not null; only the running group's Save shows the busy dots.
- "Remove saved key" is off while `form.dirty('vision')` or a request runs. `askRemoveKey` is local state of `VisionSection`.
- `VisionTest` gets `form.changes('vision')` without `visionTimeoutSec`.
- `waiting` is passed as `0` until Task 3.
- Both vision links in `uploadlines.ts` become `#/settings/vision`.

- [ ] **Step 5: Move the existing tests**

Render `SettingsPage` with the section under test. Expected changes, and no others:
- "saving with nothing changed" now expects no request and no "Settings saved."
- Tests that mix a vision field with `barTickers` split by section, or rerender with the other section.
- `titles()` in `SettingsDecisions.test.tsx` loses "Accounts" ("계좌" in Korean).
- "says what applies when" checks the telegram section for `settings.applies.telegram`.
- The upload link tests expect `#/settings/vision`.

- [ ] **Step 6: Run everything**

Run: `bun test && bun run typecheck`
Expected: PASS (DB suites skip); the agent docs checker included. If it fails on a moved symbol such as `InUseLine`, fix that `Code:` line now.

- [ ] **Step 7: Commit**

`git commit -m "feat: Settings in sections with their own addresses and saves"`

---

### Task 3: Waiting decisions in the menu and the banner

**Files:**
- Create: `apps/web/src/components/settings/WaitingBanner.tsx`
- Modify: `apps/web/src/pages/Settings.tsx`, `apps/web/src/components/settings/SettingsMenu.tsx`, both catalogs
- Test: `apps/web/src/pages/SettingsWaiting.test.tsx`

**Interfaces:**
- Consumes: `SettingsMenu`'s `waiting` prop, `SplitBoardDto`.
- Produces: `export function waitingCount(board: SplitBoardDto): number` (in `WaitingBanner.tsx`), `export function WaitingBanner(props: { count: number }): JSX.Element | null` (null for 0).

New copy (en / ko): `settings.waiting.one` "1 item needs your decision." / "결정이 필요한 항목이 1개 있습니다."; `settings.waiting.many` "{n} items need your decision." / "결정이 필요한 항목이 {n}개 있습니다."; `settings.waiting.open` "Open Market data" / "시장 데이터 열기".

- [ ] **Step 1: Write the failing tests**

- Two decisions: vision, telegram and accounts show the banner "2 items need your decision." with a link to `#/settings/market`; the menu's `settings-waiting` reads `2`; market shows no banner and still the menu's count.
- One decision: "1 item needs your decision."
- No decision and a refusal with `answer: null`: 1. With `answer: 'keep'` or `'accept'`: no banner, no count.
- Two decisions and an unanswered refusal: 3.
- The board answers 500: no banner and no count on vision; market shows the error and the candle table.
- After the only decision is dismissed on market and the board is read again, the count is gone.
- In Korean: "결정이 필요한 항목이 2개 있습니다."

- [ ] **Step 2: Run and see them fail**

Run: `bun test apps/web/src/pages/SettingsWaiting.test.tsx`
Expected: FAIL.

- [ ] **Step 3: Implement**

`waiting` is 0 while `board.error` is set or `board.data` is undefined. The banner uses the warning colours of `SplitCalendarRefusal`. The menu's count is a `Badge` with tone `warning`, and its link's accessible name includes the banner's sentence.

- [ ] **Step 4: Run everything**

Run: `bun test && bun run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -m "feat: Settings shows waiting split decisions on every section"`

---

### Task 4: Agent docs, README and a look in a browser

**Files:**
- Modify in `docs/agentic_dev/shared/`: `settings.md`, `split-decisions-web.md`, `split-calendar-refusal.md`, `candles-ui.md`, `web-shell.md`, `design-record.md`, `README.md` if a row's words changed
- Modify: `docs/agentic_dev/platforms/web.md`, `README.md` (the address list near line 1019, "Digest language" near line 1278)

- [ ] **Step 1: Update the topic files**

- `settings.md`: the sections and addresses, the menu, the save rule per group, drafts kept across sections, Discard, the notice's life, the new `Code:` and `Tests:` lines. Drop "Save with nothing to send still says saved" and the `settingsApplies` line.
- `split-decisions-web.md`: the board is read by the frame, the lists show on Market data, the count and the banner (their home).
- `split-calendar-refusal.md`: an unanswered refusal counts as one waiting item (a link to that heading).
- `candles-ui.md`: the field and table are on Market data; the field has its own Save.
- `web-shell.md`: the four addresses, and that `SettingsPage` is not keyed.
- `platforms/web.md`: the accounts are at `#/settings/accounts`.
- `design-record.md`: one line with this spec and plan.
- Every topic file stays under 25600 bytes.

- [ ] **Step 2: Run the checks**

Run: `bun test && bun run typecheck && bun run --cwd apps/web build`
Expected: PASS, including `scripts/agentic-docs.test.ts`.

- [ ] **Step 3: Look at it in a browser**

Serve a demo database as `docs/agentic_dev/testing/demo-pending.md` describes. Look at all four sections at 1280 px and 390 px wide, in English and Korean, dark and light. Check: no sideways scroll of the page, the wide tables scroll inside their own box, the menu wraps on the phone width, the count and dot are readable, Tab reaches the menu, the fields, Discard and Save in that order. Fix what is wrong and rerun Step 2.

- [ ] **Step 4: Commit**

`git commit -m "docs: Settings sections in the agent docs and README"`
