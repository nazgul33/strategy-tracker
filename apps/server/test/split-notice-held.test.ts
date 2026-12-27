import { describe, test, expect } from 'bun:test'
import { HEAD, logged, NONE, setup, SPLIT, type Run } from './split-notice-fixture'
import { ctxOf } from './recorded-ctx'

// SPLIT is the provider's 2-for-1 of 2026-12-08; the clock reads 2026-12-08 at 10:00 New York.
const mr = (id: number, name: string, extra: Partial<Run> = {}): Run => ({ id, name, ticker: 'TQQQ', status: 'active', createdAt: '2026-11-01 10:00:00', ...extra })
const HELD = (list: string) => `MR and VR runs on it are held until you answer: ${list}. Answer on Telegram or on the run's page.`
const answer = (o: Partial<{ effectiveOn: string; numerator: number; denominator: number; kind: 'confirmed' | 'edited' | 'none' | 'auto' }> = {}) =>
  ({ effectiveOn: '2026-12-08', numerator: 2, denominator: 1, kind: 'confirmed' as const, ...o })

describe('makeSplitNotice: MR and VR runs held for the split', () => {
  test('a held MR run and a held VR run are listed under split-recorded-held, and the old line is gone', async () => {
    const s = setup({ hold: {}, mr: [mr(7, 'soxl-mr')], vr: [mr(100001, 'soxl-vr')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toEqual([['c1', [HEAD, HELD('#7 soxl-mr, #100001 soxl-vr')].join('\n')]])
    expect(s.sent[0]![1]).not.toContain('not adjusted')
  })

  test('a paused run is held too, a closed run and one of another ticker are not listed', async () => {
    const s = setup({ hold: {}, mr: [mr(1, 'Paused', { status: 'paused' }), mr(2, 'Closed', { status: 'closed' }), mr(3, 'Other', { ticker: 'SOXL' })] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, HELD('#1 Paused')].join('\n'))
  })

  test("a run created on the evening before the split day in New York is held, though its UTC day is the split's", async () => {
    const s = setup({ hold: {}, mr: [mr(1, 'Evening', { createdAt: '2026-12-08 01:30:00' })] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, HELD('#1 Evening')].join('\n'))
  })

  test("with the split before splitHoldFrom, a run created on the evening before it in New York counts as started before it", async () => {
    const s = setup({ hold: { from: '2026-12-09' }, mr: [mr(1, 'Evening', { createdAt: '2026-12-08 01:30:00' })] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, 'No run started before this split is held.'].join('\n'))
  })

  test('a run created on or after the split day is not held and not named: the none-affected line', async () => {
    const s = setup({ hold: {}, mr: [mr(1, 'New', { createdAt: '2026-12-08 14:00:00' })] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, 'No active or paused run is affected: the runs on it (for IB, their current cycles) began after the split.'].join('\n'))
  })

  test('with no splitHoldFrom stored nothing is held', async () => {
    const s = setup({ hold: { from: '2026-12-09' }, mr: [mr(1, 'Before the deploy')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).not.toContain('held until you answer')
  })
})

describe('makeSplitNotice: MR and VR runs that answered', () => {
  test('an answer of the recorded ratio and day stands: the answered line, not the none line', async () => {
    const s = setup({ hold: { answers: { 1: [answer()], 2: [answer({ kind: 'none' })], 3: [answer({ kind: 'auto' })] } }, mr: [mr(1, 'Confirmed'), mr(3, 'Auto')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, 'MR and VR runs that already answered it keep their answer: #1 Confirmed, #3 Auto.'].join('\n'))
  })

  test('an answer of another ratio is named with both ratios, one line for each run', async () => {
    const s = setup({
      hold: { answers: { 1: [answer({ numerator: 1, denominator: 10 })], 100001: [answer({ numerator: 3, denominator: 2, kind: 'edited' })] } },
      mr: [mr(1, 'Mr')], vr: [mr(100001, 'Vr')],
    })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1].split('\n')).toEqual([
      HEAD,
      '#1 Mr answered 1-for-10, the provider recorded 2-for-1: check the answer.',
      '#100001 Vr answered 3-for-2, the provider recorded 2-for-1: check the answer.',
    ])
  })

  test('an answer dated another day within three trading days names both days', async () => {
    const s = setup({ hold: { answers: { 1: [answer({ effectiveOn: '2026-12-07' })] } }, mr: [mr(1, 'Mr')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1].split('\n')[1]).toBe('#1 Mr answered 2-for-1 (2026-12-07), the provider recorded 2-for-1 (2026-12-08): check the answer.')
  })

  test('a "no split" answer to a split the provider records is named', async () => {
    const s = setup({ hold: { answers: { 1: [answer({ kind: 'none' })] } }, mr: [mr(1, 'Mr')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1].split('\n')[1]).toBe('#1 Mr answered no split, the provider recorded 2-for-1: check the answer.')
  })

  test('an answer too far from the split does not cover it: the run is held', async () => {
    const s = setup({ hold: { answers: { 1: [answer({ effectiveOn: '2026-11-20' })] } }, mr: [mr(1, 'Mr')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, HELD('#1 Mr')].join('\n'))
  })

  test('the lines in Korean', async () => {
    const s = setup({ lang: 'ko', hold: { answers: { 1: [answer({ numerator: 1, denominator: 10 })] } }, mr: [mr(1, 'Mr'), mr(2, 'Held')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1].split('\n').slice(1)).toEqual([
      'MR과 VR 런은 답하기 전까지 보류됩니다: #2 Held. 텔레그램 또는 런 페이지에서 답하세요.',
      '#1 Mr: 답변 1대 10, 가격 제공처 기록 2대 1. 답을 확인하세요.',
    ])
  })
})

describe('makeSplitNotice: a hold that cannot be read', () => {
  test('is logged, the run is left out and the other runs are still named', async () => {
    const s = setup({ hold: { failAnswers: 1 }, mr: [mr(1, 'Unread'), mr(2, 'Held')] })
    const errors = await logged(() => s.notice(SPLIT, ctxOf(false)))
    expect(errors).toEqual([['[splits] split notice: the split hold of a run could not be read:', 1, 'TQQQ', '2026-12-08', 'Error: db-down']])
    expect(s.sent[0]![1]).toBe([HEAD, HELD('#2 Held')].join('\n'))
  })

  test('with no hold reads given the runs are not named, and the notice says the none-affected line, not the none line', async () => {
    const s = setup({ mr: [mr(1, 'Mr')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).not.toContain(NONE)
    expect(s.sent[0]![1]).not.toContain('held until you answer')
    expect(s.sent[0]![1]).toBe([HEAD, 'No active or paused run is affected: the runs on it (for IB, their current cycles) began after the split.'].join('\n'))
  })
})

describe('makeSplitNotice: runs older than splitHoldFrom', () => {
  test('noneAffected for runs older than splitHoldFrom uses its own wording', async () => {
    const s = setup({ hold: { from: '2026-12-09' }, mr: [mr(1, 'Before the deploy')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toBe([HEAD, 'No run started before this split is held.'].join('\n'))
  })

  test('the wording in Korean', async () => {
    const s = setup({ lang: 'ko', hold: { from: '2026-12-09' }, mr: [mr(1, 'Before the deploy')] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1]).toContain('보류되는 런은 없습니다')
  })
})
