import { expect, test } from 'bun:test'
import { fakeFill, fakeOwnerOrder } from '@st/brokers/fake'
import { CHAT, run, soxl, tqqq, TQQQ_FILLS, sweepSetup } from './broker-sweep-fixture'

test('fillsWaiting says one fill or several and records the run id', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  await s.notices.fillsWaiting({ runId: 1, ticker: 'SOXL', n: 1, platform: 'meritz' })
  await s.notices.fillsWaiting({ runId: 1, ticker: 'SOXL', n: 3, platform: 'meritz' })
  expect(s.sent.map((m) => m.text)).toEqual(['Run #1 SOXL: 1 Meritz fill waits in Pending', 'Run #1 SOXL: 3 Meritz fills wait in Pending'])
  expect(s.notes.map((n) => n.runId)).toEqual([1, 1])
})

test('askRoute names the account, the order and the average price, with the buttons, and records run id null', async () => {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker(), tqqq)
  fakeFill(s.broker(), '1741400', TQQQ_FILLS, 512n)
  await s.sweeps.sweep('close')
  expect(s.sent).toHaveLength(1)
  expect(s.sent[0]!.text).toStartWith('Main US · Meritz · ****7801: sold 10 sh TQQQ @ $60.02, order 1741400. Several runs trade TQQQ')
  expect(s.notes).toEqual([{ runId: null, chatId: CHAT, text: s.sent[0]!.text }])
})

test('askRoute sends nothing for an order that is not asked, or that is gone', async () => {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  await s.notices.askRoute(99)
  fakeOwnerOrder(s.broker(), tqqq)
  await s.sweeps.refresh(1)
  expect(s.brokerOrderRepo.rows[0]!.route).toBe('wait')
  await s.notices.askRoute(1)
  expect(s.sent).toEqual([])
})

test('with no chat allowed a notice still gets one web row', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')], { allowed: [] })
  await s.notices.fillsWaiting({ runId: 1, ticker: 'SOXL', n: 1, platform: 'meritz' })
  expect(s.sent).toEqual([])
  expect(s.notes).toEqual([{ runId: 1, chatId: 'web', text: 'Run #1 SOXL: 1 Meritz fill waits in Pending' }])
})

test('lateFill sends nothing for an order that is gone, and with no chat allowed it still gets one web row', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')], { allowed: [] })
  await s.notices.lateFill({ orderId: 99, extra: 2, platform: 'meritz' })
  expect(s.notes).toEqual([])
  fakeOwnerOrder(s.broker(), soxl)
  await s.sweeps.sweep('close')
  await s.notices.lateFill({ orderId: 1, extra: 2, platform: 'meritz' })
  expect(s.sent).toEqual([])
  expect(s.notes).toEqual([{ runId: 1, chatId: 'web', text: expect.stringContaining('Order 1741315 SOXL: Meritz now shows 2 more shares filled') }])
})
