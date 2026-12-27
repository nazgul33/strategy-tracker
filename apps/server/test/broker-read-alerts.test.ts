import { expect, test } from 'bun:test'
import { fakeFill, fakeOwnerOrder } from '@st/brokers/fake'
import type { PlatformSession } from '@st/brokers'
import { SecretsUnreadable } from '../src/wire/broker/sessions'
import { deferred, tick } from './deferred'
import { T } from './broker-domain-fakes'
import { CHAT, run, soxl, SOXL_FILL, SWEEP, sweepSetup } from './broker-sweep-fixture'

const THURSDAY_CLOSE = T('2026-12-17T21:20:00Z')
const EVENING = T('2026-12-19T01:10:00Z') // Friday 20:10 New York
const MONDAY_CLOSE = T('2026-12-21T21:20:00Z')
const MONDAY_EVENING = T('2026-12-22T01:10:00Z')

const MAIN = 'Main US · Meritz · ****7801'
const KEEPS = 'Fills of run #1 SOXL are not arriving. The app keeps trying.'
const LOGIN = `${MAIN} cannot be read: login refused. Fills of run #1 SOXL are not arriving. Check the app key and secret under Settings > Accounts.`
const NEVER = `${MAIN} cannot be read: Meritz does not answer. ${KEEPS}`
const WAITS = 'Run #1 SOXL: 1 Meritz fill waits in Pending'

type Setup = Awaited<ReturnType<typeof sweepSetup>>
const soxlRun = (over = {}) => run(1, 'SOXL', 'value-rebalancing', over)
const texts = (s: Setup) => s.sent.map((m) => m.text)
const lastReadWas = (s: Setup, at: number) => s.readRepo.rows.set(1, { lastReadAt: at, failedAt: null, failures: 0, failure: null, toldAt: null, toldFailure: null })
const readAt = async (s: Setup, at: number, reason: 'close' | 'evening' | 'startup') => { s.at(at); await s.sweeps.sweep(reason) }
/** Sessions whose first read of the day throws `error`. */
const throwing = (s: Setup, error: Error) => {
  const real = s.sessions.get(1)!
  s.sessions.set(1, { ...real, todayOrders: async () => { throw error } })
}

test('a refused login is told at once, not again that day, and reminded at the next trading day’s 20:10', async () => {
  const s = await sweepSetup([soxlRun()])
  s.broker().seed.fail = 'login'
  await readAt(s, SWEEP, 'close')
  expect(s.sent.map((m) => [m.chatId, m.text])).toEqual([[CHAT, LOGIN]])
  expect(s.notes).toEqual([{ runId: null, chatId: CHAT, text: LOGIN }])
  await readAt(s, EVENING, 'evening')
  await readAt(s, MONDAY_CLOSE, 'close')
  expect(texts(s)).toEqual([LOGIN])
  await readAt(s, MONDAY_EVENING, 'evening')
  await readAt(s, MONDAY_EVENING + 60_000, 'evening')
  expect(texts(s)).toEqual([LOGIN, `Still failing: ${LOGIN}`])
})

test('an unreachable broker is told at the second failed read, and a good read says so before the fills', async () => {
  const s = await sweepSetup([soxlRun()])
  await readAt(s, THURSDAY_CLOSE, 'close')
  s.broker().seed.fail = 'unreachable'
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([])
  await readAt(s, EVENING, 'evening')
  const failing = `${MAIN} has not been read since 2026-12-17 16:20 New York: Meritz does not answer. ${KEEPS}`
  expect(texts(s)).toEqual([failing])
  s.broker().seed.fail = null
  fakeOwnerOrder(s.broker(), soxl)
  fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
  await readAt(s, MONDAY_CLOSE, 'close')
  expect(texts(s)).toEqual([failing, `${MAIN} can be read again. Orders since 2026-12-17 were read; check Pending.`, WAITS])
  expect(s.notes[1]!.runId).toBeNull()
})

test('a good read after one failure that was not told sends nothing', async () => {
  const s = await sweepSetup([soxlRun()])
  s.broker().seed.fail = 'unreachable'
  await readAt(s, SWEEP, 'close')
  s.broker().seed.fail = null
  await readAt(s, EVENING, 'evening')
  expect(texts(s)).toEqual([])
  expect(s.readRepo.rows.get(1)).toMatchObject({ lastReadAt: EVENING, failures: 0, failedAt: null })
})

test('a restart of the server neither repeats a message nor forgets a failure', async () => {
  const s = await sweepSetup([soxlRun()])
  s.broker().seed.fail = 'unreachable'
  s.at(SWEEP)
  await s.restart().sweep('close')
  s.at(EVENING)
  await s.restart().sweep('startup')
  expect(texts(s)).toEqual([NEVER])
  await s.restart().sweep('startup')
  expect(texts(s)).toEqual([NEVER])
  s.broker().seed.fail = null
  s.at(MONDAY_CLOSE)
  await s.restart().sweep('close')
  expect(texts(s)).toHaveLength(2)
  expect(texts(s)[1]).toStartWith(`${MAIN} can be read again.`)
})

test('a refused read, an unreadable answer and an error of the app are named, never by the error’s message', async () => {
  const cases: [Error | 'refused' | 'parse', string][] = [
    ['refused', 'Meritz refuses the read'],
    ['parse', 'Meritz answers in an unexpected form'],
    [new Error('secret-detail 1234567801'), 'the app failed on it (see the server log)'],
  ]
  for (const [failure, reason] of cases) {
    const s = await sweepSetup([soxlRun()])
    if (failure instanceof Error) throwing(s, failure)
    else s.broker().seed.fail = failure as 'unreachable'
    await readAt(s, SWEEP, 'close')
    await readAt(s, EVENING, 'evening')
    expect(texts(s)).toEqual([`${MAIN} cannot be read: ${reason}. ${KEEPS}`])
    expect([...texts(s), ...s.logs].join('\n')).not.toContain('secret-detail')
  }
})

test('stored credentials that do not open are told at once', async () => {
  const s = await sweepSetup([soxlRun()])
  s.brokerSessions.session = async () => { throw new SecretsUnreadable() }
  await s.sweeps.refresh(1)
  expect(texts(s)).toEqual([
    `${MAIN} cannot be read: its stored credentials do not open with this BROKER_SECRET_KEY. Fills of run #1 SOXL are not arriving. Put the old key back, or enter the credentials again under Settings > Accounts.`,
  ])
})

test('a notice’s read tells a refused login at once and counts no other failure', async () => {
  const s = await sweepSetup([soxlRun()])
  s.broker().seed.fail = 'unreachable'
  await s.sweeps.refresh(1)
  await s.sweeps.refresh(1)
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([])
  s.broker().seed.fail = 'login'
  await s.sweeps.refresh(1)
  expect(texts(s)).toEqual([LOGIN])
})

test('a message that reached no chat is told again at the next failed read', async () => {
  const s = await sweepSetup([soxlRun()])
  s.broker().seed.fail = 'unreachable'
  await readAt(s, SWEEP, 'close')
  s.telegram.down = true
  await readAt(s, EVENING, 'evening')
  expect(s.sent).toEqual([])
  expect(s.readRepo.rows.get(1)).toMatchObject({ toldAt: null, toldFailure: null })
  s.telegram.down = false
  await readAt(s, MONDAY_CLOSE, 'close')
  expect(texts(s)).toEqual([NEVER])
  await readAt(s, MONDAY_EVENING, 'evening')
  expect(texts(s)).toEqual([NEVER])
})

test('with no allowed chat a recorded message counts as told', async () => {
  const s = await sweepSetup([soxlRun()], { allowed: [] })
  s.broker().seed.fail = 'login'
  await readAt(s, SWEEP, 'close')
  await readAt(s, EVENING, 'evening')
  expect(s.notes).toEqual([{ runId: null, chatId: 'web', text: LOGIN }])
})

test('“can be read again” that reached no chat goes out with the next good read, and a hiccup after it says nothing', async () => {
  const s = await sweepSetup([soxlRun()])
  s.broker().seed.fail = 'login'
  await readAt(s, SWEEP, 'close')
  s.broker().seed.fail = null
  s.telegram.down = true
  await readAt(s, EVENING, 'evening')
  s.telegram.down = false
  s.broker().seed.fail = 'unreachable'
  await readAt(s, MONDAY_EVENING, 'evening')
  expect(texts(s)).toEqual([LOGIN])
  s.broker().seed.fail = null
  await readAt(s, MONDAY_EVENING + 60_000, 'evening')
  expect(texts(s)).toEqual([LOGIN, `${MAIN} can be read again. Orders since 2026-12-18 were read; check Pending.`])
  await readAt(s, MONDAY_EVENING + 120_000, 'evening')
  expect(texts(s)).toHaveLength(2)
})

test('days that a read no longer reaches are named at the first good read, with no failure stored', async () => {
  const s = await sweepSetup([soxlRun()])
  lastReadWas(s, T('2026-12-06T15:00:00Z')) // 12 days before, a Sunday: its session day is Friday 12-04
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([`${MAIN}: orders from 2026-12-04 to 2026-12-10 are too old to be read now. Enter the fills of run #1 SOXL from those days by hand.`])
  await readAt(s, EVENING, 'evening')
  expect(texts(s)).toHaveLength(1)
})

test('a server that was off for ten days names the days at its start', async () => {
  const s = await sweepSetup([soxlRun()])
  lastReadWas(s, T('2026-12-08T21:20:00Z'))
  await readAt(s, SWEEP, 'startup')
  expect(texts(s)).toEqual([`${MAIN}: orders from 2026-12-08 to 2026-12-10 are too old to be read now. Enter the fills of run #1 SOXL from those days by hand.`])
})

test('days to enter by hand that reached no chat are named at the next good read', async () => {
  const s = await sweepSetup([soxlRun()])
  lastReadWas(s, T('2026-12-08T21:20:00Z'))
  s.telegram.down = true
  await readAt(s, SWEEP, 'close')
  s.telegram.down = false
  await readAt(s, EVENING, 'evening')
  await readAt(s, MONDAY_CLOSE, 'close')
  expect(texts(s)).toEqual([`${MAIN}: orders from 2026-12-08 to 2026-12-10 are too old to be read now. Enter the fills of run #1 SOXL from those days by hand.`])
})

test('an account whose only run was closed months ago says nothing of the time before its new run', async () => {
  const s = await sweepSetup([
    soxlRun({ status: 'closed', createdAt: T('2026-06-01T15:00:00Z') }),
    run(2, 'SOXL', 'value-rebalancing', { createdAt: T('2026-12-18T15:00:00Z') }),
  ])
  s.readRepo.rows.set(1, {
    lastReadAt: T('2026-09-01T21:20:00Z'), failedAt: T('2026-09-02T21:20:00Z'), failures: 4, failure: 'unreachable',
    toldAt: T('2026-09-03T01:10:00Z'), toldFailure: 'unreachable',
  })
  s.broker().seed.fail = 'unreachable'
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([])
  s.broker().seed.fail = null
  await readAt(s, EVENING, 'evening')
  expect(texts(s)).toEqual([])
})

test('only the runs of the failing account that are not closed are named, and the other account’s fills go in', async () => {
  const s = await sweepSetup([
    soxlRun(),
    run(2, 'SOXL', 'value-rebalancing', {}, 2),
    run(3, 'TQQQ', 'mean-reversion', { status: 'paused' }, 2),
    run(4, 'TQQQ', 'mean-reversion', { status: 'closed' }, 2),
  ], { accounts: 2 })
  s.broker(2).seed.fail = 'login'
  fakeOwnerOrder(s.broker(1), soxl)
  fakeFill(s.broker(1), '1741315', SOXL_FILL, 300n)
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([
    WAITS,
    'Other 2 · Meritz · ****7801 cannot be read: login refused. Fills of runs #2 SOXL, #3 TQQQ are not arriving. Check the app key and secret under Settings > Accounts.',
  ])
  expect(s.pending.vr).toHaveLength(1)
})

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

test('a read that fails while the server stops tells nobody and counts for nothing', async () => {
  const s = await sweepSetup([soxlRun()])
  s.broker().seed.fail = 'login'
  s.sweeps.quiet()
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([])
  expect(s.readRepo.rows.size).toBe(0)
  expect(s.logs).toContain('account 1: sweep failed: login')
})

test('idle waits for the message of a failed read', async () => {
  const s = await sweepSetup([soxlRun()])
  s.broker().seed.fail = 'login'
  const gate = deferred()
  const insert = s.accountRepo.get.bind(s.accountRepo)
  let gets = 0
  // The second read of the row is the one made after the failure, before anything is told.
  s.accountRepo.get = async (id) => { if (++gets === 2) await gate.promise; return insert(id) }
  const refresh = s.sweeps.refresh(1)
  let idle = false
  const waiting = s.sweeps.idle().then(() => { idle = true })
  await tick(20)
  expect(idle).toBe(false)
  expect(texts(s)).toEqual([])
  gate.release()
  await waiting
  await refresh
  expect(texts(s)).toEqual([LOGIN])
})

test('a state that cannot be loaded tells nothing, so that no message repeats at every read', async () => {
  const s = await sweepSetup([soxlRun()])
  s.readRepo.broken = true
  s.broker().seed.fail = 'login'
  await readAt(s, SWEEP, 'close')
  await readAt(s, EVENING, 'evening')
  expect(texts(s)).toEqual([])
  expect(s.logs).toContain('account 1: sweep failed: login')
})
