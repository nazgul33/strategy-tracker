import { describe, expect, test } from 'bun:test'
import { buildBrokerRouteKeyboard, platformName, renderFillsWaiting, renderLateFill, renderReadNotice, renderRouteAnswer, renderRouteQuestion } from '../src/broker'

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

  const account = 'Main US · Meritz · ****7801'
  const one = [{ id: 7, ticker: 'SOXL' }]
  const two = [{ id: 7, ticker: 'SOXL' }, { id: 9, ticker: 'TQQQ' }]
  const failing = { kind: 'failing' as const, account, platform: 'meritz', runs: one, since: '2026-12-23 20:10', still: false }

  test('renderReadNotice words a login and unreadable credentials', () => {
    expect(renderReadNotice({ ...failing, failure: 'login' }, 'en')).toBe(`${account} cannot be read: login refused. Fills of run #7 SOXL are not arriving. Check the app key and secret under Settings > Accounts.`)
    expect(renderReadNotice({ ...failing, failure: 'login' }, 'ko')).toBe(`${account}: 읽을 수 없습니다. 로그인이 거부되었습니다. 런 #7 SOXL의 체결이 들어오지 않습니다. 설정 > 계좌에서 앱 키와 앱 시크릿을 확인하세요.`)
    expect(renderReadNotice({ ...failing, failure: 'secrets', runs: two }, 'en')).toBe(`${account} cannot be read: its stored credentials do not open with this BROKER_SECRET_KEY. Fills of runs #7 SOXL, #9 TQQQ are not arriving. Put the old key back, or enter the account number, app key and app secret again under Settings > Accounts.`)
    expect(renderReadNotice({ ...failing, failure: 'secrets', runs: two }, 'ko')).toBe(`${account}: 읽을 수 없습니다. 저장된 인증 정보를 이 BROKER_SECRET_KEY로 열 수 없습니다. 런 #7 SOXL, #9 TQQQ의 체결이 들어오지 않습니다. 이전 키를 다시 설정하거나, 설정 > 계좌에서 계좌번호, 앱 키, 앱 시크릿을 다시 입력하세요.`)
  })

  test('renderReadNotice words a failing read, with and without a last read, and the reminder', () => {
    expect(renderReadNotice({ ...failing, failure: 'unreachable' }, 'en')).toBe(`${account} has not been read since 2026-12-23 20:10 New York: Meritz does not answer. Fills of run #7 SOXL are not arriving. The app keeps trying.`)
    expect(renderReadNotice({ ...failing, failure: 'unreachable' }, 'ko')).toBe(`${account}: 뉴욕 시간 2026-12-23 20:10 이후로 읽지 못하고 있습니다. 메리츠증권에서 응답이 없습니다. 런 #7 SOXL의 체결이 들어오지 않습니다. 앱이 계속 시도합니다.`)
    expect(renderReadNotice({ ...failing, failure: 'refused', since: null }, 'en')).toBe(`${account} cannot be read: Meritz refuses the read (Test connection under Settings > Accounts may show why). Fills of run #7 SOXL are not arriving. The app keeps trying.`)
    expect(renderReadNotice({ ...failing, failure: 'refused', since: null }, 'ko')).toBe(`${account}: 읽을 수 없습니다. 메리츠증권에서 조회를 거부합니다(설정 > 계좌의 연결 테스트에 이유가 나올 수 있습니다). 런 #7 SOXL의 체결이 들어오지 않습니다. 앱이 계속 시도합니다.`)
    expect(renderReadNotice({ ...failing, failure: 'parse', since: null }, 'en')).toContain(': Meritz answers in an unexpected form. ')
    expect(renderReadNotice({ ...failing, failure: 'parse', since: null }, 'ko')).toContain('메리츠증권에서 예상하지 못한 형식으로 응답합니다. ')
    expect(renderReadNotice({ ...failing, failure: 'error', since: null }, 'en')).toContain(': the app failed on it (see the server log). ')
    expect(renderReadNotice({ ...failing, failure: 'error', since: null }, 'ko')).toContain('앱에서 오류가 났습니다(서버 로그를 확인하세요). ')
    const still = { ...failing, failure: 'login' as const, still: true }
    expect(renderReadNotice(still, 'en')).toBe(`Still failing: ${renderReadNotice({ ...still, still: false }, 'en')}`)
    expect(renderReadNotice(still, 'ko')).toBe(`계속 실패하고 있습니다. ${renderReadNotice({ ...still, still: false }, 'ko')}`)
  })

  test('renderReadNotice words the recovery, the days to enter by hand and the missing key', () => {
    const again = { kind: 'again' as const, account, from: '2026-12-17' }
    expect(renderReadNotice(again, 'en')).toBe(`${account} can be read again. Orders since 2026-12-17 were read; check Pending.`)
    expect(renderReadNotice(again, 'ko')).toBe(`${account}: 다시 읽을 수 있습니다. 2026-12-17 이후의 주문을 읽었습니다. 확인 대기 탭을 확인하세요.`)
    const gap = { kind: 'gap' as const, account, platform: 'meritz', runs: one, from: '2026-12-06', to: '2026-12-10' }
    expect(renderReadNotice(gap, 'en')).toBe(`${account}: orders from 2026-12-06 to 2026-12-10 may be missing, they are too old to be read now. Compare the fills of run #7 SOXL on those days with Meritz and enter by hand what is missing.`)
    expect(renderReadNotice(gap, 'ko')).toBe(`${account}: 2026-12-06부터 2026-12-10까지의 주문은 너무 오래되어 지금은 읽을 수 없으므로 빠졌을 수 있습니다. 그 기간의 런 #7 SOXL 체결을 메리츠증권의 체결 내역과 대조해, 빠진 것은 직접 입력하세요.`)
    const off = { kind: 'key-missing' as const, runs: two }
    expect(renderReadNotice(off, 'en')).toBe('Broker accounts are off: BROKER_SECRET_KEY is not set on the server. Fills of runs #7 SOXL, #9 TQQQ are not arriving.')
    expect(renderReadNotice(off, 'ko')).toBe('증권사 계좌가 꺼져 있습니다. 서버에 BROKER_SECRET_KEY가 설정되어 있지 않습니다. 런 #7 SOXL, #9 TQQQ의 체결이 들어오지 않습니다.')
  })
})
