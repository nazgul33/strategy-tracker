// VrPendingPanel: the run's waiting rows as lines of the pending review, VR's own cells (marks, "edited", the screenshots, "before this
// cycle") and the row links. The press and the page are in VrReview.test.tsx.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { DONT_KEEP } from '../../testing/keepPrompt';
import { myr } from '../../testing/pendingView';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_PENDING } from '../../testing/vr';
import { VR_REVIEW, vrViewOf } from '../../testing/vrPending';
import { resetVrTabRoutes, view, vrTabRoutes } from '../../testing/vrPendingStale';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingPanel } = await import('./VrPendingPanel');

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

const BUY = '2026-12-08:buy';
const SELL = '2026-12-09:sell';
const LATER = '2026-12-10:buy';

describe('VrPendingPanel', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let changed = 0;

  const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const btn = (id: string) => elementByTestId(id) as HTMLButtonElement;
  const box = (group: string, key: string) => elementByTestId(`vrReviewBox-${group}#${key}`) as HTMLInputElement;
  const lines = () => [...container.querySelectorAll('[data-testid^="vrReviewLine-"]')].map((el) => el.getAttribute('data-testid')!.split('#')[1]);
  /** The figures of a side: order price, shares, fill price, fee. */
  const figures = (group: string, key: string) =>
    [...elementByTestId(`vrReviewSide-${group}#${key}`).querySelectorAll('[data-fig]')].map((el) => el.textContent);
  /** The view rests a row's links through the disabled fieldset around them. */
  const rests = (id: string) => btn(id).closest('fieldset')!.disabled;
  const why = (group: string, key: string) => byId(`vrReviewWhy-${group}#${key}`)?.textContent ?? null;

  const mount = async () => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => (changed += 1) })));
    await h.flush();
  };
  const remount = async () => {
    await act(async () => root.render(null));
    await mount();
  };

  beforeEach(async () => {
    resetVrTabRoutes();
    changed = 0;
    calls = installFetchStub(vrTabRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await mount();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('shows the rows as lines in the server order with their figures', () => {
    expect(lines()).toEqual(['L31', 'L32', 'L33', 'L34']);
    expect(figures(BUY, 'L31')).toEqual(['$44.39', '3', '$44.39', 'auto']);
    expect(figures(BUY, 'L32')).toEqual(['—', '3', '$44.40', '$0.09']);
    expect(figures(SELL, 'L33')).toEqual(['—', '2', '$61.10', 'auto']);
    expect(figures(LATER, 'L34')).toEqual(['$43.66', '3', '$43.66', 'auto']);
  });

  it('says why a row is not ticked by a button: a mark, no date read, a date after today', () => {
    expect(why(BUY, 'L31')).toBeNull();
    expect(why(BUY, 'L32')).toBe('possible duplicate: tick it by hand');
    expect(why(SELL, 'L33')).toBe('no date read: tick it by hand');
    expect(why(LATER, 'L34')).toBe('dated after today: edit the date first');
    expect(box(LATER, 'L34').disabled).toBe(true);
    // Edit is the way out of a date after today; Reject stays too.
    expect(btn('vrPendingEdit-34').disabled).toBe(false);
    expect(btn('vrPendingReject-34').disabled).toBe(false);
  });

  it('says what a mark cites under its row, and nothing under a row with no mark', () => {
    expect(byId('vrPendingDup-32')!.textContent).toBe('possible duplicate of a fill at $44.39 (booked, waiting or rejected)');
    for (const id of [31, 33, 34]) expect(byId(`vrPendingDup-${id}`)).toBeNull();
    for (const id of [31, 32, 33, 34]) expect(byId(`vrPendingEdited-${id}`)).toBeNull();
  });

  it('an update line explains its own mark, so the mark is not repeated; a marked new row keeps it', async () => {
    view.body = VR_REVIEW;
    await remount();
    expect(elementByTestId(`vrReviewKind-${BUY}#L32`).textContent).toBe('Update');
    expect(elementByTestId(`vrReviewNote-${BUY}#L32`).textContent).toBe('3 → 4 sh');
    expect(byId('vrPendingDup-32')).toBeNull();
    expect(byId('vrPendingDup-34')!.textContent).toBe('the same fill is booked, waiting or rejected on another day (2026-12-07): 3 @ $43.10. Check the date');
  });

  it('a mark that cites an order price shows it', async () => {
    const cited = structuredClone(VR_REVIEW);
    const tag = cited.groups[2]!.lines[0]!.left!.tags[0]!;
    if (tag.t === 'mark') tag.orderPrice = myr('43.66');
    view.body = cited;
    await remount();
    expect(byId('vrPendingDup-34')!.textContent).toBe('the same fill is booked, waiting or rejected on another day (2026-12-07): 3 @ $43.10 (order price $43.66). Check the date');
  });

  it('says "edited" under a row the owner changed', async () => {
    view.body = vrViewOf([{ ...VR_PENDING[0]!, edited: true }]);
    await remount();
    expect(byId('vrPendingEdited-31')!.textContent).toBe('edited');
  });

  it('shows each stored screenshot once, by its number, in its group head', () => {
    const shot = elementByTestId(`vrReviewShot-5-${BUY}-1`);
    expect(shot.textContent).toBe('shot 1');
    expect(shot.querySelector('a')!.getAttribute('href')).toBe('/api/captures/9/image');
    expect(shot.querySelector('img')!.getAttribute('src')).toBe('/api/captures/9/image');
    expect(container.querySelectorAll(`[data-testid^="vrReviewShot-5-${BUY}-"]`)).toHaveLength(1);
    // Row 33's screenshot is gone.
    expect(byId(`vrReviewShot-5-${SELL}-1`)).toBeNull();
    expect(byId(`vrReviewShot-5-${LATER}-1`)!.querySelector('img')!.getAttribute('src')).toBe('/api/captures/10/image');
  });

  it('notes a day before the current cycle in its group head', async () => {
    const groups = vrViewOf(VR_PENDING).groups.map((g) => (g.key === BUY ? { ...g, beforeCycle: true } : g));
    view.body = { today: '2026-12-09', groups };
    await remount();
    expect(byId(`vrReviewBeforeCycle-5-${BUY}`)!.textContent).toBe('before this cycle');
    expect(byId(`vrReviewBeforeCycle-5-${SELL}`)).toBeNull();
  });

  it('with nothing waiting it says so and offers no press', async () => {
    view.body = vrViewOf([]);
    await remount();
    expect(byId('vrReviewEmpty')!.textContent).toBe('Nothing is waiting for review.');
    expect(byId('vrReviewConfirm')).toBeNull();
  });

  it('shows the error with Retry, and the view comes after a retry', async () => {
    view.status = 500;
    view.body = { error: 'boom' };
    await remount();
    expect(document.querySelector('[role="alert"]')!.textContent).toBe('The server had a problem (boom). Try again; if it keeps failing, check the server log.');
    expect(byId('vrReview')).toBeNull();
    view.status = 200;
    view.body = vrViewOf(VR_PENDING);
    await h.click('Retry');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(lines()).toHaveLength(4);
  });

  it('rejects a row, then reads the view again and reports the change', async () => {
    view.body = vrViewOf(VR_PENDING.filter((r) => r.id !== 31));
    const before = view.gets;
    await h.clickId('vrPendingReject-31');
    await h.click(DONT_KEEP); // the reject asks whether to keep the screenshot
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/vr/runs/5/pending/31/reject', body: {} }]);
    expect(view.gets).toBe(before + 1);
    expect(changed).toBe(1);
    expect(lines()).toEqual(['L32', 'L33', 'L34']);
  });

  it('cancelling the edit changes nothing', async () => {
    await h.clickId('vrPendingEdit-32');
    await h.click('Cancel');
    expect(h.dialogOpen()).toBe(false);
    expect(calls).toHaveLength(0);
    expect(changed).toBe(0);
  });

  it('while a reject is in flight every box, row link and the press rest', async () => {
    const held = holdNext('POST', '/reject');
    await act(async () => btn('vrPendingReject-33').click()); // no stored screenshot: nothing is asked
    await h.flush();
    for (const id of [31, 32, 33, 34]) for (const kind of ['Reject', 'Edit']) expect(rests(`vrPending${kind}-${id}`)).toBe(true);
    expect(box(BUY, 'L31').disabled).toBe(true);
    expect(btn('vrReviewConfirm').disabled).toBe(true);
    await act(async () => held.release());
    await h.flush();
    expect(rests('vrPendingEdit-32')).toBe(false);
    expect(box(BUY, 'L31').disabled).toBe(false);
    expect(btn('vrReviewConfirm').disabled).toBe(false);
  });
});
