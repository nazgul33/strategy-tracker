// IbPendingPanel on a return to the window: the view is read again in place, as MR's is, and not while a row action or a press runs.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { byId, elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { holdNext } from '../../testing/holdFetch';
import { ibAssumedDetail } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL, IB_PENDING_FUTURE, ibTab, ibTabRoutes, ibViewOf, resetIbTab } from '../../testing/ibPending';
import { DONT_KEEP } from '../../testing/keepPrompt';
import { vrDialogHelpers } from '../../testing/vrDialog';
import type { ViewAnswerWire } from '../pending/pendingViewTypes';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbPendingPanel } = await import('./IbPendingPanel');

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

const EARLIER = 'ibReviewBox-2026-12-07#L41';
const EVENING = 'ibReviewBox-2026-12-09#L49';

/** A row of 12-07 and a broker row of 12-09, which the view greys until that day; the version follows the greying, as the server's does. */
const viewAt = (today: string): ViewAnswerWire => {
  const waits = today < '2026-12-09';
  const answer = ibViewOf([], [IB_PENDING_BY_LABEL['as-expected'], { ...IB_PENDING_FUTURE, dateAfterToday: waits }], { today });
  return {
    ...answer,
    groups: answer.groups.map((g) => ({
      ...g,
      version: g.key === '2026-12-09' ? `${g.version}|${waits}` : g.version,
      lines: g.lines.map((l) => ({ ...l, left: l.left === null ? null : { ...l.left, source: 'broker' as const, shot: null } })),
    })),
  };
};

describe('IbPendingPanel on a return to the window', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const box = (id: string) => elementByTestId(id) as HTMLInputElement;
  const why = () => byId('ibReviewWhy-2026-12-09#L49')?.textContent ?? null;
  const lookAgain = async () => {
    await act(async () => void window.dispatchEvent(new Event('focus')));
    await h.flush();
  };

  beforeEach(async () => {
    resetIbTab();
    ibTab.view.body = viewAt('2026-12-08');
    installFetchStub(ibTabRoutes);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(IbPendingPanel, { runId: 5, detail: ibAssumedDetail([]), onChanged: () => {} })));
    await h.flush();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  it('a row dated after today becomes confirmable after the window regains focus past New York midnight', async () => {
    expect(box(EVENING).disabled).toBe(true);
    expect(why()).toContain('can be confirmed from 00:00 New York');
    ibTab.view.body = viewAt('2026-12-09');
    await lookAgain();
    expect(ibTab.view.gets).toBe(2);
    expect(why()).toBeNull();
    expect(box(EVENING).disabled).toBe(false);
    const before = box(EVENING).checked;
    await h.clickId(EVENING);
    expect(box(EVENING).checked).toBe(!before);
  });

  it('ticked boxes are kept across the re-read', async () => {
    const before = box(EARLIER).checked;
    await h.clickId(EARLIER);
    await h.clickId('ibPendingEdit-41');
    ibTab.view.body = viewAt('2026-12-09');
    await lookAgain();
    expect(ibTab.view.gets).toBe(2);
    expect(box(EARLIER).checked).toBe(!before);
    expect(h.dialogOpen()).toBe(true);
  });

  it('a return to the window reads nothing while a reject is in flight', async () => {
    const held = holdNext('POST', '/reject');
    await h.clickId('ibPendingReject-41');
    await h.click(DONT_KEEP);
    await lookAgain();
    expect(ibTab.view.gets).toBe(1);
    held.release();
    await h.settle();
    // The reject's own read.
    expect(ibTab.view.gets).toBe(2);
  });

  it('a return to the window reads nothing while a press is in flight', async () => {
    const held = holdNext('POST', '/pending/confirm-checked');
    await h.clickId('ibReviewConfirm');
    await h.clickId('confirmCheckedGo');
    await lookAgain();
    expect(ibTab.view.gets).toBe(1);
    held.release();
    await h.settle();
  });

  it('a failed re-read keeps the list, rests its boxes and offers Retry', async () => {
    ibTab.view.status = 500;
    ibTab.view.body = { error: 'boom' };
    await lookAgain();
    expect(ibTab.view.gets).toBe(2);
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(box(EARLIER).disabled).toBe(true);
    expect(h.findButton('Retry', container)).toBeDefined();
  });
});
