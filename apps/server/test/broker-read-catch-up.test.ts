import { expect, test } from 'bun:test'
import { fakeFill, fakeOwnerOrder } from '@st/brokers/fake'
import type { PlatformSession } from '@st/brokers'
import { deferred, tick } from './deferred'
import { T } from './broker-domain-fakes'
import { run, soxl, SOXL_FILL, SWEEP, sweepSetup } from './broker-sweep-fixture'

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
  expect(s.readRepo.rows.get(1)).toEqual({ lastReadAt: SWEEP, failedAt: null, failures: 0, failure: null, toldAt: null, toldFailure: null })
})

test('a sweep three trading days after the last good read asks from that day', async () => {
  const s = await sweepSetup([soxlRun()])
  s.at(T('2026-12-15T21:20:00Z'))
  await s.sweeps.sweep('close')
  s.at(SWEEP)
  await s.restart().sweep('close')
  expect(historyReads(s)).toEqual(['ordersBetween:2026-12-14:2026-12-16', 'ordersBetween:2026-12-15:2026-12-19'])
})

test('a good read before the oldest run that is not closed counts for nothing', async () => {
  const s = await sweepSetup([
    soxlRun({ status: 'closed' }),
    run(2, 'SOXL', 'value-rebalancing', { createdAt: T('2026-12-17T15:00:00Z') }),
  ])
  s.readRepo.rows.set(1, { lastReadAt: T('2026-12-15T21:20:00Z'), failedAt: null, failures: 0, failure: null, toldAt: null, toldFailure: null })
  await s.sweeps.sweep('close')
  expect(historyReads(s)).toEqual(['ordersBetween:2026-12-17:2026-12-19'])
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
