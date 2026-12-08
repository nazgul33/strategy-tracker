// IbFillDialog: the cycle-end acceptance remembered for the same request is sent again after an early-loss step; a 409 `ib-cycle-ends` to it
// (the run changed meanwhile) opens the warning headed by the changed line.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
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

const NEW_TOKEN = 'fedcba987654';
const post = { method: 'POST' as const, url: '/fills', status: 409, json: CYCLE_ENDS_BODY as unknown };

describe('IbFillDialog changed cycle end', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const flags = (n: number) => calls[n]!.body as Record<string, unknown>;

  beforeEach(() => {
    post.status = 409;
    post.json = CYCLE_ENDS_BODY;
    calls = installFetchStub([post]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('Accept, the early-loss step, then "Save anyway" answered by a new 409 ib-cycle-ends shows the changed line; Accept sends the new token', async () => {
    await act(async () =>
      root.render(d(IbFillDialog, { runId: 5, costPpm: 700, fillDate: '2026-12-09', takeProfitType: 'loc', onClose: () => {}, onSaved: () => {} })),
    );
    await h.flush();
    await h.type('ibFillSharesInput', '3');
    await h.type('ibFillPriceInput', '71.80');
    await h.submit();
    expect(byId('ibCycleEndChanged')).toBeNull();
    post.json = { error: 'ib-early-sale-lost', dates: ['2026-12-09'] };
    await h.click('Accept');
    expect(byId('ibEarlyLoss')).not.toBeNull();
    post.json = { ...CYCLE_ENDS_BODY, token: NEW_TOKEN };
    await h.click('Save anyway');
    expect(calls).toHaveLength(3);
    expect(flags(2).acceptCycleEnd).toBe(CYCLE_ENDS_BODY.token);
    expect(flags(2).acceptEarlyLoss).toBe(true);
    expect(byId('ibCycleEndChanged')!.textContent).toBe(lookup('en', 'ib.cycleEnd.changed'));
    expect(byId('ibEarlyLoss')).toBeNull();

    post.status = 201;
    post.json = { id: 13 };
    await h.click('Accept');
    expect(calls).toHaveLength(4);
    expect(flags(3).acceptCycleEnd).toBe(NEW_TOKEN);
  });
});
