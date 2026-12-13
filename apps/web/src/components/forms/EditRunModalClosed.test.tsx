// A closed run takes no pool top-up (the server refuses it), but its gaps and cut-loss stay editable.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { inputByTestId, setInputValue } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { EditRunModal } = await import('./EditRunModal');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('EditRunModal on a closed run', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;

  const render = async (runClosed: boolean) => {
    await act(async () => {
      root.render(
        d(EditRunModal, {
          runId: 1, poolCents: 100_000, initialBuyPpm: 25_000, initialSellPpm: 10_000, initialCutLossPpm: 0,
          buckets: [], latestClose: null, runClosed, onClose: () => undefined, onSaved: () => undefined, onStale: () => undefined,
        }),
      );
    });
  };
  const save = async () => {
    await act(async () => (document.querySelector('[data-testid="runSaveBtn"]') as HTMLButtonElement).click());
    for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('offers no pool top-up and still saves the gaps', async () => {
    calls = installFetchStub([{ method: 'POST', url: '', json: { ok: true } }]);
    await render(true);
    expect(document.querySelector('[data-testid="poolTopupInput"]')).toBeNull();
    expect(document.querySelector('[data-testid="gapBuyInput"]')).not.toBeNull();
    await act(async () => setInputValue(inputByTestId('gapBuyInput'), '3'));
    await save();
    expect(calls.map((c) => c.url)).toEqual(['/api/runs/1/gaps']);
  });

  it('an open run still offers the top-up', async () => {
    calls = installFetchStub([{ method: 'POST', url: '', json: { ok: true } }]);
    await render(false);
    expect(document.querySelector('[data-testid="poolTopupInput"]')).not.toBeNull();
  });

  it('a pool top-up refused as run-closed (the run closed meanwhile) is worded as the closed run', async () => {
    calls = installFetchStub([
      { method: 'POST', url: '/pool', status: 409, json: { error: 'run-closed' } },
      { method: 'POST', url: '', json: { ok: true } },
    ]);
    await render(false);
    await act(async () => setInputValue(inputByTestId('poolTopupInput'), '500'));
    await save();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('This run is closed: its books can no longer be changed.');
    expect(calls.some((c) => c.url.includes('/gaps'))).toBe(false);
  });
});
