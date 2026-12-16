// The VR Pending tab on a phone and for a screen reader (spec D33, D34): each line a card with VR's columns, every box and button named by
// what it acts on, the toolbar and the footer within reach.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ViewAnswerWire } from '../pending/pendingViewTypes';
import { elementByTestId } from '../../testing/dom';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import { stubMatchMedia } from '../../testing/pendingReviewKit';
import { vrDialogHelpers } from '../../testing/vrDialog';
import { VR_REVIEW } from '../../testing/vrPending';
import { resetVrTabRoutes, view, vrTabRoutes } from '../../testing/vrPendingStale';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VrPendingPanel } = await import('./VrPendingPanel');

const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const [BUY, SELL, LATER] = ['2026-12-08:buy', '2026-12-09:sell', '2026-12-10:buy'];
const el = (id: string) => elementByTestId(id) as HTMLElement;
const box = (group: string, key: string) => el(`vrReviewBox-${group}#${key}`) as HTMLInputElement;
const side = (group: string, key: string) => el(`vrReviewSide-${group}#${key}`);
const parts = (group: string, key: string) => [...el(`vrReviewLine-${group}#${key}`).children].map((c) => c.getAttribute('data-testid'));
const figures = (group: string, key: string) => [...side(group, key).querySelectorAll('[data-fig]')].map((c) => c.getAttribute('data-fig'));
const said = (node: Element, attr: string) =>
  (node.getAttribute(attr) ?? '').split(' ').filter((id) => id !== '').map((id) => document.getElementById(id)?.textContent ?? `(no #${id})`);

/** `VR_REVIEW` with its update row read from a second screenshot. */
const TWO_SHOTS: ViewAnswerWire = {
  ...VR_REVIEW,
  groups: VR_REVIEW.groups.map((g) =>
    g.key !== BUY ? g : {
      ...g,
      shots: [{ ordinal: 1, captureId: 9, rows: 1 }, { ordinal: 2, captureId: 12, rows: 1 }],
      lines: g.lines.map((l) => (l.left?.key === 'L32' ? { ...l, left: { ...l.left, shot: 2, captureId: 12 } } : l)),
    },
  ),
};

describe('the VR Pending tab, narrow and named', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let media: ReturnType<typeof stubMatchMedia>;

  const mount = async () => {
    await act(async () => root.render(React.createElement(VrPendingPanel, { runId: 5, costPpm: 700, ticker: 'TQQQ', onChanged: () => {} })));
    await h.flush();
  };

  beforeEach(() => {
    resetVrTabRoutes();
    view.body = TWO_SHOTS;
    installFetchStub([{ url: '/pending/rejected', json: [] }, { url: '/pending/set-aside', json: [] }, ...vrTabRoutes]);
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
    // Three columns need 880 px, which the page has from a 960 px window on: under that every line is a card.
    expect(media.queries).toContain('(max-width: 959px)');
    expect(parts(BUY, 'L32')).toEqual([`vrReviewStrip-${BUY}#L32`, `vrReviewSide-${BUY}#L32`, `vrReviewSide-${BUY}#R12`]);
    expect(parts(BUY, 'L31')).toEqual([`vrReviewStrip-${BUY}#L31`, `vrReviewSide-${BUY}#L31`]);
    // A row that is booked already is folded to its strip.
    expect(parts(SELL, 'L33')).toEqual([`vrReviewStrip-${SELL}#L33`]);
    const strip = el(`vrReviewStrip-${BUY}#L32`);
    expect([`vrReviewKind-${BUY}#L32`, `vrReviewNote-${BUY}#L32`, `vrReviewOut-${BUY}#L32`].map((id) => strip.contains(el(id)))).toEqual([true, true, true]);
    expect(el(`vrReviewNote-${BUY}#L32`).textContent).toBe('3 → 4 sh');
    // One set of columns heads both rows: order price, shares, fill price, fee.
    expect([...el(`vrReviewHeads-5-${BUY}`).querySelectorAll('[data-col]')].map((c) => c.getAttribute('data-col'))).toEqual(['order', 'shares', 'fill', 'fee']);
    expect(figures(BUY, 'L32')).toEqual(['order', 'shares', 'fill', 'fee']);
    expect(figures(BUY, 'R12')).toEqual(figures(BUY, 'L32'));
    expect([...side(BUY, 'L32').querySelectorAll('[data-fig]')].map((c) => c.textContent)).toEqual(['$43.66', '4 / 4', '$43.66', 'auto']);
    expect([...side(BUY, 'R12').querySelectorAll('[data-fig]')].map((c) => c.textContent)).toEqual(['$43.66', '3', '$43.66', '$0.09']);
    expect(side(BUY, 'R12').querySelector('[data-fig="shares"]')!.getAttribute('data-differs')).toBe('true');
    // Each row has its box at the left edge, then what it does and where it comes from.
    for (const [key, verb, from] of [['L32', 'Take', 'shot 2'], ['R12', 'Delete', 'screenshot']] as const) {
      expect(side(BUY, key).firstElementChild).toBe(box(BUY, key));
      expect(el(`vrReviewVerb-${BUY}#${key}`).textContent).toBe(verb);
      expect(el(`vrReviewVerb-${BUY}#${key}`).parentElement!.textContent).toBe(`${verb}${from}`);
    }
    // VR's own cells sit under the left row's figures: the mark is left out of an update, the links are finger sized.
    const own = side(BUY, 'L32').querySelector('[data-sub]')!;
    expect(own.contains(el('vrPendingEdit-32'))).toBe(true);
    expect(el('vrPendingEdit-32').className).toContain('max-[959px]:py-1.5');
    expect(side(LATER, 'L34').querySelector('[data-sub]')!.contains(el('vrPendingDup-34'))).toBe(true);
    expect(side(BUY, 'L32').querySelector('[data-testid="vrPendingDup-32"]')).toBeNull();
    // A group's own buttons are finger sized too.
    for (const id of [`vrReviewGroupToggle-new-5-${BUY}`, `vrReviewGroupMatch-5-${BUY}`, `vrReviewGroupClear-5-${BUY}`]) expect(el(id).className).toContain('max-[959px]:py-1.5');
    // A tap on a row ticks its box; a tap on a link does not.
    await act(async () => side(BUY, 'R12').click());
    expect(box(BUY, 'R12').checked).toBe(false);
    expect(el(`vrReviewOut-${BUY}#L32`).textContent).toBe('books it twice');
    await h.clickId('vrPendingEdit-32');
    expect(box(BUY, 'L32').checked).toBe(true);
  });

  it("every box's label names the action and the fill in the strategy's words", async () => {
    await mount();
    expect(box(BUY, 'L31').getAttribute('aria-label')).toBe('Take: Buy 3 @ $44.39 on 2026-12-08 (shot 1)');
    expect(box(BUY, 'L32').getAttribute('aria-label')).toBe('Take: Buy 4 @ $43.66 on 2026-12-08 (shot 2)');
    expect(box(BUY, 'R12').getAttribute('aria-label')).toBe('Delete booked fill: Buy 3 @ $43.66 on 2026-12-08 (screenshot)');
    expect(box(LATER, 'L34').getAttribute('aria-label')).toBe('Take: Buy 3 @ $43.10 on 2026-12-10 (shot 1)');
    // What a box does, and why no button ticks it, describe it.
    expect(said(box(BUY, 'L32'), 'aria-describedby')).toEqual(['replaces it']);
    expect(said(box(LATER, 'L34'), 'aria-describedby')).toEqual(['hand tick only', 'possible duplicate: tick it by hand']);
    // A folded line's boxes are named once it is opened.
    await h.clickId(`vrReviewStrip-${SELL}#L33`);
    expect(box(SELL, 'L33').getAttribute('aria-label')).toBe('Take: Sell 2 @ $61.10 on 2026-12-09 (shot 1)');
    expect(box(SELL, 'R13').getAttribute('aria-label')).toBe('Delete booked fill: Sell 2 @ $61.10 on 2026-12-09 (typed)');
    const labels = [...document.querySelectorAll('[data-testid^="vrReviewBox-"]')].map((b) => b.getAttribute('aria-label'));
    expect(new Set(labels).size).toBe(labels.length);
    // The row links name their row; a group's own buttons are one set named by the group.
    expect(el('vrPendingEdit-32').getAttribute('aria-label')).toBe('Edit: Buy 4 @ $43.66 on 2026-12-08');
    expect(el('vrPendingReject-32').getAttribute('aria-label')).toBe('Reject: Buy 4 @ $43.66 on 2026-12-08');
    const links = el(`vrReviewGroupToggle-new-5-${BUY}`).closest('[role="group"]')!;
    expect(said(links, 'aria-labelledby').join(' ')).toBe('This group: Buy TQQQ · Tue 2026-12-08');
    // VR's cells and links are no group of their own for a screen reader.
    expect(el('vrPendingEdit-32').closest('fieldset')!.getAttribute('role')).toBe('presentation');
  });

  it('the toolbar scrolls sideways and keeps its counts; the footer stays reachable', async () => {
    await mount();
    const tools = el('pendingReviewTools');
    // Under 960 px the row does not wrap: it scrolls sideways, and no button shrinks.
    expect(tools.className).toContain('flex-nowrap');
    expect(tools.className).toContain('overflow-x-auto');
    expect(tools.className).toContain('min-[960px]:flex-wrap');
    const toggle = (cat: string) => el(`pendingReviewToggle-${cat}`) as HTMLButtonElement;
    expect(['new', 'updates', 'differs', 'bookedOnly'].map((cat) => toggle(cat).textContent!.replace('✓', ''))).toEqual(['New (1)', 'Updates (1)', 'Differs (0)', 'Booked only (0)']);
    expect(['new', 'updates', 'differs', 'bookedOnly'].map((cat) => toggle(cat).getAttribute('aria-pressed'))).toEqual(['true', 'true', 'false', 'false']);
    for (const cat of ['new', 'updates']) expect(toggle(cat).className).toContain('shrink-0');
    await act(async () => toggle('updates').click());
    expect(toggle('updates').getAttribute('aria-pressed')).toBe('false');
    expect(el('pendingReviewSaid').textContent).toBe('Updates: 0 of 1 ticked.');
    // The footer is the last thing of the view and sticks to the bottom of the screen; a long list of groups scrolls inside it.
    const foot = el('vrReviewFoot');
    expect(el('vrReview').lastElementChild).toBe(foot);
    expect(foot.className).toContain('sticky bottom-0');
    expect(foot.className).toContain('grid-cols-1');
    const sums = el(`vrReviewFootGroup-5-${BUY}`).parentElement!;
    expect(sums.className).toContain('overflow-y-auto');
    expect(sums.className).toContain('max-h-[20vh]');
    expect(el('vrReviewFootTotal').getAttribute('aria-live')).toBe('polite');
    expect(el('vrReviewFootTotal').textContent).toBe('Book 1 · delete 0');
    const confirm = el('vrReviewConfirm') as HTMLButtonElement;
    expect(foot.contains(confirm)).toBe(true);
    expect(confirm.disabled).toBe(false);
    expect(confirm.textContent).toBe('Confirm checked (1)');
    // The lists under the view come after the footer.
    expect(foot.compareDocumentPosition(el('vrRejectedToggle')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
