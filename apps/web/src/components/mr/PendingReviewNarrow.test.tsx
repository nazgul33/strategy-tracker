// A mean-reversion run's Pending tab on a phone and for a screen reader and a keyboard (spec D33, D34): each line a card with MR's columns,
// every box, picker and link named by what it acts on, the bucket picker within reach of the Tab key, and a stale correction's line.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register() (see PendingReview.test.tsx).
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { BUYS, MR_BUYS, MR_SELLS, SELLS, mrPendingRoutes, mrViewOf, resetMrPendingRoutes, run12, tabView } from '../../testing/mrPending';
import { mrReviewKit } from '../../testing/mrReviewKit';
import { stubMatchMedia } from '../../testing/pendingReviewKit';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrPendingReview } = await import('./PendingReview');

const { h, byId, btn, text, box, picker, pick } = mrReviewKit(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const el = (id: string) => elementByTestId(id) as HTMLElement;
const side = (group: string, key: string) => el(`mrReviewSide-${group}#${key}`);
const parts = (group: string, key: string) => [...el(`mrReviewLine-${group}#${key}`).children].map((c) => c.getAttribute('data-testid'));
const figures = (group: string, key: string) => [...side(group, key).querySelectorAll('[data-fig]')].map((c) => c.getAttribute('data-fig'));
const said = (node: Element, attr: string) =>
  (node.getAttribute(attr) ?? '').split(' ').filter((id) => id !== '').map((id) => document.getElementById(id)?.textContent ?? `(no #${id})`);

describe("a mean-reversion run's Pending tab, narrow and named", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let media: ReturnType<typeof stubMatchMedia>;

  const mount = async () => {
    await act(async () => root.render(React.createElement(MrPendingReview, { runId: 12, costPpm: 700 })));
    await h.flush();
  };

  beforeEach(() => {
    resetMrPendingRoutes();
    calls = installFetchStub(mrPendingRoutes);
    media = stubMatchMedia(true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    media.restore();
    restoreFetch();
  });

  it("narrow: each line is a card, strip on top, left above right, the strategy's columns read straight down", async () => {
    await mount();
    expect(media.queries).toContain('(max-width: 959px)');
    expect(parts(BUYS, 'C7')).toEqual([`mrReviewStrip-${BUYS}#C7`, `mrReviewSide-${BUYS}#C7`, `mrReviewSide-${BUYS}#R10`]);
    expect(parts(BUYS, 'L41')).toEqual([`mrReviewStrip-${BUYS}#L41`, `mrReviewSide-${BUYS}#L41`]);
    // A row that is booked already is folded to its strip.
    expect(parts(BUYS, 'L43')).toEqual([`mrReviewStrip-${BUYS}#L43`]);
    expect(text(`mrReviewNote-${BUYS}#C7`)).toBe('25 → 40 sh');
    expect(el(`mrReviewStrip-${BUYS}#C7`).contains(el(`mrReviewOut-${BUYS}#C7`))).toBe(true);
    // One set of columns heads both rows; the bucket of a booked fill stands where the screenshot's number does.
    expect([...el(`mrReviewHeads-12-${BUYS}`).querySelectorAll('[data-col]')].map((c) => c.getAttribute('data-col'))).toEqual(['order', 'shares', 'fill', 'fee']);
    expect(figures(BUYS, 'C7')).toEqual(['order', 'shares', 'fill', 'fee']);
    expect(figures(BUYS, 'R10')).toEqual(figures(BUYS, 'C7'));
    expect([...side(BUYS, 'C7').querySelectorAll('[data-fig]')].map((c) => c.textContent)).toEqual(['—', '40', '$27.10', '$0.27']);
    expect([...side(BUYS, 'R10').querySelectorAll('[data-fig]')].map((c) => c.textContent)).toEqual(['$27.10', '25', '$27.10', '$0.20']);
    for (const [key, verb, from] of [['C7', 'Take', 'correction'], ['R10', 'Delete', 'Bucket 4']] as const) {
      expect(side(BUYS, key).firstElementChild).toBe(box(BUYS, key));
      expect(text(`mrReviewVerb-${BUYS}#${key}`)).toBe(verb);
      expect(el(`mrReviewVerb-${BUYS}#${key}`).parentElement!.textContent).toBe(`${verb}${from}`);
    }
    // MR's own cells sit under the left row's figures: the picker, then the links, all finger sized.
    const own = side(BUYS, 'L41').querySelector('[data-sub]')!;
    expect(own.contains(picker('L41'))).toBe(true);
    expect(picker('L41').className).toContain('max-[959px]:py-1');
    expect(own.contains(btn('mrPendingEdit-41'))).toBe(true);
    expect(btn('mrPendingDismiss-7').className).toContain('max-[959px]:py-1.5');
    for (const id of [`mrReviewGroupToggle-updates-12-${BUYS}`, `mrReviewGroupMatch-12-${BUYS}`]) expect(el(id).className).toContain('max-[959px]:py-1.5');
    // A tap on a row ticks its box, and the correction's two boxes still move together.
    await act(async () => side(BUYS, 'R10').click());
    expect([box(BUYS, 'C7').checked, box(BUYS, 'R10').checked]).toEqual([false, false]);
  });

  it("every box's label names the action and the fill in the strategy's words", async () => {
    await mount();
    expect(box(BUYS, 'L41').getAttribute('aria-label')).toBe('Take: Buy 36 @ $27.38 on 2026-12-08 (shot 1)');
    expect(box(BUYS, 'C7').getAttribute('aria-label')).toBe('Take: Buy 40 @ $27.10 on 2026-12-08 (correction)');
    expect(box(BUYS, 'R10').getAttribute('aria-label')).toBe('Delete booked fill: Buy 25 @ $27.10 on 2026-12-08 (Bucket 4)');
    expect(box(BUYS, 'R11').getAttribute('aria-label')).toBe('Delete booked fill: Buy 30 @ $27.12 on 2026-12-08 (Bucket 3)');
    expect(box(SELLS, 'L44').getAttribute('aria-label')).toBe('Take: Sell 10 @ $30.10 on 2026-12-09 (shot 1)');
    expect(said(box(BUYS, 'C7'), 'aria-describedby')).toEqual(['applies the change']);
    expect(said(box(BUYS, 'R11'), 'aria-describedby')).toEqual(['keeps the booked fill', "can't delete alone: not the newest fill of bucket 3; it goes with the left box"]);
    const labels = [...document.querySelectorAll('[data-testid^="mrReviewBox-"]')].map((b) => b.getAttribute('aria-label'));
    expect(new Set(labels).size).toBe(labels.length);
    // A picker says whose bucket it picks, and a sell that needs one is described by the reason.
    expect(picker('L41').getAttribute('aria-label')).toBe('Bucket: Buy 36 @ $27.38');
    expect(picker('L42').getAttribute('aria-label')).toBe('Bucket: Buy 30 @ $27.10');
    expect(picker('L44').getAttribute('aria-label')).toBe('Bucket: Sell 10 @ $30.10');
    expect(said(picker('L44'), 'aria-describedby')).toEqual(['The tracker cannot tell which bucket sold this. Choose the bucket.']);
    // The links name their row; a group's own buttons are one set named by the group.
    expect(btn('mrPendingEdit-41').getAttribute('aria-label')).toBe('Edit: Buy 36 @ $27.38');
    expect(btn('mrPendingDismiss-7').getAttribute('aria-label')).toBe('Dismiss: Buy 40 @ $27.10');
    const links = el(`mrReviewGroupToggle-new-12-${BUYS}`).closest('[role="group"]')!;
    expect(said(links, 'aria-labelledby').join(' ')).toBe('This group: Buy Tue 2026-12-08');
    expect(picker('L41').closest('fieldset')!.getAttribute('role')).toBe('presentation');
  });

  it('the bucket picker is reachable by keyboard after its box, and choosing a bucket does not toggle the box', async () => {
    await mount();
    // The Tab key walks the document order: the row's box, its picker, its links. Nothing is taken out of that order.
    const stops = [...side(BUYS, 'L41').querySelectorAll<HTMLElement>('input, select, button, a')];
    expect(stops).toEqual([box(BUYS, 'L41'), picker('L41'), btn('mrPendingEdit-41'), btn('mrPendingReject-41')]);
    expect(el('mrReview').querySelectorAll('[tabindex]')).toHaveLength(0);
    expect(stops.map((stop) => (stop as HTMLInputElement).disabled)).toEqual([false, false, false, false]);
    expect(picker('L41').closest('fieldset')!.disabled).toBe(false);
    // The picker takes the focus itself, and a choice made with the keys changes the pick only.
    picker('L41').focus();
    expect(document.activeElement).toBe(picker('L41'));
    expect(box(BUYS, 'L41').checked).toBe(true);
    await pick('L41', '4');
    expect(picker('L41').value).toBe('4');
    expect(box(BUYS, 'L41').checked).toBe(true);
    await act(async () => picker('L41').dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true })));
    await act(async () => picker('L41').click());
    expect(box(BUYS, 'L41').checked).toBe(true);
    // An unticked row is not ticked by its picker, nor by a tap on the picker's word.
    expect(box(BUYS, 'L42').checked).toBe(false);
    await pick('L42', '1');
    await act(async () => picker('L42').closest('label')!.click());
    expect(box(BUYS, 'L42').checked).toBe(false);
    expect(picker('L42').value).toBe('1');
  });

  it('the toolbar scrolls sideways and keeps its counts; the footer stays reachable', async () => {
    await mount();
    const tools = el('pendingReviewTools');
    // Under 960 px the row does not wrap: it scrolls sideways, and no button shrinks.
    expect(tools.className).toContain('flex-nowrap');
    expect(tools.className).toContain('overflow-x-auto');
    expect(tools.className).toContain('min-[960px]:flex-wrap');
    const toggle = (cat: string) => btn(`pendingReviewToggle-${cat}`);
    expect(['new', 'updates', 'differs', 'bookedOnly'].map((cat) => toggle(cat).textContent!.replace('✓', ''))).toEqual(['New (2)', 'Updates (1)', 'Differs (1)', 'Booked only (0)']);
    expect(['new', 'updates', 'differs'].map((cat) => toggle(cat).getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false']);
    expect(toggle('differs').className).toContain('shrink-0');
    await act(async () => toggle('differs').click());
    expect(toggle('differs').getAttribute('aria-pressed')).toBe('true');
    expect([box(BUYS, 'L42').checked, box(BUYS, 'R11').checked]).toEqual([true, true]);
    // The footer is the last thing of the view and sticks to the bottom of the screen; a long list of groups scrolls inside it.
    const foot = el('mrReviewFoot');
    expect(el('mrReview').lastElementChild).toBe(foot);
    expect(foot.className).toContain('sticky bottom-0');
    const sums = el(`mrReviewFootGroup-12-${BUYS}`).parentElement!;
    expect(sums.className).toContain('overflow-y-auto');
    expect(sums.className).toContain('max-h-[20vh]');
    expect(el('mrReviewFootTotal').getAttribute('aria-live')).toBe('polite');
    // What holds "Confirm checked" back is said beside it, and describes it.
    expect(foot.contains(btn('mrReviewConfirm'))).toBe(true);
    expect(btn('mrReviewConfirm').disabled).toBe(true);
    expect(foot.contains(el('mrReviewBlocked'))).toBe(true);
    expect(said(btn('mrReviewConfirm'), 'aria-describedby')).toEqual(['Choose a bucket: Sell 10 @ $30.10']);
    await pick('L44', '3');
    expect(btn('mrReviewConfirm').disabled).toBe(false);
    expect(btn('mrReviewConfirm').textContent).toBe('Confirm checked (6)');
  });

  it('a stale correction is greyed correction-stale and says to dismiss it; its Dismiss is within reach', async () => {
    const stale = MR_BUYS.lines.map((l) => (l.left?.key === 'C7' ? { ...l, left: { ...l.left, disabled: 'correction-stale' as const } } : l));
    tabView.body = mrViewOf({ ...run12, groups: [{ ...MR_BUYS, lines: stale }, MR_SELLS] });
    await mount();
    expect(box(BUYS, 'C7').disabled).toBe(true);
    expect(box(BUYS, 'C7').checked).toBe(false);
    expect(text(`mrReviewWhy-${BUYS}#C7`)).toBe('the fill changed since: dismiss this correction');
    expect(said(box(BUYS, 'C7'), 'aria-describedby')).toEqual(['keeps the booked fill', 'the fill changed since: dismiss this correction']);
    // No button ticks the fill's delete on its own, and a tap on the greyed row does nothing.
    expect(box(BUYS, 'R10').checked).toBe(false);
    expect(btn('pendingReviewToggle-updates').disabled).toBe(true);
    await act(async () => side(BUYS, 'C7').click());
    expect(box(BUYS, 'C7').checked).toBe(false);
    expect(byId('mrPendingBucketFixed-C7')).toBeNull();
    // The line's one link stays live.
    expect(side(BUYS, 'C7').contains(btn('mrPendingDismiss-7'))).toBe(true);
    expect(btn('mrPendingDismiss-7').disabled).toBe(false);
    expect(btn('mrPendingDismiss-7').closest('fieldset')!.disabled).toBe(false);
    tabView.body = mrViewOf({ ...run12, groups: [{ ...MR_BUYS, version: '1111111111111111', lines: MR_BUYS.lines.filter((l) => l.left?.key !== 'C7') }, MR_SELLS] });
    await h.clickId('mrPendingDismiss-7');
    expect([...calls]).toEqual([{ method: 'POST', url: '/api/mr/corrections/7/dismiss', body: {} }]);
    expect(byId('mrPendingDismiss-7')).toBeNull();
  });
});
