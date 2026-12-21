import { expect, test } from 'bun:test'
import { fakeFill, fakeOwnerOrder } from '@st/brokers/fake'
import type { PlatformSession } from '@st/brokers'
import { deferred, tick } from './deferred'
import { T } from './broker-domain-fakes'
import { CHAT, run, soxl, SOXL_FILL, sweepSetup, tqqq, TQQQ_FILLS } from './broker-sweep-fixture'

test('a sweep takes a filled owner order into Pending and sends one line', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker(), soxl)
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  expect(await s.sweeps.sweep('close')).toBe('1 accounts, 1 orders final, 1 fills waiting, 0 asks')
  expect(s.sent.map((m) => [m.chatId, m.text])).toEqual([[CHAT, 'Run #1 SOXL: 1 Meritz fill waits in Pending']])
  expect(s.notes).toEqual([{ runId: 1, chatId: CHAT, text: 'Run #1 SOXL: 1 Meritz fill waits in Pending' }])
  expect(s.pending.vr).toHaveLength(1)
})

test('two concurrent sweeps share one run', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker(), soxl)
  const [a, b] = await Promise.all([s.sweeps.sweep('close'), s.sweeps.sweep('startup')])
  expect(a).toBe(b)
  expect(s.calls('todayOrders')).toBe(1)
  await s.sweeps.sweep('close')
  expect(s.calls('todayOrders')).toBe(2)
})

test('the start-up sweep reads seven days back and a close sweep one trading day back', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  await s.sweeps.sweep('startup')
  await s.sweeps.sweep('close')
  const reads = s.broker().calls.filter((c) => c.startsWith('ordersBetween:'))
  expect(reads).toEqual(['ordersBetween:2026-12-11:2026-12-19', 'ordersBetween:2026-12-17:2026-12-19'])
})

test('an account that fails does not stop the others and logs only its kind', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing', {}, 1), run(2, 'SOXL', 'value-rebalancing', {}, 2)], { accounts: 2 })
  s.broker(1).seed.fail = 'unreachable'
  fakeOwnerOrder(s.broker(2), soxl)
  fakeFill(s.broker(2), '1741315', SOXL_FILL, 300n)
  expect(await s.sweeps.sweep('close')).toBe('2 accounts, 1 orders final, 1 fills waiting, 0 asks')
  expect(s.logs).toContain('account 1: sweep failed: unreachable')
  for (const l of s.logs) {
    expect(l).not.toContain('tok-secret')
    expect(l).not.toContain('1234567801')
  }
  expect(s.sent.map((m) => m.text)).toEqual(['Run #2 SOXL: 1 Meritz fill waits in Pending'])
})

test('an ask is sent once with one button per candidate run and Personal', async () => {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker(), tqqq)
  fakeFill(s.broker(), '1741400', TQQQ_FILLS, 512n)
  expect(await s.sweeps.sweep('close')).toBe('1 accounts, 1 orders final, 0 fills waiting, 1 asks')
  expect(s.sent).toHaveLength(1)
  const markup = s.sent[0]!.extra!.reply_markup as { inline_keyboard: { callback_data: string }[][] }
  expect(markup.inline_keyboard.flat().map((b) => b.callback_data)).toEqual(['bk:f:1:1', 'bk:f:1:2', 'bk:f:1:0'])
  expect(s.notes).toHaveLength(1)
  expect(s.notes[0]!.runId).toBeNull()
  expect(await s.sweeps.sweep('close')).toBe('1 accounts, 0 orders final, 0 fills waiting, 0 asks')
  expect(s.sent).toHaveLength(1)
})

test('only accounts that a run which is not closed names are swept', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing', { status: 'closed' }, 1), run(2, 'SOXL', 'value-rebalancing', {}, 2)], { accounts: 2 })
  expect(await s.sweeps.sweep('close')).toBe('1 accounts, 0 orders final, 0 fills waiting, 0 asks')
  expect(s.opened).toEqual([2])
  expect(s.calls('todayOrders', 1)).toBe(0)
  expect(s.calls('todayOrders', 2)).toBe(1)
})

test('a refresh during a sweep of the same account waits for it', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  const gate = deferred()
  const real = s.sessions.get(1)!
  const reads: string[] = []
  const gated: PlatformSession = { ...real, todayOrders: async () => { reads.push('today'); await gate.promise; return real.todayOrders() } }
  s.sessions.set(1, gated)
  const sweep = s.sweeps.sweep('close')
  await tick(10)
  expect(reads).toEqual(['today'])
  const refresh = s.sweeps.refresh(1)
  await tick(20)
  expect(reads).toEqual(['today'])
  gate.release()
  await sweep
  await refresh
  expect(reads).toEqual(['today', 'today'])
  await s.sweeps.idle()
})

test('a refresh of an unknown account does nothing and a refresh sends the same lines', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  await s.sweeps.refresh(77)
  expect(s.opened).toEqual([])
  fakeOwnerOrder(s.broker(), soxl)
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  await s.sweeps.refresh(1)
  expect(s.sent.map((m) => m.text)).toEqual(['Run #1 SOXL: 1 Meritz fill waits in Pending'])
})

test('a fill shown after the app closed an order sends one warning and nothing is booked', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  fakeOwnerOrder(s.broker(), soxl)
  s.at(T('2026-12-19T01:10:00Z')) // 20:10 New York
  expect(await s.sweeps.sweep('evening')).toBe('1 accounts, 1 orders final, 0 fills waiting, 0 asks')
  expect(s.sent).toEqual([])
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  expect(await s.sweeps.sweep('evening')).toBe('1 accounts, 0 orders final, 0 fills waiting, 0 asks')
  const text = 'Order 1741315 SOXL: Meritz now shows 3 more shares filled after the app closed it on 2026-12-18. They were not booked; book them by hand.'
  expect(s.sent.map((m) => [m.chatId, m.text])).toEqual([[CHAT, text]])
  expect(s.notes).toEqual([{ runId: 1, chatId: CHAT, text }])
  expect(s.pending.vr).toEqual([])
  await s.sweeps.sweep('evening')
  expect(s.sent).toHaveLength(1)
})

test('idle waits for a refresh whose account read has not come back yet', async () => {
  const s = await sweepSetup([run(1, 'SOXL', 'value-rebalancing')])
  const gate = deferred()
  const real = s.accountRepo.get.bind(s.accountRepo)
  s.accountRepo.get = async (id) => { await gate.promise; return real(id) }
  const refresh = s.sweeps.refresh(1)
  let idle = false
  const waiting = s.sweeps.idle().then(() => { idle = true })
  await tick(20)
  expect(idle).toBe(false)
  gate.release()
  await waiting
  expect(idle).toBe(true)
  expect(s.calls('todayOrders')).toBe(1)
  await refresh
})

test('an asked order that gains shares is stored at the new count, sends no late warning, and books them once after the answer', async () => {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker(), tqqq)
  fakeFill(s.broker(), '1741400', [{ execNo: '1', shares: 3, price: 600_000n, filledAt: '2026-12-19 06:00:00' }])
  s.at(T('2026-12-19T01:10:00Z')) // 20:10 New York: the order expires 3 of 10 filled and is asked
  await s.sweeps.sweep('evening')
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'asked', status: 'expired', filledShares: 3, takenAt: null })
  expect(s.sent.map((m) => m.text)).toHaveLength(1)
  expect(s.calls('executions')).toBe(1)

  fakeFill(s.broker(), '1741400', [{ execNo: '2', shares: 2, price: 600_000n, filledAt: '2026-12-19 06:00:05' }])
  await s.sweeps.sweep('evening')
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'asked', status: 'partly', filledShares: 5, takenAt: null })
  expect(s.sent).toHaveLength(1)
  expect(s.calls('executions')).toBe(2)
  expect(s.brokerFillRepo.rows.map((f) => f.shares)).toEqual([3, 2])

  await s.sweeps.sweep('evening')
  expect(s.calls('executions')).toBe(2)
  expect(s.sent).toHaveLength(1)

  const outcome = await s.panel.answer(null, 1, { route: 'run', runId: 2 })
  expect(outcome).toEqual({ kind: 'now', route: 'run', runId: 2, written: 1 })
  expect(s.pending.mr.map((r) => r.shares)).toEqual([5])
  await s.sweeps.sweep('evening')
  expect(s.pending.mr).toHaveLength(1)
  expect(s.sent.map((m) => m.text).filter((t) => t.includes('more shares filled'))).toEqual([])
})
