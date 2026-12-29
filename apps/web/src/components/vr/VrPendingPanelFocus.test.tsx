// VrPendingPanel on a return to the window: the view is read again in place, as MR's is, and not while a row action or a press runs.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId, elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { groupWire, lineWire, myr, sideWire } from '../../testing/pendingView';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { resetVrTabRoutes, SERVER_ERROR, view, vrTabRoutes } from '../../testing/vrPendingStale';
import type { ViewAnswerWire } from '../pending/pendingViewTypes';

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

const EARLIER = '2026-12-08:buy';
const EVENING = '2026-12-10:buy';

const row = (key: string, filledOn: string, over: object = {}) =>
  sideWire(key, { filledOn, shares: 3, price: myr('44.39'), source: 'broker', ...over });

/** An open row of 12-08 and a broker row of 12-10, which the view greys until that day; the version follows the greying, as the server's does. */
const viewAt = (today: string): ViewAnswerWire => {
  const waits = today < '2026-12-10';
  return {
    today,
    groups: [
      groupWire(EARLIER, 5, { lines: [lineWire('new', row('L1', '2026-12-08'), null)] }),
      groupWire(EVENING, 5, { version: waits ? 'waits' : 'open', lines: [lineWire('new', row('L2', '2026-12-10', { disabled: waits ? 'after-today' : null }), null)] }),
    ],
  };
};

describe('VrPendingPanel on a return to the window', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const box = (group: string, key: string) => elementByTestId(`vrReviewBox-${group}#${key}`) as HTMLInputElement;
  const why = () => byId(`vrReviewWhy-${EVENING}#L2`)?.textContent ?? null;
  const mount = async () => {
    await act(async () => root.render(d(VrPendingPanel, { runId: 5, costPpm: 700, onChanged: () => {} })));
    await h.flush();
  };
  const lookAgain = async () => {
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await h.flush();
  };

  beforeEach(async () => {
    resetVrTabRoutes();
    view.body = viewAt('2026-12-09');
    installFetchStub(vrTabRoutes);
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

  it('a row dated after today becomes confirmable after the window regains focus past New York midnight', async () => {
    expect(box(EVENING, 'L2').disabled).toBe(true);
    expect(why()).toContain('can be confirmed from 00:00 New York');
    view.body = viewAt('2026-12-10');
    await lookAgain();
    expect(view.gets).toBe(2);
    expect(why()).toBeNull();
    expect(box(EVENING, 'L2').disabled).toBe(false);
    // A group that reads differently opens with its new rows ticked.
    expect(box(EVENING, 'L2').checked).toBe(true);
    await h.clickId(`vrReviewBox-${EVENING}#L2`);
    expect(box(EVENING, 'L2').checked).toBe(false);
  });

  it('ticked boxes are kept across the re-read', async () => {
    await h.clickId(`vrReviewBox-${EARLIER}#L1`);
    await h.clickId('vrPendingEdit-1');
    view.body = viewAt('2026-12-10');
    await lookAgain();
    expect(view.gets).toBe(2);
    expect(box(EARLIER, 'L1').checked).toBe(false);
    expect(h.dialogOpen()).toBe(true);
  });

  it('a return to the window reads nothing while a reject is in flight', async () => {
    const held = holdNext('POST', '/reject');
    await h.clickId('vrPendingReject-1');
    await lookAgain();
    expect(view.gets).toBe(1);
    held.release();
    await h.settle();
    // The reject's own read.
    expect(view.gets).toBe(2);
  });

  it('a return to the window reads nothing while a press is in flight', async () => {
    const held = holdNext('POST', '/pending/confirm-checked');
    await h.clickId('vrReviewConfirm');
    await h.clickId('confirmCheckedGo');
    await lookAgain();
    expect(view.gets).toBe(1);
    held.release();
    await h.settle();
  });

  it('a failed re-read keeps the list, rests its boxes and offers Retry', async () => {
    view.status = 500;
    view.body = { error: 'boom' };
    await lookAgain();
    expect(view.gets).toBe(2);
    expect(container.textContent).toContain(SERVER_ERROR);
    expect(box(EARLIER, 'L1').disabled).toBe(true);
    expect(h.findButton('Retry', container)).toBeDefined();
  });
});
