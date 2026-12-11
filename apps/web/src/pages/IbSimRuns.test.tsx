// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { ApiError } from '../api.call';
import { NEEDED, ITEM, stubs } from '../testing/ibSimStubs';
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

