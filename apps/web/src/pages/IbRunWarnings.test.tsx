// IbRunPage: what it hands on from the run detail to the Fills tab's add dialog around an assumed day.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_DETAIL, IB_ORDERS, ibPlan } from '../testing/ib';
import { IB_DAY_FILLED } from '../testing/ibAssumed';
import { ibFixed, ibPart } from '../testing/ibOrdersPanel';
import { vrDialogHelpers } from '../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbRunPage } = await import('./IbRun');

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

let detail: unknown = IB_DETAIL;

describe('IbRunPage notes around an assumed day', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const render = async () => {
    await act(async () => root.render(d(IbRunPage, { id: 5 })));
    await h.flush();
  };

  beforeEach(() => {
    detail = IB_DETAIL;
    installFetchStub([
      { url: '/notifications', json: [] },
      { url: '/cycles', json: [] },
      { url: '/fills', json: [] },
      { url: '/api/ib/runs/5', get json() { return detail; } },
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

  it('hands the days a typed fill would settle to the add dialog of the Fills tab', async () => {
    detail = { ...IB_DETAIL, warnDays: [{ date: '2026-12-07', assumedFills: 1 }] };
    await render();
    await h.clickId('ibAddFill');
    expect(byId('ibFillSettleWarning')!.textContent).toBe(
      'Booking this settles 2026-12-07: its 1 assumed fill stops counting. To keep it, use Edit and book on the Pending tab.',
    );
  });

  it('hands the add dialog the orders sent for the order day, not the ones the plan has now', async () => {
    const sent = IB_ORDERS.map((o) => (o.kind === 'quarter' ? { ...o, shares: 3 } : o));
    const parts = [ibPart('limit', sent.filter((o) => o.type === 'limit')), ibPart('close', sent.filter((o) => o.type !== 'limit'))];
    const typeSell = async (shares: string) => {
      await render();
      await h.clickId('ibAddFill');
      await h.choose('ibFillSideSelect', 'sell');
      await h.type('ibFillSharesInput', shares);
      await h.choose('ibFillKindSelect', 'take-profit');
    };
    const warned = () => document.querySelector('[data-testid="ibFillSettleWarning"]')?.textContent ?? null;
    for (const cancelled of [null, { cause: 'pause' as const }]) {
      detail = { ...IB_DETAIL, fillDate: '2026-12-08', fixed: ibFixed({ parts, cancelled }) };
      await typeSell('3');
      expect(warned()).toContain('On 2026-12-08 the');
      expect(warned()).toContain('was sent for the same 3 shares');
      await act(async () => root.render(null));
    }
    // Nothing fixed: the plan's orders, whose quarter sell is of 2 shares.
    detail = { ...IB_DETAIL, fillDate: '2026-12-08' };
    await typeSell('2');
    expect(warned()).toContain('was sent for the same 2 shares');
  });

  it('hands the assumed days of the plan to the add dialog: a take-profit typed against a filled quarter sell warns', async () => {
    const day = { ...IB_DAY_FILLED, rows: IB_DAY_FILLED.rows.map((r) => (r.kind === 'quarter' ? { ...r, outcome: 'filled' as const, fillPrice: '600000' } : r)) };
    detail = { ...IB_DETAIL, fillDate: '2026-12-07', plan: ibPlan({ assumedDays: [day] }) };
    await render();
    await h.clickId('ibAddFill');
    await h.choose('ibFillSideSelect', 'sell');
    await h.type('ibFillSharesInput', '2');
    await h.choose('ibFillKindSelect', 'take-profit');
    expect(byId('ibFillSettleWarning')!.textContent).toContain('On 2026-12-07 the take-profit order is not assumed filled');
  });
});
