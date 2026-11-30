import { describe, test, expect } from 'bun:test'
import { buildIbOrdersKeyboard } from '../src/bot'
import { t } from '../src/i18n'
import { ibAssumedThrough, renderIbOrders, renderIbWaiting, type IbAssumedDayLine, type IbOrdersView } from '../src/ib'

type Row = IbAssumedDayLine['rows'][number]
type Lang = 'en' | 'ko'
const row = (side: Row['side'], type: Row['type'], kind: string, price: bigint | null, shares: number, outcome: Row['outcome'], fillPrice: bigint | null = null): Row =>
  ({ side, type, kind, price, shares, outcome, fillPrice })

const VIEW: IbOrdersView = {
  runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', provisional: false, cycleSeq: 2,
  kind: 'second-half', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
  t: '11.000', splits: 20, starPpm: -18_000, starPrice: 331_000n,
  ref: { price: 311_000n, source: 'premarket' }, lastClose: 310_200n,
  shares: 112, avg: 337_000n, cashCents: 513_120,
  orders: [{ side: 'buy', type: 'loc', kind: 'main', price: 331_000n, shares: 3, remarks: [] }],
  warnings: [], assumedSplits: [], assumedDays: [],
}

/** Monday closed at $31.02 with a high of $31.80: the main buy filled, three orders did not, and the take-profit is uncertain. */
const MONDAY: IbAssumedDayLine = {
  date: '2026-12-07', close: 310_200n, high: 318_000n, flag: null,
  rows: [
    row('buy', 'loc', 'main', 314_000n, 12, 'filled', 310_200n),
    row('buy', 'loc', 'average', 305_500n, 12, 'not-filled'),
    row('buy', 'loc', 'ladder', 300_000n, 1, 'not-filled'),
    row('sell', 'loc', 'quarter', 331_000n, 25, 'not-filled'),
    row('sell', 'limit', 'take-profit', 362_000n, 75, 'uncertain'),
  ],
}
const flagged = (flag: NonNullable<IbAssumedDayLine['flag']>, date = '2026-12-04'): IbAssumedDayLine => ({ ...MONDAY, date, flag, rows: flag === 'misfit' ? MONDAY.rows : [] })

const HOW = 'Today\'s orders build on this. Settle it with the button, on the run page, or by booking the fills.'
const HOW_KO = '오늘 주문은 이것을 바탕으로 계산했습니다. 버튼으로, 런 페이지에서, 또는 체결을 기록해서 확정하세요.'
const HOW_NO_BUTTON = 'Today\'s orders build on this. Settle it on the run page, or by booking the fills.'
const MODE = 'Mode: second half'

const lines = (assumedDays: IbAssumedDayLine[], lang: Lang = 'en', over: Partial<IbOrdersView> = {}) =>
  renderIbOrders({ ...VIEW, ...over, assumedDays }, lang).join('\n').split('\n')
/** The lines between the head line and the mode line. */
const block = (assumedDays: IbAssumedDayLine[], lang: Lang = 'en') => {
  const all = lines(assumedDays, lang)
  return all.slice(1, all.findIndex((l) => l.startsWith(lang === 'en' ? 'Mode: ' : '모드: ')))
}

describe('renderIbOrders: assumed days', () => {
  test('one filled row, three not filled and one uncertain: the day line, the filled line, the uncertain line and one count line', () => {
    const en = lines([MONDAY])
    expect(en[0]).toContain('Soxl  SOXL')
    expect(en.slice(1, 7)).toEqual([
      '2026-12-07: the fills are not booked. Assumed from the close $31.02:',
      '  filled      Buy LOC 12 @ $31.40 (main row) → 12 @ $31.02',
      '  uncertain   Sell limit 75 @ $36.20 (take-profit): the day high was $31.80. If it filled before or after hours, book it as a take-profit fill.',
      '  not filled  3 other orders',
      HOW,
      MODE,
    ])
    expect(block([MONDAY], 'ko')).toEqual([
      '2026-12-07: 체결이 기록되지 않았습니다. 종가 $31.02 기준으로 가정합니다:',
      '  체결  매수 LOC 12주 @ $31.40 (메인 행) → 12주 @ $31.02',
      '  불확실  매도 지정가 75주 @ $36.20 (익절): 그날 고가는 $31.80입니다. 장 시작 전이나 장 마감 후에 체결되었다면 익절 체결로 기록하세요.',
      '  미체결  그 밖의 주문 3건',
      HOW_KO,
    ])
  })

  test('the rows come in groups: filled, uncertain, not placed, booked, each in the order sent, then the count of the rest', () => {
    const day: IbAssumedDayLine = {
      ...MONDAY,
      rows: [
        row('sell', 'limit', 'take-profit', 362_000n, 75, 'booked'),
        row('buy', 'loc', 'ladder', 250_000n, 1, 'not-placed'),
        row('buy', 'loc', 'average', 305_500n, 12, 'not-filled'),
        row('sell', 'limit', 'take-profit', 340_000n, 5, 'uncertain'),
        row('sell', 'moc', 'reverse-sell', null, 5, 'filled', 310_200n),
        row('buy', 'loc', 'main', 314_000n, 12, 'filled', 310_200n),
      ],
    }
    expect(block([day])).toEqual([
      '2026-12-07: the fills are not booked. Assumed from the close $31.02:',
      '  filled      Sell MOC 5 (reverse sell) → 5 @ $31.02',
      '  filled      Buy LOC 12 @ $31.40 (main row) → 12 @ $31.02',
      '  uncertain   Sell limit 5 @ $34.00 (take-profit): the day high was $31.80. If it filled before or after hours, book it as a take-profit fill.',
      '  not placed  Buy LOC 1 @ $25.00 (ladder row): outside the order price acceptance range',
      '  booked      take-profit: you booked this one yourself',
      '  not filled  1 other order',
      HOW,
    ])
    expect(block([day], 'ko')).toEqual([
      '2026-12-07: 체결이 기록되지 않았습니다. 종가 $31.02 기준으로 가정합니다:',
      '  체결  매도 MOC 5주 (리버스 매도) → 5주 @ $31.02',
      '  체결  매수 LOC 12주 @ $31.40 (메인 행) → 12주 @ $31.02',
      '  불확실  매도 지정가 5주 @ $34.00 (익절): 그날 고가는 $31.80입니다. 장 시작 전이나 장 마감 후에 체결되었다면 익절 체결로 기록하세요.',
      '  내지 않음  매수 LOC 1주 @ $25.00 (사다리 행): 주문가 허용 범위 밖',
      '  기록됨  익절: 직접 기록한 체결입니다',
      '  미체결  그 밖의 주문 1건',
      HOW_KO,
    ])
  })

  test('a limit sell the high reached is filled at its own price', () => {
    const day: IbAssumedDayLine = { ...MONDAY, high: 365_000n, rows: [row('sell', 'limit', 'take-profit', 362_000n, 75, 'filled', 362_000n)] }
    expect(block([day])[1]).toBe('  filled      Sell limit 75 @ $36.20 (take-profit) → 75 @ $36.20')
  })

  test('without a stored high the uncertain line says what the close says', () => {
    const day = { ...MONDAY, high: null }
    expect(block([day])[2]).toBe(
      '  uncertain   Sell limit 75 @ $36.20 (take-profit): the close did not reach it. If it filled during the day or after hours, book it as a take-profit fill.',
    )
    expect(block([day], 'ko')[2]).toBe(
      '  불확실  매도 지정가 75주 @ $36.20 (익절): 종가가 이 가격에 미치지 못했습니다. 장중이나 장 마감 후에 체결되었다면 익절 체결로 기록하세요.',
    )
  })

  test('a day with no filled row says so, and its other lines still follow', () => {
    const none = { ...MONDAY, rows: MONDAY.rows.slice(1) }
    expect(block([none])).toEqual([
      '2026-12-07: the fills are not booked. At the close $31.02 no order is assumed filled.',
      '  uncertain   Sell limit 75 @ $36.20 (take-profit): the day high was $31.80. If it filled before or after hours, book it as a take-profit fill.',
      '  not filled  3 other orders',
      HOW,
    ])
    expect(block([none], 'ko')).toEqual([
      '2026-12-07: 체결이 기록되지 않았습니다. 종가 $31.02 기준으로 체결되었다고 가정하는 주문이 없습니다.',
      '  불확실  매도 지정가 75주 @ $36.20 (익절): 그날 고가는 $31.80입니다. 장 시작 전이나 장 마감 후에 체결되었다면 익절 체결로 기록하세요.',
      '  미체결  그 밖의 주문 3건',
      HOW_KO,
    ])
    expect(block([{ ...MONDAY, rows: [] }])).toEqual(['2026-12-07: the fills are not booked. At the close $31.02 no order is assumed filled.', HOW])
  })

  test('a day that lists no row has no count line: there is nothing for the orders to be other than', () => {
    const one = { ...MONDAY, rows: MONDAY.rows.slice(1, 2) }
    const three = { ...MONDAY, rows: MONDAY.rows.slice(1, 4) }
    for (const day of [one, three]) {
      expect(block([day])).toEqual(['2026-12-07: the fills are not booked. At the close $31.02 no order is assumed filled.', HOW])
      expect(block([day], 'ko')).toEqual(['2026-12-07: 체결이 기록되지 않았습니다. 종가 $31.02 기준으로 체결되었다고 가정하는 주문이 없습니다.', HOW_KO])
    }
    // One listed row of any group before it keeps the count line.
    const booked = { ...MONDAY, rows: [row('sell', 'limit', 'take-profit', 362_000n, 75, 'booked'), MONDAY.rows[1]!] }
    expect(block([booked]).slice(1, 3)).toEqual(['  booked      take-profit: you booked this one yourself', '  not filled  1 other order'])
    expect(block([booked], 'ko').slice(1, 3)).toEqual(['  기록됨  익절: 직접 기록한 체결입니다', '  미체결  그 밖의 주문 1건'])
  })

  test.each([
    [
      'misfit',
      '2026-12-04: the books cannot carry what the close implies for that day\'s orders. Nothing is assumed; book that day\'s fills on the run page.',
      '2026-12-04: 종가에 따른 그날 주문의 체결을 장부에 담을 수 없습니다. 아무것도 가정하지 않습니다. 런 페이지에서 그날의 체결을 기록하세요.',
    ],
    [
      'old-cycle',
      '2026-12-04: that day\'s orders were sent for a cycle that has since ended. Nothing is assumed; book that day\'s fills on the run page.',
      '2026-12-04: 그날 주문은 그 뒤에 끝난 사이클에서 보낸 것입니다. 아무것도 가정하지 않습니다. 런 페이지에서 그날의 체결을 기록하세요.',
    ],
    [
      'no-close',
      '2026-12-04: no close is stored for that day. Nothing is assumed; book that day\'s fills on the run page.',
      '2026-12-04: 그날의 종가가 저장되어 있지 않습니다. 아무것도 가정하지 않습니다. 런 페이지에서 그날의 체결을 기록하세요.',
    ],
    [
      'bad-log',
      '2026-12-04: that day\'s sent orders cannot be read. Nothing is assumed; book that day\'s fills on the run page.',
      '2026-12-04: 그날 보낸 주문을 읽을 수 없습니다. 아무것도 가정하지 않습니다. 런 페이지에서 그날의 체결을 기록하세요.',
    ],
  ] as const)('a %s day renders its flag line only, and the closing line names no button', (flag, en, ko) => {
    expect(block([flagged(flag)])).toEqual([en, HOW_NO_BUTTON])
    expect(block([flagged(flag)], 'ko')).toEqual([ko, '오늘 주문은 이것을 바탕으로 계산했습니다. 런 페이지에서, 또는 체결을 기록해서 확정하세요.'])
  })

  test('the closing line appears once, after the last block, and names the button when a day has no flag', () => {
    const friday: IbAssumedDayLine = { ...MONDAY, date: '2026-12-04', rows: [MONDAY.rows[0]!] }
    const out = block([flagged('no-close', '2026-12-03'), friday, MONDAY])
    expect(out.map((l) => l.slice(0, 14))).toEqual([
      '2026-12-03: no', '2026-12-04: th', '  filled      ', '2026-12-07: th', '  filled      ', '  uncertain   ', '  not filled  ', 'Today\'s orders',
    ])
    expect(out.at(-1)).toBe(HOW)
    expect(lines([flagged('no-close', '2026-12-03'), friday, MONDAY]).filter((l) => l.startsWith('Today\'s orders build on this.'))).toHaveLength(1)
  })

  test('the blocks follow the assumed-split lines and come before the mode line', () => {
    const split = { effectiveOn: '2026-12-08', ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 56, avgBefore: 674_000n, shares: 112, avg: 337_000n }
    const out = lines([MONDAY], 'en', { assumedSplits: [split] })
    expect(out[1]).toContain('The provider reports a 2-for-1 split on 2026-12-08.')
    expect(out[2]).toBe('Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.')
    expect(out[3]).toBe('2026-12-07: the fills are not booked. Assumed from the close $31.02:')
    expect(out[7]).toBe(HOW)
    expect(out[8]).toBe(MODE)
  })

  test('without an assumed day nothing is added', () => {
    const out = lines([])
    expect(out[1]).toBe(MODE)
    expect(out.join('\n')).not.toContain('not booked')
    expect(out.join('\n')).not.toContain('Today\'s orders build on this.')
  })
})

describe('renderIbWaiting', () => {
  const v = { runId: 200001, name: 'Soxl', ticker: 'SOXL', date: '2026-12-08', assumedSplits: [], assumedDays: [MONDAY] }
  const SKIP = 'Soxl  SOXL — No orders today (2026-12-08): the cycle looks finished, but assumed days or an assumed split before its end are not settled yet. Settle them on the run page to start the next cycle.'

  test('the skip line, then the assumed days and how to settle them, without a word about today\'s orders', () => {
    expect(renderIbWaiting(v, 'en').join('\n').split('\n')).toEqual([
      SKIP,
      '2026-12-07: the fills are not booked. Assumed from the close $31.02:',
      '  filled      Buy LOC 12 @ $31.40 (main row) → 12 @ $31.02',
      '  uncertain   Sell limit 75 @ $36.20 (take-profit): the day high was $31.80. If it filled before or after hours, book it as a take-profit fill.',
      '  not filled  3 other orders',
      'Settle this with the button, on the run page, or by booking the fills.',
    ])
    const ko = renderIbWaiting(v, 'ko').join('\n').split('\n')
    expect(ko[0]).toBe(
      'Soxl  SOXL — 오늘(2026-12-08) 주문이 없습니다: 사이클이 끝난 것으로 보이지만 그 전에 체결 여부를 가정하고 있는 날이나 가정한 분할이 아직 확정되지 않았습니다. 런 페이지에서 확정하면 다음 사이클이 시작됩니다.',
    )
    expect(ko.at(-1)).toBe('버튼으로, 런 페이지에서, 또는 체결을 기록해서 확정하세요.')
  })

  test('only flagged days: the closing line names no button', () => {
    const out = renderIbWaiting({ ...v, assumedDays: [flagged('bad-log')] }, 'en').join('\n').split('\n')
    expect(out).toEqual([
      SKIP,
      '2026-12-04: that day\'s sent orders cannot be read. Nothing is assumed; book that day\'s fills on the run page.',
      'Settle this on the run page, or by booking the fills.',
    ])
    expect(renderIbWaiting({ ...v, assumedDays: [flagged('bad-log')] }, 'ko').join('\n').split('\n').at(-1)).toBe('런 페이지에서, 또는 체결을 기록해서 확정하세요.')
  })

  test('an assumed split is explained before the days; with neither it is the skip line alone', () => {
    const split = { effectiveOn: '2026-12-03', ratioNum: 2, ratioDen: 1, source: 'provider' as const, sharesBefore: 10, avgBefore: 1_000_000n, shares: 20, avg: 500_000n }
    const out = renderIbWaiting({ ...v, assumedSplits: [split] }, 'en').join('\n').split('\n')
    expect(out.slice(0, 4)).toEqual([
      SKIP,
      'The provider reports a 2-for-1 split on 2026-12-03. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.',
      'Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.',
      '2026-12-07: the fills are not booked. Assumed from the close $31.02:',
    ])
    expect(renderIbWaiting({ ...v, assumedDays: [] }, 'en')).toEqual([SKIP])
  })
})

describe('the "Filled as assumed" button', () => {
  test('ibAssumedThrough names the newest day without a flag', () => {
    const friday = { ...MONDAY, date: '2026-12-04' }
    const nothingFilled: IbAssumedDayLine = { ...MONDAY, rows: [] }
    expect(ibAssumedThrough([friday, MONDAY])).toBe('2026-12-07')
    expect(ibAssumedThrough([friday, flagged('misfit', '2026-12-07')])).toBe('2026-12-04')
    expect(ibAssumedThrough([nothingFilled])).toBe('2026-12-07')
    expect(ibAssumedThrough([flagged('no-close'), flagged('bad-log', '2026-12-07')])).toBeNull()
    expect(ibAssumedThrough([])).toBeNull()
  })

  test('the keyboard has the split rows first and the fills row last', () => {
    const splits = [{ effectiveOn: '2026-12-03', label: 'A' }, { effectiveOn: '2026-12-08', label: 'B' }]
    expect(buildIbOrdersKeyboard(200001, splits, { through: '2026-12-07', label: 'Filled as assumed' })).toEqual({
      inline_keyboard: [
        [{ text: 'A', callback_data: 'ib:s:200001:2026-12-03' }],
        [{ text: 'B', callback_data: 'ib:s:200001:2026-12-08' }],
        [{ text: 'Filled as assumed', callback_data: 'ib:f:200001:2026-12-07' }],
      ],
    })
  })

  test('with no split it is the fills row alone', () => {
    expect(buildIbOrdersKeyboard(7, [], { through: '2026-12-07', label: 'Filled as assumed' })).toEqual({
      inline_keyboard: [[{ text: 'Filled as assumed', callback_data: 'ib:f:7:2026-12-07' }]],
    })
  })

  test('the fills data is 26 bytes for the largest run id', () => {
    const [[button]] = buildIbOrdersKeyboard(2_147_483_647, [], { through: '2026-12-08', label: 'x' }).inline_keyboard
    expect(button!.callback_data).toBe('ib:f:2147483647:2026-12-08')
    expect(Buffer.byteLength(button!.callback_data, 'utf8')).toBe(26)
  })

  test('its label in both languages', () => {
    expect(t('ib-btn-filled-assumed', 'en')).toBe('Filled as assumed')
    expect(t('ib-btn-filled-assumed', 'ko')).toBe('가정대로 체결')
  })
})
