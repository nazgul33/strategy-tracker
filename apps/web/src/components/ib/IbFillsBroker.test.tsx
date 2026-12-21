// The two IB views of a booked fill (the Fills tab and a cycle day opened): the source badge of a fill the broker account brought.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbFillDto } from '../../api.ib.types';
import { byId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';
import { IB_RUN_DAY_DETAIL } from '../../testing/ibCycles';
import { IB_CYCLES, IB_FILLS } from '../../testing/ibEntries';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillsPanel } = await import('./IbFillsPanel');
const { IbRunDayDetail } = await import('./IbRunDayDetail');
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

const fill = (id: number, source: IbFillDto['source']): IbFillDto => ({ ...IB_FILLS[0]!, id, source, cycleSeq: 2 });
const FILLS = [fill(31, 'broker'), fill(32, 'capture'), fill(33, 'manual')];

describe('IB broker fill source', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    installFetchStub([
      { url: '/api/ib/runs/5/cycles/3/days/2026-12-01', json: { ...IB_RUN_DAY_DETAIL, fills: FILLS } },
      { url: '/cycles', json: IB_CYCLES },
      { url: '/fills', json: FILLS },
    ]);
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

  const renderPanel = async () => {
    await act(async () =>
      root.render(d(LangProvider, null, d(IbFillsPanel, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onChanged: () => {} }))),
    );
    await flush();
  };
  const renderDay = async () => {
    await act(async () => root.render(d(LangProvider, null, d(IbRunDayDetail, { runId: 5, seq: 3, date: '2026-12-01', onOpenPending: () => {} }))));
    await flush();
  };
  const dayBadges = (id: number) => [...byId(`ibRunDayFill-${id}`)!.querySelector('td')!.querySelectorAll('span')];

  it('an IB broker fill shows the broker badge on the Fills tab', async () => {
    await renderPanel();
    expect(byId('ibFillSource-31')!.textContent).toBe('broker');
    expect(byId('ibFillSource-32')!.textContent).toBe('screenshot');
    expect(byId('ibFillSource-33')).toBeNull();
    expect(byId('ibFillSource-31')!.querySelector('span')!.className).toBe(byId('ibFillSource-32')!.querySelector('span')!.className);
  });

  it('an IB broker fill shows the broker badge in a cycle day', async () => {
    await renderDay();
    expect(dayBadges(31).map((b) => b.textContent)).toEqual(['Buy', 'broker']);
    expect(dayBadges(32).map((b) => b.textContent)).toEqual(['Buy', 'screenshot']);
    expect(dayBadges(33).map((b) => b.textContent)).toEqual(['Buy']);
    expect(dayBadges(31)[1]!.className).toBe(dayBadges(32)[1]!.className);
  });

  it('words the badges in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await renderPanel();
    expect(byId('ibFillSource-31')!.textContent).toBe('증권사');
    await act(async () => root.render(null));
    await renderDay();
    expect(dayBadges(31)[1]!.textContent).toBe('증권사');
  });
});
