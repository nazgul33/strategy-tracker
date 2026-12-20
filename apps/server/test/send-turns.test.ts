import { afterEach, beforeEach, expect, test } from 'bun:test'
import { SEND_TURN_WAIT_MS, takeSendTurn, type TurnTimer } from '../src/domain/send-turns'
import { deferred } from './deferred'

interface FakeTimer extends TurnTimer {
  calls: Array<{ fn: () => void; ms: number; cleared: boolean }>
  fireAll(): void
}

function fakeTimer(): FakeTimer {
  const calls: FakeTimer['calls'] = []
  return {
    calls,
    set(fn, ms) {
      const call = { fn, ms, cleared: false }
      calls.push(call)
      return call
    },
    clear(handle) {
      ;(handle as { cleared: boolean }).cleared = true
    },
    fireAll() {
      for (const c of calls) if (!c.cleared) c.fn()
    },
  }
}

async function settled(p: Promise<unknown>): Promise<boolean> {
  let done = false
  void p.then(() => {
    done = true
  })
  for (let i = 0; i < 10; i++) await Promise.resolve()
  return done
}

const realLog = console.log
let logs: string[] = []
beforeEach(() => {
  logs = []
  console.log = (...args: unknown[]) => {
    logs.push(args.map(String).join(' '))
  }
})
afterEach(() => {
  console.log = realLog
})

test('two turns of one run send in turn order even when the first send is slower', async () => {
  const S = {}
  const timer = fakeTimer()
  const order: string[] = []
  const a = takeSendTurn(S, 1, timer)
  const b = takeSendTurn(S, 1, timer)
  const { promise: aSend, release: releaseA } = deferred()
  const runA = (async () => {
    try {
      await a.wait()
      await aSend
      order.push('a')
    } finally {
      a.done()
    }
  })()
  const runB = (async () => {
    try {
      await b.wait()
      order.push('b')
    } finally {
      b.done()
    }
  })()
  expect(await settled(runB)).toBe(false)
  expect(order).toEqual([])
  releaseA()
  await Promise.all([runA, runB])
  expect(order).toEqual(['a', 'b'])
})

test('turns of two runs do not wait for each other', async () => {
  const S = {}
  const timer = fakeTimer()
  takeSendTurn(S, 1, timer)
  expect(await settled(takeSendTurn(S, 2, timer).wait())).toBe(true)
})

test('turns of two repositories objects do not wait for each other', async () => {
  const timer = fakeTimer()
  takeSendTurn({}, 1, timer)
  expect(await settled(takeSendTurn({}, 1, timer).wait())).toBe(true)
})

test('a turn never done holds the next one SEND_TURN_WAIT_MS and no longer, with one log line', async () => {
  const S = {}
  const timer = fakeTimer()
  takeSendTurn(S, 1, timer)
  const b = takeSendTurn(S, 1, timer)
  const waiting = b.wait()
  expect(timer.calls).toHaveLength(1)
  expect(timer.calls[0]!.ms).toBe(120_000)
  expect(SEND_TURN_WAIT_MS).toBe(120_000)
  expect(await settled(waiting)).toBe(false)
  expect(logs).toEqual([])
  timer.fireAll()
  expect(await settled(waiting)).toBe(true)
  expect(logs).toHaveLength(1)
  expect(logs[0]!.startsWith('send turn:')).toBe(true)
})

test('the timer is cleared when the previous turn is done in time, and no line is logged', async () => {
  const S = {}
  const timer = fakeTimer()
  const a = takeSendTurn(S, 1, timer)
  const b = takeSendTurn(S, 1, timer)
  const waiting = b.wait()
  a.done()
  expect(await settled(waiting)).toBe(true)
  expect(timer.calls[0]!.cleared).toBe(true)
  timer.calls[0]!.fn()
  expect(logs).toEqual([])
})

test('a turn whose wait timed out still lets the next one go when it is done', async () => {
  const S = {}
  const timer = fakeTimer()
  takeSendTurn(S, 1, timer)
  const b = takeSendTurn(S, 1, timer)
  const c = takeSendTurn(S, 1, timer)
  const bWait = b.wait()
  timer.fireAll()
  await bWait
  const cWait = c.wait()
  expect(await settled(cWait)).toBe(false)
  b.done()
  expect(await settled(cWait)).toBe(true)
})

test('done() twice is harmless; a turn taken after a done one waits for nothing', async () => {
  const S = {}
  const timer = fakeTimer()
  const a = takeSendTurn(S, 1, timer)
  await a.wait()
  a.done()
  a.done()
  const b = takeSendTurn(S, 1, timer)
  expect(await settled(b.wait())).toBe(true)
  b.done()
  b.done()
  expect(logs).toEqual([])
})
