import { expect, test } from 'bun:test'
import { T } from './broker-domain-fakes'
import { EVENING, MONDAY_CLOSE, MAIN, soxlRun, texts, lastReadWas, gapText, readAt } from './broker-read-helpers'
import { run, SWEEP, sweepSetup } from './broker-sweep-fixture'

test('days that a read no longer reaches are named at the first good read, with no failure stored', async () => {
  const s = await sweepSetup([soxlRun()])
  lastReadWas(s, T('2026-12-06T15:00:00Z')) // 12 days before, a Sunday: Friday 12-04 was over
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([gapText('2026-12-07', '2026-12-10')])
  await readAt(s, EVENING, 'evening')
  expect(texts(s)).toHaveLength(1)
})


test('a server that was off for ten days names the days at its start', async () => {
  const s = await sweepSetup([soxlRun()])
  lastReadWas(s, T('2026-12-08T21:20:00Z'))
  await readAt(s, SWEEP, 'startup')
  expect(texts(s)).toEqual([gapText('2026-12-08', '2026-12-10')])
})


test('a last good read at 20:10 had its day in already', async () => {
  const s = await sweepSetup([soxlRun()])
  lastReadWas(s, T('2026-12-11T01:10:00Z')) // Thursday 12-10 20:10
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toEqual([])
  lastReadWas(s, T('2026-12-10T01:10:00Z')) // Wednesday 12-09 20:10
  await readAt(s, SWEEP + 60_000, 'close')
  expect(texts(s)).toEqual([gapText('2026-12-10', '2026-12-10')])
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


test('an outage that began before the newer run is still open after the older run is closed', async () => {
  const s = await sweepSetup([soxlRun(), run(2, 'SOXL', 'value-rebalancing', { createdAt: T('2026-12-16T15:00:00Z') })])
  s.broker().seed.fail = 'login'
  await readAt(s, T('2026-12-15T21:20:00Z'), 'close')
  await readAt(s, T('2026-12-17T01:10:00Z'), 'evening') // the reminder of 12-16
  s.runBrokerRepo.close(1)
  s.broker().seed.fail = null
  await readAt(s, SWEEP, 'close')
  expect(texts(s)).toHaveLength(3)
  expect(texts(s)[2]).toBe(`${MAIN} can be read again. Orders since 2026-12-16 were read; check Pending.`)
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
