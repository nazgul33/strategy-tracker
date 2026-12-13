// The Run page re-reads the run when the tab regains focus (a pool or gap changed in another tab shows up).
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { RUN, runDetailHelpers, runDetailRoutes } from '../testing/runDetail';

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

describe('RunDetailPage focus refresh', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let runBody: Record<string, unknown> = RUN;
  let runReads = 0;
  const { flush } = runDetailHelpers({ act, calls: () => [] as never });

  beforeEach(async () => {
    runBody = RUN;
    runReads = 0;
    installFetchStub(runDetailRoutes(() => { runReads += 1; return runBody; }));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(RunDetailPage, { id: 1 })));
    await flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('re-reads the run when the window gains focus, and shows what another tab changed', async () => {
    const before = runReads;
    expect(document.body.textContent).toContain('1,000.00');
    runBody = { ...RUN, poolCents: 250_000, progressView: { ...RUN.progressView, cashCents: 250_000 }, state: { ...RUN.state, cashCents: 250_000 } };

    await act(async () => void window.dispatchEvent(new Event('focus')));
    await flush();

    expect(runReads).toBe(before + 1);
    expect(document.body.textContent).toContain('2,500.00');
  });
});
