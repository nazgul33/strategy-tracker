// IbSettleUndo: the line about the newest settle, the Undo button and its question, the answer, the refusals, and the busy guard.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId } from '../../testing/dom';
import type { IbLastSettleDto } from '../../api.ib.settle.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbSettleUndo } = await import('./IbSettleUndo');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const LAST: IbLastSettleDto = { id: 12, how: 'assumed', days: ['2026-12-07', '2026-12-08'], fills: 3, at: '2026-12-09T14:35:00.000Z', undoable: true, blockedBy: null };
const del = { method: 'DELETE' as const, url: '/api/ib/runs/5/settles/12', status: 200, json: { days: ['2026-12-07', '2026-12-08'], fills: 3, resent: true, delivered: true } as unknown };

describe('IbSettleUndo', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let events: string[];
  let disabled = false;

  const view = (last: IbLastSettleDto) =>
    d(
      LangProvider,
      null,
      d(IbSettleUndo, {
        runId: 5,
        last,
        disabled,
        onBusyChange: (busy: boolean) => events.push(`busy ${busy}`),
        onDone: (r: { resent: boolean }) => events.push(`done ${r.resent}`),
        onFailed: (message: string) => events.push(`failed: ${message}`),
      }),
    );
  const mount = async (last: IbLastSettleDto = LAST) => {
    await act(async () => root.render(view(last)));
    await h.flush();
  };
  const text = (id: string) => byId(id)?.textContent ?? null;

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    del.status = 200;
    del.json = { days: ['2026-12-07', '2026-12-08'], fills: 3, resent: true, delivered: true };
    events = [];
    disabled = false;
    calls = installFetchStub([del]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  it('says what the settle was, for which days and when, and offers Undo', async () => {
    await mount();
    expect(text('ibSettleUndoLine')).toBe('Last settle: Filled as assumed for 2026-12-07, 2026-12-08 (3 fills), 2026-12-09 09:35 ET.');
    expect(text('ibSettleUndoButton')).toBe('Undo');
    expect(byId('ibSettleUndoBlocked')).toBeNull();
  });

  it.each([
    ['manual', 'Edit and book'],
    ['close', 'the cycle end'],
  ] as const)('words a %s settle', async (how, words) => {
    await mount({ ...LAST, how });
    expect(text('ibSettleUndoLine')).toContain(`Last settle: ${words} for`);
  });

  it('asks first, says what it does, and sends nothing on Cancel', async () => {
    await mount();
    await h.clickId('ibSettleUndoButton');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Undo this settle?');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(
      'The 3 fills it booked are deleted and 2026-12-07, 2026-12-08 run on assumed fills again. If the orders of the order day change, they are sent again.',
    );
    await h.clickId('ibSettleUndoCancel');
    expect(h.dialogOpen()).toBe(false);
    expect([...calls]).toEqual([]);
  });

  it('the question of an "Edit and book" settle adds that the fills it deleted do not come back; the other kinds do not say it', async () => {
    await mount({ ...LAST, how: 'manual' });
    await h.clickId('ibSettleUndoButton');
    expect(text('ibSettleUndoManual')).toBe('Any fills this settle deleted do not come back with the Undo: book them again if they belong.');
    await h.clickId('ibSettleUndoCancel');
    for (const how of ['assumed', 'close'] as const) {
      await mount({ ...LAST, how });
      await h.clickId('ibSettleUndoButton');
      expect(byId('ibSettleUndoManual')).toBeNull();
      await h.clickId('ibSettleUndoCancel');
    }
    expect(lookup('ko', 'ib.undo.bodyManual')).toBe('이 확정이 삭제한 체결은 되돌려도 돌아오지 않습니다. 필요한 체결이면 다시 기록하세요.');
  });

  it('deletes the record, closes the question and tells the page what came back', async () => {
    await mount();
    await h.clickId('ibSettleUndoButton');
    await h.clickId('ibSettleUndoConfirm');
    expect([...calls]).toEqual([{ method: 'DELETE', url: '/api/ib/runs/5/settles/12', body: {} }]);
    expect(h.dialogOpen()).toBe(false);
    expect(events).toEqual(['busy true', 'done true', 'busy false']);
  });

  it('on a refusal closes the question and hands the worded error to the page', async () => {
    del.status = 409;
    del.json = { error: 'ib-settle-has-later' };
    await mount();
    await h.clickId('ibSettleUndoButton');
    await h.clickId('ibSettleUndoConfirm');
    expect(h.dialogOpen()).toBe(false);
    expect(events).toEqual(['busy true', 'failed: A fill or correction entered after this settle depends on it. Delete it first.', 'busy false']);
  });

  it.each([
    [409, 'ib-settle-not-latest', 'A newer settle exists. Reload the page.'],
    [
      422,
      'ib-undo-ends-cycle',
      'Undoing this settle would end the cycle: without its fills, the fills booked so far sell every share. Nothing was changed.',
    ],
  ])('words %s %s', async (status, code, words) => {
    del.status = status;
    del.json = { error: code };
    await mount();
    await h.clickId('ibSettleUndoButton');
    await h.clickId('ibSettleUndoConfirm');
    expect(events).toContain(`failed: ${words}`);
    expect(h.dialogOpen()).toBe(false);
  });

  it('the question acts on the settle it was opened for, even when the page brings a newer one meanwhile', async () => {
    await mount();
    await h.clickId('ibSettleUndoButton');
    await act(async () => root.render(view({ ...LAST, id: 13, days: ['2026-12-09'], fills: 1 })));
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('The 3 fills it booked are deleted and 2026-12-07, 2026-12-08 run');
    await h.clickId('ibSettleUndoConfirm');
    expect(calls.map((c) => c.url)).toEqual(['/api/ib/runs/5/settles/12']);
  });

  it('is off while the page is busy with a settle or a row action', async () => {
    disabled = true;
    await mount();
    expect((byId('ibSettleUndoButton') as HTMLButtonElement).disabled).toBe(true);
  });

  it.each([
    ['ended-cycle', 'It cannot be undone: it ended the cycle.'],
    ['later-entry', 'It can no longer be undone: a fill or correction was entered after it.'],
    ['ends-cycle', 'It cannot be undone: without its fills, the fills booked so far would sell every share and end the cycle.'],
    ['books', 'It cannot be undone: without its fills, the other booked fills would leave shares or cash below 0.'],
  ] as const)('%s: shows the reason and no button', async (blockedBy, words) => {
    await mount({ ...LAST, undoable: false, blockedBy });
    expect(text('ibSettleUndoBlocked')).toBe(words);
    expect(byId('ibSettleUndoButton')).toBeNull();
    expect(text('ibSettleUndoLine')).toContain('Last settle:');
  });

  it('words the reasons of a predicted refusal in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    for (const [blockedBy, words] of [
      ['ends-cycle', '되돌릴 수 없습니다. 이 확정의 체결이 없으면 지금까지 기록된 체결만으로 모든 주식이 팔려 사이클이 끝납니다.'],
      ['books', '되돌릴 수 없습니다. 이 확정의 체결이 없으면 나머지 기록된 체결로 주식이나 현금이 0 미만이 됩니다.'],
    ] as const) {
      await mount({ ...LAST, undoable: false, blockedBy });
      expect(text('ibSettleUndoBlocked'), blockedBy).toBe(words);
    }
  });
});
