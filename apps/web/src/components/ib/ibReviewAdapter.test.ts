// ibReviewAdapter: IB's words for a code of the press, whether a line or the run as a whole was refused, and a line's left side as its row.
import { describe, expect, it } from 'bun:test';
import en from '../../i18n/en.json';
import { lookup } from '../../i18n/catalog';
import { CYCLE_END_BLOCKED_BODY, CYCLE_END_BLOCKED_TEXT } from '../../testing/ibCycleEnd';
import { IB_ASSUMED_DAY, groupWire, lineWire, myr, sideWire } from '../../testing/pendingView';
import { ibPressErrorText, ibReviewAdapter } from './ibReviewAdapter';
import { ibReviewRow, matchedOrderOf } from './ibReviewRow';

const t = (key: string, params?: Record<string, string | number>) => lookup('en', key, params);
const ko = (key: string, params?: Record<string, string | number>) => lookup('ko', key, params);

describe('ibReviewAdapter words', () => {
  const adapter = ibReviewAdapter({
    t, tickerOf: () => 'SOXL', assumedDay: () => null, flagText: () => '', closePending: () => false, settles: () => null, busy: false,
    onEditAndBook: () => {}, onEdit: () => {}, onReject: () => {}, ask: async () => null, onPress: () => {}, onAnswer: () => {},
  });
  const say = (code: string, refused: { on?: string; closedOn?: string; endsOn?: string; days?: { date: string; why: string; flag?: string }[] } = {}) => adapter.errorText(code, { key: '', error: code, ...refused });

  it('is the IB adapter: its test ids, its ticker, and no links for an assumed order', () => {
    expect(adapter.strategy).toBe('ib');
    expect(adapter.testIdPrefix).toBe('ibReview');
    expect(adapter.ticker?.(IB_ASSUMED_DAY)).toBe('SOXL');
    expect(adapter.rowLinks(IB_ASSUMED_DAY.lines[0]!.left!, IB_ASSUMED_DAY)).toBeNull();
  });

  it('the oldest-first refusal names the day to settle first, in both languages', () => {
    expect(say('ib-settle-oldest-first', { on: '2026-12-10' })).toBe('Settle 2026-12-10 first: assumed days are settled oldest first.');
    expect(ibPressErrorText(ko, 'ib-settle-oldest-first', { on: '2026-12-10' })).toBe(ko('ibErr.ib-settle-oldest-first', { day: '2026-12-10' }));
    expect(ibPressErrorText(ko, 'ib-settle-oldest-first', { on: '2026-12-10' })).toContain('2026-12-10');
  });

  it('a write after the close names the day the run closed; a refusal with no day to name keeps no placeholder', () => {
    expect(say('ib-run-closed-after', { closedOn: '2026-12-09' })).toBe('This run was closed on 2026-12-09: nothing dated after that day can be booked or changed.');
    expect(say('ib-rebook-ends-next-cycle')).not.toMatch(/[{}]/);
    expect(say('ib-rebook-ends-next-cycle')).toContain('on —.');
  });

  it('a rebook that would end the next cycle names the morning it ends on, in both languages', () => {
    expect(say('ib-rebook-ends-next-cycle', { endsOn: '2026-12-11' })).toBe(t('ibErr.ib-rebook-ends-next-cycle', { date: '2026-12-11' }));
    expect(say('ib-rebook-ends-next-cycle', { endsOn: '2026-12-11' })).toContain('on 2026-12-11.');
    expect(ibPressErrorText(ko, 'ib-rebook-ends-next-cycle', { endsOn: '2026-12-11' })).toContain('2026-12-11');
  });

  it('the blocked cycle end lists its days under its sentence, and reads as before with none', () => {
    expect(say('ib-cycle-end-blocked', { days: CYCLE_END_BLOCKED_BODY.days })).toBe(CYCLE_END_BLOCKED_TEXT);
    expect(say('ib-cycle-end-blocked')).toBe(en['ibErr.ib-cycle-end-blocked']);
  });

  it("words IB's codes, the press codes, a run refused as a whole and a code it does not know", () => {
    expect(say('ib-negative-shares')).toBe(en['ibErr.ib-negative-shares']);
    expect(say('ib-cycle-end-blocked')).toBe(en['ibErr.ib-cycle-end-blocked']);
    expect(say('ib-fill-after-cycle-end')).toBe(en['ibErr.ib-fill-after-cycle-end']);
    expect(say('ib-no-fill-price')).toBe(en['ibErr.ib-no-fill-price']);
    expect(say('invalid-price')).toBe(en['ibErr.invalid-price']);
    expect(say('pending-day-held')).toBe(en['pendingErr.pending-day-held']);
    expect(say('pending-view-changed')).toBe(en['pendingErr.pending-view-changed']);
    expect(say('invalid-body')).toBe(en['pendingErr.invalid-body']);
    expect(say('not found')).toBe(en['pendingErr.not-found']);
    expect(say('some-new-code')).toBe('The request failed (some-new-code).');
  });
});

describe('ibReviewRow', () => {
  const dated = sideWire('L41', { side: 'sell', filledOn: '2026-12-08', shares: 2, price: myr('64.00'), hasImage: true, edited: true });
  const group = groupWire('2026-12-08', 5, { lines: [lineWire('new', dated, null)] });

  it('is the row a left side shows: its run, id and figures, and what the keep question asks about', () => {
    expect(ibReviewRow(dated, group)).toEqual({
      runId: 5, id: 41, side: 'sell', shares: 2, price: '640000', fee: null, filledOn: '2026-12-08', orderKind: null, order: null, hasImage: true, imageKept: false, edited: true,
    });
  });

  it('carries the fee, the saved kind and the matched order of the tags; a row without the tags has neither', () => {
    const order = { side: 'buy', type: 'loc', kind: 'main', price: '718000', shares: 3, outcome: 'filled', fillPrice: '600000' } as const;
    const tagged = sideWire('L43', { fee: 9, price: myr('60.00'), tags: [{ t: 'ib-order', ...order }, { t: 'saved-kind', kind: 'average' }] });
    expect(ibReviewRow(tagged, group)).toMatchObject({ id: 43, fee: 9, orderKind: 'average', order });
    expect(matchedOrderOf(tagged)).toEqual(order);
    expect(matchedOrderOf(dated)).toBeNull();
  });

  it('a row with no date read takes the day of its group: the view shows it there and a tick books it there', () => {
    // Stored on the day its screenshot arrived, shown with the dated rows of that screenshot.
    const undated = sideWire('L42', { filledOn: '2026-12-10', shares: 1, price: myr('60.00'), tags: [{ t: 'undated', day: '2026-12-08', shot: 1, placed: true }] });
    expect(ibReviewRow(undated, group).filledOn).toBe('2026-12-08');
    expect(ibReviewRow(dated, group).filledOn).toBe('2026-12-08');
  });
});
