// IbFillDialog: the cycle-end warning of an add books the day's other fills with the sale: they go in the repeated request as `alsoFills`.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { IB_FILLS } from '../../testing/ibEntries';
import { CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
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

const post = { method: 'POST' as const, url: '/fills', status: 409, json: CYCLE_ENDS_BODY as unknown };
const put = { method: 'PUT' as const, url: '/fills/', status: 409, json: CYCLE_ENDS_BODY as unknown };

describe('IbFillDialog: the day\'s other fills at the cycle-end warning', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let closed = 0;
  let saved = 0;
  let results: unknown[] = [];

  const mount = async (props: Record<string, unknown> = {}) => {
    await act(async () =>
      root.render(d(IbFillDialog, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'normal', onClose: () => (closed += 1), onSaved: (result?: unknown) => { saved += 1; results.push(result); }, ...props })),
    );
    await h.flush();
  };
  const warning = () => document.querySelector('[data-testid="ibCycleEnd"]');
  const bodyOf = (n: number) => calls[n]!.body as Record<string, unknown>;
  const ask = async () => {
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
    await h.submit();
  };
  const typeBuy = async (shares: string, price: string) => {
    await h.clickId('ibCycleEndAddFills');
    await h.type('ibCycleEndAlsoShares-0', shares);
    await h.type('ibCycleEndAlsoPrice-0', price);
  };

  beforeEach(() => {
    post.status = 409;
    post.json = CYCLE_ENDS_BODY;
    put.status = 409;
    put.json = CYCLE_ENDS_BODY;
    closed = 0;
    saved = 0;
    results = [];
    calls = installFetchStub([post, put]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('Accept sends the typed fills with the token, in one request, and the dialog closes', async () => {
    await mount();
    await ask();
    expect(warning()).not.toBeNull();
    await typeBuy('5', '31');
    post.status = 201;
    post.json = { id: 13, alsoIds: [14] };
    await h.clickId('ibCycleEndAccept');
    expect(calls).toHaveLength(2);
    expect(bodyOf(1).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect(bodyOf(1).alsoFills).toEqual([{ side: 'buy', shares: 5, price: '31' }]);
    expect(bodyOf(1).shares).toBe(3);
    expect(bodyOf(0).alsoFills).toBeUndefined();
    expect([saved, closed]).toEqual([1, 1]);
    expect(warning()).toBeNull();
  });

  it('without typed fills the request is the one it was, and the same-day line stays', async () => {
    await mount();
    await ask();
    expect(document.querySelector('[data-testid="ibCycleEndSameDay"]')).not.toBeNull();
    post.status = 201;
    post.json = { id: 13 };
    await h.clickId('ibCycleEndAccept');
    expect(bodyOf(1).alsoFills).toBeUndefined();
    expect(bodyOf(1).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
  });

  it('a write dated earlier than the day before the end is not offered the fills: the rows would be dated the write\'s day', async () => {
    await mount();
    await h.type('ibFillDateInput', '2026-12-04');
    await ask();
    expect(warning()).not.toBeNull();
    expect(document.querySelector('[data-testid="ibCycleEndAddFills"]')).toBeNull();
    expect(document.querySelector('[data-testid="ibCycleEndSameDay"]')).not.toBeNull();
  });

  it('the fills are not offered to a write the dialog sent with rebookLater, whatever the 409 carries', async () => {
    await mount();
    const list: [number, unknown][] = [[422, { error: 'ib-fill-after-cycle-end', endsOn: '2026-12-10', later: [7], movable: true }], [409, CYCLE_ENDS_BODY]];
    let n = -1;
    Object.defineProperty(post, 'status', { configurable: true, enumerable: true, get: () => list[Math.min(++n, list.length - 1)]![0] });
    Object.defineProperty(post, 'json', { configurable: true, enumerable: true, get: () => list[Math.min(n, list.length - 1)]![1] });
    await ask();
    expect(calls).toHaveLength(2);
    expect(bodyOf(1).rebookLater).toBe(true);
    expect(warning()).not.toBeNull();
    expect(document.querySelector('[data-testid="ibCycleEndAddFills"]')).toBeNull();
    Object.defineProperty(post, 'status', { configurable: true, enumerable: true, writable: true, value: 409 });
    Object.defineProperty(post, 'json', { configurable: true, enumerable: true, writable: true, value: CYCLE_ENDS_BODY });
  });

  it('an add that ended no cycle tells the caller the cycle continues', async () => {
    await mount();
    await ask();
    await typeBuy('5', '31');
    post.status = 201;
    post.json = { id: 13, alsoIds: [14], endedCycle: false };
    await h.clickId('ibCycleEndAccept');
    expect(results).toEqual([{ cycleContinues: true }]);
  });

  it('an add that ended the cycle, and a plain add, tell the caller nothing', async () => {
    await mount();
    await ask();
    await typeBuy('5', '31');
    post.status = 201;
    post.json = { id: 13, alsoIds: [14], endedCycle: true };
    await h.clickId('ibCycleEndAccept');
    expect(results).toEqual([undefined]);
  });

  it('an edit is not offered the other fills', async () => {
    await mount({ fill: IB_FILLS[0] });
    await h.click('Save');
    expect(warning()).not.toBeNull();
    expect(document.querySelector('[data-testid="ibCycleEndAddFills"]')).toBeNull();
  });

  it('a changed warning keeps the typed rows, and the new Accept sends them with the new token', async () => {
    await mount();
    await ask();
    await typeBuy('5', '31');
    post.json = { ...CYCLE_ENDS_BODY, token: 'aaaaaaaaaaaa' };
    await h.clickId('ibCycleEndAccept');
    expect(calls).toHaveLength(2);
    expect(document.querySelector('[data-testid="ibCycleEndChanged"]')).not.toBeNull();
    expect(h.value('ibCycleEndAlsoShares-0')).toBe('5');
    post.status = 201;
    post.json = { id: 13, alsoIds: [14] };
    await h.clickId('ibCycleEndAccept');
    expect(bodyOf(2).acceptCycleEnd).toBe('aaaaaaaaaaaa');
    expect(bodyOf(2).alsoFills).toEqual([{ side: 'buy', shares: 5, price: '31' }]);
  });

  it('an early-loss step after the accepted request repeats it with the typed fills', async () => {
    await mount();
    await ask();
    await typeBuy('5', '31');
    post.json = { error: 'ib-early-sale-lost', dates: ['2026-12-09'] };
    await h.clickId('ibCycleEndAccept');
    expect(bodyOf(1).alsoFills).toHaveLength(1);
    expect(warning()).toBeNull();
    post.status = 201;
    post.json = { id: 13, alsoIds: [14] };
    await h.click('Save anyway');
    expect(calls).toHaveLength(3);
    expect(bodyOf(2).acceptEarlyLoss).toBe(true);
    expect(bodyOf(2).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect(bodyOf(2).alsoFills).toEqual([{ side: 'buy', shares: 5, price: '31' }]);
    expect([saved, closed]).toEqual([1, 1]);
  });

  it('a refused combined request is worded in the dialog, closes nothing and takes the acceptance back', async () => {
    await mount();
    await ask();
    await typeBuy('5', '31');
    post.status = 422;
    post.json = { error: 'ib-negative-shares' };
    await h.clickId('ibCycleEndAccept');
    expect(document.querySelector('[data-testid="error"]')).not.toBeNull();
    expect([saved, closed]).toEqual([0, 0]);
    post.status = 409;
    post.json = CYCLE_ENDS_BODY;
    await h.submit();
    expect(bodyOf(2).acceptCycleEnd).toBeUndefined();
    expect(bodyOf(2).alsoFills).toBeUndefined();
  });

  it('a bad row is worded at the warning and nothing is sent', async () => {
    await mount();
    await ask();
    await typeBuy('0', '31');
    await h.clickId('ibCycleEndAccept');
    expect(calls).toHaveLength(1);
    expect(document.querySelector('[data-testid="ibCycleEndAlsoError"]')).not.toBeNull();
    expect(warning()).not.toBeNull();
  });
});
