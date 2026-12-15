// IbPendingPanel: the day whose close is not stored yet has an "Edit and book" button that opens the dialog with no-close wording.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbAssumedDayDto, IbAssumedRowDto, IbPlanDto } from '../../api.ib.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { ibTabRoutes, resetIbTab, setIbTab } from '../../testing/ibPending';
import type { FetchCalls } from '../../testing/fetchStub';
import { ibPlan } from '../../testing/ib';
import { IB_DAY_FILLED, ibAssumedDetail } from '../../testing/ibAssumed';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPanel } = await import('./IbPendingPanel');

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

const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 201, json: { ids: [31], resent: false } as unknown };
const TAKE_PROFIT: IbAssumedRowDto = {
  side: 'sell', type: 'limit', kind: 'take-profit', price: '730400', shares: 6, remarks: [], outcome: 'uncertain', fillPrice: null, feeCents: null,
  place: null, seen: null,
};
const MAIN: IbAssumedRowDto = { ...TAKE_PROFIT, side: 'buy', type: 'loc', kind: 'main', price: '718000', shares: 3 };
const PENDING_DAY: IbAssumedDayDto = {
  date: '2026-12-09', close: null, high: null, flag: null, open: true, rows: [MAIN, TAKE_PROFIT], book: [MAIN, TAKE_PROFIT],
};

describe('IbPendingPanel day whose close is not stored yet', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const mount = async (plan: Partial<IbPlanDto>) => {
    const detail = ibAssumedDetail([IB_DAY_FILLED], { plan: ibPlan({ date: '2026-12-10', assumedDays: [IB_DAY_FILLED], ...plan }) });
    await act(async () => root.render(d(IbPendingPanel, { runId: 5, detail, onChanged: () => (changed += 1) })));
    await h.flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const dialogText = () => document.querySelector('[role="dialog"]')?.textContent;

  beforeEach(() => {
    changed = 0;
    resetIbTab();
    setIbTab([IB_DAY_FILLED]);
    calls = installFetchStub([put, ...ibTabRoutes]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('has the button in the not-counted-yet line, and it opens the dialog on that day with the no-close hint', async () => {
    await mount({ notCountedYet: '2026-12-09', closePendingDay: PENDING_DAY });
    const button = byId('ibEditAndBook-2026-12-09') as HTMLButtonElement;
    expect(button.textContent).toBe('Edit and book');
    expect(byId('ibNotCountedYet')!.contains(button)).toBe(true);
    expect(byId('ibNotCountedYet')!.textContent).toContain("The close of 2026-12-09 is not stored yet, so that day's fills are not counted yet.");

    await act(async () => button.click());
    expect(dialogText()).toContain('Fills of 2026-12-09');
    expect(dialogText()).toContain('The close of 2026-12-09 is not stored yet, so the app can tell only whether the take-profit price was reached.');
    expect(byId('ibAssumedMark-0')!.textContent).toBe('Not known: the close is not stored yet');
  });

  it('books the day with the ticked order: PUT for that date, then the page re-reads', async () => {
    await mount({ notCountedYet: '2026-12-09', closePendingDay: PENDING_DAY });
    await h.clickId('ibEditAndBook-2026-12-09');
    await act(async () => (byId('ibAssumedTick-1') as HTMLInputElement).click());
    await h.submit();
    expect(calls.filter((c) => c.method === 'PUT')).toEqual([
      {
        method: 'PUT',
        url: '/api/ib/runs/5/assumed/2026-12-09',
        body: { fills: [{ side: 'sell', shares: 6, price: '73.0400', fee: '0.31', orderKind: 'take-profit', afterClose: false }] },
      },
    ]);
    expect(changed).toBe(1);
  });

  it('has no button without a closePendingDay, nor when the plan lacks the field', async () => {
    await mount({ notCountedYet: '2026-12-09', closePendingDay: null });
    expect(byId('ibNotCountedYet')).not.toBeNull();
    expect(byId('ibEditAndBook-2026-12-09')).toBeNull();
    await mount({ notCountedYet: '2026-12-09' });
    expect(byId('ibEditAndBook-2026-12-09')).toBeNull();
  });
});
