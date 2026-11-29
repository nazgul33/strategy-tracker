// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { IB_CYCLES, IB_LATER_SPLIT } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbCyclesPanel } = await import('./IbCyclesPanel');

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

const list = { url: '/cycles', status: 200, json: IB_CYCLES as unknown };

describe('IbCyclesPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = async () => {
    await act(async () => root.render(null));
    await act(async () => root.render(d(IbCyclesPanel, { runId: 5, costPpm: 700, today: '2026-12-09', onChanged: () => {} })));
    await h.flush();
  };
  const trs = () => [...container.querySelectorAll('tbody tr')];
  const rows = () => trs().map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));

  beforeEach(async () => {
    list.status = 200;
    list.json = IB_CYCLES;
    installFetchStub([list]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await mount();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('lists the cycles newest first with their own fee rate', () => {
    expect([...container.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual([
      'Cycle',
      'Start',
      'End',
      'Pool',
      'Surplus',
      'Splits',
      'Accepted volatility range',
      'Fee rate',
      'Fees',
      'Realized profit or loss',
    ]);
    expect(rows()).toEqual([
      ['2', '2026-12-03', '—', '$10,000.00', '$0.00', '20', '20%', '0.070%', '$0.15', '—'],
      ['1', '2026-11-02', '2026-12-02', '$8,000.00', '$123.45', '40', '15%', '0.025%', '$12.34', '-$56.78'],
    ]);
  });

  it('shows — for the realized result of a cycle that has not ended, even with a number on the wire', async () => {
    list.json = [{ ...IB_CYCLES[0]!, realizedCents: 4_200 }];
    await mount();
    expect(rows()[0]![9]).toBe('—');
  });

  it('tones a loss as a loss and a gain as a gain', async () => {
    list.json = [{ ...IB_CYCLES[1]!, id: 3, seq: 3, realizedCents: 7_800 }, IB_CYCLES[1]];
    await mount();
    const tone = (i: number) => trs()[i]!.querySelectorAll('td')[9]!.className;
    expect(rows()[0]![9]).toBe('+$78.00');
    expect(tone(0)).toContain('text-positive');
    expect(tone(1)).toContain('text-destructive');
  });

  it('an ended cycle with a later split shows the remark under its row; the open cycle shows none', async () => {
    list.json = [IB_CYCLES[0], { ...IB_CYCLES[1]!, laterSplits: [IB_LATER_SPLIT] }];
    await mount();
    expect(trs().map((tr) => tr.getAttribute('data-testid'))).toEqual([null, null, 'ibCycleLaterSplits-1']);
    expect(rows()[1]![0]).toBe('1');
    expect(rows()[2]).toEqual(['The stock split 2-for-1 on 2026-12-05, after this cycle. Prices and share counts here are as they were then.']);
    expect(trs()[2]!.querySelector('td')!.getAttribute('colspan')).toBe(String(container.querySelectorAll('thead th').length));
  });

  it('gives each later split its own line, oldest first', async () => {
    list.json = [{ ...IB_CYCLES[1]!, laterSplits: [{ effectiveOn: '2027-03-01', ratioNum: 1, ratioDen: 4 }, IB_LATER_SPLIT] }];
    await mount();
    expect([...trs()[1]!.querySelectorAll('p')].map((p) => p.textContent)).toEqual([
      'The stock split 2-for-1 on 2026-12-05, after this cycle. Prices and share counts here are as they were then.',
      'The stock split 1-for-4 on 2027-03-01, after this cycle. Prices and share counts here are as they were then.',
    ]);
  });

  it('shows an empty note', async () => {
    list.json = [];
    await mount();
    expect(container.textContent).toContain('No cycles yet.');
    expect(document.querySelector('table')).toBeNull();
  });

  it('shows the error with Retry', async () => {
    list.status = 500;
    list.json = { error: 'boom' };
    await mount();
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    list.status = 200;
    list.json = IB_CYCLES;
    await h.click('Retry');
    expect(rows()).toHaveLength(2);
  });
});
