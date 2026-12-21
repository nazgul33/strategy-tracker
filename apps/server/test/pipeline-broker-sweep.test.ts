import { expect, test } from 'bun:test'
import type { DayDeps, BrokerSweepReason } from '../src/pipeline/day'
import { runBrokerSweep } from '../src/pipeline/broker-sweep'

function depsOf(today: string, reasons: BrokerSweepReason[] | null): DayDeps {
  return {
    today: () => today,
    ...(reasons ? { broker: { sweep: async (r: BrokerSweepReason) => { reasons.push(r); return '1 accounts, 0 orders final, 0 fills waiting, 0 asks' } } } : {}),
  } as unknown as DayDeps
}

test('off without broker deps', async () => {
  expect(await runBrokerSweep(depsOf('2026-12-21', null), 'close')).toBe('off')
})

test('closed on a holiday (2026-12-25) and on a weekend', async () => {
  const reasons: BrokerSweepReason[] = []
  expect(await runBrokerSweep(depsOf('2026-12-25', reasons), 'close')).toBe('closed')
  expect(await runBrokerSweep(depsOf('2026-12-19', reasons), 'evening')).toBe('closed')
  expect(reasons).toEqual([])
})

test('runs on a trading day, the slot naming the reason', async () => {
  const reasons: BrokerSweepReason[] = []
  const deps = depsOf('2026-12-21', reasons)
  expect(await runBrokerSweep(deps, 'close')).toBe('1 accounts, 0 orders final, 0 fills waiting, 0 asks')
  await runBrokerSweep(deps, 'evening')
  expect(reasons).toEqual(['close', 'evening'])
})
