import { expect, test } from 'bun:test'
import { fakePlatform } from '@st/brokers/fake'
import { makeRegistry } from '@st/brokers'
import type { PlatformSession } from '@st/brokers'
import { sealAccount } from '../src/wire/broker/accounts-seal'
import { makeBrokerSessions } from '../src/wire/broker/sessions'
import { BOX } from './broker-accounts-harness'
import { EVENING, soxlRun, texts, readAt } from './broker-read-helpers'
import { SWEEP, sweepSetup } from './broker-sweep-fixture'
import { deferred, tick } from './deferred'

test('credentials fixed while a read is queued: the queued read uses them and no refused login follows', async () => {
  const s = await sweepSetup([soxlRun()])
  const gate = deferred()
  const real = s.sessions.get(1)!
  const stale: PlatformSession = { ...real, todayOrders: async () => { await gate.promise; s.broker().seed.fail = 'login'; try { return await real.todayOrders() } finally { s.broker().seed.fail = null } } }
  const seen: string[] = []
  s.brokerSessions.session = async (account) => { seen.push(account.secretsEnc); return account.secretsEnc === 'sealed' ? stale : real }
  const sweep = s.sweeps.sweep('close')
  await tick(10)
  const refresh = s.sweeps.refresh(1)
  await tick(10)
  await s.accountRepo.update(1, { secretsEnc: 'sealed again' })
  gate.release()
  await Promise.all([sweep, refresh])
  expect(seen).toEqual(['sealed', 'sealed again'])
  expect(s.logs).toContain('account 1: sweep failed: login')
  expect(texts(s)).toEqual([])
  expect(s.readRepo.rows.get(1)).toMatchObject({ failures: 0, failure: null })
})


test('a read that ran while a field that is not secret was edited tells nobody', async () => {
  const s = await sweepSetup([soxlRun()])
  const gate = deferred()
  const real = s.sessions.get(1)!
  s.sessions.set(1, { ...real, todayOrders: async () => { await gate.promise; s.broker().seed.fail = 'login'; return real.todayOrders() } })
  const sweep = s.sweeps.sweep('close')
  await tick(10)
  await s.accountRepo.update(1, { settings: { fields: { macAddress: 'AA' }, secretKeys: [] } })
  gate.release()
  await sweep
  expect(texts(s)).toEqual([])
  expect(s.readRepo.rows.size).toBe(0)
})


test('an edit while the read state is loaded leaves no session of the old credentials', async () => {
  const s = await sweepSetup([soxlRun()])
  const sealed = (accountNumber: string) => sealAccount(BOX, { accountNumber, credentials: { appKey: 'K', appSecret: 'S' } })
  await s.accountRepo.update(1, { secretsEnc: await sealed('11111111') })
  const opened: string[] = []
  const inner = fakePlatform(s.broker())
  // The old account number is refused, as old credentials would be.
  const platform = {
    info: inner.info,
    open: (account: Parameters<NonNullable<typeof inner.open>>[0], deps: Parameters<NonNullable<typeof inner.open>>[1]) => {
      opened.push(account.accountNumber)
      const session = inner.open!(account, deps)
      if (account.accountNumber !== '11111111') return session
      return { ...session, todayOrders: async () => { s.broker().seed.fail = 'login'; try { return await session.todayOrders() } finally { s.broker().seed.fail = null } } }
    },
  }
  const sessions = makeBrokerSessions({
    repo: s.accountRepo, registry: makeRegistry([platform]), box: BOX, fetch: (async () => { throw new Error('no network') }) as unknown as typeof fetch,
    now: () => SWEEP, sleep: async () => {}, log: () => {},
  })
  s.brokerSessions.session = sessions.session
  const gate = deferred()
  const get = s.readRepo.get
  let held = true
  s.readRepo.get = async (id) => { if (held) await gate.promise; return get(id) }
  const sweep = s.sweeps.sweep('close')
  await tick(10)
  held = false
  await s.accountRepo.update(1, { secretsEnc: await sealed('22222222') })
  await sessions.drop(1)
  gate.release()
  await sweep
  await readAt(s, EVENING, 'evening')
  expect(opened).toEqual(['22222222'])
  expect(texts(s)).toEqual([])
  expect(s.readRepo.rows.get(1)).toMatchObject({ lastReadAt: EVENING, failures: 0 })
})


test('a read of an account that was removed while it ran tells nobody', async () => {
  const s = await sweepSetup([soxlRun()])
  const gate = deferred()
  const real = s.sessions.get(1)!
  s.sessions.set(1, { ...real, todayOrders: async () => { await gate.promise; s.broker().seed.fail = 'login'; return real.todayOrders() } })
  const sweep = s.sweeps.sweep('close')
  await tick(10)
  await s.accountRepo.remove(1)
  gate.release()
  await sweep
  expect(texts(s)).toEqual([])
})
