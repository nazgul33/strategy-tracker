// A closed run is a record: the page offers no Add fill, no pool top-up, no Update, no order Cancel and no fill Edit, Delete or Move, and its pending
// rows can only be rejected (their boxes are greyed and they have no Edit). An open run keeps all of them, and a refusal the server still answers is worded as the closed run.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { FILLS, fillsStubKit } from '../testing/mrFillsStub';
import { MOVE_BUCKETS } from '../testing/mrMoveFills';
import { MR_OTHER, mrViewOf, run14 } from '../testing/mrPending';
import { MrRunHost } from '../testing/mrRunHost';
import { RUN_WITH_HISTORY, SUB_ROUTES, buttonByText, runDetailHelpers } from '../testing/runDetail';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrRunPage } = await import('./MrRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const ORDER = { id: 5, runId: 1, tradeDate: '2026-11-13', kind: 'sell_loc', bucketIdx: 0, limitPrice: '4200000', shares: 10, status: 'open', skipReason: null, cancelReason: null };
const line = MR_OTHER.lines[0]!;
const CLOSED_MESSAGE = 'This run is closed: its books can no longer be changed.';

let calls: FetchCalls;
const { flush, openEditModal } = runDetailHelpers({ act, calls: () => calls });
const { openAllDays, menu } = fillsStubKit(act);

describe('MrRunPage write controls by run status', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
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

  async function open(status: string, extra: Route[] = []) {
    const body = { ...RUN_WITH_HISTORY, status, state: { ...RUN_WITH_HISTORY.state, buckets: MOVE_BUCKETS } };
    calls = installFetchStub([
      ...extra,
      { url: '/api/mr/pending/view?runId=1', json: mrViewOf({ ...run14, runId: 1, status, groups: [{ ...MR_OTHER, runId: 1, lines: [{ ...line, left: { ...line.left!, disabled: status === 'closed' ? 'run-closed' : null } }] }] }) },
      { url: '/orders', json: [ORDER] },
      { url: '/api/mr/runs/1/fills', json: FILLS },
      { method: 'POST', url: '', json: { ok: true } },
      ...SUB_ROUTES.filter((r) => r.url !== '/orders'),
      { url: '/api/mr/runs/1', json: body },
    ]);
    await act(async () => root.render(d(MrRunHost, { page: MrRunPage, id: 1 })));
    await flush();
  }
  const tab = async (name: string) => {
    await act(async () => buttonByText(name).click());
    await flush();
  };
  const hasButton = (text: string) => Array.from(document.querySelectorAll('button')).some((b) => b.textContent === text);
  const fillWrites = () => document.querySelectorAll('[id^="fillMenu-"], [id^="fillEdit-"], [id^="fillDelete-"], [id^="fillMove-"], #fillsMove');

  it('a closed run has no Add fill, no Upload screenshot and no pool top-up, but keeps Edit run for the gaps', async () => {
    await open('closed');
    expect(hasButton('Add fill')).toBe(false);
    expect(hasButton('Edit run')).toBe(true);
    expect(document.querySelector('[data-testid="uploadScreenshot"]')).toBeNull();
    await openEditModal();
    expect(document.querySelector('[data-testid="poolTopupInput"]')).toBeNull();
    expect(document.querySelector('[data-testid="gapBuyInput"]')).not.toBeNull();
  });

  it('a closed run has no order Cancel, no Update and no fill Edit, Delete or Move', async () => {
    await open('closed');
    expect(document.body.textContent).toContain('$420.00');
    expect(hasButton('Cancel')).toBe(false);
    await tab('History');
    expect(document.body.textContent).toContain('$400.00');
    expect(hasButton('Update')).toBe(false);
    await tab('Fills');
    await openAllDays();
    expect(document.body.textContent).toContain('$7,000.00');
    expect(document.body.textContent).toContain('$1,200.00');
    expect(fillWrites()).toHaveLength(0);
  });

  it('a closed run lists its pending row greyed, with Reject and no Edit, and nothing to confirm', async () => {
    await open('closed');
    await tab('Pending');
    expect(document.querySelector('[data-testid="mrReviewWhy-2026-12-08:buy#L51"]')!.textContent).toBe('this run is closed');
    expect(hasButton('Reject')).toBe(true);
    expect(hasButton('Edit')).toBe(false);
    expect((document.querySelector('[data-testid="mrReviewConfirm"]') as HTMLButtonElement).disabled).toBe(true);
  });

  for (const status of ['active', 'paused']) {
    it(`a ${status} run keeps Add fill, the pool top-up, Cancel, Update, Edit, Confirm checked and the fill Edit and Move`, async () => {
      await open(status);
      expect(hasButton('Add fill')).toBe(true);
      expect(document.querySelector('[data-testid="uploadScreenshot"]')).not.toBeNull();
      expect(hasButton('Cancel')).toBe(true);
      await openEditModal();
      expect(document.querySelector('[data-testid="poolTopupInput"]')).not.toBeNull();
      await act(async () => (document.querySelector('[aria-label="Cancel"]') as HTMLButtonElement).click());
      await tab('History');
      expect(hasButton('Update')).toBe(true);
      await tab('Pending');
      expect(hasButton('Edit')).toBe(true);
      expect(hasButton('Confirm checked (1)')).toBe(true);
      await tab('Fills');
      await openAllDays();
      await menu(1);
      expect(document.getElementById('fillEdit-1')).not.toBeNull();
      expect(document.getElementById('fillMove-1')).not.toBeNull();
      expect(document.getElementById('fillsMove')).not.toBeNull();
    });
  }

  it('an Update refused as run-closed (closed in another tab) is worded as the closed run, not as a failed request', async () => {
    await open('active', [{ method: 'POST', url: '/recalc', status: 409, json: { error: 'run-closed' } }]);
    await tab('History');
    await act(async () => buttonByText('Update').click());
    await flush();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(CLOSED_MESSAGE);
  });

  it('an order Cancel refused as run-closed is worded as the closed run in the dialog', async () => {
    await open('active', [{ method: 'POST', url: '/cancel', status: 409, json: { error: 'run-closed' } }]);
    await act(async () => buttonByText('Cancel').click());
    await act(async () => buttonByText('Cancel order').click());
    await flush();
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain(CLOSED_MESSAGE);
    expect(dialog.textContent).not.toContain('Could not cancel the order.');
  });
});
