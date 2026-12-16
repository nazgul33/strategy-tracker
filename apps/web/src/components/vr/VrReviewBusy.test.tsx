// While a press of "Confirm checked" is in flight, the buttons around the VR view rest: the Rejected list's "Back to waiting" on a run's tab,
// and "Upload screenshot" on the VR Pending page.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { VR_REJECTED } from '../../testing/vr';
import { resetVrPendingRoutes, vrPendingRoutes } from '../../testing/vrPending';
import { resetVrTabRoutes, vrTabRoutes } from '../../testing/vrPendingStale';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingPanel } = await import('./VrPendingPanel');
const { VrPendingPage } = await import('../../pages/VrPending');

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

const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;

describe('the buttons around the VR view while a press runs', () => {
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

  /** Presses "Confirm checked" and holds its request; `release` lets it and the re-read after it end. */
  const pressHeld = async () => {
    const hold = holdNext('POST', '/pending/confirm-checked');
    await h.clickId('vrReviewConfirm');
    await act(async () => btn('confirmCheckedGo').click());
    await h.flush();
    return async () => {
      await act(async () => hold.release());
      await h.flush();
      await h.settle();
    };
  };

  it("a run's tab: the Rejected list rests from the press to the end of its re-read", async () => {
    resetVrTabRoutes();
    installFetchStub([{ url: '/pending/rejected', json: VR_REJECTED }, ...vrTabRoutes]);
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => {} })));
    await h.flush();
    await h.clickId('vrRejectedToggle');
    expect(btn('vrRestore-41').disabled).toBe(false);
    const release = await pressHeld();
    expect(btn('vrRestore-41').disabled).toBe(true);
    await release();
    expect(btn('vrRestore-41').disabled).toBe(false);
  });

  it('the VR Pending page: "Upload screenshot" rests from the press to the end of its re-read', async () => {
    resetVrPendingRoutes();
    installFetchStub(vrPendingRoutes);
    await act(async () => root.render(d(VrPendingPage)));
    await h.flush();
    expect(btn('uploadScreenshot').disabled).toBe(false);
    const release = await pressHeld();
    expect(btn('uploadScreenshot').disabled).toBe(true);
    await release();
    expect(btn('uploadScreenshot').disabled).toBe(false);
  });
});
