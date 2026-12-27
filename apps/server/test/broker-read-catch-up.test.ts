import { expect, test } from 'bun:test'
import { fakeFill, fakeOwnerOrder } from '@st/brokers/fake'
import type { PlatformSession } from '@st/brokers'
import { deferred, tick } from './deferred'
import { T } from './broker-domain-fakes'
import { run, soxl, SOXL_FILL, SWEEP, sweepSetup } from './broker-sweep-fixture'
import { NO_READS } from '../src/domain/broker/read-outage'

const historyReads = (s: Awaited<ReturnType<typeof sweepSetup>>) => s.broker().calls.filter((c) => c.startsWith('ordersBetween:'))
const soxlRun = (over = {}) => run(1, 'SOXL', 'value-rebalancing', over)

test('a good read stores the instant it began and no failure', async () => {
  const s = await sweepSetup([soxlRun()])
  const gate = deferred()
  const real = s.sessions.get(1)!
  s.sessions.set(1, { ...real, todayOrders: async () => { await gate.promise; return real.todayOrders() } })
  const sweep = s.sweeps.sweep('close')
  await tick(10)
  s.at(SWEEP + 90_000)
  gate.release()
  await sweep
  expect(s.readRepo.rows.get(1)).toEqual({ ...NO_READS, lastReadAt: SWEEP, lastTriedAt: SWEEP })
})

test('a sweep three trading days after the last good read asks from that day', async () => {
  const s = await sweepSetup([soxlRun()])
  s.at(T('2026-12-15T21:20:00Z'))
  await s.sweeps.sweep('close')
  s.at(SWEEP)
  await s.restart().sweep('close')
  // The first read of an account goes back to its run, seven days at most.
  expect(historyReads(s)).toEqual(['ordersBetween:2026-12-08:2026-12-16', 'ordersBetween:2026-12-15:2026-12-19'])
})

const lastRead = (s: Awaited<ReturnType<typeof sweepSetup>>, at: number) => s.readRepo.rows.set(1, { ...NO_READS, lastReadAt: at, lastTriedAt: at })
const sweepAt = async (s: Awaited<ReturnType<typeof sweepSetup>>, at: string, reason: 'close' | 'evening' = 'close') => { s.at(T(at)); await s.sweeps.sweep(reason) }
const gaps = (s: Awaited<ReturnType<typeof sweepSetup>>) => s.sent.filter((m) => m.text.includes('may be missing'))

test('a good read before the oldest run that is not closed counts for nothing', async () => {
  const s = await sweepSetup([
    soxlRun({ status: 'closed' }),
    run(2, 'SOXL', 'value-rebalancing', { createdAt: T('2026-12-14T15:00:00Z') }),
  ])
  lastRead(s, T('2026-12-11T21:20:00Z'))
  await s.sweeps.sweep('close')
  expect(historyReads(s)).toEqual(['ordersBetween:2026-12-14:2026-12-19'])
  expect(gaps(s)).toEqual([])
})

test('with no good read since the run was created, the first one reads from that day', async () => {
  const s = await sweepSetup([soxlRun({ createdAt: T('2026-12-14T15:00:00Z') })])
  s.broker().seed.fail = 'unreachable'
  for (const day of ['14', '15', '16', '17']) await sweepAt(s, `2026-12-${day}T21:20:00Z`)
  s.broker().seed.fail = null
  const before = historyReads(s).length
  await sweepAt(s, '2026-12-18T21:20:00Z')
  expect(historyReads(s).slice(before)).toEqual(['ordersBetween:2026-12-14:2026-12-19'])
  expect(gaps(s)).toEqual([])
})

test('an account that was never read reads back to its run, seven days at most, and names no days', async () => {
  for (const [createdAt, from] of [['2026-12-16T15:00:00Z', '2026-12-16'], ['2026-06-01T15:00:00Z', '2026-12-11']] as const) {
    const s = await sweepSetup([soxlRun({ createdAt: T(createdAt) })])
    await s.sweeps.sweep('close')
    expect(historyReads(s)).toEqual([`ordersBetween:${from}:2026-12-19`])
    expect(s.sent).toEqual([])
  }
})

test('the only run closed and another created later starts afresh and loses none of its own days', async () => {
  const s = await sweepSetup([
    soxlRun({ status: 'closed', createdAt: T('2026-06-01T15:00:00Z') }),
    run(2, 'SOXL', 'value-rebalancing', { createdAt: T('2026-12-07T15:00:00Z') }),
  ])
  s.readRepo.rows.set(1, { ...NO_READS, lastReadAt: T('2026-09-01T21:20:00Z'), lastTriedAt: T('2026-09-01T21:20:00Z') })
  s.broker().seed.fail = 'unreachable'
  await sweepAt(s, '2026-12-08T21:20:00Z')
  s.broker().seed.fail = null
  await sweepAt(s, '2026-12-18T21:20:00Z')
  expect(gaps(s).map((m) => m.text)).toEqual([expect.stringContaining('orders from 2026-12-07 to 2026-12-10 may be missing')])
})

test('a read queued before an edit of the account opens its session with the new row', async () => {
  const s = await sweepSetup([soxlRun()])
  const gate = deferred()
  const real = s.sessions.get(1)!
  const gated: PlatformSession = { ...real, todayOrders: async () => { await gate.promise; return real.todayOrders() } }
  const seen: string[] = []
  s.brokerSessions.session = async (account) => { seen.push(account.secretsEnc); return gated }
  const sweep = s.sweeps.sweep('close')
  await tick(10)
  const refresh = s.sweeps.refresh(1)
  await tick(10)
  await s.accountRepo.update(1, { secretsEnc: 'sealed again' })
  gate.release()
  await Promise.all([sweep, refresh])
  expect(seen).toEqual(['sealed', 'sealed again'])
})

test('a read state that cannot be read or stored stops no read, and the log names only the kind', async () => {
  const s = await sweepSetup([soxlRun()])
  s.readRepo.broken = true
  fakeOwnerOrder(s.broker(), soxl)
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  expect(await s.sweeps.sweep('close')).toBe('1 accounts, 1 orders final, 1 fills waiting, 0 asks')
  expect(s.pending.vr).toHaveLength(1)
  expect(s.sent.map((m) => m.text)).toEqual(['Run #1 SOXL: 1 Meritz fill waits in Pending'])
  expect(s.logs).toContain('account 1: read state not loaded: Error')
  expect(s.logs.join('\n')).not.toContain('secret-detail')
})

test('a read state that cannot be stored stops no read', async () => {
  const s = await sweepSetup([soxlRun()])
  s.readRepo.put = async () => { throw new Error('secret-detail 1234567801') }
  fakeOwnerOrder(s.broker(), soxl)
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  expect(await s.sweeps.sweep('close')).toBe('1 accounts, 1 orders final, 1 fills waiting, 0 asks')
  expect(s.sent.map((m) => m.text)).toEqual(['Run #1 SOXL: 1 Meritz fill waits in Pending'])
  expect(s.logs).toContain('account 1: read state not stored: Error')
  expect(s.logs.join('\n')).not.toContain('secret-detail')
})

test('an old run whose first counted read failed is told of days from around that failure, also when the message has to be sent again', async () => {
  const s = await sweepSetup([soxlRun({ createdAt: T('2026-06-01T15:00:00Z') })])
  s.broker().seed.fail = 'unreachable'
  await sweepAt(s, '2026-12-08T21:20:00Z')
  s.broker().seed.fail = null
  s.telegram.down = true
  await sweepAt(s, '2026-12-18T21:20:00Z')
  s.telegram.down = false
  await sweepAt(s, '2026-12-19T01:10:00Z', 'evening')
  expect(gaps(s).map((m) => m.text)).toEqual([expect.stringContaining('orders from 2026-12-07 to 2026-12-10 may be missing')])
  await sweepAt(s, '2026-12-21T21:20:00Z')
  expect(gaps(s)).toHaveLength(1)
})
