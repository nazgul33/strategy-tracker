import { expect, test } from 'bun:test'
import { fakeFill, fakeOwnerOrder } from '@st/brokers/fake'
import { CHAT, run, tqqq, TQQQ_FILLS, sweepSetup } from './broker-sweep-fixture'

async function asked() {
  const s = await sweepSetup([run(1, 'TQQQ', 'mean-reversion'), run(2, 'TQQQ', 'mean-reversion')])
  fakeOwnerOrder(s.broker(), tqqq)
  fakeFill(s.broker(), '1741400', TQQQ_FILLS, 512n)
  await s.sweeps.sweep('close')
  s.sent.length = 0
  s.notes.length = 0
  return s
}

test('a bk:f press routes the order once and answers a second press with the stored route', async () => {
  const s = await asked()
  await s.actions.onBrokerAction(CHAT, 'bk:f:1:2')
  expect(s.sent.map((m) => m.text)).toEqual([
    'Run #2 TQQQ: 2 Meritz fills wait in Pending',
    'Order 1741400 goes to Run #2 TQQQ B. Fills waiting in Pending: 2.',
  ])
  expect(s.pending.mr.map((r) => r.runId)).toEqual([2, 2])
  s.sent.length = 0
  await s.actions.onBrokerAction(CHAT, 'bk:f:1:1')
  expect(s.sent.map((m) => m.text)).toEqual(['Order 1741400 was already given to Run #2 TQQQ B.'])
  expect(s.pending.mr).toHaveLength(2)
})

test('bk:f:<oid>:0 keeps it Personal', async () => {
  const s = await asked()
  await s.actions.onBrokerAction(CHAT, 'bk:f:1:0')
  expect(s.sent.map((m) => m.text)).toEqual(['Order 1741400 is Personal: it is booked to no run.'])
  expect(s.pending.mr).toEqual([])
  expect(s.brokerOrderRepo.rows[0]).toMatchObject({ route: 'personal', runId: null })
  s.sent.length = 0
  await s.actions.onBrokerAction(CHAT, 'bk:f:1:0')
  expect(s.sent.map((m) => m.text)).toEqual(['Order 1741400 was already kept as Personal.'])
})

test('a press from a chat that is not allowed does nothing', async () => {
  const s = await asked()
  await s.actions.onBrokerAction('999', 'bk:f:1:2')
  expect(s.sent).toEqual([])
  expect(s.brokerOrderRepo.rows[0]!.route).toBe('asked')
})

test('a malformed bk: press is logged and ignored', async () => {
  const s = await asked()
  for (const data of ['bk:x', 'bk:f:abc:1', 'bk:f:1', 'bk:f:1:2:3', 'bk:f:0:1', 'bk:f:1:-2']) await s.actions.onBrokerAction(CHAT, data)
  expect(s.sent).toEqual([])
  expect(s.logs.filter((l) => l.startsWith('bk press ignored'))).toHaveLength(6)
  expect(s.brokerOrderRepo.rows[0]!.route).toBe('asked')
})

test('a stale run is answered with broker-route-stale', async () => {
  const s = await asked()
  s.runBrokerRepo.close(1)
  await s.actions.onBrokerAction(CHAT, 'bk:f:1:1')
  expect(s.sent).toHaveLength(1)
  expect(s.sent[0]!.text).toStartWith('That answer no longer fits order 1741400')
  expect(s.brokerOrderRepo.rows[0]!.route).toBe('asked')
})

test('an order that was never asked, or is unknown, is answered as failed', async () => {
  const s = await asked()
  await s.actions.onBrokerAction(CHAT, 'bk:f:77:1')
  expect(s.sent.map((m) => m.text)).toEqual(['Order 77 could not be routed. Try again from a run\'s Broker panel.'])
})
