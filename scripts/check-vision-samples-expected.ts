/**
 * What the vision read must give for each sample screenshot under `resources/trade_images/mpop/`, read off the pictures by eye.
 * A key is the path under that folder. `fills: []` means every row is unexecuted (체결수량 0): the read must be empty.
 * In `orderPrice`, `orderedShares` and `orderTime`, `null` means the picture has no such column, so the read must omit it; `orderType` of
 * the multi-day view is the bare "매수" / "매도". The multi-day view carries the trade date (매매일, the upper date of a row), never the
 * settlement date (결제일); the single-day view carries the filter bar's 일자 on every fill.
 */
export interface ExpectedFill {
  side: 'buy' | 'sell'
  ticker: string
  shares: number
  price: string
  date: string
  orderType: string
  orderPrice: string | null
  orderedShares: number | null
  orderTime: string | null
}

/** The rows of the account bar (account number, holder name) in a full-height sample, as the read reports them: 0-1000 of the height. */
export interface ExpectedAccount {
  from: number
  to: number
}

export interface ExpectedImage {
  note: string
  fills: ExpectedFill[]
  /** The account rows the read must report so that a band (the rows plus 1% each side) covers `from`..`to`; absent in the cropped samples, which show none. */
  account?: ExpectedAccount
}

const day = (date: string, f: Omit<ExpectedFill, 'date'>): ExpectedFill => ({ ...f, date })

/** One row of the multi-day view (기간체결): no 주문단가, 주문수량 or 주문시간 column in the picture. */
const period = (tradeDate: string, side: 'buy' | 'sell', shares: number, price: string): ExpectedFill => ({
  side, ticker: 'SOXL', shares, price, date: tradeDate, orderType: side === 'buy' ? '매수' : '매도', orderPrice: null, orderedShares: null, orderTime: null,
})

const soxl = (side: 'buy' | 'sell', shares: number, price: string, orderType: string, orderPrice: string, orderedShares: number, orderTime: string): Omit<ExpectedFill, 'date'> => ({
  side, ticker: 'SOXL', shares, price, orderType, orderPrice, orderedShares, orderTime,
})

// 2026-11-23 stop sheets: a market STOP sell that executed 1 share at 43.2500 (the order price shows 0.0000), 05:59:00.
const STOP_FILL = day('2026-11-23', soxl('sell', 1, '43.2500', '매도/STOP(시장가)', '0.0000', 1, '05:59:00'))

export const EXPECTED: Record<string, ExpectedImage> = {
  'IMG_2109.jpg': {
    note: '기간체결 2026-10-16 ~ 2026-11-15; 매매일 over 결제일 (2026-11-10/13, 11/11/13, 11/12/16, 11/13/17)',
    fills: [
      period('2026-11-10', 'buy', 88, '56.0600'),
      period('2026-11-11', 'sell', 44, '64.0700'),
      period('2026-11-12', 'sell', 44, '65.5300'),
      period('2026-11-13', 'buy', 78, '58.3200'),
    ],
  },
  'IMG_2103.PNG': {
    note: '당일체결 일자 2026-11-12; three rows; the account bar at 14-16.5% of the height',
    account: { from: 140, to: 165 },
    fills: [
      day('2026-11-12', { side: 'buy', ticker: 'LABU', shares: 11, price: '218.5500', orderType: '매수/LOC', orderPrice: '221.0000', orderedShares: 11, orderTime: '04:55:05' }),
      day('2026-11-12', { side: 'sell', ticker: 'SOXL', shares: 270, price: '65.5300', orderType: '정정(매도)', orderPrice: '65.0000', orderedShares: 270, orderTime: '04:53:49' }),
      day('2026-11-12', { side: 'buy', ticker: 'TMF', shares: 89, price: '27.7900', orderType: '매수/LOC', orderPrice: '28.0100', orderedShares: 89, orderTime: '02:17:18' }),
    ],
  },
  'IMG_2110.jpg': {
    note: '당일체결 일자 2026-11-13',
    fills: [day('2026-11-13', soxl('buy', 78, '58.3200', '매수/LOC', '63.5700', 78, '22:00:25'))],
  },
  'IMG_2111.jpg': {
    note: '당일체결 일자 2026-11-12',
    fills: [day('2026-11-12', soxl('sell', 44, '65.5300', '정정(매도)', '65.0000', 44, '04:53:08'))],
  },
  'IMG_2112.jpg': {
    note: '당일체결 일자 2026-11-11',
    fills: [day('2026-11-11', soxl('sell', 44, '64.0700', '매도/보통(지정가)', '64.0700', 44, '20:49:52'))],
  },
  'IMG_2113.jpg': {
    note: '당일체결 일자 2026-11-10',
    fills: [day('2026-11-10', soxl('buy', 88, '56.0600', '매수/LOC', '56.1900', 88, '21:44:34'))],
  },
  'IMG_2146.jpg': {
    note: '당일체결 일자 2026-11-23; two sells',
    fills: [
      day('2026-11-23', soxl('sell', 59, '36.1800', '매도/보통(지정가)', '36.1800', 59, '22:47:04')),
      day('2026-11-23', soxl('sell', 59, '43.2100', '매도/LOC', '31.1800', 59, '22:48:39')),
    ],
  },
  'stop/IMG_2140.jpg': {
    note: '당일체결 일자 2026-11-23; two STOP orders, neither executed (체결수량 0)',
    fills: [],
  },
  'stop/IMG_2141.jpg': {
    note: '당일체결 일자 2026-11-23; four STOP orders, only the third executed (1 share at 43.2500)',
    fills: [STOP_FILL],
  },
  'stop/IMG_2142.jpg': {
    note: '당일체결 일자 2026-11-23; four STOP orders, only the third executed (1 share at 43.2500)',
    fills: [STOP_FILL],
  },
  'stop/IMG_2143.jpg': {
    note: '당일체결 일자 2026-11-23; one executed market STOP sell',
    fills: [STOP_FILL],
  },
  'stop/IMG_2144.jpg': {
    note: '당일체결 일자 2026-11-23; one executed market STOP sell',
    fills: [STOP_FILL],
  },
}
