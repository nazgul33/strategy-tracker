# Leftovers cleanup, PR 3 lane D: the copied test helpers (U8) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build U8 (owner decision 4): every copied small test helper in the web and server tests becomes one import of a shared helper, one helper per distinct behaviour, and no test changes what it checks.

**Architecture:** Three shared homes. `apps/web/src/testing/flush.ts` (new) holds the two `act` waits, one per behaviour: `flush()` (six rounds around a resolved promise, which every 4, 5 and 6 round copy becomes) and `flushTimers(n)` (rounds around a zero-ms timer, each copy keeping its exact count). `apps/web/src/testing/dom.ts` gains the four DOM queries copied in ten files or more (`byId`, `buttonByText`, `alertText`, `alertTextOrNull`). `apps/server/test/deferred.ts` (PR 1) gains `turn()`, and its `deferred()` replaces the hand-made gates; the DB suites' `describeIf` moves to a new `apps/server/test/db-gate.ts`. The sweep runs by folder, one commit per batch, each file edited once for all its helpers. The files of lanes A, B and C are left alone; the last task lists their copies for the controller's sweep.

**Tech Stack:** Bun + TypeScript; bun:test; React 18.3 with happy-dom (`@happy-dom/global-registrator`) in the web tests.

**Spec:** `docs/superpowers/specs/2026-12-19-leftovers-cleanup-design.md` (PR 3, U8; decision 4; call L-a), with `docs/superpowers/decisions/2026-12-19-leftovers-cleanup.md`.

**Parent plan:** `docs/superpowers/plans/2026-12-20-leftovers-cleanup-pr3.md` (lane D; Review Focus 4; Task 1 Step 2 is the controller's sweep of the files this lane leaves alone).

**Branch and worktree:** `chore/leftovers-pr3-d`, in its own worktree from `chore/leftovers-pr3`; merged back by the controller.

## Pre-flight

Measured on `chore/leftovers-pr3` at `b4857f78`. Definitions were normalised (whitespace, braces) and grouped by what they wait for.

| Item | Spec says | Code today | Plan does |
| --- | --- | --- | --- |
| Web `flush()` copies | about 76 files, several variants | 82 files define `flush`, plus 4 `settle` and 5 inline wait loops inside other helpers: 91 copies of one loop, `for (let i = 0; i < N; i += 1) await act(async () => { await X })`. Six shapes: microtask rounds ×6 (66 copies, two of them with a tail that copies recorded calls), ×5 (14), ×4 (4); zero-ms timer rounds ×3 (3 copies in 2 files), ×4 (1), ×5 (3 `settle`). Two behaviours (next row) | `flush()` for the 84 microtask copies (4, 5 or 6 rounds); `flushTimers(n)` for the 7 timer copies, each with its own `n` (Tasks 2 to 6) |
| The microtask collapse, checked | — | Checked by the planner with a throwaway test (React 18.3, happy-dom, bun 1.4.5): `act` drains a chain of promise-only work, a promise-driven state chain and a stubbed fetch's answer whatever the round count (even 0), while each timer round lets exactly one more zero-ms timer run and no microtask round lets any run | The 4, 5 and 6 microtask rounds are one behaviour: all become `flush()` (6). A collapsed wait only gets longer, so no test can pass because its wait got shorter (index Review Focus 4); a test that needed fewer rounds would fail, not pass. The timer counts differ and stay exact; the two 3-round timer copies (`simConfig.ts`, `SimDrafts.test.tsx`) are the same loop as `flushTimers(3)` (`(r) => setTimeout(r, 0)`), so they need no helper of their own. No `flushRounds(n)`: no copy is left that needs it (controller ruling) |
| Server `deferred`-style gates | about 23 files, into the helper U5 made | About 57 hand-made gates (`let x; new Promise((r) => { x = r })`) in 36 files (34 outside other lanes), plus two local factories (`gate()` in `apps/server/test/run-lock.test.ts`, `deferred()` in `apps/server/test/day-run-lock.test.ts`). One behaviour, except three that stay: the two in `apps/server/test/split-calendar-queue.test.ts` made lazily inside queued jobs, and `held` in `apps/server/test/http-ib-corrections-locked.test.ts`, made inside the lock with a side effect in its executor | `deferred()` (Task 7) |
| `apps/server/test/deferred.ts` | U5 creates it | Exists: `deferred<T>()` (`{ promise, release }`) and `tick(ms = 5)`; used by `apps/server/test/pool-edit-cas.test.ts` and `apps/server/test/run-lock-writers.test.ts` | Gains `turn()` (Task 1) |
| Server `tick` copies | — | `() => new Promise((r) => setImmediate(r))` in 3 files; `setTimeout(resolve, 0)` in `apps/server/test/vr-day-notices.test.ts`; two that differ (the saved real timer in `split-calendar-queue.test.ts`, the polling `tick(until)` of `apps/server/test/wire-capture-question-fixture.ts`) | `turn()` for the three, `tick(0)` for the one; the two stay |
| Other copied helpers, with counts | decision 4: "in full" | Generic helpers copied identically in 3 files or more: `describeIf` (78 server files, one behaviour); `byId`/`byTestId` (43 web files with `document.querySelector`; 5 scope to `container`, 1 casts non-null, 2 throw); `alertText` (11 `?.textContent`, 7 `?? null`, 1 on `container`); `buttonByText` (14); `click` (45 files, 28 variants, the largest 5, each bound to local helpers); `dialogText` (8 files, 3 variants); `quiet` (4 server files). Story data copied as constants (`none` 13, the candle `at` 8), `const d = React.createElement` (246) and the happy-dom and `act` set-up (about 250) | Rule used (rules 5 and 6): every wait and gate copy; any other generic helper when 10 or more files share one behaviour. In: `describeIf` (Task 8), `byId`, `buttonByText`, `alertText` with `alertTextOrNull` (Tasks 2 to 6). Left: `click` and `dialogText` (many variants, few per variant), `quiet` (4), story data (it belongs to its area's fixture), the `React.createElement` alias and the set-up (it carries the load order the files' comment warns about) |
| Existing fitting homes | — | `apps/web/src/testing/dom.ts` has `elementByTestId`, `inputByTestId`, `setInputValue`; no web wait helper exists; `apps/web/src/testing/runDetail.ts` exports its own `buttonByText` (7 importers) | DOM queries go into `dom.ts`; `runDetail.ts` re-exports `buttonByText` from it |

## Global Constraints

The index plan's, plus:

- Commands run from the lane's worktree root.
- **Where this lane writes:** only `apps/web/src/testing/*.ts` and `*.tsx`, web test files (`apps/web/src/**/*.test.tsx`), `apps/server/test/*.ts` and `docs/agentic_dev/testing/unit-and-db.md`. The **path check**, run before every commit, prints nothing:
  ```bash
  git diff --name-only chore/leftovers-pr3 | grep -vE '^(apps/web/src/testing/[^/]+\.tsx?|apps/web/src/.+\.test\.tsx|apps/server/test/[^/]+\.ts|docs/agentic_dev/testing/unit-and-db\.md)$'
  ```
- **Never a file of the exclusion list** (Task 1 Step 1 gives it). The **exclusion check**, run before every commit, prints nothing:
  ```bash
  git diff --name-only chore/leftovers-pr3 | grep -E '^apps/server/test/((http-orders|booking-notifier|split-notice-amend|wire-ib-capture-message|vr-pending|vr-pending-decisions|vr-pending-dups|vr-mark-kinds|vr-set-aside|vr-pending-updates|vr-capture|vr-confirm-checked|vr-pending-edit|db-vr-records|vr-fakes|vr-fakes-guards|vr-day-hold|db-vr-pending|db-vr-identity|db-vision-janitor|http-vr-pending|http-vr-set-aside|http-vr-split-gate|http-vr-confirm-checked|vr-pending-view|ib-pending-view-tags|ib-capture|ib-cycle-lock|ib-pending-confirm-booked|ib-pending-confirm-day|ib-pending-confirm-marks|ib-pending-grown|ib-pending-kind|ib-pending-list-open|ib-pending-loose|ib-pending-settled-by-hand|ib-pending-unchecked|ib-pending|http-ib-pending|http-ib-pending-place|http-ib-settle-place|ib-assumption-once)\.test|vr-fakes|vr-confirm-checked-fixture|vr-http-press|ib-view-rows|ib-pending-confirm-fixture)\.ts$|^apps/web/src/testing/(vr|vrPending|ib|ibPending|ibReviewTab)\.ts$|^apps/web/src/(api\.vr|api\.ib\.pending)\.test\.ts$|^apps/web/src/components/vr/.+\.test\.tsx$|^apps/web/src/pages/VrPending[^/]*\.test\.tsx$|^apps/web/src/components/ib/(IbReviewEdit|IbReviewRead|IbReviewNarrow)\.test\.tsx$|^apps/web/src/components/ib/ibReviewAdapter\.test\.ts$|^apps/web/src/components/pending/PendingRowActions\.test\.tsx$|^apps/web/src/pages/(IbRunPending|IbRunPendingTab|IbRunPlace|IbRunUpload)\.test\.tsx$'
  ```
- **No test changes what it checks.** Only imports, helper definitions and the calls of a renamed helper change. The **assertion check**, run before every commit on the task's files, prints nothing: every `expect(` line the diff removes comes back unchanged except for the renames this plan names.
  ```bash
  git diff -U0 HEAD -- <the task's files> | grep -E '^[-+][^-+].*expect\(' | sed -E 's/^[-+]//; s/alertTextOrNull\(/alertText(/g; s/byTestId\(/byId(/g; s/flushTimers\([0-9]\)/flush()/g; s/\.promise\b/.wait/g; s/\.(resolve|open)\(\)/.release()/g; s/turn\(\)|tick\(0\)/tick()/g' | sort | uniq -u
  ```
- **A wait keeps its kind; it never gets shorter.** A copy of 4, 5 or 6 rounds of `act` around a resolved promise becomes `flush()` (6 rounds; the Pre-flight's collapse row says why that is one behaviour). A copy of `N` rounds of `act` around a zero-ms timer becomes `flushTimers(N)`, `N` unchanged. Never a shorter wait, never a timer wait turned into a microtask one or back (index Review Focus 4). A file whose copy is not the one its table row names is left as it is and reported.
- **A variant that differs stays.** `byId` on `container`, a `byId` cast to non-null, a `byId` that throws, `alertText` on `container`, the server gates named "stays" in Task 7: not touched.
- **The test count holds.** Task 1 records `bun test`'s pass, skip and fail counts and its test and file totals before and after. Every later task ends with the same numbers as after Task 1 (0 fail). A different number stops the task.
- **No new or changed text**, so no Korean strings. No production source changes.
- **Sizes:** every helper file stays under 300 lines; `docs/agentic_dev/testing/unit-and-db.md` is at 16,534 of 25,600 bytes and this lane adds about 1,500.
- **Imports:** `flush.ts` and `dom.ts` are imported by a relative path (`./testing/flush` from `apps/web/src/`, `../testing/flush` from `pages/` and `components/`, `../../testing/flush` from `components/*/`, `./flush` from `testing/`); a file that already imports from `dom.ts` extends that import.

## Review Focus

1. **No copied wait gets shorter** (index Review Focus 4). Each batch's table names the file's kind and count and the helper that replaces it: a microtask copy of 4 or 5 rounds gets the longer `flush()`, a timer copy keeps its count. The timer count is pinned by Task 1's `flushTimers(n) lets exactly n chained zero-ms timers run`, and `flush()` by `flush() waits on microtasks only`, so it never turns into a timer wait. The implementer confirms each row against the removed loop.
2. **Two helpers whose answers differ stay apart.** `alertText()` answers `undefined` with no alert, `alertTextOrNull()` answers `null`; `apps/web/src/components/ib/IbSplitBanner.test.tsx` (`toBeUndefined`) and `apps/web/src/components/ib/IbSplitMergeBanner.test.tsx` (`toBeNull`) keep failing if they were swapped, and Task 1 pins both answers.
3. **The static `react` import in `flush.ts` does not break the load order.** A suite run alone that imports `flush` before `GlobalRegistrator.register()` still sees `onChange` fire (Task 1, the third wait test, run alone).
4. **A DB suite still skips without a database and runs with one** after `describeIf` moves into a module: the unit run's skip count and the DB run's pass count are the same before and after Task 8.
5. **A gate made up front holds the same step.** Only gates made in the same scope as their resolver, with no earlier read, become `deferred()`; the lazy ones stay (Task 7); the touched DB files run under the DB suite in Task 7.

---

### Task 1: The shared helpers

**Files:**
- Create: `apps/web/src/testing/flush.ts`, `apps/web/src/testing/helpers.test.tsx`, `apps/server/test/deferred.test.ts`
- Modify: `apps/web/src/testing/dom.ts`, `apps/server/test/deferred.ts`
- Docs: `docs/agentic_dev/testing/unit-and-db.md` ("Server fakes and fixtures", "Web test fixtures")

**Interfaces:**
- Produces (`apps/web/src/testing/flush.ts`):
  - `flush(): Promise<void>` (six rounds of `act` around a resolved promise)
  - `flushTimers(rounds: number): Promise<void>`
- Produces (`apps/web/src/testing/dom.ts`):
  - `byId(id: string): HTMLElement | null`
  - `buttonByText(text: string): HTMLButtonElement`, throwing `` `button [${text}] not found` ``
  - `alertText(): string | null | undefined`
  - `alertTextOrNull(): string | null`
- Produces (`apps/server/test/deferred.ts`): `turn(): Promise<void>` (one macrotask turn). Unchanged: `deferred<T = void>(): Deferred<T>` with `{ promise, release }`, `tick(ms = 5)`.

- [ ] **Step 1: The baseline and the exclusion list.** Run `bun test` and record the pass, skip and fail counts and the test and file totals (at `b4857f78`: 11525 pass, 605 skip, 0 fail, 12130 tests, 1303 files). The exclusion list, the files other lanes list under **Files** (their copies go to the controller's sweep, Task 9's report):
  - lane A: `apps/server/test/http-orders.test.ts`, `apps/server/test/booking-notifier.test.ts`, `apps/server/test/split-notice-amend.test.ts`, `apps/server/test/wire-ib-capture-message.test.ts`, everything under `packages/telegram/` and `scripts/`;
  - lane B, in `apps/server/test/`: `vr-fakes.ts`, `vr-confirm-checked-fixture.ts`, `vr-http-press.ts` (new), and the tests `vr-pending`, `vr-pending-decisions`, `vr-pending-dups`, `vr-mark-kinds`, `vr-set-aside`, `vr-pending-updates`, `vr-capture`, `vr-confirm-checked`, `vr-pending-edit`, `db-vr-records`, `vr-fakes`, `vr-fakes-guards`, `vr-day-hold`, `db-vr-pending`, `db-vr-identity`, `db-vision-janitor`, `http-vr-pending`, `http-vr-set-aside`, `http-vr-split-gate`, `http-vr-confirm-checked`, `vr-pending-view` (each `.test.ts`); in the web: `apps/web/src/api.vr.test.ts`, `apps/web/src/testing/vr.ts`, `apps/web/src/testing/vrPending.ts`, every `apps/web/src/components/vr/*.test.tsx` and `apps/web/src/pages/VrPending*.test.tsx` (lane B's run-only tests count: they are in its **Files**);
  - lane C, in `apps/server/test/`: `ib-view-rows.ts` (new), `ib-pending-confirm-fixture.ts`, and the tests `ib-pending-view-tags`, `ib-capture`, `ib-cycle-lock`, `ib-pending-confirm-booked`, `ib-pending-confirm-day`, `ib-pending-confirm-marks`, `ib-pending-grown`, `ib-pending-kind`, `ib-pending-list-open`, `ib-pending-loose`, `ib-pending-settled-by-hand`, `ib-pending-unchecked`, `ib-pending`, `http-ib-pending`, `http-ib-pending-place`, `http-ib-settle-place`, `ib-assumption-once`; in the web: `apps/web/src/testing/ib.ts`, `apps/web/src/testing/ibPending.ts`, `apps/web/src/testing/ibReviewTab.ts`, `apps/web/src/components/ib/IbReviewEdit.test.tsx` (new), `apps/web/src/components/ib/IbReviewRead.test.tsx`, `apps/web/src/components/ib/IbReviewNarrow.test.tsx`, `apps/web/src/components/ib/ibReviewAdapter.test.ts`, `apps/web/src/components/pending/PendingRowActions.test.tsx`, `apps/web/src/api.ib.pending.test.ts`, `apps/web/src/pages/IbRunPending.test.tsx`, `apps/web/src/pages/IbRunPendingTab.test.tsx`, `apps/web/src/pages/IbRunPlace.test.tsx`, `apps/web/src/pages/IbRunUpload.test.tsx`.

  The exclusion check of Global Constraints encodes exactly this list.
- [ ] **Step 2: Write the failing web test** `apps/web/src/testing/helpers.test.tsx`. Its set-up is a web suite's usual one, with one difference that matters: `./flush` and `./dom` are imported statically, above `GlobalRegistrator.register()`.
  ```tsx
  // Pins the shared web test helpers: the waits' kind and count, the static react import, and the DOM queries' answers.
  import { GlobalRegistrator } from '@happy-dom/global-registrator';
  import { afterAll, afterEach, describe, expect, test } from 'bun:test';
  import { alertText, alertTextOrNull, buttonByText, byId, inputByTestId, setInputValue } from './dom';
  import { flush, flushTimers } from './flush';

  GlobalRegistrator.register();
  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  const d = React.createElement;
  declare global {
    var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });
  afterEach(() => {
    document.body.innerHTML = '';
  });

  // A chain of zero-ms timers, each starting the next until stop(); depth() is how many have run.
  function timerChain() {
    let depth = 0;
    let on = true;
    const step = () => {
      if (!on) return;
      depth += 1;
      setTimeout(step, 0);
    };
    setTimeout(step, 0);
    return { depth: () => depth, stop: () => { on = false; } };
  }

  describe('the shared waits', () => {
    test('flushTimers(n) lets exactly n chained zero-ms timers run', async () => {
      for (const n of [3, 4, 5]) {
        const chain = timerChain();
        await flushTimers(n);
        expect(chain.depth()).toBe(n);
        chain.stop();
      }
    });

    test('flush() waits on microtasks only: no zero-ms timer runs', async () => {
      const chain = timerChain();
      await flush();
      expect(chain.depth()).toBe(0);
      chain.stop();
    });

    test('imported before happy-dom is registered, flush leaves react-dom working: a typed value reaches onChange', async () => {
      function Echo() {
        const [value, setValue] = React.useState('');
        return d('div', null,
          d('input', { 'data-testid': 'echoIn', value, onChange: (e: { target: { value: string } }) => setValue(e.target.value) }),
          d('p', { 'data-testid': 'echoOut' }, value));
      }
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      await act(async () => root.render(d(Echo)));
      await act(async () => setInputValue(inputByTestId('echoIn'), '12'));
      await flush();
      expect(byId('echoOut')?.textContent).toBe('12');
      await act(async () => root.unmount());
    });
  });

  describe('the shared DOM queries', () => {
    test('with no alert shown, alertText reads undefined and alertTextOrNull null; with one, both read its text', () => {
      expect(alertText()).toBeUndefined();
      expect(alertTextOrNull()).toBeNull();
      document.body.innerHTML = '<p role="alert">Boom</p>';
      expect(alertText()).toBe('Boom');
      expect(alertTextOrNull()).toBe('Boom');
    });

    test('byId answers null for a missing test id and the element otherwise; buttonByText matches the whole text or throws', () => {
      document.body.innerHTML = '<div data-testid="here">x</div><button>Save run</button>';
      expect(byId('missing')).toBeNull();
      expect(byId('here')?.textContent).toBe('x');
      expect(buttonByText('Save run').textContent).toBe('Save run');
      expect(() => buttonByText('Save')).toThrow('button [Save] not found');
    });
  });
  ```
- [ ] **Step 3: Run** `bun test apps/web/src/testing/helpers.test.tsx` → FAIL: `./flush` does not exist, and `dom.ts` lacks the four queries.
- [ ] **Step 4: Implement `apps/web/src/testing/flush.ts`.** The loop bodies are the copies' own, character for character (Review Focus 1):
  ```ts
  // The act waits the web tests share. `act` is imported statically: react itself may load before happy-dom is registered
  // (only react-dom may not), and it is the same function a suite's `await import('react')` returns.
  import { act } from 'react';

  /**
   * Six turns of `act` around one resolved promise. `act` drains promise-only work whatever the count, so this one wait
   * stands for the suites' old 4, 5 and 6 round copies.
   */
  export async function flush(): Promise<void> {
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve();
      });
    }
  }

  /** `rounds` turns of `act` around a zero-ms timer, for code that waits on a timer. */
  export async function flushTimers(rounds: number): Promise<void> {
    for (let i = 0; i < rounds; i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  }
  ```
- [ ] **Step 5: Implement the four queries in `apps/web/src/testing/dom.ts`**, after `elementByTestId`, each with a one-line doc comment, with the signatures of the Interfaces block. Bodies: `document.querySelector<HTMLElement>(`[data-testid="${id}"]`)`; `[...document.querySelectorAll('button')].find((b) => b.textContent === text)` with the throw; `document.querySelector('[role="alert"]')?.textContent`; the same with `?? null`. The file's head comment ("Input helpers") becomes "Input and query helpers".
- [ ] **Step 6: Run** `bun test apps/web/src/testing/helpers.test.tsx` → 5 pass. This run is alone on purpose: in a full `bun test` the modules are shared between files, so only a lone run pins the load order (Review Focus 3).
- [ ] **Step 7: Write the failing server test** `apps/server/test/deferred.test.ts`:
  ```ts
  import { describe, expect, test } from 'bun:test'
  import { deferred, tick, turn } from './deferred'

  describe('the shared server test waits', () => {
    test('release settles the promise with the value it is given', async () => {
      const d = deferred<number>()
      d.release(7)
      expect(await d.promise).toBe(7)
    })

    test('turn() waits one macrotask turn: after an immediate queued before it, before a 5 ms tick', async () => {
      const order: string[] = []
      setImmediate(() => order.push('immediate'))
      const ticked = tick().then(() => { order.push('tick') })
      await turn()
      order.push('turn')
      await ticked
      expect(order).toEqual(['immediate', 'turn', 'tick'])
    })
  })
  ```
- [ ] **Step 8: Run** `bun test apps/server/test/deferred.test.ts` → FAIL: `turn` is not exported.
- [ ] **Step 9: Implement** in `apps/server/test/deferred.ts`, after `tick`: `/** One macrotask turn (setImmediate): a lock's promise chain settles every step that can run. */` and `export const turn = (): Promise<void> => new Promise<void>((r) => setImmediate(r))`.
- [ ] **Step 10: Run** `bun test apps/server/test/deferred.test.ts` → 2 pass. `bun run typecheck` → exit 0.
- [ ] **Step 11: Docs**, `docs/agentic_dev/testing/unit-and-db.md`:
  - "Server fakes and fixtures": the `deferred.ts` bullet becomes "`deferred.ts` (`deferred`, `tick`, `turn`): a promise a test settles by hand (`release`), a short timer wait (5 ms unless given) and one macrotask turn (`setImmediate`, for the lock tests' promise chains), the one copy for the tests that hold a step while another runs;". The `- Code:` line gains `` `apps/server/test/deferred.ts` (`deferred`, `tick`, `turn`) `` and the section gains `` - Tests: `apps/server/test/deferred.test.ts` ``.
  - "Web test fixtures": a new first bullet, "- waits: `flush.ts`: `flush()` (six rounds of `act` around one resolved promise; `act` drains promise-only work whatever the count, so it also stands for the old four and five round copies) and `flushTimers(n)` (`n` rounds of `act` around a zero-ms timer, for code that waits on a timer); `act` comes from a static `react` import, which may load before happy-dom (react-dom may not);". The DOM helpers bullet's `dom.ts` becomes "`dom.ts` (`byId`: the element of a test id or null; `elementByTestId` and `inputByTestId`, which throw instead; `buttonByText`: the button whose whole text is given, or a throw; `alertText` and `alertTextOrNull`: the alert's text, `undefined` or `null` when none is shown)". The `- Code:` line gains `` `apps/web/src/testing/flush.ts` (`flush`, `flushTimers`), `apps/web/src/testing/dom.ts` (`byId`, `buttonByText`, `alertText`, `alertTextOrNull`) ``, and the `- Tests:` line gains `` `apps/web/src/testing/helpers.test.tsx` ``.
  - `bun test scripts/agentic-docs.test.ts` → PASS.
- [ ] **Step 12: Run** `bun test` → 0 fail. Record the new counts: the baseline plus 7 tests and 2 files. These are "Task 1's counts" for every later task. Run the path check and the exclusion check (no output).
- [ ] **Step 13: Commit.**
  ```bash
  git add apps/web/src/testing/flush.ts apps/web/src/testing/helpers.test.tsx apps/web/src/testing/dom.ts apps/server/test/deferred.ts apps/server/test/deferred.test.ts docs/agentic_dev/testing/unit-and-db.md
  git commit -m "test: shared act waits and DOM queries for the web tests, and turn for the server tests"
  ```

### The sweep procedure (Tasks 2 to 6)

Every row of a batch table is done like this, in that file only:
- **A wait copy** (a local `flush`, `settle` or inline loop): delete the local definition, or the loop inside a larger helper, and use the row's helper. When the row says `flush` (whatever the copy's round count), import `flush` and leave the calls alone. When it says `flushTimers(N)` and the copy was a local `flush` or `settle`, every call of it becomes that call (`await flush()` → `await flushTimers(4)`); afterwards `grep -nw "flush\|settle" <file>` finds no use of the old name. An inline loop becomes one `await <helper>` line in its place. A doc comment above a deleted helper goes with it, unless the row keeps a member (Task 2).
- **`byId`** (`document.querySelector`, typed `Element` or `HTMLElement`): delete it and import `byId`. A `byTestId` row: delete it, import `byId` and rename its calls to `byId(`.
- **`buttonByText`**: delete it (and nothing else; a local `findButton` that other helpers use stays) and import it.
- **`alertText`**: a `?.textContent` copy becomes the import `alertText`; a `?? null` copy becomes the import `alertTextOrNull` and its calls are renamed.
- Then remove the `act` destructure only if nothing in the file uses `act` any more (`grep -nw act <file>`).

Each batch ends with the same checks:
1. `bun test <the batch's files>` → 0 fail, with the same pass count as before the edit (run it first, before editing, and record it).
2. `bun run typecheck` → exit 0. A `byId` user that fails to compile on the narrower `HTMLElement | null` keeps its local copy; list it in the report.
3. The assertion check, the path check and the exclusion check → no output.
4. `bun test` → 0 fail, Task 1's counts.
5. The report table: for each row, "as planned" or what was found instead (a file whose copy differs from its row is left alone).

### Task 2: The web harness modules and the App suites

**Files:**
- Modify: `apps/web/src/testing/fillsStub.ts`, `apps/web/src/testing/ibSettingsModal.ts`, `apps/web/src/testing/mrReviewKit.ts`, `apps/web/src/testing/pendingReviewPage.ts`, `apps/web/src/testing/runDetail.ts`, `apps/web/src/testing/simConfig.ts`, `apps/web/src/testing/splitHoldBanner.ts`, `apps/web/src/testing/systemNotices.ts`, `apps/web/src/testing/vrDialog.ts`, `apps/web/src/testing/vrPendingPage.ts`
- Test: `apps/web/src/App.test.tsx`, `apps/web/src/AppBoundary.test.tsx`, `apps/web/src/AppIb.test.tsx`, `apps/web/src/AppMenu.test.tsx`, `apps/web/src/AppVisionReview.test.tsx`, `apps/web/src/AppVr.test.tsx`

**Interfaces:**
- Consumes: Task 1's `flush`, `flushTimers`, `byId`, `buttonByText`, `alertText`.
- Unchanged: every harness keeps the members it returns (`h.flush`, `page.settle`, `kit.flush`, `byId`, `buttonByText`, `alertText`), so the suites that use them are not edited. `runDetail.ts` still exports `buttonByText` (`import { buttonByText } from './dom'` and `export { buttonByText }`), so its seven importers are not edited.

A harness member keeps its name; where its wait differs from `flush` it becomes a one-line binding, with its doc comment kept above it.

| File | Had | Becomes |
| --- | --- | --- |
| `testing/fillsStub.ts` | `flush`: 6 microtask rounds, then copies the recorded calls into `st.calls` | `import { flush as flushActs } from './flush'` (the local `flush` keeps its name, so the import needs another); the loop → `await flushActs()`; the tail and the member stay |
| `testing/runDetail.ts` | `flush`: 6 microtask rounds, then `onPosts?.(…)`; exported `buttonByText` | as in `fillsStub.ts`: the loop → `await flushActs()`, the tail stays; `buttonByText` re-exported from `dom.ts` |
| `testing/ibSettingsModal.ts` | `flush` 6 microtask; `buttonByText`; `alertText` (`?.textContent`) | the three imported; the returned object unchanged |
| `testing/splitHoldBanner.ts` | `flush` 6 microtask; member `byId: (id) => document.querySelector(…) as HTMLElement \| null` | `flush` and `byId` imported; the member becomes `byId,` |
| `testing/systemNotices.ts` | `flush` 6 microtask | `flush` imported |
| `testing/vrDialog.ts` | `flush` 6 microtask; `settle` 5 timer rounds | `flush` imported; `const settle = (): Promise<void> => flushTimers(5)` |
| `testing/vrPendingPage.ts` | `flush` 6 microtask; `settle` 5 timer rounds (doc comment); `byId` on `container` | `flush` imported; `settle` as in `vrDialog.ts`, comment kept; `byId` stays |
| `testing/pendingReviewPage.ts` | `settle` 5 timer rounds (doc comment) | `const settle = (): Promise<void> => flushTimers(5)`, comment kept |
| `testing/simConfig.ts` | `flush` 3 timer rounds | `const flush = (): Promise<void> => flushTimers(3)` |
| `testing/mrReviewKit.ts` | `byId` (`querySelector<HTMLElement>`) | imported; the member unchanged |
| `App.test.tsx` | `flush` 6 microtask; `function buttonByText` | both imported |
| `AppBoundary.test.tsx`, `AppIb.test.tsx`, `AppMenu.test.tsx`, `AppVr.test.tsx` | `flush` 6 microtask | `flush` |
| `AppVisionReview.test.tsx` | `flush` 6 microtask (one-line loop) | `flush` |

`vrDialog.ts`, `runDetail.ts` and `simConfig.ts` take `act` as a parameter; it stays for their other helpers. The suites that use the changed harnesses (the VR, IB settings, split hold, notices, run detail, sim config and pending review suites) are covered by `bun test apps/web` in check 1.

- [ ] **Step 1:** Record `bun test apps/web` (pass count).
- [ ] **Step 2:** Apply the table.
- [ ] **Step 3:** Run the batch checks, with `bun test apps/web` as check 1 (the harnesses reach suites outside this batch, among them excluded ones, which are run, not edited).
- [ ] **Step 4: Commit.**
  ```bash
  git add apps/web/src/testing/fillsStub.ts apps/web/src/testing/ibSettingsModal.ts apps/web/src/testing/mrReviewKit.ts apps/web/src/testing/pendingReviewPage.ts apps/web/src/testing/runDetail.ts apps/web/src/testing/simConfig.ts apps/web/src/testing/splitHoldBanner.ts apps/web/src/testing/systemNotices.ts apps/web/src/testing/vrDialog.ts apps/web/src/testing/vrPendingPage.ts apps/web/src/App.test.tsx apps/web/src/AppBoundary.test.tsx apps/web/src/AppIb.test.tsx apps/web/src/AppMenu.test.tsx apps/web/src/AppVisionReview.test.tsx apps/web/src/AppVr.test.tsx
  git commit -m "test: the web harnesses and the App suites take the shared waits and queries"
  ```

### Task 3: The web component suites, top level and forms

**Files:**
- Test, in `apps/web/src/components/`: `PriceBarRestartDialog.test.tsx`, `PriceBarsStatus.test.tsx`, `PriceBarsStatusHold.test.tsx`, `PriceChart.test.tsx`, `RunPanelsMove.test.tsx`, `SplitCalendarRefusal.test.tsx`, `SplitCalendarTable.test.tsx`, `SplitDecisions.test.tsx`, `VisionReviewFocus.test.tsx`, `VisionSamplePopup.test.tsx`, `VisionSummary.test.tsx`
- Test, in `apps/web/src/components/forms/`: `CreateRunForm.test.tsx`, `EditRunModal.test.tsx`, `EditRunModalClosed.test.tsx`, `EditRunModalStale.test.tsx`, `FillDialogBucketChanged.test.tsx`, `MoveFillsDialog.test.tsx`, `SeedPoolConfirm.test.tsx`, `UploadDialogBatch.test.tsx`, `UploadDialogRetryLock.test.tsx`, `UploadDialogUpload.test.tsx`, `useUploadBatch.test.tsx`

**Interfaces:** Consumes Task 1's helpers.

| File (`components/`) | Had | Becomes |
| --- | --- | --- |
| `PriceBarRestartDialog`, `PriceBarsStatus`, `PriceBarsStatusHold`, `SplitCalendarRefusal`, `SplitCalendarTable`, `SplitDecisions` | `flush` 6 microtask | `flush` |
| `PriceChart` | `flush` 4 microtask; `function byTestId(id): Element \| null` | `flush` (longer: 6); `byId`, calls renamed |
| `RunPanelsMove` | `flush` 6 microtask; `byTestId` | `flush`; `byId`, calls renamed |
| `VisionReviewFocus`, `VisionSamplePopup` | `flush` 5 microtask | `flush` (longer: 6) |
| `VisionSummary` | `flush` 5 microtask (one-line loop) | `flush` (longer: 6) |
| `forms/CreateRunForm`, `forms/SeedPoolConfirm` | `alertText` (`?.textContent`) | `alertText` |
| `forms/EditRunModal` | `save`: click, then a 4 microtask loop; `alertText` | `save` keeps its click, the loop → `await flush()` (longer: 6); `alertText` |
| `forms/EditRunModalClosed` | `save`: click, then a 4 microtask loop | the loop → `await flush()` (longer: 6) |
| `forms/EditRunModalStale` | `save`: click, then a 6 microtask loop; `alertText` | the loop → `await flush()`; `alertText` |
| `forms/FillDialogBucketChanged` | `byId` | `byId` |
| `forms/MoveFillsDialog` | `byTestId` | `byId`, calls renamed |
| `forms/UploadDialogBatch`, `forms/UploadDialogRetryLock`, `forms/UploadDialogUpload`, `forms/useUploadBatch` | `flush` 5 microtask | `flush` (longer: 6) |

`UploadDialogBatch.test.tsx`'s loop of two Stop clicks (`for (let i = 0; i < 2; i += 1) await act(async () => … .click())`) is a test step, not a wait, and stays.

- [ ] **Step 1:** Record `bun test apps/web/src/components/*.test.tsx apps/web/src/components/forms`.
- [ ] **Step 2:** Apply the table with the sweep procedure.
- [ ] **Step 3:** Run the batch checks.
- [ ] **Step 4: Commit** the 22 files: `test: the component and form suites take the shared waits and queries`.

### Task 4: The IB component suites

**Files:**
- Test, in `apps/web/src/components/ib/`: `IbAssumedDialogBook.test.tsx`, `IbCreateForm.test.tsx`, `IbCreateFormReverse.test.tsx`, `IbCycleEndDialog.test.tsx`, `IbCycleEndDialogFills.test.tsx`, `IbCycleEndDialogLines.test.tsx`, `IbExpectedSplitBanner.test.tsx`, `IbFillDialogEarlyLossChanged.test.tsx`, `IbHoldBanner.test.tsx`, `IbManualDialogCash.test.tsx`, `IbManualDialogRatio.test.tsx`, `IbOrdersPanel.test.tsx`, `IbOrdersPanelActions.test.tsx`, `IbOrdersPanelDelivery.test.tsx`, `IbPendingPanel.test.tsx`, `IbPendingPanelLogged.test.tsx`, `IbPendingPanelPending.test.tsx`, `IbPendingPanelResent.test.tsx`, `IbPendingPanelRows.test.tsx`, `IbPendingPanelUndo.test.tsx`, `IbReverseLine.test.tsx`, `IbSettingsModal.test.tsx`, `IbSettleUndo.test.tsx`, `IbSplitBanner.test.tsx`, `IbSplitBannerBreaks.test.tsx`, `IbSplitMergeBanner.test.tsx`

**Interfaces:** Consumes Task 1's helpers.

| File (`components/ib/`) | Had | Becomes |
| --- | --- | --- |
| `IbAssumedDialogBook` | `alertText` (`?.textContent`) | `alertText` (its `dialogText` and `tick` stay) |
| `IbCreateForm` | `flush` 6 microtask; `alertText` (`?? null`) | `flush`; `alertTextOrNull`, calls renamed |
| `IbCreateFormReverse` | `flush` 6 microtask | `flush` |
| `IbCycleEndDialog`, `IbCycleEndDialogFills`, `IbCycleEndDialogLines`, `IbFillDialogEarlyLossChanged`, `IbPendingPanel`, `IbPendingPanelLogged`, `IbPendingPanelPending`, `IbPendingPanelResent`, `IbPendingPanelRows`, `IbPendingPanelUndo`, `IbSettleUndo`, `IbSplitBannerBreaks` | `byId` | `byId` |
| `IbExpectedSplitBanner`, `IbReverseLine` | `flush` 6 microtask; `byId` | `flush`; `byId` |
| `IbHoldBanner` | `flush` 6 microtask; `byId`; `alertText` (`?.textContent`) | `flush`; `byId`; `alertText` |
| `IbManualDialogCash`, `IbManualDialogRatio`, `IbSplitMergeBanner` | `alertText` (`?? null`) | `alertTextOrNull`, calls renamed |
| `IbOrdersPanel`, `IbOrdersPanelActions`, `IbOrdersPanelDelivery` | `flush` 6 microtask; `byId` on `container` | `flush`; their `byId` stays |
| `IbSettingsModal` | `flush` 6 microtask; `buttonByText`; `alertText` (`?.textContent`) | the three imported |
| `IbSplitBanner` | `byId`; `alertText` (`?.textContent`) | `byId`; `alertText` (its `toBeUndefined` checks stay as they are) |

Untouched in this folder: `IbOrdersPanelSplit.test.tsx` and `IbPendingPanelEarly.test.tsx` (only a `container` `byId`), and the lane C files.

- [ ] **Step 1:** Record `bun test apps/web/src/components/ib`.
- [ ] **Step 2:** Apply the table with the sweep procedure.
- [ ] **Step 3:** Run the batch checks.
- [ ] **Step 4: Commit** the 26 files: `test: the IB component suites take the shared waits and queries`.

### Task 5: The page suites, Dashboard to RunsList

**Files:**
- Test, in `apps/web/src/pages/`: `Dashboard.test.tsx`, `DashboardLeftovers.test.tsx`, `DashboardLoad.test.tsx`, `IbPending.test.tsx`, `IbPendingUpload.test.tsx`, `IbRun.test.tsx`, `IbRunActions.test.tsx`, `IbRunCloseAssumes.test.tsx`, `IbRunClosed.test.tsx`, `IbRunExpectedSplit.test.tsx`, `IbRunReverse.test.tsx`, `IbRuns.test.tsx`, `IbRunSplitMerge.test.tsx`, `IbRunWarnings.test.tsx`, `IbSim.test.tsx`, `IbSimRuns.test.tsx`, `IbVisionReview.test.tsx`, `PendingUpload.test.tsx`, `RunDetailCost.test.tsx`, `RunDetailSplitHold.test.tsx`, `RunsList.test.tsx`, `RunsListBulkClose.test.tsx`, `RunsListSplitHold.test.tsx`

**Interfaces:** Consumes Task 1's helpers.

| File (`pages/`) | Had | Becomes |
| --- | --- | --- |
| `DashboardLeftovers`, `IbPending`, `IbPendingUpload`, `RunDetailCost`, `RunsListSplitHold` | `flush` 6 microtask | `flush` |
| `RunsListBulkClose` | `flush` 6 microtask (one-line loop) | `flush` |
| `RunsList` | `flush` 6 microtask; `alertText` on `container` | `flush`; its `alertText` stays |
| `Dashboard`, `DashboardLoad`, `IbRunCloseAssumes`, `IbRuns` | `flush` 6 microtask; `buttonByText` | `flush`; `buttonByText` |
| `IbRun` | `flush` 6 microtask; `byId`; `buttonByText` | the three imported |
| `IbRunActions` | `flush` 6 microtask; `buttonByText` over its `findButton`; `alertText` (`?.textContent`) | the three imported; `findButton` stays |
| `IbRunClosed`, `IbRunExpectedSplit`, `IbRunReverse`, `IbRunSplitMerge`, `RunDetailSplitHold` | `flush` 6 microtask; `byId` | `flush`; `byId` |
| `IbRunWarnings` | `byId` | `byId` |
| `IbSim`, `IbSimRuns` | `alertText` (`?? null`) | `alertTextOrNull`, calls renamed |
| `IbVisionReview`, `PendingUpload` | `flush` 5 microtask | `flush` (longer: 6) |

`PendingUpload.test.tsx` also imports `buttonByText` from `../testing/runDetail`; that import stays.

- [ ] **Step 1:** Record `bun test` over the 23 files.
- [ ] **Step 2:** Apply the table with the sweep procedure.
- [ ] **Step 3:** Run the batch checks.
- [ ] **Step 4: Commit** the 23 files: `test: the page suites from Dashboard to RunsList take the shared waits and queries`.

### Task 6: The page suites, Settings to VrRunZone

**Files:**
- Test, in `apps/web/src/pages/`: `Settings.test.tsx`, `SettingsDecisions.test.tsx`, `SettingsInEffect.test.tsx`, `SettingsVisionTest.test.tsx`, `SimDrafts.test.tsx`, `SimErrors.test.tsx`, `SimRun.test.tsx`, `VisionReview.test.tsx`, `VisionReviewDelete.test.tsx`, `VisionReviewErrors.test.tsx`, `VisionReviewReload.test.tsx`, `VisionReviewSample.test.tsx`, `VrRun.test.tsx`, `VrRunActions.test.tsx`, `VrRunClosed.test.tsx`, `VrRunDrift.test.tsx`, `VrRunPending.test.tsx`, `VrRuns.test.tsx`, `VrRunSplitHold.test.tsx`, `VrRunsSplitHold.test.tsx`, `VrRunUpload.test.tsx`, `VrRunUploadUnmount.test.tsx`, `VrRunZone.test.tsx`

**Interfaces:** Consumes Task 1's helpers.

| File (`pages/`) | Had | Becomes |
| --- | --- | --- |
| `Settings`, `SettingsDecisions`, `SettingsInEffect`, `SettingsVisionTest`, `VrRunDrift`, `VrRunsSplitHold`, `VrRunUpload`, `VrRunUploadUnmount`, `VrRunZone` | `flush` 6 microtask | `flush` |
| `SimDrafts` | `renderList`: render, then a 3 timer loop; `settle`: 3 timer rounds | the loop → `await flushTimers(3)`; `settle` deleted, its calls → `flushTimers(3)` |
| `SimErrors` | an inline 4 microtask loop in one test | `await flush()` (longer: 6) |
| `SimRun` | `flush` 4 timer rounds | `flushTimers(4)` |
| `VisionReview`, `VisionReviewDelete`, `VisionReviewErrors`, `VisionReviewReload`, `VisionReviewSample` | `flush` 5 microtask | `flush` (longer: 6) |
| `VrRun` | `flush` 6 microtask; `byId`; `buttonByText` | the three imported |
| `VrRunActions` | `flush` 6 microtask; `buttonByText` over its `findButton` | both imported; `findButton` stays |
| `VrRunClosed`, `VrRunSplitHold` | `flush` 6 microtask; `byId` | `flush`; `byId` |
| `VrRunPending` | `byId` | `byId` |
| `VrRuns` | `flush` 6 microtask; `buttonByText` | both imported |

`VrRunSplitHold.test.tsx`'s `byId` has `as HTMLElement | null`, the shared one's type. Untouched in this folder: `RunDetailAddFill.test.tsx` (its `byId` casts to non-null `HTMLElement`), and the lane B and C files.

- [ ] **Step 1:** Record `bun test` over the 23 files.
- [ ] **Step 2:** Apply the table with the sweep procedure.
- [ ] **Step 3:** Run the batch checks. Then the residual web check prints only the files Task 9's report names:
  ```bash
  grep -rlE "for \(let i = 0; i < [0-9]+; i \+= 1\) *\{?$|for \(let i = 0; i < [0-9]+; i \+= 1\) await act|const byId = \(id: string\)(: HTMLElement \| null)? => document\.querySelector|const (buttonByText|alertText) = |function buttonByText|const byTestId = " apps/web/src --include=*.ts --include=*.tsx | sort
  ```
  Expected (on `b4857f78` it lists 126 files): the 15 excluded web files of Task 9 Step 6, plus three that stay by design: `apps/web/src/components/forms/UploadDialogBatch.test.tsx` (the loop of two Stop clicks), `apps/web/src/pages/RunsList.test.tsx` (`alertText` on `container`) and `apps/web/src/pages/RunDetailAddFill.test.tsx` (`byId` cast to non-null). Any other file is a missed copy: sweep it in this task under the same procedure and add it to the report.
- [ ] **Step 4: Commit** the 23 files: `test: the page suites from Settings to VrRunZone take the shared waits and queries`.

### Task 7: The server gates and ticks

**Files:**
- Test, in `apps/server/test/`: `capture-route-vision.test.ts`, `day-run-lock.test.ts`, `db-price-bars-hold.test.ts`, `db-price-bars-isolation.test.ts`, `db-price-bars-restarted.test.ts`, `db-price-bars-split.test.ts`, `http-ib-corrections-locked.test.ts`, `http-ib-reference.test.ts`, `http-price-bars-collect.test.ts`, `http-run-status-lock.test.ts`, `ib-after-candles-pass.test.ts`, `ib-after-closes.test.ts`, `ib-after-split.test.ts`, `ib-confirm-checked.test.ts`, `ib-day-send-turn-scope.test.ts`, `ib-orders-delivery.test.ts`, `ib-pass-ref-race.test.ts`, `ib-premarket-candles.test.ts`, `ib-send-order.test.ts`, `ib-startup-resend.test.ts`, `ib-startup.test.ts`, `ib-take-profit-notice-lock.test.ts`, `ib-ticker-locks.test.ts`, `pipeline-jobs.test.ts`, `price-bars-job-outcome.test.ts`, `price-bars-job-stuck.test.ts`, `price-bars-job-take-profit.test.ts`, `price-bars-job.test.ts`, `run-lock.test.ts`, `split-calendar-answer.test.ts`, `split-decisions-notice-later.test.ts`, `split-sweep.test.ts`, `vr-day-notices.test.ts`

**Interfaces:** Consumes `deferred`, `tick`, `turn` from `apps/server/test/deferred.ts` (`import { … } from './deferred'`).

The rewrites:
- **G1, a pair:** `let X!: () => void` (or `let X: () => void = () => {}`, or `let X = () => {}`) and, in the same block, `const P = new Promise<void>((r) => { X = r })` become `const { promise: P, release: X } = deferred()` (shorthand `release` when `X` is `release`), at the place of the promise line. Only when `X` is assigned nowhere else and not read before that line; otherwise leave the pair and report it. A block with several pairs keeps their order.
- **G2, a fake's field:** `let X!: () => void` and `t.script.gate = new Promise<void>((r) => { X = r })` become `const { promise: gate, release: X } = deferred()` and `t.script.gate = gate`. A second one in the same scope names its promise after its resolver's suffix (`release3` → `gate3`).
- **G3, a local factory:** in `run-lock.test.ts`, `function gate()` goes; `gate()` → `deferred()`, `.wait` → `.promise`, `.open()` → `.release()`. In `day-run-lock.test.ts`, the local `deferred` goes; the import's `deferred()` is used and `.resolve()` → `.release()`.
- **G4, `ib-after-split.test.ts`:** `let release: (() => void) | undefined` becomes `const { promise: gate, release } = deferred()` above the `try`; the `const gate = new Promise…` line inside the `try` goes; `release?.()` in the `finally` becomes `release()`.
- **Ticks:** `const tick = () => new Promise<void>((r) => setImmediate(r))` goes and its calls become `turn()` (`day-run-lock.test.ts`, `ib-ticker-locks.test.ts`, `run-lock.test.ts`; their "a macrotask turn" comment goes with it). In `vr-day-notices.test.ts`, the local `setTimeout(resolve, 0)` tick goes and its calls become `tick(0)`.

| File | Gates (resolver / promise) | Becomes |
| --- | --- | --- |
| `capture-route-vision` | `reached`/`firstCall` (in `recordingFetch`), `open`/`gate` | G1 ×2 |
| `day-run-lock` | local `deferred` (`resolve`); setImmediate `tick` | G3; `turn` |
| `db-price-bars-hold`, `db-price-bars-restarted` | `locked`/`held`, `commit`/`gate` | G1 ×2 |
| `db-price-bars-isolation` | `release`/`gate`, `inserted`/`blockerReady` | G1 ×2 |
| `db-price-bars-split` | `recorded`/`written`, `commit`/`gate`; `read`/`locked`, `commit`/`gate` | G1 ×4 |
| `http-ib-corrections-locked` | `acquired`/`got`; `release` with `held` (made inside the lock, its executor calls `acquired()`) | G1 for `got`; `release` and `held` stay |
| `http-ib-reference`, `http-price-bars-collect` | `release`/`idle` | G1 |
| `http-run-status-lock` | `release`/`gate` inside `hold` | G1 |
| `ib-after-candles-pass`, `ib-after-closes`, `ib-confirm-checked`, `ib-orders-delivery`, `ib-pass-ref-race`, `ib-startup-resend`, `pipeline-jobs`, `split-decisions-notice-later`, `split-sweep` | `release`/`gate` | G1 |
| `ib-after-split` | `release` outside the `try`, `gate` inside | G4 |
| `ib-day-send-turn-scope` | `release`/`gate`, `inSend`/`reached` | G1 ×2 |
| `ib-premarket-candles` | `release`/`gate`, `reached`/`gateReached`, `stored`/`storedRef` | G1 ×3 |
| `ib-send-order` | `release`/`gate` inside `gatedFirst` | G1 |
| `ib-startup` | `release`/`gate`, `entered`/`reading` | G1 ×2 |
| `ib-take-profit-notice-lock` | `open`/`gate`, `entered`/`inSend` | G1 ×2 |
| `ib-ticker-locks` | `open`/`gate`; setImmediate `tick` | G1; `turn` |
| `price-bars-job`, `price-bars-job-outcome` | `release`/`t.script.gate` | G2 |
| `price-bars-job-stuck` | `release`/`t.script.gate` in two tests; `release3`/`t.script.gate` later in the first | G2 ×3 (`gate3` for the third) |
| `price-bars-job-take-profit` | `release`/`hold`; `open`/`t.script.gate` | G1; G2 |
| `run-lock` | local `gate()` (`wait`, `open`); setImmediate `tick` | G3; `turn` |
| `split-calendar-answer` | `open`/`gate` | G1 |
| `vr-day-notices` | `release`/`gate` in two tests; `setTimeout(resolve, 0)` tick | G1 ×2; `tick(0)` |

Stays, not touched: `apps/server/test/split-calendar-queue.test.ts` (its two gates are made inside queued jobs, so they exist only once the job runs, and its tick uses the saved real timer); `apps/server/test/wire-capture-question-fixture.ts` (`tick(until)` polls; `gated()` queues answers) and the `gated` of `apps/server/test/wire-capture-queue-mask.test.ts` (a second copy with a different default).

- [ ] **Step 1:** Record `bun test` over the 29 non-DB files and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test apps/server/test/db-price-bars-hold.test.ts apps/server/test/db-price-bars-isolation.test.ts apps/server/test/db-price-bars-restarted.test.ts apps/server/test/db-price-bars-split.test.ts` (pass counts).
- [ ] **Step 2:** Apply the table.
- [ ] **Step 3:** Rerun both commands of Step 1 → 0 fail, the same pass counts. `bun run typecheck` → exit 0. The residual gate check prints only the files the table and Task 9 say stay:
  ```bash
  grep -rlE "new Promise(<[^>]*>)?\(\(?(r|resolve)\)? => \{ ?[a-zA-Z_.]+ = (r|resolve)\b|=> new Promise<void>\(\(r\) => setImmediate\(r\)\)" apps/server/test | sort
  ```
  Expected: `apps/server/test/deferred.ts`, `apps/server/test/http-ib-corrections-locked.test.ts` (`held`), `apps/server/test/split-calendar-queue.test.ts`, `apps/server/test/db-vr-pending.test.ts` and `apps/server/test/vr-fakes.test.ts` (excluded).
- [ ] **Step 4:** The assertion check (on the 33 files), the path check and the exclusion check → no output. `bun test` → 0 fail, Task 1's counts.
- [ ] **Step 5: Commit** the 33 files: `test: the server tests' hand-made gates and ticks use deferred, tick and turn`.

### Task 8: The DB suites' `describeIf`

**Files:**
- Create: `apps/server/test/db-gate.ts`
- Test, the 74 files of `apps/server/test/` that define `const describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip`, other than lane B's four: `bars-db.test.ts`, `db-bar-coverage-lock.test.ts`, `db-bars-changed.test.ts`, `db-capture-masked.test.ts`, `db-capture.test.ts`, `db-corrections.test.ts`, `db-day-plan.test.ts`, `db-fresh-run-ids.test.ts`, `db-ib-closed-on.test.ts`, `db-ib-confirm-checked.test.ts`, `db-ib-day-delivery.test.ts`, `db-ib-day-hold.test.ts`, `db-ib-day-notices.test.ts`, `db-ib-fill-many.test.ts`, `db-ib-fill-place.test.ts`, `db-ib-holds-evidence.test.ts`, `db-ib-log-light.test.ts`, `db-ib-log-size.test.ts`, `db-ib-pending-keep.test.ts`, `db-ib-pending.test.ts`, `db-ib-rebook.test.ts`, `db-ib-reverse.test.ts`, `db-ib-sent.test.ts`, `db-ib-settle.test.ts`, `db-ib-settled.test.ts`, `db-ib-sim.test.ts`, `db-ib.test.ts`, `db-intake-reads.test.ts`, `db-migration-0007.test.ts`, `db-migration-0010.test.ts`, `db-migration-0042.test.ts`, `db-migration-0046.test.ts`, `db-migration-0052.test.ts`, `db-move-fills.test.ts`, `db-mr-confirm-checked.test.ts`, `db-mr-run-name.test.ts`, `db-mr-split.test.ts`, `db-notifications.test.ts`, `db-order-reporting.test.ts`, `db-pool-edit.test.ts`, `db-price-bars-days.test.ts`, `db-price-bars-hold.test.ts`, `db-price-bars-isolation.test.ts`, `db-price-bars-outcome.test.ts`, `db-price-bars-release.test.ts`, `db-price-bars-restarted.test.ts`, `db-price-bars-sim.test.ts`, `db-price-bars-split.test.ts`, `db-price-bars-use.test.ts`, `db-price-bars.test.ts`, `db-price-high.test.ts`, `db-price-orders-fills.test.ts`, `db-price-split-pending.test.ts`, `db-price-splits-group.test.ts`, `db-price-splits-owner-insert.test.ts`, `db-price-splits-owner.test.ts`, `db-price-splits.test.ts`, `db-run-scope.test.ts`, `db-run-splits.test.ts`, `db-session-scratch.test.ts`, `db-session-utc.test.ts`, `db-settings-repo.test.ts`, `db-sim-list.test.ts`, `db-sim-rewrite.test.ts`, `db-split-calendar.test.ts`, `db-vision-records.test.ts`, `db-vision-review-kinds.test.ts`, `db-vision-review.test.ts`, `db-vision-samples.test.ts`, `db-vision-summary.test.ts`, `db-vr-confirm-checked.test.ts`, `db-vr-shown-guard.test.ts`, `db-vr.test.ts`, `db.test.ts`
- Docs: `docs/agentic_dev/testing/unit-and-db.md` ("DB-gated suites skip without a database")

**Interfaces:** Produces `export const describeIf` in `apps/server/test/db-gate.ts`: `process.env.TEST_DATABASE_URL ? describe : describe.skip`, with `describe` from `bun:test`. It is read once, when the first suite imports the module, after the preload (`scripts/test-db-session.ts`) has set the variable. Checked by the planner with a throwaway pair of suites on bun 1.4.5: a `describe` taken from a shared module registers each suite in the file that calls it, and the pass and skip counts equal the inline copies' with and without the variable.

- [ ] **Step 1:** Record `bun test` (Task 1's counts; note the skip count) and `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` (pass, skip, fail).
- [ ] **Step 2:** Create `apps/server/test/db-gate.ts` with a one-line doc comment ("`describe` when `TEST_DATABASE_URL` is set, else `describe.skip`: a DB suite skips itself without a database.") and the export.
- [ ] **Step 3:** In each of the 74 files: delete the `const describeIf = …` line, add `import { describeIf } from './db-gate'` after the `bun:test` import, and drop `describe` from the `bun:test` import when `grep -nw describe <file>` then finds only that import. Check: `grep -rl "const describeIf = " apps/server/test | sort` lists exactly `apps/server/test/db-gate.ts` and lane B's four (`db-vision-janitor.test.ts`, `db-vr-identity.test.ts`, `db-vr-pending.test.ts`, `db-vr-records.test.ts`).
- [ ] **Step 4:** `bun run typecheck` → exit 0. `bun test` → 0 fail, the same pass, skip and test counts as Step 1. The DB command of Step 1 → 0 fail, the same pass count.
- [ ] **Step 5: Docs.** In "DB-gated suites skip without a database", "defines its suite with `describeIf = process.env.TEST_DATABASE_URL ? describe : describe.skip`" becomes "defines its suite with `describeIf` (`apps/server/test/db-gate.ts`: `process.env.TEST_DATABASE_URL ? describe : describe.skip`, read once after the preload has set the variable)". The `- Code:` line's `` `apps/server/test/db.test.ts` (`describeIf`), `apps/server/test/bars-db.test.ts` (`describeIf`) `` becomes `` `apps/server/test/db-gate.ts` (`describeIf`) ``. `bun test scripts/agentic-docs.test.ts` → PASS.
  - No other doc line changes, checked with `grep -rn "describeIf\|describe.skip\|self-skip" docs/agentic_dev AGENTS.md README.md`: this section is the only one that names the local pattern. The test matrix in `AGENTS.md` ("each self-skip without `TEST_DATABASE_URL`") and the line in `README.md` ("DB suites self-skip without TEST_DATABASE_URL") stay true, because each file still skips its own suites through the `describeIf` it imports. The matrix's `apps/server/test/db*.test.ts` glob does not take in `db-gate.ts`. The lane does not write `AGENTS.md` or `README.md`.
- [ ] **Step 6:** The assertion check (on the 74 files), the path check and the exclusion check → no output.
- [ ] **Step 7: Commit** `apps/server/test/db-gate.ts`, the 74 files and the doc: `test: the DB suites take describeIf from one module`.

### Task 9: Lane checks and the report

**Files:** none new. Every file the lane touches:
- Created: `apps/web/src/testing/flush.ts`, `apps/web/src/testing/helpers.test.tsx`, `apps/server/test/deferred.test.ts`, `apps/server/test/db-gate.ts`.
- `apps/web/src/testing/`: `dom.ts`, `fillsStub.ts`, `ibSettingsModal.ts`, `mrReviewKit.ts`, `pendingReviewPage.ts`, `runDetail.ts`, `simConfig.ts`, `splitHoldBanner.ts`, `systemNotices.ts`, `vrDialog.ts`, `vrPendingPage.ts`.
- `apps/web/src/`: `App.test.tsx`, `AppBoundary.test.tsx`, `AppIb.test.tsx`, `AppMenu.test.tsx`, `AppVisionReview.test.tsx`, `AppVr.test.tsx`.
- `apps/web/src/components/`: the 11 top-level and 11 `forms/` suites of Task 3, the 26 `ib/` suites of Task 4.
- `apps/web/src/pages/`: the 46 suites of Tasks 5 and 6.
- `apps/server/test/`: `deferred.ts`, the 33 files of Task 7, the 74 files of Task 8 (four files are in both).
- Docs: `docs/agentic_dev/testing/unit-and-db.md` (three sections).

- [ ] **Step 1:** `bun test` → 0 fail, Task 1's counts.
- [ ] **Step 2:** `bun run typecheck` → exit 0.
- [ ] **Step 3:** `bun test scripts/agentic-docs.test.ts` → PASS. `wc -c docs/agentic_dev/testing/unit-and-db.md` → under 18,500.
- [ ] **Step 4:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun test` → 0 fail. Then fix the numbers of the "DB-gated suites skip without a database" sentence to this branch's: the `describeIf` calls (`grep -rho "describeIf(" apps/server/test --include=*.test.ts | wc -l`), the files that call it, the unit run's pass plus skip and the DB run's pass, and their difference as the "(unnamed)" count. `bun test scripts/agentic-docs.test.ts` → PASS. Commit `docs: the DB-gated suites' counts after the helper sweep` (that file only).
- [ ] **Step 5:** `TEST_DATABASE_URL=mysql://root:test@127.0.0.1:3307/st_test bun scripts/e2e.ts` → ends `e2e OK — <n> assertions passed` (one rerun allowed for the known flake #258, recorded). The lane moved no script.
- [ ] **Step 6: The controller's list.** Rerun the residual web check (Task 6 Step 3) and the residual gate check (Task 7 Step 3), plus `grep -rl "const describeIf = process.env" apps/server/test`. Every hit must be in this list or in the "stays" lines; the report gives this list for index plan Task 1 Step 2, rechecked after the merge, because lanes A to C may add or remove copies in these files:
  - `apps/web/src/components/pending/PendingRowActions.test.tsx`, `apps/web/src/pages/IbRunPending.test.tsx`, `apps/web/src/pages/IbRunPendingTab.test.tsx`: `byId` → `byId`.
  - `apps/web/src/components/vr/`: `VrLadders`, `VrPendingKeep`, `VrPendingPanel`, `VrPendingPanelDialog`, `VrPendingPanelStale`, `VrRejectedList`, `VrReview`, `VrSetAsideList` (`.test.tsx`): `byId` → `byId`; `VrCyclesPanel.test.tsx`: `flush` (6 microtask) → `flush`; `VrCreateForm.test.tsx`: `flush` → `flush`, `alertText` (`?? null`) → `alertTextOrNull`; `VrSettingsModal.test.tsx`: `flush` → `flush`, `buttonByText` → `buttonByText`, `alertText` (`?.textContent`) → `alertText`.
  - `apps/web/src/pages/IbRunUpload.test.tsx`: `flush` (6 microtask) → `flush`.
  - `apps/server/test/db-vr-pending.test.ts`: two gates (`release`/`held`, `locked`/`hasLock`) → `deferred()` (G1), `describeIf` → `./db-gate`; `apps/server/test/vr-fakes.test.ts`: one gate (`release`/`held`) → `deferred()` (G1); `apps/server/test/db-vr-records.test.ts`, `apps/server/test/db-vr-identity.test.ts`, `apps/server/test/db-vision-janitor.test.ts`: `describeIf` → `./db-gate`.
  - The new files of lanes A to C (`apps/web/src/components/ib/IbReviewEdit.test.tsx`, `apps/server/test/ib-pending-view-tags.test.ts`, `apps/server/test/ib-view-rows.ts`, `apps/server/test/vr-http-press.ts`, `packages/telegram/test/catalog-entry.ts`): whatever copy the residual checks find in them after the merge.
  - **The planner's measuring scripts**, for the controller to rerun from the merged worktree's root after the merge. They are kept in `/private/var/folders/yq/gll5h8h137z_8nzs1tq3gr1r0000gn/T/opencode/` (outside the repo; they read only):
    - `d-measure.ts <name> <roots…>` groups every definition of a helper name by its normalised body, with counts and files (for example `bun <dir>/d-measure.ts flush apps/web/src`, or `deferred`, `tick`, `byId`, `alertText`, `buttonByText` with `apps/server/test` or `apps/web/src`).
    - `d-loops.ts` lists every `act` wait loop in `apps/web/src`, with the helper it sits in, its round count and its kind (microtask or timer).
    - `d-classify.ts web` and `d-classify.ts server` give, per file, the copies this lane sweeps (wait loops, `byId`, `buttonByText`, `alertText`, gates, ticks, `describeIf`). Each list is split into the files outside lane D's exclusion list and the files inside it. After the merge and the controller's sweep, only the files that stay by design should be left.
    - `d-tables.ts` turns `d-classify.ts web` into "had → becomes" rows, one table per folder. It names the 4 and 5 round copies `flushRounds(n)`, from before the collapse; read those rows as `flush`.
- [ ] **Step 7:** `git log --oneline chore/leftovers-pr3..HEAD` → nine commits. Write the report:
  - the commits and the check results, with the test counts of Task 1 Step 1, Task 1 Step 12 and Step 1 here;
  - Korean strings: none new or changed;
  - files of other lanes wanted: none edited; Step 6's list for the controller;
  - tests whose assertions changed: none; the only `expect(` line edits are the renames `alertText(` → `alertTextOrNull(` (IbCreateForm, IbManualDialogCash, IbManualDialogRatio, IbSplitMergeBanner, IbSim, IbSimRuns) and `byTestId(` → `byId(` (PriceChart, RunPanelsMove, MoveFillsDialog), as the assertion checks showed;
  - the files whose wait got longer under the collapse (a 4 or 5 round microtask copy now `flush()`): `PriceChart`, `VisionReviewFocus`, `VisionSamplePopup`, `VisionSummary`, the four `forms/UploadDialog*`/`useUploadBatch` suites, `forms/EditRunModal`, `forms/EditRunModalClosed`, `IbVisionReview`, `PendingUpload`, `SimErrors` and the five `VisionReview*` page suites (18 files);
  - every batch table row that was not "as planned", every `byId` user kept for its type (Task 2 to 6 check 2), every gate pair left (Task 7 G1's condition);
  - the size of `docs/agentic_dev/testing/unit-and-db.md`.
