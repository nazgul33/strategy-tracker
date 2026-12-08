// IbSettleUndo: the two reasons the server predicts for an Undo it would refuse (`ends-cycle`, `books`), in English and Korean.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbLastSettleDto } from '../../api.ib.settle.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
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

const LAST: IbLastSettleDto = { id: 12, how: 'assumed', days: ['2026-12-07'], fills: 3, at: '2026-12-09T14:35:00.000Z', undoable: false, blockedBy: null };

describe('IbSettleUndo blocked by a predicted refusal', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async (blockedBy: IbLastSettleDto['blockedBy']) => {
    await act(async () =>
      root.render(
        d(LangProvider, null, d(IbSettleUndo, { runId: 5, last: { ...LAST, blockedBy }, disabled: false, onBusyChange: () => {}, onDone: () => {} })),
      ),
    );
    await h.flush();
  };
  const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    installFetchStub([]);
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

  it.each([
    ['ends-cycle', 'It cannot be undone: without its fills, the fills booked so far would sell every share and end the cycle.'],
    ['books', 'It cannot be undone: without its fills, the other booked fills would leave shares or cash below 0.'],
  ] as const)('%s in English: the reason and no button', async (blockedBy, words) => {
    await mount(blockedBy);
    expect(text('ibSettleUndoBlocked')).toBe(words);
    expect(document.querySelector('[data-testid="ibSettleUndoButton"]')).toBeNull();
  });

  it.each([
    ['ends-cycle', '되돌릴 수 없습니다. 이 확정의 체결이 없으면 지금까지 기록된 체결만으로 모든 주식이 팔려 사이클이 끝납니다.'],
    ['books', '되돌릴 수 없습니다. 이 확정의 체결이 없으면 나머지 기록된 체결로 주식이나 현금이 0 미만이 됩니다.'],
  ] as const)('%s in Korean: the reason', async (blockedBy, words) => {
    localStorage.setItem('st-lang', 'ko');
    await mount(blockedBy);
    expect(text('ibSettleUndoBlocked')).toBe(words);
  });
});
