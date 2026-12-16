// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls } from '../testing/fetchStub';
import { VR_PENDING, VR_SUMMARY, VR_SUMMARY_FRESH } from '../testing/vr';
import { list, resetVrPendingRoutes, run5, run6, run7, view5, view6, view7, vrPendingRoutes, vrViewOf } from '../testing/vrPending';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingPage } = await import('./VrPending');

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

const SERVER_ERROR = 'The server had a problem (http-500). Try again; if it keeps failing, check the server log.';

describe('VrPendingPage', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let stub: FetchCalls;

  const render = async () => {
    await act(async () => root.render(d(VrPendingPage)));
    await flush();
  };
  const click = async (testId: string) => {
    await act(async () => (container.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click());
    await flush();
  };
  const byId = (id: string) => container.querySelector(`[data-testid="${id}"]`);
  /** A run's block under the view: its name and its Rejected and Set aside lists. */
  const section = (id: number) => container.querySelector(`section[data-testid="vrPendingRun-${id}"]`);
  const sectionIds = () => [...container.querySelectorAll('section[data-testid^="vrPendingRun-"]')].map((s) => s.getAttribute('data-testid'));
  const headIds = () => [...container.querySelectorAll('[data-testid^="vrReviewRun-"]')].map((s) => s.getAttribute('data-testid'));
  const lines = () => [...container.querySelectorAll('[data-testid^="vrReviewLine-"]')].map((el) => el.getAttribute('data-testid')!.split('#')[1]);

  beforeEach(() => {
    resetVrPendingRoutes();
    stub = installFetchStub(vrPendingRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it("shows the runs with waiting fills in one view: a head per run with its name linked to the run, and the run's lists under the view", async () => {
    await render();
    expect(container.querySelector('h1')?.textContent).toBe('Pending');
    expect(container.querySelectorAll('[data-testid="vrReview"]')).toHaveLength(1);
    expect(headIds()).toEqual(['vrReviewRun-5']);
    expect(byId('vrReviewRunTitle-5')!.textContent).toBe('VR run #5 · TQQQ');
    expect(byId('vrReviewRun-5')!.querySelector('a[href="#/vr/5"]')!.textContent).toBe('TQQQ lump sum');
    expect(lines()).toEqual(['L31', 'L32']);
    expect(sectionIds()).toEqual(['vrPendingRun-5']);
    const s = section(5)!;
    expect(s.querySelector('a[href="#/vr/5"]')!.textContent).toBe('TQQQ lump sum');
    expect(s.querySelector('[data-testid="vrRejectedToggle"]')).not.toBeNull();
    expect(s.querySelector('[data-testid="vrSetAsideToggle"]')).not.toBeNull();
    // The view comes before the lists.
    expect(byId('vrReview')!.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(view5.gets).toBe(1);
    expect(view6.gets).toBe(0);
    expect(section(6)).toBeNull();
  });

  it('a closed or paused run with waiting fills is shown too, the runs by id', async () => {
    view6.body = vrViewOf([VR_PENDING[3]!], 6);
    list.body = [
      { ...VR_SUMMARY_FRESH, pendingCount: 1 },
      { ...run7, status: 'closed' },
      run5,
    ];
    await render();
    expect(headIds()).toEqual(['vrReviewRun-5', 'vrReviewRun-6', 'vrReviewRun-7']);
    expect(sectionIds()).toEqual(['vrPendingRun-5', 'vrPendingRun-6', 'vrPendingRun-7']);
    expect(view7.gets).toBe(1);
    expect(byId('vrReviewRun-7')!.textContent).toContain('Run closed: only Reject is possible.');
    expect(byId('vrReviewRun-6')!.textContent).not.toContain('Run closed');
    // A closed run's lists offer no way back to waiting.
    await act(async () => (section(7)!.querySelector('[data-testid="vrRejectedToggle"]') as HTMLButtonElement).click());
    await flush();
    expect(section(7)!.querySelector('[data-testid="vrRejectedClosed"]')).not.toBeNull();
  });

  it('no run has waiting fills: the empty note', async () => {
    list.body = [{ ...run5, pendingCount: 0 }, run6];
    await render();
    expect(container.textContent).toContain('No screenshot fills are waiting.');
    expect(sectionIds()).toEqual([]);
    expect(byId('vrReview')).toBeNull();
    expect(view5.gets).toBe(0);
  });

  it('a run stays after its last fill is decided: its lists, under a view with nothing waiting', async () => {
    view5.body = vrViewOf([VR_PENDING[2]!], 5); // no stored screenshot: its reject asks nothing
    list.body = [{ ...run5, pendingCount: 1 }, run6];
    await render();
    expect(section(5)).toBeTruthy();

    view5.body = vrViewOf([], 5);
    list.body = [{ ...run5, pendingCount: 0 }, run6];
    await click('vrPendingReject-33');
    expect(stub.map((c) => c.url)).toEqual(['/api/vr/runs/5/pending/33/reject']);
    expect(section(5)).toBeTruthy();
    expect(byId('vrReviewEmpty')!.textContent).toBe('Nothing is waiting for review.');
    expect(lines()).toEqual([]);
    expect(container.textContent).not.toContain('No screenshot fills are waiting.');
  });

  it('a run that gains waiting fills appears when the page reads again, and the others stay', async () => {
    view5.body = vrViewOf([VR_PENDING[2]!], 5);
    list.body = [{ ...run5, pendingCount: 1 }, run6];
    await render();

    view5.body = vrViewOf([], 5);
    list.body = [{ ...run5, pendingCount: 0 }, run6, { ...VR_SUMMARY, id: 7, name: 'Late run', pendingCount: 1 }];
    await click('vrPendingReject-33');
    expect(sectionIds()).toEqual(['vrPendingRun-5', 'vrPendingRun-7']);
    // Run 5 has nothing waiting any more, so only run 7 has a head in the view.
    expect(headIds()).toEqual(['vrReviewRun-7']);
  });

  it('a failed list read shows the error with Retry', async () => {
    list.status = 500;
    list.body = {};
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(SERVER_ERROR);
    expect(sectionIds()).toEqual([]);
    expect(container.textContent).not.toContain('No screenshot fills are waiting.');

    list.status = 200;
    list.body = [run5, run6];
    const retry = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retry.click());
    await flush();
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(sectionIds()).toEqual(['vrPendingRun-5']);
  });

  it("a run's view that cannot be read fails the read as a whole", async () => {
    view5.status = 500;
    view5.body = {};
    await render();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(SERVER_ERROR);
    expect(byId('vrReview')).toBeNull();
    expect(container.textContent).not.toContain('No screenshot fills are waiting.');
  });
});
