// IbPendingRows: a row whose screenshot is already kept asks nothing about keeping; a row whose screenshot is not kept asks as before.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPendingDto } from '../../api.ib.pending.types';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_PENDING_BY_LABEL, IB_PENDING_EDITED } from '../../testing/ibPending';
import { DONT_KEEP, KEEP } from '../../testing/keepPrompt';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingRows } = await import('./IbPendingRows');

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

const KEPT_EDITED: IbPendingDto = { ...IB_PENDING_EDITED, imageKept: true };
const KEPT_PLAIN: IbPendingDto = { ...IB_PENDING_BY_LABEL['as-expected'], imageKept: true };
const SEEN_EDITED = { label: 'as-expected', kind: 'main', marked: false };
const confirm = { method: 'POST' as const, url: '/confirm', status: 201, json: { fillId: 60, resent: false } as unknown };
const reject = { method: 'POST' as const, url: '/reject', status: 204, json: undefined as unknown };

describe('IbPendingRows keep prompt, a screenshot that is already kept', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const prompt = () => document.querySelector('[role="dialog"]');

  const mount = async (rows: IbPendingDto[]) => {
    calls = installFetchStub([confirm, reject, { url: '/pending', json: rows }]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () =>
      root.render(d(IbPendingRows, { runId: 5, costPpm: 700, days: [], onChanged: () => (changed += 1), refreshKey: 0, renderDay: () => null })),
    );
    await h.flush();
  };

  beforeEach(() => {
    changed = 0;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('Reject goes ahead at once, with no dialog and no body', async () => {
    await mount([KEPT_PLAIN, IB_PENDING_BY_LABEL.differs]);
    await h.clickId('ibPendingReject-41');
    expect(prompt()).toBeNull();
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/41/reject', body: {} }]);
    expect(changed).toBe(1);
  });

  it('Confirm on an edited row goes ahead at once and sends { seen } alone', async () => {
    await mount([KEPT_EDITED, IB_PENDING_BY_LABEL.differs]);
    await h.clickId('ibPendingConfirm-50');
    expect(prompt()).toBeNull();
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/50/confirm', body: { seen: SEEN_EDITED } }]);
    expect(changed).toBe(1);
  });

  it('a row of a screenshot that is not kept still asks, on a reject and on an edited confirm', async () => {
    await mount([{ ...IB_PENDING_EDITED }, IB_PENDING_BY_LABEL.differs]);
    await h.clickId('ibPendingReject-50');
    expect(prompt()).not.toBeNull();
    expect(calls).toHaveLength(0);
    await h.pressEscape();
    await h.clickId('ibPendingConfirm-50');
    expect(prompt()).not.toBeNull();
    expect(calls).toHaveLength(0);
    await h.click(KEEP);
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/50/confirm', body: { seen: SEEN_EDITED, keepImage: true } }]);
  });

  it('the question\'s second button reads "Don\'t keep"', async () => {
    await mount([IB_PENDING_EDITED]);
    await h.clickId('ibPendingReject-50');
    expect(DONT_KEEP).toBe("Don't keep");
    await h.click(DONT_KEEP);
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/ib/runs/5/pending/50/reject', body: {} }]);
  });
});
