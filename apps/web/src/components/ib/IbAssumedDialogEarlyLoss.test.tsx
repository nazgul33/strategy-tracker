// IbAssumedDialog ("Edit and book"): a 409 `ib-early-sale-lost` opens the early-loss step; "Save anyway" repeats the request with `acceptEarlyLoss`.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_DAY_FILLED, IB_DAY_QUIET } from '../../testing/ibAssumed';
import { CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbAssumedDialog } = await import('./IbAssumedDialog');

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

const LOST = { error: 'ib-early-sale-lost', dates: ['2026-12-09'] };
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 409, json: LOST as unknown };

describe('IbAssumedDialog early loss', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let closed = 0;
  let saved: { resent: boolean; delivered: boolean }[] = [];

  const mount = async (day = IB_DAY_FILLED) => {
    await act(async () =>
      root.render(d(IbAssumedDialog, { runId: 5, day, costPpm: 700, takeProfitType: 'loc', onClose: () => (closed += 1), onSaved: (o: { resent: boolean; delivered: boolean }) => saved.push(o) })),
    );
    await h.flush();
  };
  const step = () => document.querySelector('[data-testid="ibEarlyLoss"]');
  const body = (i: number) => calls[i]!.body as Record<string, unknown>;

  beforeEach(() => {
    put.status = 409;
    put.json = LOST;
    closed = 0;
    saved = [];
    calls = installFetchStub([put]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a 409 ib-early-sale-lost shows the step with its dates; Save anyway sends the same fills with acceptEarlyLoss', async () => {
    await mount();
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(body(0).acceptEarlyLoss).toBeUndefined();
    expect(step()!.textContent).toContain(lookup('en', 'ib.fill.earlyLost', { dates: '2026-12-09' }));
    expect([saved.length, closed]).toEqual([0, 0]);
    expect(document.querySelector('[data-testid="error"]')).toBeNull();

    put.status = 201;
    put.json = { ids: [31], resent: true, delivered: true };
    await h.clickId('ibEarlyLossAccept');
    expect(calls).toHaveLength(2);
    expect(body(1)).toEqual({ ...body(0), acceptEarlyLoss: true });
    expect(step()).toBeNull();
    expect(saved).toEqual([{ resent: true, delivered: true }]);
    expect(closed).toBe(1);
  });

  it('Cancel at the step books nothing and the dialog keeps its lines', async () => {
    await mount();
    await h.submit();
    await h.click('Cancel', step()!);
    expect(calls).toHaveLength(1);
    expect(step()).toBeNull();
    expect([saved.length, closed]).toEqual([0, 0]);
    expect(h.value('ibAssumedShares-0')).toBe('3');
  });

  it('after an accepted cycle end, Save anyway carries the token and the flag; the "nothing filled" step asks the same way', async () => {
    put.json = CYCLE_ENDS_BODY;
    await mount(IB_DAY_QUIET);
    await h.submit();
    await h.click('Confirm');
    put.json = LOST;
    await h.click('Accept');
    expect(body(1)).toEqual({ fills: [], acceptCycleEnd: CYCLE_ENDS_BODY.token });
    expect(step()).not.toBeNull();
    put.status = 201;
    put.json = { ids: [], resent: false, delivered: false };
    await h.clickId('ibEarlyLossAccept');
    expect(body(2)).toEqual({ fills: [], acceptCycleEnd: CYCLE_ENDS_BODY.token, acceptEarlyLoss: true });
    expect(closed).toBe(1);
  });
});
