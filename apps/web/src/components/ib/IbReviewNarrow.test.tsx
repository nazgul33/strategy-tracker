// The IB Pending tab on a phone and for a screen reader (spec D33, D34): each line a card with IB's columns, every box and button named by
// what it acts on, a label's meaning in sight, and the toolbar and the footer within reach.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbPendingDto } from '../../api.ib.pending.types';
import en from '../../i18n/en.json';
import { IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET, ibAssumedDetail } from '../../testing/ibAssumed';
import { IB_PENDING_BY_LABEL } from '../../testing/ibPending';
import { ibReviewTab } from '../../testing/ibReviewTab';
import { stubMatchMedia } from '../../testing/pendingReviewKit';
import { IB_ASSUMED_DAY, groupWire, lineWire, myr, sideWire } from '../../testing/pendingView';

GlobalRegistrator.register();

const tab = await ibReviewTab();
const { start, stop, mount, query, btn, text, box, click } = tab;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const [D07, D08, D09, D14] = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-14'];
const MAIN = IB_PENDING_BY_LABEL['as-expected'];
const OTHER = IB_PENDING_BY_LABEL['not-expected'];
/** Row 62 matches the ladder buy that was not placed. */
const UNPLACED: IbPendingDto = {
  ...IB_PENDING_BY_LABEL.differs, id: 62, shares: 1, price: '400000', orderPrice: '400000', bookKind: 'ladder',
  order: { side: 'buy', type: 'loc', kind: 'ladder', price: '400000', shares: 1, outcome: 'not-placed', fillPrice: null },
};
const el = (id: string) => query(id)!;
const side = (day: string, key: string) => el(`ibReviewSide-${day}#${key}`);
const parts = (day: string, key: string) => [...el(`ibReviewLine-${day}#${key}`).children].map((c) => c.getAttribute('data-testid'));
const figures = (day: string, key: string) => [...side(day, key).querySelectorAll('[data-fig]')].map((c) => c.getAttribute('data-fig'));
const said = (node: Element, attr: string) =>
  (node.getAttribute(attr) ?? '').split(' ').filter((id) => id !== '').map((id) => document.getElementById(id)?.textContent ?? `(no #${id})`);

/** 2026-12-07 with a row against a fill a settle booked as assumed, and an assumed day of three orders. */
const BOOKED_DAY = groupWire(D07, 5, {
  shots: [{ ordinal: 1, captureId: 9, rows: 1 }],
  lines: [
    lineWire(
      'update',
      sideWire('L41', {
        filledOn: D07, shot: 1, shares: 3, price: myr('60.00'), orderPrice: myr('71.80'), source: 'screenshot', captureId: 9, hasImage: true,
        tags: [{ t: 'ib-label', label: 'as-expected', planShares: null }, { t: 'books-as', kind: 'main' }],
      }),
      sideWire('R31', { filledOn: D07, shares: 2, price: myr('60.00'), orderPrice: myr('71.80'), orderType: 'loc', fee: 13, source: 'assumed' }),
      { shares: [2, 3] },
    ),
  ],
});
const ASSUMED_DAY = { ...IB_ASSUMED_DAY, runId: 5 };

describe('the IB Pending tab, narrow and named', () => {
  let media: ReturnType<typeof stubMatchMedia>;

  beforeEach(() => {
    start();
    media = stubMatchMedia(true);
  });
  afterEach(() => {
    stop();
    media.restore();
  });

  it("narrow: each line is a card, strip on top, left above right, the strategy's columns read straight down", async () => {
    tab.tab.view.body = { today: '2026-12-10', groups: [BOOKED_DAY, ASSUMED_DAY] };
    tab.tab.list.body = [MAIN];
    await mount(ibAssumedDetail([]), null);
    expect(media.queries).toContain('(max-width: 959px)');
    expect(parts(D07, 'L41')).toEqual([`ibReviewStrip-${D07}#L41`, `ibReviewSide-${D07}#L41`, `ibReviewSide-${D07}#R31`]);
    expect(text(`ibReviewNote-${D07}#L41`)).toBe('2 → 3 sh');
    // One set of columns heads both rows: the order with its side, the shares, the fill price and the fee.
    expect([...el(`ibReviewHeads-5-${D07}`).querySelectorAll('[data-col]')].map((c) => c.getAttribute('data-col'))).toEqual(['order', 'shares', 'fill', 'fee']);
    expect(figures(D07, 'L41')).toEqual(['order', 'shares', 'fill', 'fee']);
    expect(figures(D07, 'R31')).toEqual(figures(D07, 'L41'));
    expect([...side(D07, 'L41').querySelectorAll('[data-fig]')].map((c) => c.textContent)).toEqual(['Buy $71.80', '3', '$60.00', 'auto']);
    expect([...side(D07, 'R31').querySelectorAll('[data-fig]')].map((c) => c.textContent)).toEqual(['Buy LOC $71.80', '2', '$60.00', '$0.13']);
    for (const [key, verb, from] of [['L41', 'Take', 'shot 1'], ['R31', 'Delete', 'assumed']] as const) {
      expect(side(D07, key).firstElementChild).toBe(box(D07, key));
      expect(text(`ibReviewVerb-${D07}#${key}`)).toBe(verb);
      expect(el(`ibReviewVerb-${D07}#${key}`).parentElement!.textContent).toBe(`${verb}${from}`);
    }
    // An assumed order is a card of one row; "Nothing filled" is a card like the others: its strip, then its row with the verb.
    expect(parts(D14, 'A0')).toEqual([`ibReviewStrip-${D14}#A0`, `ibReviewSide-${D14}#A0`]);
    expect(el(`ibReviewVerb-${D14}#A0`).parentElement!.textContent).toBe('Takeassumed');
    expect(parts(D14, 'N')).toEqual([`ibReviewStrip-${D14}#N`, `ibReviewSide-${D14}#N`]);
    expect(side(D14, 'N').firstElementChild).toBe(box(D14, 'N'));
    expect(text(`ibReviewVerb-${D14}#N`)).toBe('Take');
    // New ticked the two buys, so "Nothing filled" has nothing to say: its strip stays, empty.
    expect(query(`ibReviewOut-${D14}#N`)).toBeNull();
    await click(side(D14, 'N'));
    expect(box(D14, 'N').checked).toBe(true);
    expect(box(D14, 'A0').checked).toBe(false);
    expect(el(`ibReviewStrip-${D14}#N`).contains(el(`ibReviewOut-${D14}#N`))).toBe(true);
    expect(text(`ibReviewOut-${D14}#N`)).toBe('settles the day with nothing filled');
    // IB's own notes sit under the left row's figures, and the links are finger sized.
    const own = side(D07, 'L41').querySelector('[data-sub]')!;
    expect(own.contains(el('ibPendingLabel-41'))).toBe(true);
    expect(own.contains(btn('ibPendingEdit-41'))).toBe(true);
    expect(btn('ibPendingEdit-41').className).toContain('max-[959px]:py-1.5');
    for (const id of [`ibReviewGroupToggle-new-5-${D07}`, `ibReviewGroupClear-5-${D07}`]) expect(el(id).className).toContain('max-[959px]:py-1.5');
  });

  it("every box's label names the action and the fill in the strategy's words", async () => {
    tab.tab.view.body = { today: '2026-12-10', groups: [BOOKED_DAY, ASSUMED_DAY] };
    tab.tab.list.body = [MAIN];
    await mount(ibAssumedDetail([]), null);
    expect(box(D07, 'L41').getAttribute('aria-label')).toBe('Take: Buy 3 @ $60.00 on 2026-12-07 (shot 1)');
    expect(box(D07, 'R31').getAttribute('aria-label')).toBe('Delete booked fill: Buy 2 @ $60.00 on 2026-12-07 (assumed)');
    expect(box(D14, 'A0').getAttribute('aria-label')).toBe('Book as filled: Buy 4 MOC on 2026-12-14');
    expect(box(D14, 'A1').getAttribute('aria-label')).toBe('Book as filled: Buy 3 LOC $44.00 on 2026-12-14');
    expect(box(D14, 'A2').getAttribute('aria-label')).toBe('Book as filled: Sell 4 LMT $47.00 on 2026-12-14');
    // What a box does, and why no button ticks it, describe it.
    expect(said(box(D14, 'A0'), 'aria-describedby')).toEqual(['books it as filled']);
    expect(said(box(D14, 'A2'), 'aria-describedby')).toEqual(['did not fill', 'the close does not say it filled: tick it by hand']);
    const labels = [...document.querySelectorAll('[data-testid^="ibReviewBox-"]')].map((b) => b.getAttribute('aria-label'));
    expect(new Set(labels).size).toBe(labels.length);
    // The row links name their row; a group's own buttons are one set named by the group.
    expect(btn('ibPendingEdit-41').getAttribute('aria-label')).toBe('Edit: Buy 3 @ $60.00 on 2026-12-07');
    expect(btn('ibPendingReject-41').getAttribute('aria-label')).toBe('Reject: Buy 3 @ $60.00 on 2026-12-07');
    const links = el(`ibReviewGroupToggle-new-5-${D14}`).closest('[role="group"]')!;
    expect(said(links, 'aria-labelledby').join(' ')).toBe('This group: IB day SOXL · Mon 2026-12-14');
    expect(btn('ibPendingEdit-41').closest('fieldset')!.getAttribute('role')).toBe('presentation');
  });

  it("an assumed group's head and its Nothing filled box are labelled with the day", async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED, IB_DAY_NO_CLOSE, IB_DAY_QUIET]));
    for (const [day, weekday] of [[D07, 'Mon'], [D08, 'Tue'], [D09, 'Wed']] as const) {
      const section = el(`ibReviewGroup-5-${day}`);
      expect(section.tagName).toBe('SECTION');
      expect(said(section, 'aria-labelledby')).toEqual([`IB day SOXL · ${weekday} ${day}`]);
      expect(box(day, 'N').getAttribute('aria-label')).toBe(`Nothing filled on ${day}`);
      const line = el(`ibReviewLine-${day}#N`);
      expect(line.getAttribute('role')).toBe('group');
      expect(said(line, 'aria-labelledby')).toEqual(['Nothing filled']);
      // Each day has an "Edit and book" of its own: it says whose.
      expect(section.contains(btn(`ibEditAndBook-${day}`))).toBe(true);
      expect(btn(`ibEditAndBook-${day}`).textContent).toBe('Edit and book');
      expect(btn(`ibEditAndBook-${day}`).getAttribute('aria-label')).toBe(`Edit and book: ${day}`);
    }
    // The day's close and its flag are read in its head, before its boxes.
    const head = el(`ibReviewGroup-5-${D07}`).querySelector('header')!;
    expect(head.contains(el(`ibReviewDay-5-${D07}`))).toBe(true);
    expect(el(`ibReviewGroup-5-${D08}`).querySelector('header')!.contains(el(`ibAssumedFlag-${D08}`))).toBe(true);
    expect(said(box(D08, 'N'), 'aria-describedby')).toEqual(['stays assumed', 'the close does not say it filled: tick it by hand']);
    expect(btn(`ibEditAndBook-${D07}`).className).toContain('max-[959px]:py-1.5');
  });

  it("a label's meaning is in sight under it and describes it; a row says the order it matches when it is not as expected", async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED]), [MAIN, IB_PENDING_BY_LABEL.differs, OTHER, UNPLACED]);
    // "as expected" needs no explanation, and says nothing of its order: the row's own figures do.
    expect(query('ibPendingLabelHint-41')).toBeNull();
    expect(el('ibPendingLabel-41').getAttribute('aria-describedby')).toBeNull();
    expect(query('ibPendingOrder-41')).toBeNull();
    expect(query('ibPendingAssumed-41')).toBeNull();
    // No tooltip: a phone has none.
    for (const id of [42, 44, 62]) expect(el(`ibPendingLabel-${id}`).getAttribute('title')).toBeNull();
    expect(text('ibPendingLabelHint-44')).toBe(en['ib.pendingLabelHint.not-expected']);
    expect(said(el('ibPendingLabel-44'), 'aria-describedby')).toEqual([en['ib.pendingLabelHint.not-expected']]);
    expect(said(el('ibPendingLabel-42'), 'aria-describedby')).toEqual([en['ib.pendingLabelHint.differs']]);
    expect(side(D07, 'L44').querySelector('[data-sub]')!.contains(el('ibPendingLabelHint-44'))).toBe(true);
    // A row that differs names its order and what the close implies for it.
    expect(text('ibPendingOrder-42')).toBe('order: Buy 5 LOC $60.86 · Average-price buy');
    expect(text('ibPendingAssumed-42')).toBe('the close implies: filled 5 @ $60.00');
    expect(query('ibPendingOrder-44')).toBeNull();
    // An order that was not placed cannot have filled: the row is warned about.
    expect(text('ibPendingOrder-62')).toBe('order: Buy 1 LOC $40.00 · Ladder buy');
    expect(text('ibPendingNotPlaced-62')).toBe('this order was not placed (outside the acceptance range): check that the fill is for it');
    expect(query('ibPendingAssumed-62')).toBeNull();
    expect(query('ibPendingNotPlaced-42')).toBeNull();
  });

  it('the toolbar scrolls sideways and keeps its counts; the footer stays reachable', async () => {
    await mount(ibAssumedDetail([IB_DAY_FILLED, IB_DAY_QUIET]), [OTHER]);
    const tools = el('pendingReviewTools');
    // Under 960 px the row does not wrap: it scrolls sideways, and no button shrinks.
    expect(tools.className).toContain('flex-nowrap');
    expect(tools.className).toContain('overflow-x-auto');
    expect(tools.className).toContain('min-[960px]:flex-wrap');
    const toggle = (cat: string) => btn(`pendingReviewToggle-${cat}`);
    expect(['new', 'updates', 'differs', 'bookedOnly'].map((cat) => toggle(cat).textContent!.replace('✓', ''))).toEqual(['New (1)', 'Updates (0)', 'Differs (0)', 'Booked only (0)']);
    expect(toggle('new').getAttribute('aria-pressed')).toBe('true');
    expect(toggle('new').className).toContain('shrink-0');
    await click(toggle('new'));
    expect(toggle('new').getAttribute('aria-pressed')).toBe('false');
    expect(box(D07, 'L44').checked).toBe(false);
    await click(btn('pendingReviewMatch'));
    expect(box(D07, 'L44').checked).toBe(true);
    // The footer is the last thing of the view and sticks to the bottom of the screen; a long list of days scrolls inside it.
    const foot = el('ibReviewFoot');
    expect(el('ibReview').lastElementChild).toBe(foot);
    expect(foot.className).toContain('sticky bottom-0');
    const sums = el(`ibReviewFootGroup-5-${D07}`).parentElement!;
    expect(sums.className).toContain('overflow-y-auto');
    expect(sums.className).toContain('max-h-[20vh]');
    expect(text(`ibReviewFootGroup-5-${D09}`)).toBe('IB day SOXL · Wed 2026-12-09: stays assumed');
    expect(el('ibReviewFootTotal').getAttribute('aria-live')).toBe('polite');
    expect(foot.contains(btn('ibReviewConfirm'))).toBe(true);
    expect(btn('ibReviewConfirm').disabled).toBe(false);
    expect(btn('ibReviewConfirm').textContent).toBe('Confirm checked (1)');
  });
});
