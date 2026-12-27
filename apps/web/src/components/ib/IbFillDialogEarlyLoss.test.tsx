// IbFillDialog: the early-loss step (409 `ib-early-sale-lost`), and the cycle-end acceptance sent again after it (a 409 `ib-cycle-ends` to that,
// the run changed meanwhile, opens the warning headed by the changed line).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { IB_FILLS } from '../../testing/ibEntries';
import { lookup } from '../../i18n/catalog';
import { byId } from '../../testing/dom';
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

const LOST = { error: 'ib-early-sale-lost', dates: ['2026-12-09', '2026-12-10'] };
const LOST_TEXT = "This change makes the take-profit assumed for 2026-12-09, 2026-12-10 no longer fit the run's fills: it would stop counting.";
const NEW_TOKEN = 'fedcba987654';

describe('IbFillDialog early loss', () => {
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
  const step = () => document.querySelector('[data-testid="ibEarlyLoss"]');
  const cycleEnd = () => document.querySelector('[data-testid="ibCycleEnd"]');
  const flags = (n: number) => calls[n]!.body as Record<string, unknown>;
  const refuseLost = (route: Route) => {
    routes[route].status = 409;
    routes[route].json = LOST;
  };
  const allow = (route: Route) => {
    routes[route].status = route === 'post' ? 201 : 204;
    routes[route].json = route === 'post' ? { id: 13 } : undefined;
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
    const anyway = route === 'del' ? 'Delete anyway' : 'Save anyway';

    it(`${what}: a 409 ib-early-sale-lost shows the step with the dates and ${anyway} sends the same request with acceptEarlyLoss`, async () => {
      await mount(props(route));
      refuseLost(route);
      await press(route);
      expect(calls).toHaveLength(1);
      expect(flags(0).acceptEarlyLoss).toBeUndefined();
      expect(step()!.textContent).toContain(LOST_TEXT);
      expect(h.findButton(anyway, step()!)).toBeDefined();
      expect(h.errorText()).toBeNull();
      expect([saved, closed]).toEqual([0, 0]);
      allow(route);
      await h.click(anyway);
      expect(calls).toHaveLength(2);
      expect(calls[1]!.method).toBe(calls[0]!.method);
      expect(calls[1]!.url).toBe(calls[0]!.url);
      expect({ ...flags(1), acceptEarlyLoss: undefined }).toEqual({ ...flags(0), acceptEarlyLoss: undefined });
      expect(flags(1).acceptEarlyLoss).toBe(true);
      expect(flags(1).acceptCycleEnd).toBeUndefined();
      expect(step()).toBeNull();
      expect([saved, closed]).toEqual([1, 1]);
    });
  }

  it('an add: Cancel at the step saves nothing and leaves the dialog as it was', async () => {
    await mount();
    refuseLost('post');
    await press('post');
    await h.click('Cancel', step()!);
    expect(calls).toHaveLength(1);
    expect(step()).toBeNull();
    expect([saved, closed]).toEqual([0, 0]);
    expect(h.errorText()).toBeNull();
    expect(h.value('ibFillSharesInput')).toBe('3');
  });

  it('a failure of the accepted request is worded in the dialog and closes the step', async () => {
    await mount(props('post'));
    refuseLost('post');
    await press('post');
    post.status = 422;
    post.json = { error: 'ib-settle-first' };
    await h.click('Save anyway');
    expect(step()).toBeNull();
    expect(h.errorText()).toContain('Settle the assumed days');
    expect([saved, closed]).toEqual([0, 0]);
  });

  it('a second ib-early-sale-lost after "Save anyway" is worded in the dialog and closes the step: no loop, nothing saved', async () => {
    await mount(props('post'));
    refuseLost('post');
    await press('post');
    expect(step()).not.toBeNull();
    await h.click('Save anyway');
    expect(calls).toHaveLength(2);
    expect(flags(1).acceptEarlyLoss).toBe(true);
    expect(step()).toBeNull();
    expect(h.errorText()).toBe("This change makes the take-profit assumed for an early day no longer fit the run's fills: it would stop counting.");
    expect([saved, closed]).toEqual([0, 0]);
    await h.flush();
    expect(calls).toHaveLength(2);
  });

  it('a cycle end accepted first, then an early loss: the second retry carries both flags', async () => {
    await mount(props('post'));
    post.status = 409;
    post.json = CYCLE_ENDS_BODY;
    await press('post');
    refuseLost('post');
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(flags(1).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect(flags(1).acceptEarlyLoss).toBeUndefined();
    expect(cycleEnd()).toBeNull();
    expect(step()).not.toBeNull();
    allow('post');
    await h.click('Save anyway');
    expect(calls).toHaveLength(3);
    expect(flags(2).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect(flags(2).acceptEarlyLoss).toBe(true);
    expect([saved, closed]).toEqual([1, 1]);
  });

  it('a changed field goes out with neither flag: it asks the cycle end again and the early loss again', async () => {
    await mount(props('post'));
    post.status = 409;
    post.json = CYCLE_ENDS_BODY;
    await press('post');
    refuseLost('post');
    await h.click('Accept');
    expect(step()).not.toBeNull();
    await h.type('ibFillSharesInput', '4');
    expect(step()).not.toBeNull();
    post.json = CYCLE_ENDS_BODY;
    await h.submit();
    expect(step()).toBeNull();
    expect(calls).toHaveLength(3);
    expect(flags(2).acceptCycleEnd).toBeUndefined();
    expect(flags(2).acceptEarlyLoss).toBeUndefined();
    expect(cycleEnd()).not.toBeNull();
  });

  it('the early-loss acceptance is not kept: the same request sent again without the step asks again', async () => {
    await mount(props('put'));
    refuseLost('put');
    await press('put');
    allow('put');
    await h.click('Save anyway');
    expect(saved).toBe(1);
    await mount(props('put'));
    refuseLost('put');
    await h.click('Save');
    expect(calls).toHaveLength(3);
    expect(flags(2).acceptEarlyLoss).toBeUndefined();
    expect(step()).not.toBeNull();
  });

  it('a switch from save to delete sends the delete with neither flag', async () => {
    await mount({ fill: IB_FILLS[0] });
    refuseLost('put');
    await h.click('Save');
    expect(step()).not.toBeNull();
    await h.click('Cancel', step()!);
    await h.clickId('ibFillDeleteBtn');
    refuseLost('del');
    await h.click('Delete for real');
    expect(calls).toHaveLength(2);
    expect(calls[1]!.method).toBe('DELETE');
    expect(flags(1).acceptEarlyLoss).toBeUndefined();
    expect(h.findButton('Delete anyway', step()!)).toBeDefined();
  });

  it('Accept, the early-loss step, then "Save anyway" answered by a new 409 ib-cycle-ends shows the changed line; Accept sends the new token', async () => {
    await mount();
    post.status = 409;
    post.json = CYCLE_ENDS_BODY;
    await press('post');
    expect(byId('ibCycleEndChanged')).toBeNull();
    post.json = LOST;
    await h.click('Accept');
    expect(step()).not.toBeNull();
    post.json = { ...CYCLE_ENDS_BODY, token: NEW_TOKEN };
    await h.click('Save anyway');
    expect(calls).toHaveLength(3);
    expect(flags(2).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect(flags(2).acceptEarlyLoss).toBe(true);
    expect(byId('ibCycleEndChanged')!.textContent).toBe(lookup('en', 'ib.cycleEnd.changed'));
    expect(step()).toBeNull();

    post.status = 201;
    post.json = { id: 13 };
    await h.click('Accept');
    expect(calls).toHaveLength(4);
    expect(flags(3).acceptCycleEnd).toBe(NEW_TOKEN);
  });
});
