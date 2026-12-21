import { describe, expect, test } from 'bun:test'
import { buildBrokerRouteKeyboard, platformName, renderFillsWaiting, renderLateFill, renderRouteAnswer, renderRouteQuestion } from '../src/broker'

describe('the broker renderers', () => {
  test('renderFillsWaiting words one fill and several', () => {
    const v = { runId: 7, ticker: 'SOXL', n: 1, platform: 'meritz' }
    expect(renderFillsWaiting(v, 'en')).toBe('Run #7 SOXL: 1 Meritz fill waits in Pending')
    expect(renderFillsWaiting({ ...v, n: 3 }, 'en')).toBe('Run #7 SOXL: 3 Meritz fills wait in Pending')
    expect(renderFillsWaiting({ ...v, n: 3 }, 'ko')).toBe('런 #7 SOXL: 메리츠증권 체결 3건이 확인 대기 탭에서 기다립니다')
  })

  test('renderLateFill names the order, the platform, the extra shares and the day', () => {
    const v = { orderNo: '1741400', ticker: 'TQQQ', platform: 'meritz', extra: 3, date: '2026-12-18' }
    expect(renderLateFill(v, 'en')).toBe(
      'Order 1741400 TQQQ: Meritz now shows 3 more shares filled after the app closed it on 2026-12-18. They were not booked; book them by hand.',
    )
    expect(renderLateFill(v, 'ko')).toBe('주문 1741400 TQQQ: 앱이 2026-12-18에 마감한 뒤 메리츠증권에 3주가 더 체결된 것으로 표시됩니다. 기록되지 않았으니 직접 기록해 주세요.')
  })

  test('platformName names Meritz and passes any other id through', () => {
    expect(platformName('meritz', 'en')).toBe('Meritz')
    expect(platformName('meritz', 'ko')).toBe('메리츠증권')
    expect(platformName('other', 'ko')).toBe('other')
  })

  test('the route keyboard has one row per run and Personal last', () => {
    const k = buildBrokerRouteKeyboard(41, [{ id: 7, name: 'TQQQ A' }, { id: 9, name: 'TQQQ B' }], 'en')
    expect(k.inline_keyboard).toEqual([
      [{ text: 'Run #7 TQQQ A', callback_data: 'bk:f:41:7' }],
      [{ text: 'Run #9 TQQQ B', callback_data: 'bk:f:41:9' }],
      [{ text: 'Personal', callback_data: 'bk:f:41:0' }],
    ])
    const big = buildBrokerRouteKeyboard(2147483647, [{ id: 2147483647, name: 'x' }], 'en')
    for (const row of big.inline_keyboard) for (const b of row) expect(new TextEncoder().encode(b.callback_data).length).toBeLessThanOrEqual(64)
  })

  test('renderRouteQuestion fills every placeholder', () => {
    const q = { account: 'Main US · Meritz · ****7801', orderNo: '1741400', side: 'sell' as const, shares: 10, ticker: 'TQQQ', price: '$60.00' }
    expect(renderRouteQuestion(q, 'en')).toBe('Main US · Meritz · ****7801: sold 10 sh TQQQ @ $60.00, order 1741400. Several runs trade TQQQ: which run are these fills for? Personal books them to no run.')
    expect(renderRouteQuestion({ ...q, side: 'buy' }, 'ko')).toContain('TQQQ 10주 매수 @ $60.00, 주문 1741400.')
  })

  test('renderRouteAnswer words each kind', () => {
    expect(renderRouteAnswer({ kind: 'run', orderNo: '1741400', runId: 7, name: 'TQQQ A', n: 2 }, 'en')).toBe('Order 1741400 goes to Run #7 TQQQ A. Fills waiting in Pending: 2.')
    expect(renderRouteAnswer({ kind: 'personal', orderNo: '1741400' }, 'en')).toBe('Order 1741400 is Personal: it is booked to no run.')
    expect(renderRouteAnswer({ kind: 'already-run', orderNo: '1741400', runId: 7, name: 'TQQQ A' }, 'en')).toBe('Order 1741400 was already given to Run #7 TQQQ A.')
    expect(renderRouteAnswer({ kind: 'already-personal', orderNo: '1741400' }, 'en')).toBe('Order 1741400 was already kept as Personal.')
    expect(renderRouteAnswer({ kind: 'stale', orderNo: '1741400', ticker: 'TQQQ' }, 'en')).toBe("That answer no longer fits order 1741400: the run is closed or no longer trades TQQQ. Answer on a run's Broker panel.")
    expect(renderRouteAnswer({ kind: 'failed', orderNo: '1741400' }, 'en')).toBe("Order 1741400 could not be routed. Try again from a run's Broker panel.")
  })
})
