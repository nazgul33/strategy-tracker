// MrFillTable: the source badge of a fill the broker account brought.
// react-dom/client must load AFTER GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { FillDto } from '../../api';
import { fillSourceTone } from '../../viewmodels';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrFillTable } = await import('./FillTable');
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

const fill = (id: number, source: FillDto['source']): FillDto => ({
  id, runId: 7, ticker: 'TQQQ', side: 'sell', bucketIdx: 2, shares: 6, price: '600000', fee: 5, source, filledOn: '2026-12-18', createdAt: '2026-12-18T21:20:00Z',
});

describe('MrFillTable broker source', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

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

  const render = () => act(async () => root.render(d(LangProvider, null, d(MrFillTable, { fills: [fill(1, 'broker'), fill(2, 'capture'), fill(3, 'manual')] }))));
  const sourceCells = () => [...container.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[6]!);

  it('an MR broker fill shows the broker badge', async () => {
    await render();
    expect(sourceCells().map((td) => td.textContent)).toEqual(['broker', 'Capture', 'manual']);
    // Read by a machine, like a screenshot's: the same tone, and not a typed fill's warning.
    expect(fillSourceTone('broker')).toBe('success');
    const [broker, capture, manual] = sourceCells().map((td) => td.querySelector('span')!.className);
    expect(broker).toBe(capture);
    expect(broker).not.toBe(manual);
  });

  it('words the badge in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render();
    expect(sourceCells()[0]!.textContent).toBe('증권사');
  });
});
