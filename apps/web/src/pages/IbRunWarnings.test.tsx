// IbRunPage: what it hands on from the run detail to the notes around an assumed day (the Fills tab's dialog, the orders and the summary).
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { IB_DETAIL, ibPlan } from '../testing/ib';
import { IB_DAY_FILLED } from '../testing/ibAssumed';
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

const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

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

  it('shows no warning in the dialog when no day would be settled', async () => {
    await render();
    await h.clickId('ibAddFill');
    expect(byId('ibFillSettleWarning')).toBeNull();
  });

  it('shows the notes of the orders and of the summary from the detail', async () => {
    detail = { ...IB_DETAIL, sent: 'differs', pendingCount: 1, plan: ibPlan({ notCountedYet: '2026-12-07', assumedDays: [IB_DAY_FILLED] }) };
    await render();
    expect(byId('ibOrdersDiffer')).not.toBeNull();
    expect(byId('ibNotCountedYet')).not.toBeNull();
    expect(byId('ibAssumedIncluded')).not.toBeNull();
  });

  it('shows none of them for a detail with nothing assumed', async () => {
    await render();
    for (const id of ['ibOrdersDiffer', 'ibNotCountedYet', 'ibAssumedIncluded']) expect(byId(id)).toBeNull();
  });
});
