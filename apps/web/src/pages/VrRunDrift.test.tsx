// VrRunPage: the note under the summary when the book has drifted from the cycle's opening count.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { splitRoute } from '../testing/runSplits';
import { VR_DETAIL, vrDetail } from '../testing/vr';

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

describe('VrRunPage cycle drift', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let detail: unknown;

  const render = async () => {
    await act(async () => root.render(d(VrRunPage, { id: 5 })));
    await flush();
  };
  const note = () => document.querySelector('[data-testid="vrCycleDrift"]');

  beforeEach(() => {
    detail = VR_DETAIL;
    installFetchStub([
      splitRoute(5),
      { url: '/cycles', json: [] },
      { url: '/fills', json: [] },
      { url: '/cash', json: [] },
      {
        url: '/api/vr/runs/5',
        get json() {
          return detail;
        },
      },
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

  it('the drift note shows when cycleDrift is set', async () => {
    detail = vrDetail({ cycleDrift: { expectedShares: 179, openShares: 176 } });
    await render();
    expect(note()!.textContent).toBe(
      'This cycle opened with 176 shares; the books now give 179 before its own fills. The remaining ladder is anchored on the opening count, and its sell rungs are capped at the shares held.',
    );
  });

  it('shows no note on a closed run, drift or not', async () => {
    const open = vrDetail({ cycleDrift: { expectedShares: 179, openShares: 176 } });
    detail = { ...open, run: { ...open.run, status: 'closed' as const } };
    await render();
    expect(note()).toBeNull();
  });

  it('shows no note when the book agrees with the cycle', async () => {
    await render();
    expect(note()).toBeNull();
  });
});
