import { expect, test } from 'bun:test'
import { BrokerError } from '@st/brokers'
import { afterFailure, afterSuccess, failureOf, NO_READS, stateSince } from '../src/domain/broker/read-outage'
import type { AccountReadState, ReadFailure } from '../src/domain/broker/repo-types'
import type { BrokerSweepReason } from '../src/pipeline/day'
import { SecretsUnreadable } from '../src/wire/broker/sessions'
import { T } from './broker-domain-fakes'

const CLOSE = T('2026-12-18T21:20:00Z') // Friday 16:20 New York
const EVENING = T('2026-12-19T01:10:00Z') // Friday 20:10 New York
const MONDAY_CLOSE = T('2026-12-21T21:20:00Z')
const MONDAY_EVENING = T('2026-12-22T01:10:00Z')
const REASONS: BrokerSweepReason[] = ['close', 'evening', 'startup', 'notice']

const fail = (state: AccountReadState, failure: ReadFailure, reason: BrokerSweepReason, nowMs: number) => afterFailure(state, { failure, reason, nowMs })
/** The state once the message of `state.failure` was delivered at `nowMs`. */
const told = (state: AccountReadState, nowMs: number): AccountReadState => ({ ...state, toldAt: nowMs, toldFailure: state.failure })
const toldOf = (failure: ReadFailure, nowMs = CLOSE): AccountReadState => told(fail(fail(NO_READS, failure, 'close', nowMs).state, failure, 'close', nowMs).state, nowMs)

test('a refused login or unreadable credentials is told at the first failed read of any kind', () => {
  for (const failure of ['login', 'secrets'] as const) {
    for (const reason of REASONS) {
      const first = fail(NO_READS, failure, reason, CLOSE)
      expect(first.tell).toBe('first')
      expect(first.state).toEqual({ ...NO_READS, failures: 1, failure, failedAt: CLOSE })
    }
  }
})

test('any other failure is told at the second failed read in a row, and the outage keeps its first instant', () => {
  for (const failure of ['unreachable', 'refused', 'parse', 'error'] as const) {
    const first = fail(NO_READS, failure, 'close', CLOSE)
    expect(first.tell).toBeNull()
    const second = fail(first.state, failure, 'evening', EVENING)
    expect(second.tell).toBe('first')
    expect(second.state).toEqual({ ...NO_READS, failures: 2, failure, failedAt: CLOSE })
  }
  expect(fail(fail(NO_READS, 'refused', 'startup', CLOSE).state, 'unreachable', 'startup', CLOSE + 1000).tell).toBe('first')
})

test('a failed read that only a notice asked for counts for nothing', () => {
  for (const failure of ['unreachable', 'refused', 'parse', 'error'] as const) {
    const one = fail(NO_READS, failure, 'notice', CLOSE)
    expect(one).toEqual({ state: NO_READS, tell: null })
    const open = fail(NO_READS, failure, 'close', CLOSE).state
    expect(fail(open, failure, 'notice', CLOSE + 1000)).toEqual({ state: open, tell: null })
  }
})

test('a message that was not delivered is told again as the first one', () => {
  const second = fail(fail(NO_READS, 'unreachable', 'close', CLOSE).state, 'unreachable', 'evening', EVENING)
  expect(fail(second.state, 'unreachable', 'evening', MONDAY_EVENING).tell).toBe('first')
  expect(fail(fail(NO_READS, 'login', 'close', CLOSE).state, 'login', 'evening', EVENING).tell).toBe('first')
})

test('once told, a reason that only the owner can fix is told at once', () => {
  const state = toldOf('unreachable')
  for (const reason of REASONS) expect(fail(state, 'login', reason, CLOSE + 1000).tell).toBe('first')
  expect(fail(state, 'refused', 'close', CLOSE + 1000).tell).toBeNull()
  expect(fail(toldOf('login'), 'secrets', 'close', CLOSE + 1000).tell).toBe('first')
})

test('still failing is told once a trading day, with the 20:10 read, unless something was told that day', () => {
  const state = toldOf('unreachable')
  expect(fail(state, 'unreachable', 'evening', EVENING).tell).toBeNull()
  expect(fail(state, 'unreachable', 'close', MONDAY_CLOSE).tell).toBeNull()
  expect(fail(state, 'unreachable', 'startup', MONDAY_EVENING).tell).toBeNull()
  const again = fail(state, 'unreachable', 'evening', MONDAY_EVENING)
  expect(again.tell).toBe('again')
  expect(again.state).toEqual({ ...state, failures: 3 })
  expect(fail(told(again.state, MONDAY_EVENING), 'unreachable', 'evening', MONDAY_EVENING + 1000).tell).toBeNull()
})

test('after login was told, an unreachable broker adds nothing that day', () => {
  const state = toldOf('login')
  expect(fail(state, 'unreachable', 'close', CLOSE + 1000).tell).toBeNull()
  expect(fail(state, 'unreachable', 'evening', EVENING).tell).toBeNull()
  expect(fail(state, 'login', 'evening', EVENING).tell).toBeNull()
})

test('a good read ends the outage, and only a told one is recovered from', () => {
  const ok = { ...NO_READS, lastReadAt: MONDAY_CLOSE }
  expect(afterSuccess(fail(NO_READS, 'unreachable', 'close', CLOSE).state, MONDAY_CLOSE)).toEqual({ state: ok, recovered: false })
  expect(afterSuccess(toldOf('login'), MONDAY_CLOSE)).toEqual({ state: ok, recovered: true })
  expect(afterSuccess(NO_READS, MONDAY_CLOSE)).toEqual({ state: ok, recovered: false })
})

test('a message still owed from an ended outage does not count as told for the next one', () => {
  const owed = { ...NO_READS, lastReadAt: CLOSE, toldAt: CLOSE, toldFailure: 'unreachable' as const }
  const next = fail(owed, 'unreachable', 'evening', MONDAY_EVENING)
  expect(next.tell).toBeNull()
  expect(next.state).toEqual({ ...owed, failures: 1, failure: 'unreachable', failedAt: MONDAY_EVENING })
  expect(fail(next.state, 'unreachable', 'evening', MONDAY_EVENING + 1000).tell).toBe('first')
  expect(afterSuccess(next.state, MONDAY_EVENING + 1000).recovered).toBe(true)
})

test('what is older than the oldest open run is dropped', () => {
  const state = { ...toldOf('login'), lastReadAt: CLOSE - 1000 }
  expect(stateSince(state, CLOSE + 1000)).toEqual(NO_READS)
  expect(stateSince(state, CLOSE - 1000)).toEqual(state)
  expect(stateSince(state, CLOSE)).toEqual({ ...state, lastReadAt: null })
  expect(stateSince(null, CLOSE)).toEqual(NO_READS)
})

test('the failure of an error', () => {
  for (const kind of ['login', 'unreachable', 'refused', 'parse'] as const) expect(failureOf(new BrokerError(kind, 'x'))).toBe(kind)
  expect(failureOf(new SecretsUnreadable())).toBe('secrets')
  expect(failureOf(new TypeError('x'))).toBe('error')
  expect(failureOf('x')).toBe('error')
})
