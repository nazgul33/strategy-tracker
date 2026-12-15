// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../testing/dom';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { holdNext } from '../testing/holdFetch';
import { splitRoute } from '../testing/runSplits';
import { countGets, imageFile, pickFiles, stubUploads } from '../testing/upload';
import { VR_DETAIL } from '../testing/vr';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrRunPage } = await import('./VrRun');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('VrRunPage left while its upload popup is mid-batch', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    installFetchStub([
      splitRoute(5),
      { url: '/pending/view', json: { today: '2026-12-09', groups: [] } },
      { url: '/cycles', json: [] },
      { url: '/notifications', json: [] },
      { url: '/fills', json: [] },
      { url: '/cash', json: [] },
      { url: '/api/vr/runs/5', json: VR_DETAIL },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('reads neither the run nor a tab again for a page that is going away', async () => {
    const held = holdNext('POST', '/api/captures');
    stubUploads([{ json: { events: [{ type: 'vr-outcome', runId: 5, ticker: 'TQQQ', outcome: 'duplicate' }] } }]);
    await act(async () => root.render(d(VrRunPage, { id: 5 })));
    await flush();
    await act(async () => (elementByTestId('uploadScreenshot') as HTMLButtonElement).click());
    await pickFiles(act, [imageFile('vr-1.png')]);
    await act(async () => (elementByTestId('uploadSubmit') as HTMLButtonElement).click());
    await flush();

    const runGets = countGets('/api/vr/runs/5');
    const tabGets = countGets('/fills');
    await act(async () => root.render(null));
    held.release();
    await flush();
    expect(runGets()).toBe(0);
    expect(tabGets()).toBe(0);
  });
});
