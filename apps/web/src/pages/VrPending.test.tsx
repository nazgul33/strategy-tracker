// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import { VR_PENDING, VR_SUMMARY, VR_SUMMARY_FRESH } from '../testing/vr';
import { list, run5, run6, run7, view5, view6, view7, vrViewOf } from '../testing/vrPending';
import { vrPendingPage } from '../testing/vrPendingPage';

GlobalRegistrator.register();

const page = await vrPendingPage();
const { act, byId, click, flush, headIds, lines, render, section, sectionIds } = page;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const SERVER_ERROR = 'The server had a problem (http-500). Try again; if it keeps failing, check the server log.';

describe('VrPendingPage', () => {
  page.hooks();

  it("shows the runs with waiting fills in one view: a head per run with its name linked to the run, and the run's lists under the view", async () => {
    await render();
    expect(page.container.querySelector('h1')?.textContent).toBe('Pending');
    expect(page.container.querySelectorAll('[data-testid="vrReview"]')).toHaveLength(1);
    expect(headIds()).toEqual(['vrReviewRun-5']);
    expect(byId('vrReviewRunTitle-5')!.textContent).toBe('VR run #5 · TQQQ');
    expect(byId('vrReviewRun-5')!.querySelector('a[href="#/vr/5"]')!.textContent).toBe('TQQQ lump sum');
    expect(byId('vrPendingHeld-5')!.textContent).toBe('holds 179 sh · Pool $864.46');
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
    expect(page.container.textContent).toContain('No screenshot fills are waiting.');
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
    expect(page.stub.map((c) => c.url)).toEqual(['/api/vr/runs/5/pending/33/reject']);
    expect(section(5)).toBeTruthy();
    expect(byId('vrReviewEmpty')!.textContent).toBe('Nothing is waiting for review.');
    expect(lines()).toEqual([]);
    expect(page.container.textContent).not.toContain('No screenshot fills are waiting.');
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
    expect(page.container.querySelector('[role="alert"]')?.textContent).toBe(SERVER_ERROR);
    expect(sectionIds()).toEqual([]);
    expect(page.container.textContent).not.toContain('No screenshot fills are waiting.');

    list.status = 200;
    list.body = [run5, run6];
    const retry = [...page.container.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retry.click());
    await flush();
    expect(page.container.querySelector('[role="alert"]')).toBeNull();
    expect(sectionIds()).toEqual(['vrPendingRun-5']);
  });

  it("a run's view that cannot be read shows its error with Retry in its own block, keeps its lists, and the other runs draw", async () => {
    list.body = [run5, run6, run7];
    view5.status = 500;
    view5.body = {};
    await render();
    expect(headIds()).toEqual(['vrReviewRun-7']);
    expect(lines()).toEqual(['L33']);
    const failed = section(5)!;
    expect(failed.querySelector('[data-testid="vrPendingRunError-5"] [role="alert"]')!.textContent).toBe(SERVER_ERROR);
    expect(failed.querySelector('[data-testid="vrRejectedToggle"]')).not.toBeNull();
    expect(failed.querySelector('[data-testid="vrSetAsideToggle"]')).not.toBeNull();
    expect(byId('vrPendingRunError-7')).toBeNull();
    expect(page.container.textContent).not.toContain('No screenshot fills are waiting.');

    view5.status = 200;
    view5.body = vrViewOf(VR_PENDING.slice(0, 2), 5);
    const retry = [...failed.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!;
    await act(async () => retry.click());
    await flush();
    expect(byId('vrPendingRunError-5')).toBeNull();
    expect(headIds()).toEqual(['vrReviewRun-5', 'vrReviewRun-7']);
  });

  it('when the view of every shown run fails, each block says so and no empty view is drawn', async () => {
    view5.status = 500;
    view5.body = {};
    await render();
    expect(byId('vrReview')).toBeNull();
    expect(byId('vrPendingRunError-5')).not.toBeNull();
    expect(section(5)!.querySelector('[data-testid="vrRejectedToggle"]')).not.toBeNull();
  });
});
