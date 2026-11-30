import { describe, test, expect } from 'bun:test'
import { renderIbOrders, renderIbWaiting, type IbAssumedDayLine, type IbOrdersView } from '../src/ib'

const VIEW: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', provisional: false, cycleSeq: 2,
  kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  t: '11.000', splits: 20, starPpm: -18_000, starPrice: 331_000n,
  ref: { price: 311_000n, source: 'premarket' }, lastClose: 310_200n,
  shares: 112, avg: 337_000n, cashCents: 513_120,
  orders: [{ side: 'buy', type: 'loc', kind: 'main', price: 331_000n, shares: 3, remarks: [] }],
  warnings: [], assumedSplits: [], assumedDays: [],
}

type Row = IbAssumedDayLine['rows'][number]
const FILLED: Row = { side: 'buy', type: 'loc', kind: 'main', price: 314_000n, shares: 12, outcome: 'filled', fillPrice: 310_200n }
const UNCERTAIN: Row = { side: 'sell', type: 'limit', kind: 'take-profit', price: 362_000n, shares: 75, outcome: 'uncertain', fillPrice: null }
const NOT_FILLED: Row = { side: 'buy', type: 'loc', kind: 'average', price: 305_500n, shares: 12, outcome: 'not-filled', fillPrice: null }

/** Sixty days, each a block of four lines: the day line, a filled row, an uncertain row and the count line. */
const DAYS: IbAssumedDayLine[] = Array.from({ length: 60 }, (_, i) => ({
  date: `2026-${String(9 + Math.floor(i / 28)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}`,
  close: 310_200n, high: 318_000n, flag: null, rows: [FILLED, NOT_FILLED, UNCERTAIN],
}))

const HOW = 'Today\'s orders build on this. Settle it with the button, on the run page, or by booking the fills.'
const isDayLine = (l: string) => /^\d{4}-\d{2}-\d{2}: /.test(l)
const isRowLine = (l: string) => l.startsWith('  ')
const linesOf = (chunks: string[]) => chunks.join('\n').split('\n')
/** The four lines of one day's block, as a message with that day alone words them. */
const blockOf = (day: IbAssumedDayLine) => linesOf(renderIbOrders({ ...VIEW, assumedDays: [day] }, 'en')).slice(1, 5)

/** Every chunk is within the limit, starts with a line that is not a row, and holds whole blocks: three row lines for each day line. */
function expectWholeBlocks(chunks: string[]): void {
  expect(chunks.length).toBeGreaterThan(1)
  for (const c of chunks) {
    const lines = c.split('\n')
    expect(c.length).toBeLessThanOrEqual(4000)
    expect(isRowLine(lines[0]!)).toBe(false)
    expect(lines.filter(isRowLine).length).toBe(3 * lines.filter(isDayLine).length)
  }
}

describe('a message with many assumed days', () => {
  test('the orders message is cut between blocks: no chunk starts with a row line, and every line is there in order', () => {
    const chunks = renderIbOrders({ ...VIEW, assumedDays: DAYS }, 'en')
    expectWholeBlocks(chunks)
    const plain = linesOf(renderIbOrders(VIEW, 'en'))
    expect(linesOf(chunks)).toEqual([plain[0]!, ...DAYS.flatMap(blockOf), HOW, ...plain.slice(1)])
  })

  test('the same in Korean', () => {
    const chunks = renderIbOrders({ ...VIEW, assumedDays: DAYS }, 'ko')
    expectWholeBlocks(chunks)
    expect(linesOf(chunks).filter(isDayLine).map((l) => l.slice(0, 10))).toEqual(DAYS.map((d) => d.date))
  })

  test('the waiting message is cut between blocks too', () => {
    const chunks = renderIbWaiting({ runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', assumedSplits: [], assumedDays: DAYS }, 'en')
    expectWholeBlocks(chunks)
    const all = linesOf(chunks)
    expect(all[0]).toContain('Soxl  SOXL — No orders today (2026-12-08)')
    expect(all.slice(1, -1)).toEqual(DAYS.flatMap(blockOf))
    expect(all.at(-1)).toBe('Settle this with the button, on the run page, or by booking the fills.')
  })

  test('a single block longer than a message is still cut by line, with every line', () => {
    const huge: IbAssumedDayLine = { ...DAYS[0]!, rows: Array.from({ length: 200 }, () => FILLED) }
    const chunks = renderIbOrders({ ...VIEW, assumedDays: [huge] }, 'en')
    expect(chunks.length).toBeGreaterThan(2)
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(4000)
    expect(linesOf(chunks).filter((l) => l.startsWith('  filled      '))).toHaveLength(200)
    expect(linesOf(chunks)).toHaveLength(linesOf(renderIbOrders(VIEW, 'en')).length + 202)
  })
})
