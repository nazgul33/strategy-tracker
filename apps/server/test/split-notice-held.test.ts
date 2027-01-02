import { describe, test, expect } from 'bun:test'
import { HEAD, logged, setup, SPLIT, type Run } from './split-notice-fixture'
import { ctxOf } from './recorded-ctx'
import type { DayRepoSurface } from '../src/domain/repo-types'
import type { SplitNoticeDeps } from '../src/wire/split-notice'

// SPLIT is the provider's 2-for-1 of 2026-12-08; the clock reads 2026-12-08 at 10:00 New York.
const mr = (id: number, name: string, extra: Partial<Run> = {}): Run => ({ id, name, ticker: 'TQQQ', status: 'active', createdAt: '2026-11-01 10:00:00', ...extra })
const HELD = (list: string) => `Paused until you answer: ${list}. Answer in the split message or on the run's page.`
const answer = (o: Partial<{ effectiveOn: string; numerator: number; denominator: number; kind: 'confirmed' | 'edited' | 'none' | 'auto' }> = {}) =>
  ({ effectiveOn: '2026-12-08', numerator: 2, denominator: 1, kind: 'confirmed' as const, ...o })

describe('makeSplitNotice: MR and VR runs the split stops', () => {
  test('an MR run and a VR run that have not answered are listed as waiting for his answer, and the old line is gone', async () => {
    const s = setup({ hold: {}, mr: [mr(7, 'soxl-mr')], vr: [mr(100001, 'soxl-vr')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toEqual([['c1', [HEAD, HELD('#7 soxl-mr, #100001 soxl-vr')].join('\n')]])
    expect(s.sent[0]![1]).not.toContain('not adjusted')
  })

  test("a run created on the evening before the split day in New York is held, though its UTC day is the split's", async () => {
    const s = setup({ hold: {}, mr: [mr(1, 'Evening', { createdAt: '2026-12-08 01:30:00' })] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, HELD('#1 Evening')].join('\n'))
  })

  test('a run created on or after the split day is not held and not named: the none-affected line', async () => {
    const s = setup({ hold: {}, mr: [mr(1, 'New', { createdAt: '2026-12-08 14:00:00' })] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, 'No active or paused run is affected: the runs on it (for IB, their current cycles) began after the split.'].join('\n'))
  })
})

describe('makeSplitNotice: MR and VR runs that answered', () => {
  const ANSWERED = 'MR and VR runs that already answered it keep their answer: '
  test.each<{ why: string; answers: Record<number, ReturnType<typeof answer>[]>; runs: Run[]; vr?: Run[]; lines: string[] }>([
    {
      why: 'an answer of the recorded ratio and day stands', runs: [mr(1, 'Confirmed'), mr(3, 'Auto')],
      answers: { 1: [answer()], 2: [answer({ kind: 'none' })], 3: [answer({ kind: 'auto' })] }, lines: [`${ANSWERED}#1 Confirmed, #3 Auto.`],
    },
    {
      why: 'an answer of another ratio is named with both ratios, one line for each run', runs: [mr(1, 'Mr')], vr: [mr(100001, 'Vr')],
      answers: { 1: [answer({ numerator: 1, denominator: 10 })], 100001: [answer({ numerator: 3, denominator: 2, kind: 'edited' })] },
      lines: ['#1 Mr answered 1-for-10, the provider records 2-for-1. Your answer stands, and the app\'s orders go by it. If 2-for-1 is right, press Take back on the run\'s page, while it is still allowed, and answer again. Orders at the broker are yours to judge.', '#100001 Vr answered 3-for-2, the provider records 2-for-1. Your answer stands, and the app\'s orders go by it. If 2-for-1 is right, press Take back on the run\'s page, while it is still allowed, and answer again. Orders at the broker are yours to judge.'],
    },
    {
      why: 'an answer dated another day within three trading days names both days', runs: [mr(1, 'Mr')], answers: { 1: [answer({ effectiveOn: '2026-12-07' })] },
      lines: ['#1 Mr answered 2-for-1 (2026-12-07), the provider records 2-for-1 (2026-12-08). Your answer stands, and the app\'s orders go by it. If 2-for-1 (2026-12-08) is right, press Take back on the run\'s page, while it is still allowed, and answer again. Orders at the broker are yours to judge.'],
    },
    {
      why: 'a "no split" from before the record is asked again, and is not named as an answer', runs: [mr(1, 'Mr')], answers: { 1: [answer({ kind: 'none' })] },
      lines: [HELD('#1 Mr')],
    },
    { why: 'an answer too far from the split does not cover it: the run waits for one', runs: [mr(1, 'Mr')], answers: { 1: [answer({ effectiveOn: '2026-11-20' })] }, lines: [HELD('#1 Mr')] },
  ])('$why', async ({ answers, runs, vr, lines }) => {
    const s = setup({ hold: { answers }, mr: runs, vr })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1].split('\n')).toEqual([HEAD, ...lines])
  })
})

describe('makeSplitNotice: the paused runs of all three strategies', () => {
  const RESUME = (list: string) => `Paused until you press Resume: ${list}. Check your orders at the broker, then press Resume in the split message or on the run's page.`
  const paused = (id: number, name: string): Run => mr(id, name, { status: 'paused', pauseCause: 'split' })

  test('the notice of a recorded split counts the paused runs of all three strategies and names no answer that is not open', async () => {
    const s = setup({
      hold: { pauseFrom: '2026-11-20', answers: { 2: [answer({ kind: 'auto' })] } },
      mr: [paused(1, 'Mr'), paused(2, 'Mr without shares')], vr: [paused(100001, 'Vr')], ib: [paused(200001, 'Ib'), mr(200002, 'Ib active')],
    })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1].split('\n')).toEqual([HEAD, HELD('#1 Mr, #100001 Vr'), RESUME('#2 Mr without shares, #200001 Ib, #200002 Ib active')])
  })

  test('an IB run whose "no split" from before the record stands open is asked, and one a split paused with nothing left open waits for Resume', async () => {
    const s = setup({
      hold: { pauseFrom: '2026-11-20', from: '2026-12-09' },
      ib: [paused(200001, 'Denied')], corrections: { 200001: [{ id: 1, kind: 'none', effectiveOn: '2026-12-08' }] },
      mr: [paused(1, 'Old split'), mr(2, 'Paused by him', { status: 'paused' })],
    })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1].split('\n')).toEqual([HEAD, HELD('#200001 Denied'), RESUME('#1 Old split')])
  })

  test('a paused IB run that answered with another ratio is told of it, not to resume; one whose cycle began after the split waits for Resume', async () => {
    const answered = (ratioNum: number, ratioDen: number) => [{ id: 1, kind: 'split' as const, effectiveOn: '2026-12-08', ratioNum, ratioDen }]
    const s = setup({
      hold: { pauseFrom: '2026-11-20' }, cycles: { 200003: '2026-12-09' },
      ib: [paused(200001, 'Other ratio'), paused(200002, 'Same ratio'), paused(200003, 'New cycle')],
      corrections: { 200001: answered(3, 2), 200002: answered(2, 1), 200003: answered(3, 2) },
    })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1].split('\n')).toEqual([
      HEAD,
      'IB runs answered with another ratio. Take the answer back and answer again, or fix shares and price: #200001 Other ratio (3-for-2).',
      RESUME('#200002 Same ratio, #200003 New cycle'),
    ])
  })
})

describe('makeSplitNotice: its reads', () => {
  test('the reads of an open split are given whole or not at all: the type checker refuses a set with one missing', () => {
    const given = (repos: DayRepoSurface): SplitNoticeDeps['repos'][] => [
      repos,
      // @ts-expect-error one of the reads is missing
      { ...repos, splitEventRepo: undefined },
      // @ts-expect-error the calendar's two are missing while the others are given
      { ...repos, splitCalendarRepo: undefined, settingsRepo: undefined },
    ]
    expect(given).toBeDefined()
  })
})

describe('makeSplitNotice: a hold that cannot be read', () => {
  test('is logged, the run is left out and the other runs are still named', async () => {
    const s = setup({ hold: { failAnswers: 1 }, mr: [mr(1, 'Unread'), mr(2, 'Held')] })
    const errors = await logged(() => s.notice(SPLIT, ctxOf(false)))
    expect(errors).toEqual([['[splits] split notice: the open split of a run could not be read:', 1, 'TQQQ', '2026-12-08', 'Error: db-down']])
    expect(s.sent[0]![1]).toBe([HEAD, HELD('#2 Held')].join('\n'))
  })

  test('with no hold reads given the runs are not named, and the notice says the none-affected line, not the none line', async () => {
    const s = setup({ mr: [mr(1, 'Mr')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, 'No active or paused run is affected: the runs on it (for IB, their current cycles) began after the split.'].join('\n'))
  })
})

describe('makeSplitNotice: runs older than splitHoldFrom', () => {
  test('a run started before a split dated before splitHoldFrom, also one created on the evening before it in New York, is not held, in its own wording', async () => {
    const s = setup({ hold: { from: '2026-12-09' }, mr: [mr(1, 'Evening', { createdAt: '2026-12-08 01:30:00' })] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, 'No run started before this split is paused for it.'].join('\n'))
  })
})
