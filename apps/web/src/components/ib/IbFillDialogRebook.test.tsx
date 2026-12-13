// IbFillDialog: a write refused 422 `ib-fill-after-cycle-end` that can move the later fills (`movable`) is sent again at once with `rebookLater`;
// the one cycle-end warning that answers names the fills that move. An add, an edit and a delete.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { IB_FILLS } from '../../testing/ibEntries';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbFillDialog } = await import('./IbFillDialog');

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

const post = { method: 'POST' as const, url: '/fills', status: 201, json: { id: 13 } as unknown };
const put = { method: 'PUT' as const, url: '/fills/', status: 204, json: undefined as unknown };
const del = { method: 'DELETE' as const, url: '/fills/', status: 204, json: undefined as unknown };
const routes = { post, put, del };
type Route = keyof typeof routes;
type Answer = [status: number, json: unknown];

const AFTER_END = { error: 'ib-fill-after-cycle-end', endsOn: '2026-12-09', later: [31, 32], movable: true };
const ENDS = { ...CYCLE_ENDS_BODY, later: [31, 32] };
const LATER_LINE = '2 later fill(s) dated on or after 2026-12-10 move into cycle 3 with this change, keeping their dates, prices and fees.';

describe('IbFillDialog rebook of the later fills', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let closed = 0;
  let saved = 0;

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(
        d(IbFillDialog, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onClose: () => (closed += 1), onSaved: () => (saved += 1), ...props }),
      ),
    );
    await h.flush();
  };
  const cycleEnd = () => document.querySelector('[data-testid="ibCycleEnd"]');
  const lost = () => document.querySelector('[data-testid="ibEarlyLoss"]');
  const flags = (n: number) => calls[n]!.body as Record<string, unknown>;
  // The answers of the route in order; the last one stays.
  const answers = (route: Route, list: Answer[]) => {
    let n = -1;
    Object.defineProperty(routes[route], 'status', { configurable: true, enumerable: true, get: () => list[Math.min(++n, list.length - 1)]![0] });
    Object.defineProperty(routes[route], 'json', { configurable: true, enumerable: true, get: () => list[Math.min(n, list.length - 1)]![1] });
  };
  const allow = (route: Route) => {
    Object.defineProperty(routes[route], 'status', { configurable: true, enumerable: true, writable: true, value: route === 'post' ? 201 : 204 });
    Object.defineProperty(routes[route], 'json', { configurable: true, enumerable: true, writable: true, value: route === 'post' ? { id: 13 } : undefined });
  };
  const press = async (route: Route) => {
    if (route === 'post') {
      await h.type('ibFillSharesInput', '3');
      await h.type('ibFillPriceInput', '71.80');
      await h.submit();
    } else if (route === 'put') await h.click('Save');
    else await h.click('Delete for real');
  };
  const props = (route: Route) => (route === 'post' ? {} : route === 'put' ? { fill: IB_FILLS[0] } : { fill: IB_FILLS[1], startOnDelete: true });

  beforeEach(() => {
    for (const route of ['post', 'put', 'del'] as const) allow(route);
    closed = 0;
    saved = 0;
    calls = installFetchStub([post, put, del]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  for (const route of ['post', 'put', 'del'] as const) {
    const what = { post: 'an add', put: 'an edit', del: 'a delete' }[route];

    it(`${what}: the movable refusal is sent again at once with rebookLater and no token; the one warning names the moved fills and Accept sends both`, async () => {
      await mount(props(route));
      answers(route, [[422, AFTER_END], [409, ENDS]]);
      await press(route);
      expect(calls).toHaveLength(2);
      expect(flags(0).rebookLater).toBeUndefined();
      expect(flags(1).rebookLater).toBe(true);
      expect(flags(1).acceptCycleEnd).toBeUndefined();
      expect(calls[1]!.method).toBe(calls[0]!.method);
      expect(calls[1]!.url).toBe(calls[0]!.url);
      expect(cycleEnd()).not.toBeNull();
      expect(document.querySelector('[data-testid="ibCycleEndLater"]')!.textContent).toBe(LATER_LINE);
      expect(h.errorText()).toBeNull();
      expect([saved, closed]).toEqual([0, 0]);
      allow(route);
      await h.click('Accept');
      expect(calls).toHaveLength(3);
      expect(flags(2).rebookLater).toBe(true);
      expect(flags(2).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
      expect([saved, closed]).toEqual([1, 1]);
    });

    it(`${what}: Cancel at the warning writes nothing more`, async () => {
      await mount(props(route));
      answers(route, [[422, AFTER_END], [409, ENDS]]);
      await press(route);
      await h.click('Cancel', cycleEnd()!);
      expect(calls).toHaveLength(2);
      expect(cycleEnd()).toBeNull();
      expect([saved, closed]).toEqual([0, 0]);
      expect(h.errorText()).toBeNull();
    });
  }

  it('a refusal that cannot move the fills is worded in the dialog and is not sent again', async () => {
    await mount(props('put'));
    answers('put', [[422, { ...AFTER_END, movable: false }]]);
    await press('put');
    expect(calls).toHaveLength(1);
    expect(h.errorText()).toContain('those fills cannot be moved into the next cycle from here');
    answers('put', [[422, { error: 'ib-fill-after-cycle-end', endsOn: '2026-12-09', later: [31] }]]);
    await h.click('Save');
    expect(calls).toHaveLength(2);
    expect(cycleEnd()).toBeNull();
  });

  it('a second end the moved fills would make is worded with its date and nothing more is sent', async () => {
    await mount(props('put'));
    answers('put', [[422, AFTER_END], [422, { error: 'ib-rebook-ends-next-cycle', endsOn: '2026-12-11' }]]);
    await press('put');
    expect(calls).toHaveLength(2);
    expect(cycleEnd()).toBeNull();
    expect(h.errorText()).toContain('would end that cycle too, on 2026-12-11. Nothing was changed.');
    expect([saved, closed]).toEqual([0, 0]);
  });

  it('a refusal after the repeat is worded and not repeated again: no loop', async () => {
    await mount(props('put'));
    answers('put', [[422, AFTER_END]]);
    await press('put');
    expect(calls).toHaveLength(2);
    expect(flags(1).rebookLater).toBe(true);
    expect(h.errorText()).toContain('those fills cannot be moved into the next cycle from here');
    await h.flush();
    expect(calls).toHaveLength(2);
  });

  it('an early-loss refusal after the repeat is retried with both flags', async () => {
    await mount(props('put'));
    answers('put', [[422, AFTER_END], [409, { error: 'ib-early-sale-lost', dates: ['2026-12-09'] }]]);
    await press('put');
    expect(lost()).not.toBeNull();
    allow('put');
    await h.click('Save anyway');
    expect(calls).toHaveLength(3);
    expect(flags(2).rebookLater).toBe(true);
    expect(flags(2).acceptEarlyLoss).toBe(true);
    expect([saved, closed]).toEqual([1, 1]);
  });
});
