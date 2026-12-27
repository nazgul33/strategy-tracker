import { expect, test } from 'bun:test'
import { fakeFill, fakeOwnerOrder } from '@st/brokers/fake'
import { deferred, tick } from './deferred'
import { T } from './broker-domain-fakes'
import { EVENING, MONDAY_CLOSE, texts, lastReadWas, gapText, readAt } from './broker-read-helpers'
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

test('a read reaches back to the oldest open run and never before it, seven days at most when never read, and names no days', async () => {
  const run2 = run(2, 'SOXL', 'value-rebalancing', { createdAt: T('2026-12-14T15:00:00Z') })
  const cases: [Parameters<typeof sweepSetup>[0], number | null, string][] = [
    [[soxlRun({ status: 'closed' }), run2], T('2026-12-11T21:20:00Z'), '2026-12-14'],
    [[soxlRun({ createdAt: T('2026-12-16T15:00:00Z') })], null, '2026-12-16'],
    [[soxlRun({ createdAt: T('2026-06-01T15:00:00Z') })], null, '2026-12-11'],
  ]
  for (const [runs, at, from] of cases) {
    const s = await sweepSetup(runs)
    if (at !== null) lastRead(s, at)
    await s.sweeps.sweep('close')
    expect(historyReads(s)).toEqual([`ordersBetween:${from}:2026-12-19`])
    expect(s.sent).toEqual([])
  }
})

test('a read state that cannot be loaded or stored stops no read, and the log names only the kind', async () => {
  const cases: [string, (s: Awaited<ReturnType<typeof sweepSetup>>) => void][] = [
    ['account 1: read state not loaded: Error', (s) => { s.readRepo.broken = true }],
    ['account 1: read state not stored: Error', (s) => { s.readRepo.put = async () => { throw new Error('secret-detail 1234567801') } }],
  ]
  for (const [line, breakState] of cases) {
    const s = await sweepSetup([soxlRun()])
    breakState(s)
    fakeOwnerOrder(s.broker(), soxl)
    fakeFill(s.broker(), '1741315', SOXL_FILL, 300n)
    expect(await s.sweeps.sweep('close')).toBe('1 accounts, 1 orders final, 1 fills waiting, 0 asks')
    expect(s.pending.vr).toHaveLength(1)
    expect(s.sent.map((m) => m.text)).toEqual(['Run #1 SOXL: 1 Meritz fill waits in Pending'])
    expect(s.logs).toContain(line)
    expect(s.logs.join('\n')).not.toContain('secret-detail')
  }
})

test('days that a read no longer reaches are named at the first good read, with no failure stored', async () => {
  const s = await sweepSetup([soxlRun()])
  lastReadWas(s, T('2026-12-06T15:00:00Z')) // 12 days before, a Sunday: Friday 12-04 was over
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([gapText('2026-12-07', '2026-12-10')])
  await readAt(s, EVENING, 'evening')
  expect(texts(s)).toHaveLength(1)
})

test('days to enter by hand that reached no chat are named at the next good read', async () => {
  const s = await sweepSetup([soxlRun()])
  lastReadWas(s, T('2026-12-08T21:20:00Z'))
  s.telegram.down = true
  await readAt(s, SWEEP, 'close')
  s.telegram.down = false
  await readAt(s, EVENING, 'evening')
  await readAt(s, MONDAY_CLOSE, 'close')
  expect(texts(s)).toEqual([gapText('2026-12-08', '2026-12-10')])
})

test('days of an account that was never read well stay named until a chat gets them', async () => {
  const s = await sweepSetup([soxlRun({ createdAt: T('2026-12-07T15:00:00Z') })])
  s.broker().seed.fail = 'unreachable'
  await readAt(s, T('2026-12-08T21:20:00Z'), 'close')
  s.broker().seed.fail = null
  s.telegram.down = true
  await readAt(s, SWEEP, 'close')
  s.telegram.down = false
  await readAt(s, EVENING, 'evening')
  await readAt(s, MONDAY_CLOSE, 'close')
  expect(texts(s)).toEqual([gapText('2026-12-07', '2026-12-10')])
})

test('an account whose only run was closed months ago says nothing of the time before its new run', async () => {
  const s = await sweepSetup([
    soxlRun({ status: 'closed', createdAt: T('2026-06-01T15:00:00Z') }),
    run(2, 'SOXL', 'value-rebalancing', { createdAt: T('2026-12-18T15:00:00Z') }),
  ])
  s.readRepo.rows.set(1, {
    lastReadAt: T('2026-09-01T21:20:00Z'), lastTriedAt: T('2026-09-03T01:10:00Z'), failedAt: T('2026-09-02T21:20:00Z'), failures: 4,
    failure: 'unreachable', toldAt: T('2026-09-03T01:10:00Z'), toldFailure: 'unreachable',
  })
  s.broker().seed.fail = 'unreachable'
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([])
  s.broker().seed.fail = null
  await readAt(s, EVENING, 'evening')
  expect(texts(s)).toEqual([])
})
