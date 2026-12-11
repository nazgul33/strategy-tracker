// A closed run is a record: its Fills tab offers no Edit, Delete or Move (the server refuses them).
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { FILLS } from '../testing/fillsStub';
import { MOVE_BUCKETS } from '../testing/moveFills';
import { RUN, buttonByText, runDetailHelpers, runDetailRoutes } from '../testing/runDetail';
import type { FetchCalls } from '../testing/fetchStub';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { RunDetailPage } = await import('./RunDetail');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

let calls: FetchCalls;
const { flush } = runDetailHelpers({ act, calls: () => calls });

describe('RunDetailPage fills tab on a closed run', () => {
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
  });

  async function openFills(status: string) {
    const body = { ...RUN, status, state: { ...RUN.state, buckets: MOVE_BUCKETS } };
    calls = installFetchStub([{ url: '/api/runs/1/fills', json: FILLS }, ...runDetailRoutes(() => body)]);
    await act(async () => root.render(d(RunDetailPage, { id: 1 })));
    await flush();
    await act(async () => buttonByText('Fills').click());
    await flush();
  }

  it('hides Edit, Delete and Move', async () => {
    await openFills('closed');
    expect(document.body.textContent).toContain('$7,000.00');
    expect(document.querySelector('[id^="fillEdit-"], [id^="fillDelete-"], [id^="fillMove-"], #fillsMove')).toBeNull();
  });

  it('keeps them on an active run', async () => {
    await openFills('active');
    expect(document.getElementById('fillEdit-1')).not.toBeNull();
    expect(document.getElementById('fillsMove')).not.toBeNull();
  });
});
