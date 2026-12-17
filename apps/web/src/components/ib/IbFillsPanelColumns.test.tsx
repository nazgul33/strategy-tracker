// IbFillsPanel: the order price and the place in the day of each fill.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbFillDto } from '../../api.ib.types';
import { IB_CYCLES, IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillsPanel } = await import('./IbFillsPanel');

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

const fill = (id: number, over: Partial<IbFillDto>): IbFillDto => ({ ...IB_FILLS[0]!, id, cycleSeq: 2, ...over });
const panelProps = { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc' as const, onChanged: () => {} };

describe('IbFillsPanel order price and place columns', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let fills: IbFillDto[];

  const mount = async () => {
    await act(async () => root.render(d(IbFillsPanel, panelProps)));
    await h.flush();
  };
  const heads = () => [...container.querySelectorAll('thead th')].map((th) => th.textContent);
  const cells = (row: number) => [...container.querySelectorAll('tbody tr')[row]!.querySelectorAll('td')].map((td) => td.textContent ?? '');
  const place = (id: number) => document.querySelector(`[data-testid="ibFillPlace-${id}"]`)!;

  beforeEach(() => {
    fills = [
      fill(41, { side: 'sell', orderKind: 'take-profit', dayPart: 'before-close', orderPrice: '608650' }),
      fill(42, { dayPart: 'close' }),
      fill(43, { dayPart: 'after-close', orderPrice: null }),
    ];
    installFetchStub([
      { url: '/cycles', json: IB_CYCLES },
      {
        url: '/fills',
        get json() {
          return fills;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('heads the table with the order price after the fee and the place after the order', async () => {
    await mount();
    expect(heads()).toEqual(['Date', 'Side', 'Shares', 'Price', 'Fee', 'Order price', 'Row', 'Filled', 'Actions']);
  });

  it('says where in its day each fill is, the usual place muted', async () => {
    await mount();
    expect([41, 42, 43].map((id) => place(id).textContent)).toEqual(['before the close', 'at the close', 'after the close']);
    expect(place(42).closest('td')!.className).toContain('text-muted-foreground');
    expect(place(41).closest('td')!.className).not.toContain('text-muted-foreground');
    expect(place(41).closest('td')!.className).toContain('whitespace-nowrap');
  });

  it('shows the order price unrounded, and an empty cell for a fill with none', async () => {
    await mount();
    expect([0, 1, 2].map((row) => cells(row)[5])).toEqual(['$60.865', '$71.80', '']);
  });

  it('words the two heads and the places in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    try {
      const { LangProvider } = await import('../../i18n');
      await act(async () => root.render(d(LangProvider, null, d(IbFillsPanel, panelProps))));
      await h.flush();
      expect([heads()[5], heads()[7]]).toEqual(['주문가', '체결 시점']);
      expect([41, 42, 43].map((id) => place(id).textContent)).toEqual(['장 마감 전', '장 마감 시', '장 마감 후']);
    } finally {
      localStorage.removeItem('st-lang');
    }
  });
});
