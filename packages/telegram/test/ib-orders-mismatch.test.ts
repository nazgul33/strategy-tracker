import { describe, expect, test } from 'bun:test'
import { renderIbOrders, type IbOrdersView } from '../src/ib'

const base: IbOrdersView = {
  runId: 7, name: 'Tq', ticker: 'TQQQ', date: '2026-12-08', provisional: false, cycleSeq: 1, kind: 'first-half', reverseDay: 0, reverseEnteredOn: null,
  reverseReason: null, t: '1.000', splits: 20, starPpm: 100_000, starPrice: 1_100_000n, ref: { price: 1_000_000n, source: 'premarket' }, lastClose: 1_000_000n,
  shares: 10, avg: 1_000_000n, cashCents: 100_000, orders: [], warnings: [], assumedSplits: [], assumedDays: [],
}
const split = {
  effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 10, avgBefore: 1_000_000n, shares: 20, avg: 500_000n,
}
const text = (v: IbOrdersView, lang: 'en' | 'ko' = 'en') => renderIbOrders(v, lang).join('\n').split('\n')

describe('renderIbOrders: a split answered with another ratio than the recorded one', () => {
  test('one ib-split-ratio-mismatch line per mismatch after the assumed-split lines; none without', () => {
    expect(text(base).some((l) => l.includes('the recorded split is'))).toBe(false)
    expect(text({ ...base, splitMismatches: [] }).some((l) => l.includes('the recorded split is'))).toBe(false)

    const view: IbOrdersView = {
      ...base, assumedSplits: [split],
      splitMismatches: [
        { effectiveOn: '2026-12-03', ratioNum: 3, ratioDen: 2, recordedNum: 2, recordedDen: 1 },
        { effectiveOn: '2026-12-04', ratioNum: 1, ratioDen: 10, recordedNum: 1, recordedDen: 20 },
      ],
    }
    const lines = text(view)
    const first = 'Your answer to the split of 2026-12-03 is 3-for-2; the recorded split is 2-for-1. Take the answer back on the run\'s page and answer again.'
    const second = 'Your answer to the split of 2026-12-04 is 1-for-10; the recorded split is 1-for-20. Take the answer back on the run\'s page and answer again.'
    const how = lines.findIndex((l) => l.startsWith('Answer with the button'))
    expect(how).toBeGreaterThan(0)
    expect(lines.slice(how + 1, how + 3)).toEqual([first, second])
    expect(lines.filter((l) => l.includes('the recorded split is'))).toEqual([first, second])
    expect(lines.findIndex((l) => l.startsWith('Mode: '))).toBeGreaterThan(how + 2)
  })

  test('the mismatch line is also in Korean, and comes before the mode line', () => {
    const lines = text({ ...base, splitMismatches: [{ effectiveOn: '2026-12-03', ratioNum: 3, ratioDen: 2, recordedNum: 2, recordedDen: 1 }] }, 'ko')
    const at = lines.indexOf('2026-12-03 분할에 대한 답은 3대 2인데 기록된 분할은 2대 1입니다. 런 페이지에서 답을 취소하고 다시 답하세요.')
    expect(at).toBeGreaterThan(0)
    expect(lines.findIndex((l) => l.startsWith('모드: '))).toBeGreaterThan(at)
  })
})
