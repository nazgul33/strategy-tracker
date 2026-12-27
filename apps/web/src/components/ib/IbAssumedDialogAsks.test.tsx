// IbAssumedDialog ("Edit and book"): the questions a booking stops on: the cycle-end warning (409 `ib-cycle-ends`), its blocked refusal, and the
// early-loss step (409 `ib-early-sale-lost`) that "Save anyway" answers.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { IB_DAY_FILLED, IB_DAY_QUIET } from '../../testing/ibAssumed';
import { CYCLE_END_BLOCKED_BODY, CYCLE_END_BLOCKED_TEXT, CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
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
const put = { method: 'PUT' as const, url: '/api/ib/runs/5/assumed/', status: 409, json: CYCLE_ENDS_BODY as unknown };

describe('IbAssumedDialog asks', () => {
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
  const warning = () => document.querySelector('[data-testid="ibCycleEnd"]');
  const step = () => document.querySelector('[data-testid="ibEarlyLoss"]');
  const body = (i: number) => calls[i]!.body as Record<string, unknown>;

  beforeEach(() => {
    put.status = 409;
    put.json = CYCLE_ENDS_BODY;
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

  it('a 409 ib-cycle-ends shows the dialog and Accept sends the request again with acceptCycleEnd', async () => {
    await mount();
    await h.submit();
    expect(calls).toHaveLength(1);
    expect(body(0).acceptCycleEnd).toBeUndefined();
    expect(warning()!.textContent).toContain(CYCLE_END_TEXT.booksHead);
    expect([saved.length, closed]).toEqual([0, 0]);

    put.status = 201;
    put.json = { ids: [31], resent: true, delivered: true };
    await h.click('Accept');
    expect(calls).toHaveLength(2);
    expect(body(1).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect(body(1).fills).toEqual(body(0).fills);
    expect(warning()).toBeNull();
    expect(saved).toEqual([{ resent: true, delivered: true }]);
    expect(closed).toBe(1);
  });

  it('Cancel at the warning books nothing and the dialog keeps its lines', async () => {
    await mount();
    await h.submit();
    await h.click('Cancel', warning()!);
    expect(calls).toHaveLength(1);
    expect(warning()).toBeNull();
    expect([saved.length, closed]).toEqual([0, 0]);
    expect(h.value('ibAssumedShares-0')).toBe('3');
    expect(document.querySelector('[data-testid="error"]')).toBeNull();
  });

  it('a 422 ib-cycle-end-blocked is worded with its days and the dialog stays open without asking the page to re-read', async () => {
    put.status = 422;
    put.json = CYCLE_END_BLOCKED_BODY;
    await mount();
    await h.submit();
    expect(document.querySelector('[data-testid="error"]')!.textContent).toBe(CYCLE_END_BLOCKED_TEXT);
    expect(warning()).toBeNull();
    expect([saved.length, closed]).toEqual([0, 0]);
  });

  it('a 409 ib-early-sale-lost shows the step with its dates; Save anyway sends the same fills with acceptEarlyLoss', async () => {
    put.json = LOST;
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

  it('Cancel at the early-loss step books nothing and the dialog keeps its lines', async () => {
    put.json = LOST;
    await mount();
    await h.submit();
    await h.click('Cancel', step()!);
    expect(calls).toHaveLength(1);
    expect(step()).toBeNull();
    expect([saved.length, closed]).toEqual([0, 0]);
    expect(h.value('ibAssumedShares-0')).toBe('3');
  });

  it('the "nothing filled" step asks the same way; after an accepted cycle end, Save anyway carries the token and the flag', async () => {
    await mount(IB_DAY_QUIET);
    await h.submit();
    await h.click('Confirm');
    expect(body(0)).toEqual({ fills: [] });
    expect(warning()).not.toBeNull();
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
