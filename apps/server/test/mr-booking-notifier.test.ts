import { describe, test, expect, spyOn } from 'bun:test'
import { parseUsd } from '@st/core/money'
import type { Lang } from '@st/telegram/i18n'
import type { SellAttribution } from '../src/domain/mr/sell-match'
import { makeBookingNotifier } from '../src/wire/mr-booking-notifier'
import { attribution, harness, order, orderedShares, text } from './mr-booking-notifier-fixture'

describe('booking notifier: siblingCancelled', () => {
  const TAIL = 'at your broker — the other leg already filled, so this order is no longer needed.'

  test.each<[string, string, number, string, string]>([
    ['siblingCancelled names the run, ticker and leg in the attribution notice\'s words', 'sell_loc', 1, '103.00', 'bucket 2 target ($103.00)'],
    ['siblingCancelled renders a stop leg', 'stop_sell', 0, '97.00', 'bucket 1 stop ($97.00)'],
    ['siblingCancelled names a market leg without a price', 'market_sell', 2, '0', 'bucket 3 market sell'],
  ])('%s', async (_name, kind, bucketIdx, price, leg) => {
    const { notifier, sent } = harness(['42'])
    await notifier.siblingCancelled(7, order({ kind, bucketIdx, limitPrice: parseUsd(price) }))
    expect(sent).toEqual([{ chatId: '42', text: `⚠️ Run #7 AAPL: cancel ${leg} ${TAIL}` }])
  })

  test('a run the repo no longer has renders its ticker as ?', async () => {
    const { notifier, rows, sent } = harness(['42'])
    await notifier.siblingCancelled(8, order({ kind: 'sell_loc', bucketIdx: 1, limitPrice: parseUsd('103.00') }, 8))
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toStartWith('⚠️ Run #8 ?: cancel bucket 2 target ($103.00)')
    expect(rows).toEqual([{ runId: 8, chatId: '42', text: sent[0]!.text }])
  })

  test('a failing sibling send logs the order id as its own field', async () => {
    const { notifier } = harness(['42'], '42')
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await notifier.siblingCancelled(7, order({ kind: 'sell_loc', bucketIdx: 1, limitPrice: parseUsd('103.00') }))
      expect(errors).toHaveBeenCalledTimes(1)
      expect(errors.mock.calls[0]).toEqual(['booking notice failed:', 'sibling-cancelled', { runId: 7, orderId: 12, chatId: '42' }, 'Error: telegram-down'])
    } finally { errors.mockRestore() }
  })
})

describe('booking notifier: buyRemoved', () => {
  const TAIL = 'at your broker — the buy it was placed for was deleted, so this order is no longer needed.'

  test.each<[string, Lang, string, number, string, string]>([
    ['buyRemoved names the run, ticker and leg with its price', 'en', 'sell_loc', 1, '103.00', `⚠️ Run #7 AAPL: cancel bucket 2 target ($103.00) ${TAIL}`],
    ['buyRemoved names a market leg without a price', 'en', 'market_sell', 2, '0', `⚠️ Run #7 AAPL: cancel bucket 3 market sell ${TAIL}`],
    ['buyRemoved renders in ko', 'ko', 'sell_loc', 1, '103.00', '⚠️ 런 #7 AAPL: 증권사에서 버킷 2 목표가 매도 ($103.00) 주문을 취소하세요 — 이 주문의 근거였던 매수 체결이 삭제되어 더 이상 필요하지 않습니다.'],
  ])('%s', async (_name, lang, kind, bucketIdx, price, expected) => {
    const { notifier, sent } = harness(['42'], undefined, lang)
    await notifier.buyRemoved(7, order({ kind, bucketIdx, limitPrice: parseUsd(price) }))
    expect(sent).toEqual([{ chatId: '42', text: expected }])
  })
})

describe('booking notifier: sellAttributed', () => {
  test('sellAttributed renders every alternative, joined with "; ", and records a row per chat', async () => {
    const { notifier, rows, sent } = harness(['42', '43'])
    await notifier.sellAttributed(7, attribution)
    expect(rows).toEqual([{ runId: 7, chatId: '42', text }, { runId: 7, chatId: '43', text }])
    expect(sent).toEqual([{ chatId: '42', text }, { chatId: '43', text }])
  })

  const orderPricePick: SellAttribution = {
    shares: 10,
    price: parseUsd('63.00'),
    rule: 'order-price',
    order: { price: parseUsd('61.80'), shares: null },
    chosen: { orderId: 41, bucketIdx: 1, kind: 'sell_loc', limitPrice: parseUsd('62.00'), distance: parseUsd('1.00'), shares: 10 },
    alternatives: [{ orderId: 42, bucketIdx: 0, kind: 'sell_loc', limitPrice: parseUsd('60.00'), distance: parseUsd('3.00'), shares: 10 }],
  }
  const exactShares: SellAttribution = {
    shares: 10,
    price: parseUsd('50.00'),
    rule: 'shares',
    chosen: { orderId: 31, bucketIdx: 2, kind: 'market_sell', shares: 10 },
    alternatives: [{ orderId: 32, bucketIdx: 5, kind: 'market_sell', shares: 10 }],
  }

  test.each<[string, Lang, SellAttribution, string]>([
    ['an order-price pick names the screenshot\'s order price and each leg\'s distance from it, not from the fill price', 'en', orderPricePick,
      'ℹ️ Run #7 AAPL: sell 10 sh @ $63.00 was booked to bucket 2 target ($62.00, $0.20 from the order price). Also possible: bucket 1 target ($60.00, $1.80 from the order price). More than one order of this type could have filled; the one whose limit is nearest the order price on the screenshot ($61.80) was chosen.'],
    ['an ordered-shares pick names the ordered quantity and shows each leg\'s limit and share count', 'en', orderedShares,
      'ℹ️ Run #7 AAPL: sell 4 sh @ $96.50 was booked to bucket 1 stop ($97.00, 10 sh). Also possible: bucket 2 stop ($96.60, 4 sh); bucket 3 market sell (7 sh). More than one order of this type could have filled; the one placed for the ordered quantity on the screenshot (10 sh) was chosen.'],
    ['an ordered-shares pick renders each leg\'s share count in ko', 'ko', orderedShares,
      'ℹ️ 런 #7 AAPL: 매도 4주 @ $96.50 체결을 버킷 1 손절 매도 ($97.00, 10주)에 기록했습니다. 다른 후보: 버킷 2 손절 매도 ($96.60, 4주); 버킷 3 시장가 매도 (7주). 체결된 주문으로 볼 수 있는 이 유형의 주문이 둘 이상입니다. 스크린샷의 주문수량(10주)으로 낸 주문을 선택했습니다.'],
    ['the order values render in ko', 'ko', orderPricePick,
      'ℹ️ 런 #7 AAPL: 매도 10주 @ $63.00 체결을 버킷 2 목표가 매도 ($62.00, 주문단가와 $0.20 차이)에 기록했습니다. 다른 후보: 버킷 1 목표가 매도 ($60.00, 주문단가와 $1.80 차이). 체결된 주문으로 볼 수 있는 이 유형의 주문이 둘 이상입니다. 스크린샷의 주문단가($61.80)에 지정가가 가장 가까운 주문을 선택했습니다.'],
    ['the closing sentence follows the rule that decided', 'en', exactShares,
      'ℹ️ Run #7 AAPL: sell 10 sh @ $50.00 was booked to bucket 3 market sell. Also possible: bucket 6 market sell. More than one order of this type could have filled; the bucket holding exactly 10 sh was chosen.'],
  ])('%s', async (_name, lang, pick, expected) => {
    const { notifier, sent } = harness(['42'], undefined, lang)
    await notifier.sellAttributed(7, pick)
    expect(sent).toEqual([{ chatId: '42', text: expected }])
  })

  test('with no allowed chats one row is recorded for the web and nothing is sent', async () => {
    const { notifier, rows, sent } = harness([])
    await notifier.sellAttributed(7, attribution)
    expect(rows).toEqual([{ runId: 7, chatId: 'web', text }])
    expect(sent).toEqual([])
  })

  test('a failing web-only insert is logged, not thrown', async () => {
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const notifier = makeBookingNotifier({
        repos: {
          notificationRepo: { insert: async () => { throw new Error('db-down') } },
          runRepo: { get: async () => ({ ticker: 'AAPL' }) },
        },
        allowedChatIds: [],
        send: async () => {},
        lang: 'en',
      })
      await notifier.sellAttributed(7, attribution)
      expect(errors).toHaveBeenCalledTimes(1)
      expect(errors.mock.calls[0]).toEqual(['booking notice failed:', 'sell-attributed', { runId: 7, orderId: null, chatId: 'web' }, 'Error: db-down'])
    } finally { errors.mockRestore() }
  })

  test('a failing run lookup falls back to ? and the notice is still recorded and sent', async () => {
    const rows: Array<{ runId: number; chatId: string; text: string }> = []
    const sent: Array<{ chatId: string; text: string }> = []
    const notifier = makeBookingNotifier({
      repos: {
        notificationRepo: { insert: async (n) => { rows.push(n) } },
        runRepo: { get: async () => { throw new Error('lookup-down') } },
      },
      allowedChatIds: ['42'],
      send: async (chatId, t) => { sent.push({ chatId, text: t }) },
      lang: 'en',
    })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await notifier.siblingCancelled(7, order({ kind: 'sell_loc', bucketIdx: 1, limitPrice: parseUsd('103.00') }))
      await notifier.sellAttributed(7, attribution)
      expect(errors.mock.calls).toEqual([
        ['booking notice run lookup failed:', 7, 'Error: lookup-down'],
        ['booking notice run lookup failed:', 7, 'Error: lookup-down'],
      ])
      expect(sent).toHaveLength(2)
      expect(sent[0]!.text).toStartWith('⚠️ Run #7 ?: cancel bucket 2 target ($103.00)')
      expect(sent[1]!.text).toStartWith('ℹ️ Run #7 ?: sell 10 sh @ $96.50')
      expect(rows).toEqual([{ runId: 7, chatId: '42', text: sent[0]!.text }, { runId: 7, chatId: '42', text: sent[1]!.text }])
    } finally { errors.mockRestore() }
  })

  test('a chat whose insert fails still gets the message', async () => {
    const sent: string[] = []
    const notifier = makeBookingNotifier({
      repos: {
        notificationRepo: { insert: async (n) => { if (n.chatId === '42') throw new Error('db-down') } },
        runRepo: { get: async () => ({ ticker: 'AAPL' }) },
      },
      allowedChatIds: ['42', '43'],
      send: async (chatId) => { sent.push(chatId) },
      lang: 'en',
    })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await notifier.sellAttributed(7, attribution)
      expect(sent).toEqual(['42', '43'])
      expect(errors.mock.calls).toEqual([['booking notice failed:', 'sell-attributed', { runId: 7, orderId: null, chatId: '42' }, 'Error: db-down']])
    } finally { errors.mockRestore() }
  })

  test('a chat whose send fails does not stop the next chat', async () => {
    const { notifier, rows, sent } = harness(['42', '43'], '42')
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await notifier.sellAttributed(7, attribution)
      expect(sent).toEqual([{ chatId: '43', text }])
      expect(rows).toEqual([{ runId: 7, chatId: '42', text }, { runId: 7, chatId: '43', text }])
      expect(errors).toHaveBeenCalledTimes(1)
      expect(errors.mock.calls[0]).toEqual(['booking notice failed:', 'sell-attributed', { runId: 7, orderId: null, chatId: '42' }, 'Error: telegram-down'])
    } finally { errors.mockRestore() }
  })
})
