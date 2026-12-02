// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbSimBody, IbSimDto, IbSimListItemDto } from '../api.ib.sim.types';
import type { BarReadyDto } from '../api.pricebars';
import { IB_SETTINGS } from '../testing/ib';
import { inputByTestId, setInputValue } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { vrDialogHelpers } from '../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ApiError } = await import('../api.call');
const { resetDefaultCostMemo } = await import('../defaultcost');
const { simDefaults, simToday } = await import('../components/ib/sim/ibSimForm');
const { IbSimPage } = await import('./IbSim');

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

const DONE: BarReadyDto = { bars30m: 'done', bars1h: 'done', held: false };
const NEEDED: BarReadyDto = { bars30m: 'needed', bars1h: 'done', held: false };
const ITEM = (id: number, over: Partial<IbSimListItemDto> = {}): IbSimListItemDto => ({
  id, ticker: 'LABU', from: '2025-01-02', to: '2025-12-31', poolCents: 1_000_000, resultCents: 125_050, createdAt: '2026-12-01T10:00:00Z', ...over,
});
const SIM_12 = {
  id: 12, createdAt: '2026-12-01T10:00:00Z', ticker: 'SOXL', from: '2025-03-03', to: '2025-09-30', firstDay: '2025-03-03', lastDay: '2025-09-30',
  settings: { ...IB_SETTINGS, splits: 30, poolCents: 2_500_050, volatilityPpm: 186_700, takeProfitType: 'loc', compounding: true },
  costPpm: 1_050,
} as unknown as IbSimDto;

interface Pending<T> { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void }
function pending<T>(): Pending<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

function stubs() {
  const log: string[] = [];
  const bodies: IbSimBody[] = [];
  let lists: IbSimListItemDto[][] = [[]];
  let listCalls = 0;
  let ready: BarReadyDto | Error = DONE;
  const daily = { next: undefined as Pending<{ ok: true; count: number }> | undefined };
  const run = { next: undefined as Pending<{ id: number }> | undefined };
  return {
    log,
    bodies,
    setLists: (...l: IbSimListItemDto[][]) => (lists = l),
    setReady: (r: BarReadyDto | Error) => (ready = r),
    listCalls: () => listCalls,
    daily,
    run,
    bars: {
      ready: async (ticker: string) => {
        log.push(`ready ${ticker}`);
        if (ready instanceof Error) throw ready;
        return ready;
      },
      collect: async (ticker: string, size: '30m' | '1h') => {
        log.push(`collect ${ticker} ${size}`);
        return { ok: true as const, count: 3 };
      },
    },
    sims: {
      list: async () => {
        listCalls += 1;
        return lists[Math.min(listCalls - 1, lists.length - 1)]!;
      },
      get: async (id: number) => {
        log.push(`get ${id}`);
        if (id !== 12) throw new ApiError(404, 'not-found');
        return SIM_12;
      },
      dailyPrices: (b: { ticker: string; from: string; to: string }) => {
        log.push(`daily ${b.ticker} ${b.from} ${b.to}`);
        daily.next = pending();
        return daily.next.promise;
      },
      run: (b: IbSimBody) => {
        log.push(`run ${b.ticker}`);
        bodies.push(b);
        run.next = pending();
        return run.next.promise;
      },
      remove: async (id: number) => {
        log.push(`remove ${id}`);
      },
    },
  };
}

describe('IbSimPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const today = simToday();
  const defaults = simDefaults(today);

  const mount = async (s: ReturnType<typeof stubs>, again?: number) => {
    await act(async () => root.render(d(IbSimPage, { again, bars: s.bars, sims: s.sims })));
    await h.flush();
  };
  const type = (id: string, value: string) => act(async () => setInputValue(inputByTestId(id), value));
  const fill = async (over: Record<string, string> = {}) => {
    const values: Record<string, string> = { ibSimTicker: 'labu', ibPoolInput: '10000', ...over };
    for (const [id, value] of Object.entries(values)) await type(id, value);
  };
  const submit = async () => {
    await act(async () => (document.querySelector('[data-testid="ibSimRun"]') as HTMLElement).click());
    await h.flush();
  };
  const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? null;
  const page = () => document.querySelector('[data-testid="ib-sim-page"]')!;
  const rows = () => [...document.querySelectorAll('[data-testid^="ibSimRow-"]')];

  beforeEach(() => {
    resetDefaultCostMemo();
    installFetchStub([{ url: '/api/settings', json: { defaultCostPpm: 700 } }]);
    window.location.hash = '#/ib/sim';
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    window.location.hash = '';
  });

  it('a ready ticker runs daily prices and the sim behind the busy button and opens the result', async () => {
    const s = stubs();
    await mount(s);
    expect(page().querySelector('h1')!.textContent).toBe('Infinite Buying simulation');
    expect(inputByTestId('ibSimFrom').value).toBe(defaults.from);
    expect(inputByTestId('ibSimTo').value).toBe(defaults.to);
    await fill();
    await submit();
    expect(s.log).toEqual(['ready LABU', `daily LABU ${defaults.from} ${defaults.to}`]);
    const btn = document.querySelector('[data-testid="ibSimRun"]') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    await act(async () => s.daily.next!.resolve({ ok: true, count: 400 }));
    await h.flush();
    expect(s.log.at(-1)).toBe('run LABU');
    expect(s.bodies[0]).toEqual({
      ticker: 'LABU', from: defaults.from, to: defaults.to, ...IB_SETTINGS, splits: 40, poolCents: 1_000_000, volatilityPpm: 150_000, takeProfitPpm: 150_000,
      takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30,
      compounding: false, costPpm: 700,
    });
    expect((document.querySelector('[data-testid="ibSimRun"]') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => s.run.next!.resolve({ id: 21 }));
    await h.flush();
    expect(window.location.hash).toBe('#/ib/sim/21');
  });

  it('a ticker that needs candles opens the popup with the steps ready says', async () => {
    const s = stubs();
    s.setReady(NEEDED);
    await mount(s);
    await fill();
    await submit();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Getting LABU ready');
    expect(document.querySelector('[data-testid="ibSimStep-30m"]')).not.toBeNull();
    expect(s.log).toContain('collect LABU 30m');
    expect(document.querySelector('[data-testid="ibSimStep-1h"]')!.getAttribute('data-state')).toBe('done');
  });

  it('a held ticker is refused on the form with its reason', async () => {
    const s = stubs();
    s.setReady({ ...DONE, held: true });
    await mount(s);
    await fill();
    await submit();
    expect(alertText()).toBe('This ticker\'s candles are stopped. Decide on the Settings page ("Needs your decision").');
    expect(s.log).toEqual(['ready LABU']);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('a failure of the sim request without a popup is worded on the form', async () => {
    const s = stubs();
    await mount(s);
    await fill();
    await submit();
    await act(async () => s.daily.next!.resolve({ ok: true, count: 400 }));
    await h.flush();
    await act(async () => s.run.next!.reject(new ApiError(409, 'not-enough-bars')));
    await h.flush();
    expect(alertText()).toBe('The price provider has no daily prices in this range.');
    expect((document.querySelector('[data-testid="ibSimRun"]') as HTMLButtonElement).disabled).toBe(false);
    expect(window.location.hash).toBe('#/ib/sim');
  });

  it('a failure of the daily prices is worded on the form and the sim is not asked', async () => {
    const s = stubs();
    await mount(s);
    await fill();
    await submit();
    await act(async () => s.daily.next!.reject(new ApiError(404, 'unknown-symbol')));
    await h.flush();
    expect(alertText()).toBe('The price provider does not know this symbol.');
    expect(s.log.some((l) => l.startsWith('run'))).toBe(false);
  });

  it('the list shows the stored sims newest first; delete asks once and reads the list again', async () => {
    const s = stubs();
    s.setLists([ITEM(9, { resultCents: -5_000 }), ITEM(4)], [ITEM(4)]);
    await mount(s);
    expect(document.body.textContent).toContain('Stored simulations');
    expect(rows().map((r) => r.getAttribute('data-testid'))).toEqual(['ibSimRow-9', 'ibSimRow-4']);
    const first = rows()[0]!;
    expect(first.querySelector('a')!.getAttribute('href')).toBe('#/ib/sim/9');
    expect(first.textContent).toContain('LABU');
    expect(first.textContent).toContain('2025-01-02 → 2025-12-31');
    expect(first.textContent).toContain('$10,000.00');
    expect(first.textContent).toContain('-$50.00');
    expect(rows()[1]!.textContent).toContain('+$1,250.50');

    await act(async () => (document.querySelector('[data-testid="ibSimDelete-9"]') as HTMLElement).click());
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Delete simulation #9? This cannot be undone.');
    expect(s.log).not.toContain('remove 9');
    await act(async () => (document.querySelector('[data-testid="ibSimDeleteConfirm"]') as HTMLElement).click());
    await h.flush();
    expect(s.log.filter((l) => l === 'remove 9')).toHaveLength(1);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(rows().map((r) => r.getAttribute('data-testid'))).toEqual(['ibSimRow-4']);
  });

  it('an empty list says so', async () => {
    const s = stubs();
    await mount(s);
    expect(document.body.textContent).toContain('No simulation is stored yet.');
  });

  it('Cancel in the popup while the sim runs: the list is read again when that request ends and shows the new sim', async () => {
    const s = stubs();
    s.setReady(NEEDED);
    s.setLists([], [ITEM(30)]);
    let finish!: (v: { id: number }) => void;
    const ran = new Promise<{ id: number }>((res) => (finish = res));
    s.sims.dailyPrices = async () => ({ ok: true, count: 1 });
    s.sims.run = () => ran;
    await mount(s);
    await fill();
    await submit();
    expect(document.querySelector('[data-testid="ibSimStep-sim"]')!.getAttribute('data-state')).toBe('running');
    const before = s.listCalls();
    const cancel = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Cancel') as HTMLElement;
    await act(async () => cancel.click());
    await h.flush();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(s.listCalls()).toBe(before);
    expect(rows()).toHaveLength(0);
    await act(async () => finish({ id: 30 }));
    await h.flush();
    expect(s.listCalls()).toBe(before + 1);
    expect(rows().map((r) => r.getAttribute('data-testid'))).toEqual(['ibSimRow-30']);
    expect(window.location.hash).toBe('#/ib/sim');
  });

  it('Close in the popup with nothing running reads the list at once', async () => {
    const s = stubs();
    s.setReady(NEEDED);
    s.bars.collect = async () => {
      throw new ApiError(502, 'try-again');
    };
    await mount(s);
    await fill();
    await submit();
    const before = s.listCalls();
    const close = [...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent === 'Close') as HTMLElement;
    await act(async () => close.click());
    await h.flush();
    expect(s.listCalls()).toBe(before + 1);
  });

  it("again=12 fills the form with sim 12's ticker, range, settings and cost", async () => {
    const s = stubs();
    await mount(s, 12);
    expect(s.log).toContain('get 12');
    expect(inputByTestId('ibSimTicker').value).toBe('SOXL');
    expect(inputByTestId('ibSimFrom').value).toBe('2025-03-03');
    expect(inputByTestId('ibSimTo').value).toBe('2025-09-30');
    expect(inputByTestId('ibPoolInput').value).toBe('25000.50');
    expect((document.querySelector('[data-testid="ibSplitsSelect"]') as HTMLSelectElement).value).toBe('30');
    expect(inputByTestId('ibVolatilityInput').value).toBe('18.67');
    expect(inputByTestId('ibTakeProfitInput').value).toBe('20');
    expect((document.querySelector('[data-testid="ibTakeProfitTypeSelect"]') as HTMLSelectElement).value).toBe('loc');
    expect(inputByTestId('ibCompoundingInput').checked).toBe(true);
    expect(inputByTestId('ibCostInput').value).toBe('0.105');
  });

  it('again for a sim that is gone says so on the form and leaves the defaults', async () => {
    const s = stubs();
    await mount(s, 99);
    expect(alertText()).not.toBeNull();
    expect(inputByTestId('ibSimFrom').value).toBe(defaults.from);
  });

  it('the client checks stop a bad ticker and a bad range before any request', async () => {
    const s = stubs();
    await mount(s);
    await fill({ ibSimTicker: 'TQ QQ' });
    await submit();
    expect(alertText()).toBe('Enter a 1–10 character ticker.');
    await fill({ ibSimTicker: 'labu', ibSimFrom: '2020-01-02' });
    await submit();
    expect(alertText()).toBe('From must be within the last 730 days.');
    await fill({ ibSimFrom: defaults.from, ibSimTo: today });
    await submit();
    expect(alertText()).toBe('To must be the last finished trading day or earlier.');
    await fill({ ibSimTo: defaults.to, ibSimFrom: defaults.to, ibPoolInput: 'abc' });
    await submit();
    expect(alertText()).not.toBeNull();
    await fill({ ibPoolInput: '10000', ibCostInput: 'x' });
    await submit();
    expect(alertText()).toBe('Cost must be a percent with at most 3 decimals (0 to 100)');
    expect(s.log).toEqual([]);
  });
});
