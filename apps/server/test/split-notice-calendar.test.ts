import { describe, expect, test } from 'bun:test'
import { HEAD, NONE, SPLIT, logged, setup, type Opts } from './split-notice-fixture'
import { ctxOf } from './recorded-ctx'

const LINE = 'This split is not on the split calendar.'
// the last read was a day before the clock of the fixture (2026-12-08 at 15:00 UTC)
const FRESH = '2026-12-07T09:15:00.000Z'
const calendar = (c: NonNullable<Opts['calendar']> = {}): Opts => ({ calendar: { readAt: FRESH, ...c } })

describe('the split announcement and the split calendar', () => {
  test('a split the calendar does not list, read within two days: the notice ends with the line', async () => {
    const { notice, sent } = setup(calendar())
    await notice(SPLIT, ctxOf(false))
    expect(sent[0]![1]).toBe([HEAD, NONE, LINE].join('\n'))
  })

  test('the line comes after the runs and the near owner split, and is in Korean when the lang is ko', async () => {
    const { notice, sent } = setup({ ...calendar(), lang: 'ko', ib: [{ id: 200001, name: 'Tq', ticker: 'TQQQ', status: 'active' }] })
    await notice(SPLIT, ctxOf(false))
    expect(sent[0]![1].split('\n').at(-1)).toBe('이 분할은 분할 일정에 없습니다.')
    expect(sent[0]![1].split('\n')).toHaveLength(3)
  })

  test('an entry of the ticker near the split\'s day, gone or not, dismissed or not, takes the line away; one four trading days off does not', async () => {
    const near = async (entries: NonNullable<Opts['calendar']>['entries']) => {
      const { notice, sent } = setup(calendar({ entries }))
      await notice(SPLIT, ctxOf(false))
      return sent[0]![1].includes(LINE)
    }
    // the split is dated Tuesday 2026-12-08
    expect(await near([{ effectiveOn: '2026-12-08' }])).toBe(false)
    expect(await near([{ effectiveOn: '2026-12-03' }])).toBe(false) // three trading days before
    expect(await near([{ effectiveOn: '2026-12-11' }])).toBe(false) // three after
    expect(await near([{ effectiveOn: '2026-12-02' }])).toBe(true) // four before
    expect(await near([{ effectiveOn: '2026-12-14' }])).toBe(true) // four after
    expect(await near([{ effectiveOn: '2026-12-08', dismissedAt: 1 }])).toBe(false)
    expect(await near([{ effectiveOn: '2026-12-08', missed: 2 }])).toBe(false)
    expect(await near([{ effectiveOn: '2026-12-08', numerator: null, denominator: null }])).toBe(false)
    expect(await near([{ effectiveOn: '2026-12-08', ticker: 'SOXL' }])).toBe(true)
  })

  test('while the calendar is stale or was never read there is no line', async () => {
    for (const readAt of ['2026-12-05T09:15:00.000Z', 'not a time', undefined]) {
      const { notice, sent } = setup({ calendar: readAt === undefined ? {} : { readAt } })
      await notice(SPLIT, ctxOf(false))
      expect(sent[0]![1]).toBe([HEAD, NONE].join('\n'))
    }
    const edge = setup(calendar({ readAt: '2026-12-06T15:00:00.000Z' })) // exactly two days
    await edge.notice(SPLIT, ctxOf(false))
    expect(edge.sent[0]![1]).toContain(LINE)
  })

  test('a split dated more than 120 days before today is not claimed to be off the calendar: the calendar does not reach it', async () => {
    const lineFor = async (effectiveOn: string) => {
      const { notice, sent } = setup(calendar())
      await notice({ ...SPLIT, effectiveOn }, ctxOf(false))
      return sent[0]![1].includes(LINE)
    }
    // today is 2026-12-08 in New York
    expect(await lineFor('2026-08-10')).toBe(true) // 120 days before
    expect(await lineFor('2026-08-09')).toBe(false) // 121 days before
    expect(await lineFor('2025-06-02')).toBe(false)
  })

  test('with no calendar given, or one that cannot be read, the notice is what it was and the failure is logged', async () => {
    const plain = setup()
    await plain.notice(SPLIT, ctxOf(false))
    expect(plain.sent[0]![1]).toBe([HEAD, NONE].join('\n'))
    const broken = setup(calendar({ failRead: true }))
    const errors = await logged(() => broken.notice(SPLIT, ctxOf(false)))
    expect(broken.sent[0]![1]).toBe([HEAD, NONE].join('\n'))
    expect(errors.some((e) => String(e[0]).includes('split calendar'))).toBe(true)
  })

  test('a split that replaced the owner\'s is checked against the calendar like any other', async () => {
    const { notice, sent } = setup(calendar())
    await notice(SPLIT, ctxOf(true))
    expect(sent[0]![1].endsWith(LINE)).toBe(true)
  })
})
