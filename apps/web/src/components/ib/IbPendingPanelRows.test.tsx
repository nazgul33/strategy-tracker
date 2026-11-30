// IbPendingPanel with screenshot fills waiting: the rows sit under their assumed day, a settle re-reads them, and an edit of a
// row that is no longer waiting says so. The rows themselves are covered by IbPendingRows*.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_SETTLE_RESULT, ibAssumedDetail } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL } from '../../testing/ibPending';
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

const ASSUMED = { ...IB_PENDING_BY_LABEL['as-expected'] };
const post = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: IB_SETTLE_RESULT as unknown };
const put = { method: 'PUT' as const, url: '/pending/', status: 204, json: undefined as unknown };
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 50, resent: false } as unknown };

describe('IbPendingPanel with waiting screenshot fills', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let list: { json: unknown };
  let gets = 0;
  let changed = 0;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const mount = async () => {
    await act(async () =>
      root.render(d(IbPendingPanel, { runId: 5, detail: ibAssumedDetail([IB_DAY_FILLED, IB_DAY_NO_CLOSE]), onChanged: () => (changed += 1) })),
    );
    await h.flush();
  };

  beforeEach(() => {
    post.status = 200;
    put.status = 204;
    list = { json: [ASSUMED, { ...IB_PENDING_BY_LABEL['no-orders'] }] };
    gets = 0;
    changed = 0;
    installFetchStub([
      post,
      put,
      confirm,
      { url: '/api/ib/runs/5/assumed/', method: 'PUT', status: 201, json: { ids: [], resent: false } },
      {
        url: '/pending',
        get json() {
          gets += 1;
          return list.json;
        },
      },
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

  it('puts the rows of an assumed day under its orders, and the rows of any other day in a section after the days', async () => {
    await mount();
    const day = byId('ibAssumedDay-2026-12-07')!;
    expect(day.querySelector('[data-testid="ibPendingRow-41"]')).not.toBeNull();
    expect(day.querySelector('table')!.compareDocumentPosition(day.querySelector('[data-testid="ibPendingRow-41"]')!) & 4).toBe(4);
    expect(byId('ibPendingDay-2026-12-04')!.querySelector('h3')!.textContent).toBe('2026-12-04');
    expect(byId('ibAssumedDay-2026-12-08')!.compareDocumentPosition(byId('ibPendingDay-2026-12-04')!) & 4).toBe(4);
    expect(container.querySelectorAll('[data-testid="ibPendingConfirmAll"]')).toHaveLength(1);
    expect(gets).toBe(1);
  });

  it('shows no waiting-fills part at all when nothing waits', async () => {
    list.json = [];
    await mount();
    expect(container.textContent).not.toContain('Screenshot fills');
    expect(byId('ibPendingConfirmAll')).toBeNull();
    expect(byId('ibAssumedDay-2026-12-07')).not.toBeNull();
  });

  it('reads the waiting rows again after "Filled as assumed" and after "Edit and book", as their labels may change', async () => {
    await mount();
    list.json = [{ ...ASSUMED, label: 'already-booked' }];
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm', document.querySelector('[role="dialog"]')!);
    expect(gets).toBe(2);
    expect(byId('ibPendingLabel-41')!.textContent).toBe('already booked');
    expect(changed).toBe(1);

    list.json = [];
    await h.clickId('ibEditAndBook-2026-12-07');
    await h.submit();
    expect(gets).toBe(3);
    expect(byId('ibPendingRow-41')).toBeNull();
  });

  it('closes the edit dialog and says why the row is gone when the row was decided elsewhere', async () => {
    put.status = 409;
    put.json = { error: 'ib-not-pending' };
    await mount();
    list.json = [{ ...IB_PENDING_BY_LABEL['no-orders'] }];
    await h.clickId('ibPendingEdit-41');
    await h.submit();
    expect(h.dialogOpen()).toBe(false);
    expect(gets).toBe(2);
    expect(byId('ibPendingRow-41')).toBeNull();
    expect(byId('ibPendingPanelError')!.textContent).toBe('That screenshot fill was already confirmed or rejected. Reload the page.');
    expect(changed).toBe(1);
  });

  it('keeps every row button, Confirm all and the settle buttons disabled while the list is read again after a settle', async () => {
    await mount();
    const hold = holdNext('GET', '/pending');
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm', document.querySelector('[role="dialog"]')!);
    expect(changed).toBe(1);
    for (const id of ['ibPendingConfirm-41', 'ibPendingReject-41', 'ibPendingEdit-41', 'ibPendingConfirmAll', 'ibFilledAsAssumed', 'ibEditAndBook-2026-12-07']) {
      expect(btn(id).disabled).toBe(true);
    }
    await act(async () => hold.release());
    await h.flush();
    for (const id of ['ibPendingConfirm-41', 'ibPendingReject-41', 'ibPendingEdit-41', 'ibPendingConfirmAll', 'ibFilledAsAssumed', 'ibEditAndBook-2026-12-07']) {
      expect(btn(id).disabled).toBe(false);
    }
  });

  it('keeps the settle buttons disabled while a row action runs, and the row buttons while a settle runs', async () => {
    await mount();
    const held = holdNext('POST', '/confirm');
    await act(async () => btn('ibPendingConfirm-41').click());
    await h.flush();
    expect(btn('ibFilledAsAssumed').disabled).toBe(true);
    expect(btn('ibEditAndBook-2026-12-07').disabled).toBe(true);
    await act(async () => held.release());
    await h.flush();
    expect(btn('ibFilledAsAssumed').disabled).toBe(false);
    expect(btn('ibEditAndBook-2026-12-07').disabled).toBe(false);

    const settle = holdNext('POST', '/api/ib/runs/5/assumed');
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm', document.querySelector('[role="dialog"]')!);
    for (const id of ['ibPendingConfirm-41', 'ibPendingReject-41', 'ibPendingEdit-41', 'ibPendingConfirmAll']) expect(btn(id).disabled).toBe(true);
    await act(async () => settle.release());
    await h.flush();
    expect(btn('ibPendingConfirmAll').disabled).toBe(false);
  });
});
