import type { NoticeHandlers, NoticeStream, OrderNotice } from '../types'
import type { FakeBroker } from './fake'

export interface FakeStream { handlers: NoticeHandlers; closed: boolean }

export function openFakeStream(broker: FakeBroker, handlers: NoticeHandlers): NoticeStream {
  const stream: FakeStream = { handlers, closed: false }
  broker.streams.push(stream)
  broker.calls.push('notices')
  handlers.state('up')
  return {
    async close() {
      broker.calls.push('close')
      stream.closed = true
    },
  }
}

export function fakeNotice(b: FakeBroker, n: OrderNotice): void {
  for (const s of b.streams) if (!s.closed) s.handlers.notice(n)
}

export function fakeDropStreams(b: FakeBroker): void {
  for (const s of b.streams) {
    if (s.closed) continue
    s.closed = true
    s.handlers.state('down')
  }
}
