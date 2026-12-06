import { describe, test, expect } from 'bun:test'
import { IB_ASSUMED_SHOWN } from '../src/ib-assumed'
import { ibAssumedThrough, renderIbOrders, renderIbWaiting, type IbAssumedDayLine, type IbOrdersView } from '../src/ib'

const VIEW: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-21', provisional: false, cycleSeq: 2,
  kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  t: '11.000', splits: 20, starPpm: -18_000, starPrice: 331_000n,
  ref: { price: 311_000n, source: 'premarket' }, lastClose: 310_200n,
  shares: 112, avg: 337_000n, cashCents: 513_120,
  orders: [{ side: 'buy', type: 'loc', kind: 'main', price: 331_000n, shares: 3, remarks: [] }],
  warnings: [], assumedSplits: [], assumedDays: [],
}

/** Trading days from Monday 2026-12-07: 12-07 .. 12-11, 12-14 .. 12-18 (ten days). */
const DATES = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']
const day = (date: string, flag: IbAssumedDayLine['flag'] = null): IbAssumedDayLine => ({
  date, close: 310_200n, high: 318_000n, flag,
  rows: flag === null ? [{ side: 'buy', type: 'loc', kind: 'main', price: 314_000n, shares: 12, outcome: 'filled', fillPrice: 310_200n, place: 'close', seen: null }] : [],
})
const days = (n: number): IbAssumedDayLine[] => DATES.slice(0, n).map((d) => day(d))

const lines = (chunks: string[]) => chunks.join('\n').split('\n')
const dayHeads = (chunks: string[]) => lines(chunks).filter((l) => /^\d{4}-\d{2}-\d{2}: /.test(l)).map((l) => l.slice(0, 10))
const ordersOf = (assumedDays: IbAssumedDayLine[], lang: 'en' | 'ko' = 'en') => lines(renderIbOrders({ ...VIEW, assumedDays }, lang))
const waitingOf = (assumedDays: IbAssumedDayLine[], lang: 'en' | 'ko' = 'en') =>
  lines(renderIbWaiting({ runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-21', assumedSplits: [], assumedDays }, lang))

const HOW = 'Today\'s orders build on this. Settle it with the button, on the run page, or by booking the fills.'
const MANY = (n: number, from: string, to: string) => `${n} older days are also on assumed fills (${from} to ${to}); see the run page.`
const ONE = (d: string) => `1 older day is also on assumed fills (${d}); see the run page.`
const MANY_KO = (n: number, from: string, to: string) => `그 이전 ${n}일(${from} ~ ${to})도 체결 여부를 가정하고 있습니다. 런 페이지를 확인하세요.`
const ONE_KO = (d: string) => `그 이전 1일(${d})도 체결 여부를 가정하고 있습니다. 런 페이지를 확인하세요.`

describe('the orders message shows the newest five assumed days in full', () => {
  test('the cap is five', () => expect(IB_ASSUMED_SHOWN).toBe(5))

  test('five days: five blocks and no summary line', () => {
    const out = ordersOf(days(5))
    expect(dayHeads([out.join('\n')])).toEqual(DATES.slice(0, 5))
    expect(out.join('\n')).not.toContain('older day')
    expect(out.filter((l) => l === HOW)).toHaveLength(1)
  })

  test('six days: the summary line in its one-day form, then the five newest blocks, oldest first', () => {
    const out = ordersOf(days(6))
    expect(out[1]).toBe(ONE('2026-12-07'))
    expect(dayHeads([out.join('\n')])).toEqual(DATES.slice(1, 6))
    expect(out[2]!.startsWith('2026-12-08: ')).toBe(true)
    expect(out.filter((l) => l === HOW)).toHaveLength(1)
    expect(out.indexOf(HOW)).toBeGreaterThan(out.findIndex((l) => l.startsWith('2026-12-14')))
    expect(ordersOf(days(6), 'ko')[1]).toBe(ONE_KO('2026-12-07'))
  })

  test('nine days: the summary names the four older days, from the oldest to the newest of them', () => {
    const out = ordersOf(days(9))
    expect(out[0]).toContain('Soxl  SOXL')
    expect(out[1]).toBe(MANY(4, '2026-12-07', '2026-12-10'))
    expect(dayHeads([out.join('\n')])).toEqual(DATES.slice(4, 9))
    const ko = ordersOf(days(9), 'ko')
    expect(ko[1]).toBe(MANY_KO(4, '2026-12-07', '2026-12-10'))
    expect(dayHeads([ko.join('\n')])).toEqual(DATES.slice(4, 9))
  })

  test('the summary line stands before the blocks and after the assumed-split lines', () => {
    const split = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 56, avgBefore: 674_000n, shares: 112, avg: 337_000n }
    const out = lines(renderIbOrders({ ...VIEW, assumedSplits: [split], assumedDays: days(7) }, 'en'))
    expect(out[1]).toContain('The provider reports a 2-for-1 split')
    expect(out[3]).toBe(MANY(2, '2026-12-07', '2026-12-08'))
    expect(out[4]!.startsWith('2026-12-09: ')).toBe(true)
  })

  test('the waiting message is capped the same way', () => {
    const out = waitingOf(days(7))
    expect(out[0]).toContain('No orders yet today')
    expect(out[1]).toBe(MANY(2, '2026-12-07', '2026-12-08'))
    expect(dayHeads([out.join('\n')])).toEqual(DATES.slice(2, 7))
    expect(out.at(-1)).toBe('Settle this with the button, on the run page, or by booking the fills.')
    expect(waitingOf(days(6))[1]).toBe(ONE('2026-12-07'))
    expect(waitingOf(days(6), 'ko')[1]).toBe(ONE_KO('2026-12-07'))
    expect(waitingOf(days(5)).join('\n')).not.toContain('older day')
  })

  test('the button names the newest unflagged day of all the days, shown or not', () => {
    const olderOnlyUnflagged = [day(DATES[0]!), ...DATES.slice(1, 6).map((d) => day(d, 'no-close'))]
    expect(ibAssumedThrough(olderOnlyUnflagged)).toBe('2026-12-07')
    // The closing line still names the button although every shown day is flagged.
    expect(ordersOf(olderOnlyUnflagged).filter((l) => l.startsWith('Today\'s orders build on this.'))).toEqual([HOW])
    expect(waitingOf(olderOnlyUnflagged).at(-1)).toBe('Settle this with the button, on the run page, or by booking the fills.')
    // Every day flagged: no button, whatever is shown.
    const allFlagged = DATES.slice(0, 7).map((d) => day(d, 'bad-log'))
    expect(ibAssumedThrough(allFlagged)).toBeNull()
    expect(ordersOf(allFlagged).filter((l) => l.startsWith('Today\'s orders build on this.'))).toEqual([
      'Today\'s orders build on this. Settle it on the run page, or by booking the fills.',
    ])
  })
})
