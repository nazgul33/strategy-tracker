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

const HOW = 'These orders build on this. Settle it with the button, on the run page, or by booking the fills.'
const MANY = (n: number, from: string, to: string) => `${n} older days also wait to be settled (${from} to ${to}); see the run page.`
const ONE = (d: string) => `1 older day also waits to be settled (${d}); see the run page.`
const MANY_KO = (n: number, from: string, to: string) => `그 이전 ${n}일(${from} ~ ${to})도 확정을 기다리고 있습니다. 런 페이지를 확인하세요.`
const ONE_KO = (d: string) => `그 이전 1일(${d})도 확정을 기다리고 있습니다. 런 페이지를 확인하세요.`

describe('the orders message shows the newest five assumed days in full', () => {
  test('one line stands for the days older than the five newest, oldest first; five days need none', () => {
    const five = ordersOf(days(5))
    expect(dayHeads([five.join('\n')])).toEqual(DATES.slice(0, 5))
    expect(five.join('\n')).not.toContain('older day')
    expect(five.filter((l) => l === HOW)).toHaveLength(1)

    const six = ordersOf(days(6))
    expect(six[1]).toBe(ONE('2026-12-07'))
    expect(dayHeads([six.join('\n')])).toEqual(DATES.slice(1, 6))
    expect(six[2]!.startsWith('2026-12-08: ')).toBe(true)
    expect(six.filter((l) => l === HOW)).toHaveLength(1)
    expect(six.indexOf(HOW)).toBeGreaterThan(six.findIndex((l) => l.startsWith('2026-12-14')))
    expect(ordersOf(days(6), 'ko')[1]).toBe(ONE_KO('2026-12-07'))

    const nine = ordersOf(days(9))
    expect(nine[0]).toContain('Soxl  SOXL')
    expect(nine[1]).toBe(MANY(4, '2026-12-07', '2026-12-10'))
    expect(dayHeads([nine.join('\n')])).toEqual(DATES.slice(4, 9))
    const ko = ordersOf(days(9), 'ko')
    expect(ko[1]).toBe(MANY_KO(4, '2026-12-07', '2026-12-10'))
    expect(dayHeads([ko.join('\n')])).toEqual(DATES.slice(4, 9))

    const waiting = waitingOf(days(7))
    expect(waiting[0]).toContain('No orders yet today')
    expect(waiting[1]).toBe(MANY(2, '2026-12-07', '2026-12-08'))
    expect(dayHeads([waiting.join('\n')])).toEqual(DATES.slice(2, 7))
  })

  test('the button names the newest unflagged day of all the days, shown or not', () => {
    const olderOnlyUnflagged = [day(DATES[0]!), ...DATES.slice(1, 6).map((d) => day(d, 'no-close'))]
    expect(ibAssumedThrough(olderOnlyUnflagged)).toBe('2026-12-07')
    // The closing line still names the button although every shown day is flagged.
    expect(ordersOf(olderOnlyUnflagged).filter((l) => l.startsWith('These orders build on this.'))).toEqual([HOW])
    expect(waitingOf(olderOnlyUnflagged).at(-1)).toBe('Settle this with the button, on the run page, or by booking the fills.')
    // Every day flagged: no button, whatever is shown.
    const allFlagged = DATES.slice(0, 7).map((d) => day(d, 'bad-log'))
    expect(ibAssumedThrough(allFlagged)).toBeNull()
    expect(ordersOf(allFlagged).filter((l) => l.startsWith('These orders build on this.'))).toEqual([
      'These orders build on this. Settle it on the run page, or by booking the fills.',
    ])
  })
})

type Row = IbAssumedDayLine['rows'][number]
const FILLED: Row = { side: 'buy', type: 'loc', kind: 'main', price: 314_000n, shares: 12, outcome: 'filled', fillPrice: 310_200n, place: 'close', seen: null }

/** The five days a long message shows, each a block of a day line and twenty filled rows: together longer than one Telegram message. */
const ROWS = 20
const longDay = (i: number): IbAssumedDayLine => ({
  date: `2026-11-${String(2 + i).padStart(2, '0')}`, close: 310_200n, high: 318_000n, flag: null, rows: Array.from({ length: ROWS }, () => FILLED),
})
const LONG_DAYS: IbAssumedDayLine[] = Array.from({ length: IB_ASSUMED_SHOWN }, (_, i) => longDay(i + 3))

const isDayLine = (l: string) => /^\d{4}-\d{2}-\d{2}: /.test(l)
const isRowLine = (l: string) => l.startsWith('  ')
/** The lines of one day's block, as a message with that day alone words them. */
const blockOf = (day: IbAssumedDayLine) => lines(renderIbOrders({ ...VIEW, assumedDays: [day] }, 'en')).slice(1, 2 + ROWS)

/** Every chunk is within the limit, starts with a line that is not a row, and holds whole blocks: twenty row lines for each day line. */
function expectWholeBlocks(chunks: string[]): void {
  expect(chunks.length).toBeGreaterThan(1)
  for (const c of chunks) {
    const lines = c.split('\n')
    expect(c.length).toBeLessThanOrEqual(4000)
    expect(isRowLine(lines[0]!)).toBe(false)
    expect(lines.filter(isRowLine).length).toBe(ROWS * lines.filter(isDayLine).length)
  }
}

describe('a message with many assumed days', () => {
  test('the orders and the waiting message are cut between blocks: no chunk starts with a row line, and every line is there in order', () => {
    const chunks = renderIbOrders({ ...VIEW, assumedDays: LONG_DAYS }, 'en')
    expectWholeBlocks(chunks)
    const plain = lines(renderIbOrders(VIEW, 'en'))
    expect(lines(chunks)).toEqual([plain[0]!, ...LONG_DAYS.flatMap(blockOf), HOW, ...plain.slice(1)])

    const waiting = renderIbWaiting({ runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-21', assumedSplits: [], assumedDays: LONG_DAYS }, 'en')
    expectWholeBlocks(waiting)
    const all = lines(waiting)
    expect(all[0]).toContain('Soxl  SOXL — No orders yet today (2026-12-21)')
    expect(all.slice(1, -1)).toEqual(LONG_DAYS.flatMap(blockOf))
    expect(all.at(-1)).toBe('Settle this with the button, on the run page, or by booking the fills.')
  })

  test('a single block longer than a message is still cut by line, with every line', () => {
    const huge: IbAssumedDayLine = { ...LONG_DAYS[0]!, rows: Array.from({ length: 200 }, () => FILLED) }
    const chunks = renderIbOrders({ ...VIEW, assumedDays: [huge] }, 'en')
    expect(chunks.length).toBeGreaterThan(2)
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(4000)
    expect(lines(chunks).filter((l) => l.startsWith('  filled      '))).toHaveLength(200)
    expect(lines(chunks)).toHaveLength(lines(renderIbOrders(VIEW, 'en')).length + 202)
  })
})
