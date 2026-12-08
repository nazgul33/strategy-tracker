// IbFillDialog: the early-loss step (409 `ib-early-sale-lost`) and the two warnings of the form and the delete step.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { IB_DAY_FILLED } from '../../testing/ibAssumed';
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

const DAY_QUARTER_FILLED = {
  ...IB_DAY_FILLED,
  rows: IB_DAY_FILLED.rows.map((r) => (r.kind === 'quarter' ? { ...r, outcome: 'filled' as const, fillPrice: '600000' } : r)),
};

const LOST = { error: 'ib-early-sale-lost', dates: ['2026-12-09', '2026-12-10'] };
const LOST_TEXT = "This change makes the take-profit assumed for 2026-12-09, 2026-12-10 no longer fit the run's fills: it would stop counting.";
const UNSETTLES = '2026-12-08 is settled only by this fill. Without it the day goes back on assumed fills: its orders are assumed from its close.';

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
  const warning = () => document.querySelector('[data-testid="ibFillSettleWarning"]');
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

    it(`${what}: Cancel at the step saves nothing and leaves the dialog as it was`, async () => {
      await mount(props(route));
      refuseLost(route);
      await press(route);
      await h.click('Cancel', step()!);
      expect(calls).toHaveLength(1);
      expect(step()).toBeNull();
      expect([saved, closed]).toEqual([0, 0]);
      expect(h.errorText()).toBeNull();
      if (route === 'post') expect(h.value('ibFillSharesInput')).toBe('3');
    });
  }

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

  describe('warnings', () => {
    const TAKE_PROFIT_OTHER = 'but the Sell · Limit on close (LOC) · 2 · $71.81 · Quarter sell is, for the same 2 shares.';

    it('shows the take-profit warning beside the settle warning, in the same box', async () => {
      await mount({
        fillDate: '2026-12-07',
        warnDays: [{ date: '2026-12-07', assumedFills: 2 }],
        assumedDays: [DAY_QUARTER_FILLED],
      });
      await h.choose('ibFillSideSelect', 'sell');
      await h.type('ibFillSharesInput', '2');
      await h.choose('ibFillKindSelect', 'take-profit');
      const lines = [...warning()!.querySelectorAll('p')].map((p) => p.textContent);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain(TAKE_PROFIT_OTHER);
      await h.choose('ibFillKindSelect', 'quarter');
      expect(warning()!.textContent).toContain('Booking this settles 2026-12-07');
      expect(warning()!.textContent).not.toContain('take-profit order is not assumed filled');
      expect(document.querySelectorAll('[data-testid="ibFillSettleWarning"]')).toHaveLength(1);
    });

    it('shows the settle warning and the unsettle warning together, one line each, when an edit moves the only fill to a day that settles', async () => {
      await mount({
        fill: IB_FILLS[0],
        warnDays: [{ date: '2026-12-07', assumedFills: 2 }],
        settledByFills: [{ date: '2026-12-08', fillIds: [12] }],
      });
      await h.type('ibFillDateInput', '2026-12-07');
      const lines = [...warning()!.querySelectorAll('p')].map((p) => p.textContent);
      expect(lines).toEqual([expect.stringContaining('Booking this settles 2026-12-07'), UNSETTLES]);
    });

    it('warns when an edit moves the only fill that settles its day, and not for an edit that keeps it', async () => {
      await mount({ fill: IB_FILLS[0], settledByFills: [{ date: '2026-12-08', fillIds: [12] }] });
      expect(warning()).toBeNull();
      await h.type('ibFillDateInput', '2026-12-09');
      expect(warning()!.textContent).toContain(UNSETTLES);
      await h.type('ibFillDateInput', '2026-12-08');
      expect(warning()).toBeNull();
      await h.choose('ibFillKindSelect', 'take-profit');
      expect(warning()!.textContent).toContain(UNSETTLES);
    });

    it('shows no unsettle warning for a second fill of the day or for a new fill', async () => {
      await mount({ fill: IB_FILLS[0], settledByFills: [{ date: '2026-12-08', fillIds: [12, 14] }] });
      await h.type('ibFillDateInput', '2026-12-09');
      expect(warning()).toBeNull();
      await mount({ fill: undefined, settledByFills: [{ date: '2026-12-08', fillIds: [12] }] });
      expect(warning()).toBeNull();
    });

    it('shows the delete step the unsettle warning under the delete warning', async () => {
      await mount({ fill: IB_FILLS[0], startOnDelete: true, settledByFills: [{ date: '2026-12-08', fillIds: [12] }] });
      const text = document.querySelector('[role="dialog"]')!.textContent!;
      expect(text.indexOf('Delete this fill (3 shares)?')).toBeGreaterThanOrEqual(0);
      expect(text.indexOf(UNSETTLES)).toBeGreaterThan(text.indexOf('Delete this fill (3 shares)?'));
      await mount({ fill: IB_FILLS[0], startOnDelete: true, settledByFills: [{ date: '2026-12-08', fillIds: [12, 14] }] });
      expect(document.querySelector('[data-testid="ibFillUnsettles"]')).toBeNull();
    });
  });
});
