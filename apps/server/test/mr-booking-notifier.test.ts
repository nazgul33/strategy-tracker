import { describe, test, expect, spyOn } from 'bun:test'
import { parseUsd } from '@st/core/money'
import { harness, order } from './mr-booking-notifier-fixture'

describe('booking notifier: siblingCancelled', () => {
  const TAIL = 'at your broker — the other leg already filled, so this order is no longer needed.'

  test('siblingCancelled names the run, ticker and leg in the attribution notice\'s words', async () => {
    const { notifier, sent } = harness(['42'])
    await notifier.siblingCancelled(7, order({ kind: 'sell_loc', bucketIdx: 1, limitPrice: parseUsd('103.00') }))
    expect(sent).toEqual([{ chatId: '42', text: `⚠️ Run #7 AAPL: cancel bucket 2 target ($103.00) ${TAIL}` }])
  })

  test('siblingCancelled renders a stop leg', async () => {
    const { notifier, sent } = harness(['42'])
    await notifier.siblingCancelled(7, order({ kind: 'stop_sell', bucketIdx: 0, limitPrice: parseUsd('97.00') }))
    expect(sent).toEqual([{ chatId: '42', text: `⚠️ Run #7 AAPL: cancel bucket 1 stop ($97.00) ${TAIL}` }])
  })

  test('siblingCancelled names a market leg without a price', async () => {
    const { notifier, sent } = harness(['42'])
    await notifier.siblingCancelled(7, order({ kind: 'market_sell', bucketIdx: 2, limitPrice: 0n }))
    expect(sent).toEqual([{ chatId: '42', text: `⚠️ Run #7 AAPL: cancel bucket 3 market sell ${TAIL}` }])
  })

  test('a stored kind with no leg word reads as its raw key, as before', async () => {
    const { notifier, sent } = harness(['42'])
    await notifier.siblingCancelled(7, order({ kind: 'buy_loc', bucketIdx: 1, limitPrice: parseUsd('10.00') }))
    expect(sent).toEqual([{ chatId: '42', text: `⚠️ Run #7 AAPL: cancel bucket 2 leg-buy_loc ($10.00) ${TAIL}` }])
  })

  test('siblingCancelled renders in ko', async () => {
    const { notifier, sent } = harness(['42'], undefined, 'ko')
    await notifier.siblingCancelled(7, order({ kind: 'sell_loc', bucketIdx: 1, limitPrice: parseUsd('103.00') }))
    expect(sent).toEqual([{ chatId: '42', text: '⚠️ 런 #7 AAPL: 증권사에서 버킷 2 목표가 매도 ($103.00) 주문을 취소하세요 — 반대편 주문이 이미 체결되어 이 주문은 더 이상 필요하지 않습니다.' }])
  })

  test('a run the repo no longer has renders its ticker as ?', async () => {
    const { notifier, rows, sent } = harness(['42'])
    await notifier.siblingCancelled(8, order({ kind: 'sell_loc', bucketIdx: 1, limitPrice: parseUsd('103.00') }, 8))
    expect(sent).toHaveLength(1)
    expect(sent[0]!.text).toStartWith('⚠️ Run #8 ?: cancel bucket 2 target ($103.00)')
    expect(rows).toEqual([{ runId: 8, chatId: '42', text: sent[0]!.text }])
  })

  test('with no allowed chats the sibling notice is recorded for the web', async () => {
    const { notifier, rows, sent } = harness([])
    await notifier.siblingCancelled(7, order({ kind: 'sell_loc', bucketIdx: 1, limitPrice: parseUsd('103.00') }))
    expect(rows).toEqual([{ runId: 7, chatId: 'web', text: `⚠️ Run #7 AAPL: cancel bucket 2 target ($103.00) ${TAIL}` }])
    expect(sent).toEqual([])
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

  test('buyRemoved names the run, ticker and leg with its price', async () => {
    const { notifier, sent } = harness(['42'])
    await notifier.buyRemoved(7, order({ kind: 'sell_loc', bucketIdx: 1, limitPrice: parseUsd('103.00') }))
    expect(sent).toEqual([{ chatId: '42', text: `⚠️ Run #7 AAPL: cancel bucket 2 target ($103.00) ${TAIL}` }])
  })

  test('buyRemoved names a market leg without a price', async () => {
    const { notifier, sent } = harness(['42'])
    await notifier.buyRemoved(7, order({ kind: 'market_sell', bucketIdx: 2, limitPrice: 0n }))
    expect(sent).toEqual([{ chatId: '42', text: `⚠️ Run #7 AAPL: cancel bucket 3 market sell ${TAIL}` }])
  })

  test('buyRemoved renders in ko', async () => {
    const { notifier, sent } = harness(['42'], undefined, 'ko')
    await notifier.buyRemoved(7, order({ kind: 'sell_loc', bucketIdx: 1, limitPrice: parseUsd('103.00') }))
    expect(sent).toEqual([{ chatId: '42', text: '⚠️ 런 #7 AAPL: 증권사에서 버킷 2 목표가 매도 ($103.00) 주문을 취소하세요 — 이 주문의 근거였던 매수 체결이 삭제되어 더 이상 필요하지 않습니다.' }])
  })
})
