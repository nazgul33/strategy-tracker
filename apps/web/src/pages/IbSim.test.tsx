// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { ApiError } from '../api.call';
import { DONE, NEEDED, stubs } from '../testing/ibSimStubs';
import { IB_SETTINGS } from '../testing/ib';
import { inputByTestId, setInputValue } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { vrDialogHelpers } from '../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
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

  it('the run body carries the reverse threshold in tenths when typed', async () => {
    const s = stubs();
    await mount(s);
    await act(async () => {
      const select = document.querySelector('[data-testid="ibSplitsSelect"]') as HTMLSelectElement;
      select.value = '20';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await fill({ ibReverseAboveInput: '17.4' });
    await submit();
    await act(async () => s.daily.next!.resolve({ ok: true, count: 400 }));
    await h.flush();
    expect(s.bodies[0]).toMatchObject({ splits: 20, reverseAboveTenths: 174 });
  });

  it('the run body has no reverse threshold key for an empty field', async () => {
    const s = stubs();
    await mount(s);
    await fill();
    await submit();
    await act(async () => s.daily.next!.resolve({ ok: true, count: 400 }));
    await h.flush();
    expect('reverseAboveTenths' in s.bodies[0]!).toBe(false);
  });

  it('a threshold outside the splits is refused before any request', async () => {
    const s = stubs();
    await mount(s);
    await fill({ ibReverseAboveInput: '40' });
    await submit();
    expect(s.log).toEqual([]);
    expect(alertText()).toBe('Reverse mode starts above T: a number with one decimal, at least half the splits and below the splits (for 20 splits: 10.0 to 19.9), or empty.');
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
});
