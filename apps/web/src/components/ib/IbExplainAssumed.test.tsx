// IbExplain: the steps of an assumed day are listed, in the language of the viewer, with the unflagged and the flagged day.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbExplainStep } from '../../api.ib.types';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbExplain } = await import('./IbExplain');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const STEPS: IbExplainStep[] = [
  { code: 'assumed-day', params: { date: '2026-12-09', close: '31.02', high: '31.80', filled: 1, notFilled: 2, uncertain: 1, notPlaced: 0, flag: '' } },
  { code: 'assumed-fill', params: { date: '2026-12-09', side: 'buy', type: 'loc', kind: 'main', shares: 12, price: '31.40', fillPrice: '31.02' } },
  { code: 'assumed-uncertain', params: { date: '2026-12-09', kind: 'take-profit', shares: 75, price: '36.20', high: '31.80' } },
  { code: 'assumed-day', params: { date: '2026-12-10', close: '', high: '', filled: 0, notFilled: 0, uncertain: 0, notPlaced: 0, flag: 'no-close' } },
  { code: 'mode', params: { kind: 'first-half' } },
];

describe('IbExplain assumed steps', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const lines = async () => {
    await act(async () => root.render(d(LangProvider, null, d(IbExplain, { steps: STEPS }))));
    return [...container.querySelectorAll('li')].map((li) => li.textContent ?? '');
  };

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem('st-lang');
  });

  it('lists one line per step in order', async () => {
    expect(await lines()).toEqual([
      '2026-12-09: fills not booked. Assumed from the close $31.02: 1 filled, 2 not filled, 1 uncertain, 0 not placed.',
      '2026-12-09: Buy Limit on close (LOC) 12 @ $31.40 (Main buy) is assumed filled at $31.02.',
      '2026-12-09: Take profit 75 @ $36.20: the stored prices do not show it reached while the order was live; assumed not filled.',
      "2026-12-10: No close is stored for that day. Nothing is assumed; book that day's fills.",
      'Mode: First half.',
    ]);
  });

  it('lists them in Korean with nothing left unwritten', async () => {
    localStorage.setItem('st-lang', 'ko');
    const out = await lines();
    expect(out).toHaveLength(5);
    for (const text of out) expect(text).not.toMatch(/[{}]|ib\./);
    expect(out[3]).toBe('2026-12-10: 그날의 종가가 저장되어 있지 않습니다. 아무것도 가정하지 않습니다. 그날의 체결을 기록하세요.');
  });
});
