import { test, expect } from 'bun:test'
import { stopSwitch } from '../src/wire/stop-switch'

const DEFERRED = '[main] stop signal during start-up: stopping when the start is finished'

function started() {
  const events: string[] = []
  const stop = stopSwitch({ exit: (code) => void events.push(`exit ${code}`), log: (line) => void events.push(line) })
  const shutdown = async () => void events.push('shutdown')
  return { stop, events, shutdown }
}

test('until the lock is held (waiting for it, or refused and idle) a signal exits at once with code 0', () => {
  const { stop, events } = started()
  stop.onSignal()
  expect(events).toEqual(['exit 0'])
})

test('from the lock on a signal is remembered: nothing stops, one line, and the finished start runs the shutdown once', () => {
  const { stop, events, shutdown } = started()
  stop.hold()
  stop.onSignal()
  expect(events).toEqual([DEFERRED])
  stop.ready(shutdown)
  expect(events).toEqual([DEFERRED, 'shutdown'])
})

test('two signals during the start give one line and one shutdown, and a later one adds nothing', () => {
  const { stop, events, shutdown } = started()
  stop.hold()
  stop.onSignal()
  stop.onSignal()
  stop.ready(shutdown)
  stop.onSignal()
  expect(events).toEqual([DEFERRED, 'shutdown'])
})

test('a start with no signal runs no shutdown; a signal after it runs the shutdown, once however many follow', () => {
  const { stop, events, shutdown } = started()
  stop.hold()
  stop.ready(shutdown)
  expect(events).toEqual([])
  stop.onSignal()
  stop.onSignal()
  expect(events).toEqual(['shutdown'])
})

test('the listener works when it is handed over on its own, as process.on takes it', () => {
  const { stop, events } = started()
  const { onSignal } = stop
  onSignal()
  expect(events).toEqual(['exit 0'])
})
