import { describe, expect, test } from 'bun:test';
import { asksOf, groupsAfterAsk, heldBy, mergeAnswers, refusedShown, unwritten, versionsOf, type RunAnswer } from './pendingPress';
import { carryOver, carryPicks, tickedLines, tickId, type BucketPick, type TickId } from './pendingTicks';
import type { DayResultWire, DayStatusWire, IbAskWire, ViewGroupWire } from './pendingViewTypes';
import { groupWire, IB_ASSUMED_DAY, IB_FLAGGED_DAY, IB_NOTHING_DAY, lineWire, MR_CORRECTION_DAY, myr, OWNER_EXAMPLE, sideWire, withVersion } from '../../testing/pendingView';

const O = OWNER_EXAMPLE;
const M = MR_CORRECTION_DAY;
const day = (g: ViewGroupWire, status: DayStatusWire, over: Partial<DayResultWire> = {}): DayResultWire => ({
  day: g.day, groups: [g.key], status, booked: 0, deleted: 0, cleared: 0, applied: 0, settled: 0, refused: [], ...over,
});
const answers = (...entries: [number, RunAnswer][]): Map<number, RunAnswer> => new Map(entries);
const ASK: IbAskWire = { day: IB_NOTHING_DAY.day, kind: 'early-loss', dates: ['2026-12-09'] };

describe('heldBy and refusedShown', () => {
  /** The sells of the owner's day. */
  const SELLS = groupWire('2026-12-08:sell', 5, { lines: [lineWire('new', sideWire('L9', { side: 'sell', price: myr('32.40') }), null)] });
  const refused = [{ key: 'L3', error: 'vr-oversell' }, { key: 'R4', error: 'pending-day-held', by: 'L3' }, { key: 'L9', error: 'pending-day-held', by: 'L3' }, { key: 'L99', error: 'pending-day-held', by: 'L3' }];
  const held = heldBy(answers([5, { days: [day(O, 'refused', { refused }), day(M, 'stale')], ask: null }], [9, { error: 'closed' }]), [O, SELLS, M]);

  test('a refused day is held by run and day, and each refused key sits on its box in the group that shows it', () => {
    expect([...held.days]).toEqual([`5:${O.day}`]);
    expect(held.lines.map((l) => l.id)).toEqual([tickId(O, 'L3'), tickId(O, 'R4'), tickId(SELLS, 'L9')]);
    const shown = refusedShown(held, [O, SELLS]);
    expect(shown.get(tickId(O, 'L3'))).toEqual({ key: 'L3', error: 'vr-oversell' });
    expect(shown.get(tickId(SELLS, 'L9'))).toMatchObject({ error: 'pending-day-held', by: 'L3' });
  });

  test('a refused Nothing filled sits on the day\'s own box', () => {
    const ib = heldBy(answers([7, { days: [day(IB_NOTHING_DAY, 'refused', { refused: [{ key: 'N', error: 'ib-settle-oldest-first' }] })], ask: null }]), [IB_NOTHING_DAY, IB_ASSUMED_DAY]);
    expect(ib.lines.map((l) => l.id)).toEqual([`${IB_NOTHING_DAY.key}#N`]);
  });

  test('a group that reads differently since, or belongs to another run, shows no refusal', () => {
    expect([...refusedShown(held, [withVersion(O, 'ffffffffffffffff'), SELLS]).keys()]).toEqual([tickId(SELLS, 'L9')]);
    expect(refusedShown(held, [{ ...O, runId: 6 }]).size).toBe(0);
  });

  test('a second press of the same step adds to what the first held', () => {
    const more = heldBy(answers([9, { days: [day(M, 'refused', { refused: [{ key: 'C7', error: 'choose-bucket' }] })], ask: null }]), [M], held);
    expect([...more.days]).toEqual([`5:${O.day}`, `9:${M.day}`]);
    expect(more.lines).toHaveLength(4);
  });
});

describe('groupsAfterAsk', () => {
  const [D10, D11, D14] = [IB_FLAGGED_DAY, IB_NOTHING_DAY, IB_ASSUMED_DAY];
  const seen = versionsOf([D10, D11, D14]);

  test('the asking day and the later days of that run, while they read as the confirm step showed them', () => {
    expect(groupsAfterAsk([D10, D11, D14], seen, 7, D11.day)).toEqual([D11, D14]);
    expect(groupsAfterAsk([D10, D11, withVersion(D14, 'ffffffffffffffff')], seen, 7, D11.day)).toEqual([D11]);
    expect(groupsAfterAsk([withVersion(D11, 'ffffffffffffffff'), D14], seen, 7, D11.day)).toEqual([D14]);
  });

  test('never a group of another run, nor one the confirm step did not show', () => {
    const fresh = groupWire('2026-12-15', 7, { lines: [] });
    expect(groupsAfterAsk([D11, { ...D14, runId: 8 }, fresh], seen, 7, D11.day)).toEqual([D11]);
  });
});

describe('asksOf and mergeAnswers', () => {
  const first: RunAnswer = { days: [day(IB_FLAGGED_DAY, 'done', { settled: 1 }), day(IB_NOTHING_DAY, 'not-run'), day(IB_ASSUMED_DAY, 'not-run')], ask: ASK };

  test('the question of each run that has one', () => {
    expect(asksOf(answers([7, first], [8, { days: [], ask: null }], [9, { error: 'closed' }]))).toEqual([{ runId: 7, ask: ASK }]);
  });

  test('the days of a later press replace the same days of the earlier one; a failure after an answer is kept under its days', () => {
    const merged = mergeAnswers(first, { days: [day(IB_NOTHING_DAY, 'done', { settled: 1 })], ask: null, orders: 'differ' });
    expect(merged).toMatchObject({ ask: null, orders: 'differ' });
    expect('days' in merged && merged.days.map((d) => [d.day, d.status])).toEqual([[IB_FLAGGED_DAY.day, 'done'], [IB_NOTHING_DAY.day, 'done'], [IB_ASSUMED_DAY.day, 'not-run']]);
    expect(mergeAnswers(first, { error: 'boom' })).toEqual({ ...first, failure: 'boom' });
    const afterFailure = mergeAnswers(mergeAnswers(first, { error: 'boom' }), { days: [day(IB_NOTHING_DAY, 'done', { settled: 1 })], ask: null });
    expect(afterFailure).toMatchObject({ ask: null });
    expect('failure' in afterFailure).toBe(false);
    expect(mergeAnswers({ error: 'closed' }, { error: 'boom' })).toEqual({ error: 'boom' });
    expect(mergeAnswers(undefined, first)).toBe(first);
  });
});

describe('unwritten', () => {
  test('a press whose every day is done left nothing unwritten', () => {
    expect(unwritten(answers([5, { days: [day(O, 'done', { booked: 2 })], ask: null }], [9, { days: [day(M, 'done')], ask: null }]))).toEqual({ runs: [], done: 2 });
    expect(unwritten(answers())).toEqual({ runs: [], done: 0 });
  });

  test('a run is listed with its days that are not done, a failed request with its words, and the done days are counted', () => {
    const refused = day(IB_NOTHING_DAY, 'refused', { error: 'ib-settle-oldest-first' });
    const left = unwritten(answers(
      [5, { days: [day(O, 'stale')], ask: null }],
      [7, { days: [day(IB_FLAGGED_DAY, 'done', { settled: 1 }), refused, day(IB_ASSUMED_DAY, 'not-run')], ask: null }],
      [9, { error: 'closed' }],
      [11, { days: [day(M, 'done')], ask: null }],
    ));
    expect(left.done).toBe(2);
    expect(left.runs).toEqual([
      { runId: 5, failure: null, days: [day(O, 'stale')], askDay: null, askEnd: null },
      { runId: 7, failure: null, days: [refused, day(IB_ASSUMED_DAY, 'not-run')], askDay: null, askEnd: null },
      { runId: 9, failure: 'closed', days: [], askDay: null, askEnd: null },
    ]);
  });

  /** An IB press that wrote its first day and stopped on a question of the second. */
  const asking = answers([7, { days: [day(IB_FLAGGED_DAY, 'done', { settled: 1 }), day(IB_NOTHING_DAY, 'not-run'), day(IB_ASSUMED_DAY, 'not-run')], ask: ASK }]);

  test('a run whose question is still open names the day it stopped on, and nothing says how it ended', () => {
    const left = unwritten(asking);
    expect(left.runs).toEqual([{ runId: 7, failure: null, days: [day(IB_NOTHING_DAY, 'not-run'), day(IB_ASSUMED_DAY, 'not-run')], askDay: IB_NOTHING_DAY.day, askEnd: null }]);
  });

  test('a run whose later press failed is listed with its days that are not done and the failure', () => {
    const first: RunAnswer = { days: [day(IB_FLAGGED_DAY, 'done', { settled: 1 }), day(IB_NOTHING_DAY, 'not-run'), day(IB_ASSUMED_DAY, 'not-run')], ask: ASK, failure: 'boom' };
    expect(unwritten(answers([7, first]))).toEqual({
      runs: [{ runId: 7, failure: 'boom', days: [day(IB_NOTHING_DAY, 'not-run'), day(IB_ASSUMED_DAY, 'not-run')], askDay: IB_NOTHING_DAY.day, askEnd: null }], done: 1,
    });
    // Every day done and a failure after them: the run is still listed.
    expect(unwritten(answers([7, { days: [day(IB_FLAGGED_DAY, 'done')], ask: null, failure: 'boom' }])).runs).toEqual([{ runId: 7, failure: 'boom', days: [], askDay: null, askEnd: null }]);
  });

  test('a question the owner cancelled leaves out its day and the days not run behind it', () => {
    expect(unwritten(asking, new Map([[7, { how: 'cancelled' }]]))).toEqual({ runs: [], done: 1 });
    // Another run's unwritten day is still listed, and a cancel of another run leaves this one as it is.
    const both = answers(...asking, [9, { days: [day(M, 'stale')], ask: null }]);
    expect(unwritten(both, new Map([[7, { how: 'cancelled' }]])).runs.map((run) => run.runId)).toEqual([9]);
    expect(unwritten(asking, new Map([[9, { how: 'cancelled' }]])).runs.map((run) => run.days.length)).toEqual([2]);
    // Only the days not run from the asking day on are the question's: an earlier day that is not done stays.
    const earlier = answers([7, { days: [day(IB_FLAGGED_DAY, 'stale'), day(IB_NOTHING_DAY, 'not-run'), day(IB_ASSUMED_DAY, 'not-run')], ask: ASK }]);
    expect(unwritten(earlier, new Map([[7, { how: 'cancelled' }]])).runs.map((run) => run.days)).toEqual([[day(IB_FLAGGED_DAY, 'stale')]]);
  });

  test('a question that failed, or whose day read differently, keeps its days and says how it ended', () => {
    for (const end of [{ how: 'failed', error: 'offline' }, { how: 'changed' }] as const) {
      const left = unwritten(asking, new Map([[7, end]]));
      expect(left.runs.map((run) => [run.days.length, run.askDay, run.askEnd])).toEqual([[2, IB_NOTHING_DAY.day, end]]);
    }
    // A run with no question has no end, whatever the map holds.
    expect(unwritten(answers([7, { days: [day(IB_NOTHING_DAY, 'stale')], ask: null }]), new Map([[7, { how: 'cancelled' }]])).runs[0]!.askEnd).toBeNull();
  });
});

describe('carryPicks and tickedLines', () => {
  const pick: BucketPick = { bucketIdx: 2, bucketIntent: 'add' };
  const picks = new Map<TickId, BucketPick>([[tickId(M, 'L12'), pick], [tickId(O, 'L3'), pick], [tickId(O, 'L1'), pick]]);
  const prev = { groups: [O, M], picks };

  test('a pick stays on a row still shown and not greyed, in a group that reads the same', () => {
    expect([...carryPicks(prev, [O, M]).keys()].sort()).toEqual([tickId(M, 'L12'), tickId(O, 'L1'), tickId(O, 'L3')].sort());
    const changed = withVersion(O, 'ffffffffffffffff');
    expect([...carryPicks(prev, [changed, M]).keys()]).toEqual([tickId(M, 'L12')]);
    const greyed = { ...O, lines: O.lines.filter((l) => l.left?.key !== 'L3').map((l) => (l.left?.key === 'L1' ? { ...l, left: { ...l.left, disabled: 'missing' as const } } : l)) };
    expect(carryPicks(prev, [greyed]).size).toBe(0);
  });

  test('a refused day that reads differently keeps its ticks and loses its picks', () => {
    const changed = withVersion(O, 'ffffffffffffffff');
    const refusedDays = new Set([`5:${O.day}`]);
    const on = new Set([tickId(O, 'L3'), tickId(O, 'L1')]);
    expect([...carryOver({ groups: [O], on, refusedDays }, [changed])].sort()).toEqual([...on].sort());
    expect(carryPicks(prev, [changed]).size).toBe(0);
    // Refused and unchanged, the picks stay with the ticks.
    expect(carryPicks(prev, [O]).size).toBe(2);
  });

  test('tickedLines counts the lines of a category ticked as its button ticks them', () => {
    const on = new Set([tickId(O, 'L3'), tickId(O, 'L2')]);
    expect(tickedLines([O], on, 'new')).toBe(1);
    // An update with only its left box ticked is not ticked as Updates ticks it.
    expect(tickedLines([O], on, 'updates')).toBe(0);
    expect(tickedLines([O], new Set([...on, tickId(O, 'R4')]), 'updates')).toBe(1);
    expect(tickedLines([O, M], on, 'new', { runId: 9 })).toBe(0);
  });
});
