// IbPendingPanel: "Filled as assumed" asks first when the press would end the cycle (409 `ib-cycle-ends`), is refused with its days when a day cannot be
// booked (422 `ib-cycle-end-blocked`), and is repeated with the flag on Accept.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { ibTabRoutes, resetIbTab, setIbTab } from '../../testing/ibPending';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_DAY_FILLED, IB_DAY_QUIET, IB_SETTLE_RESULT, ibAssumedDetail } from '../../testing/ibAssumed';
import { CYCLE_END_BLOCKED_BODY, CYCLE_END_BLOCKED_TEXT, CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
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

const post = { method: 'POST' as const, url: '/api/ib/runs/5/assumed', status: 200, json: IB_SETTLE_RESULT as unknown };

describe('IbPendingPanel cycle end', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const body = (i: number) => calls[i]!.body as Record<string, unknown>;
  const press = async () => {
    await h.clickId('ibFilledAsAssumed');
    await h.click('Confirm');
  };

  beforeEach(async () => {
    post.status = 409;
    post.json = CYCLE_ENDS_BODY;
    changed = 0;
    resetIbTab();
    setIbTab([IB_DAY_FILLED, IB_DAY_QUIET]);
    calls = installFetchStub([post, ...ibTabRoutes]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(IbPendingPanel, { runId: 5, detail: ibAssumedDetail([IB_DAY_FILLED, IB_DAY_QUIET]), onChanged: () => (changed += 1) })));
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a 409 ib-cycle-ends shows the dialog and Accept sends the request again with acceptCycleEnd', async () => {
    await press();
    expect(calls).toHaveLength(1);
    expect(body(0)).toEqual({ through: '2026-12-09' });
    expect(byId('ibCycleEnd')!.textContent).toContain(CYCLE_END_TEXT.body);
    expect(byId('ibCycleEnd')!.textContent).toContain(CYCLE_END_TEXT.days[1]!);
    expect(byId('ibAssumedResult')).toBeNull();
    expect(changed).toBe(0);

    post.status = 200;
    post.json = IB_SETTLE_RESULT;
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(body(1)).toEqual({ through: '2026-12-09', acceptCycleEnd: CYCLE_ENDS_BODY.token });
    expect(byId('ibCycleEnd')).toBeNull();
    expect(h.dialogOpen()).toBe(false);
    expect(byId('ibAssumedResult')!.textContent).toContain('Booked: 2026-12-07 (2 fills)');
    expect(changed).toBe(1);
  });

  it('Cancel at the warning books nothing, keeps the question open and reports no change', async () => {
    await press();
    await h.click('Cancel', byId('ibCycleEnd')!);
    expect(calls).toHaveLength(1);
    expect(byId('ibCycleEnd')).toBeNull();
    expect(document.body.textContent).toContain('Book the assumed fills of these days as they stand?');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(byId('ibAssumedResult')).toBeNull();
    expect(changed).toBe(0);
    post.status = 200;
    post.json = IB_SETTLE_RESULT;
    await h.click('Confirm');
    expect(calls).toHaveLength(2);
    expect(body(1)).toEqual({ through: '2026-12-09' });
  });

  it('a 422 ib-cycle-end-blocked is worded with its days in the question, which stays open', async () => {
    post.status = 422;
    post.json = CYCLE_END_BLOCKED_BODY;
    await press();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe(CYCLE_END_BLOCKED_TEXT);
    expect(byId('ibCycleEnd')).toBeNull();
    expect(h.dialogOpen()).toBe(true);
    expect(calls).toHaveLength(1);
    expect(changed).toBe(0);
  });
});
