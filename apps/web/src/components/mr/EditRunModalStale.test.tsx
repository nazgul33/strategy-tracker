// The Edit run dialog is a compare-and-set on the pool: it sends the pool it opened with, words a pool-changed refusal and keeps the typed amount;
// it sends the gaps only when one of the three fields changed, and only the gaps when its pool step already saved.
// A closed run takes no pool top-up (the server refuses it), but its gaps and cut-loss stay editable.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { alertText, inputByTestId, setInputValue } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';
import { flush } from '../../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrEditRunModal } = await import('./EditRunModal');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('MrEditRunModal against another tab', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let stale = 0;
  let saved = 0;

  const render = async (over: { runClosed?: boolean } = {}) => {
    await act(async () => {
      root.render(
        d(MrEditRunModal, {
          runId: 1, poolCents: 100_000, initialBuyPpm: 25_000, initialSellPpm: 10_000, initialCutLossPpm: 35_000,
          buckets: [], latestClose: null, onClose: () => undefined, onSaved: () => void (saved += 1), onStale: () => void (stale += 1), ...over,
        }),
      );
    });
  };
  const save = async () => {
    await act(async () => (document.querySelector('[data-testid="runSaveBtn"]') as HTMLButtonElement).click());
    await flush();
  };
  const type = (testid: string, value: string) => act(async () => setInputValue(inputByTestId(testid), value));
  const urls = () => calls.map((c) => c.url);

  beforeEach(() => {
    stale = 0;
    saved = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a top-up alone sends the pool with fromPoolCents and no gaps', async () => {
    calls = installFetchStub([{ method: 'POST', url: '', json: { ok: true } }]);
    await render();
    await type('poolTopupInput', '500');
    await save();
    expect(urls()).toEqual(['/api/mr/runs/1/pool']);
    expect(calls[0]!.body).toEqual({ amountCents: 150_000, fromPoolCents: 100_000 });
    expect(saved).toBe(1);
  });

  it('a save with nothing to send posts nothing, says nothing changed, does not call onSaved and keeps the dialog open', async () => {
    calls = installFetchStub([{ method: 'POST', url: '', json: { ok: true } }]);
    await render();
    await save();
    expect(calls.length).toBe(0);
    expect(saved).toBe(0);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.querySelector('[role="status"]')?.textContent).toBe('Nothing changed: no top-up and no change to the gaps or the cut-loss, so nothing was sent.');
    await type('gapBuyInput', '3');
    expect(document.querySelector('[data-testid="poolNothingChanged"]')).toBeNull();
  });

  it('a gaps change alone sends only the gaps', async () => {
    calls = installFetchStub([{ method: 'POST', url: '', json: { ok: true } }]);
    await render();
    await type('gapSellInput', '0.5');
    await save();
    expect(urls()).toEqual(['/api/mr/runs/1/gaps']);
    expect(calls[0]!.body).toEqual({ buyGapPpm: 25_000, sellGapPpm: 5_000, cutLossPpm: 35_000 });
  });

  it('a pool changed meanwhile is worded with the new pool, re-reads the run, keeps the amount, and the retry adds to the new pool', async () => {
    const pool: Route = { method: 'POST', url: '/pool', status: 409, json: { error: 'pool-changed', poolCents: 200_000 } };
    calls = installFetchStub([pool, { method: 'POST', url: '', json: { ok: true } }]);
    await render();
    await type('poolTopupInput', '500');
    await save();
    expect(alertText()).toContain('The pool is now $2000.00');
    expect(stale).toBe(1);
    expect(saved).toBe(0);
    expect(urls()).toEqual(['/api/mr/runs/1/pool']);
    expect(inputByTestId('poolTopupInput').value).toBe('500');

    pool.status = 200;
    pool.json = { ok: true };
    await save();
    expect(calls[1]!.body).toEqual({ amountCents: 250_000, fromPoolCents: 200_000 });
    expect(saved).toBe(1);
  });

  it('a retry after a failed gaps step sends only the gaps', async () => {
    const gaps: Route = { method: 'POST', url: '/gaps', status: 500, json: { error: 'boom' } };
    calls = installFetchStub([gaps, { method: 'POST', url: '', json: { ok: true } }]);
    await render();
    await type('poolTopupInput', '500');
    await type('gapBuyInput', '3');
    await save();
    expect(urls()).toEqual(['/api/mr/runs/1/pool', '/api/mr/runs/1/gaps']);
    expect(alertText()).toContain('gap update failed');
    expect(stale).toBe(1);
    expect(saved).toBe(0);

    gaps.status = 200;
    gaps.json = { ok: true };
    await save();
    expect(urls()).toEqual(['/api/mr/runs/1/pool', '/api/mr/runs/1/gaps', '/api/mr/runs/1/gaps']);
    expect(saved).toBe(1);
  });

  it('a closed run offers no pool top-up and still saves the gaps', async () => {
    calls = installFetchStub([{ method: 'POST', url: '', json: { ok: true } }]);
    await render({ runClosed: true });
    expect(document.querySelector('[data-testid="poolTopupInput"]')).toBeNull();
    expect(document.querySelector('[data-testid="gapBuyInput"]')).not.toBeNull();
    await act(async () => setInputValue(inputByTestId('gapBuyInput'), '3'));
    await save();
    expect(calls.map((c) => c.url)).toEqual(['/api/mr/runs/1/gaps']);
  });

  it('a pool top-up refused as run-closed (the run closed meanwhile) is worded as the closed run', async () => {
    calls = installFetchStub([
      { method: 'POST', url: '/pool', status: 409, json: { error: 'run-closed' } },
      { method: 'POST', url: '', json: { ok: true } },
    ]);
    await render();
    await act(async () => setInputValue(inputByTestId('poolTopupInput'), '500'));
    await save();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('This run is closed: its books can no longer be changed.');
    expect(calls.some((c) => c.url.includes('/gaps'))).toBe(false);
  });
});
