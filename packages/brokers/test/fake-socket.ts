import type { WebSocketCtor, WebSocketLike } from '../src/types'

/** A socket the test drives by hand: `open()`, `message()` and `drop()` stand for the server. */
export class FakeSocket implements WebSocketLike {
  readyState = 0
  sent: string[] = []
  closedByClient = false
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: ((ev: { code: number; reason: string }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  constructor(readonly url: string, private readonly all: FakeSocket[]) { all.push(this) }
  send(data: string): void { this.sent.push(data) }
  close(code = 1000, reason = ''): void {
    if (this.readyState === 3) return
    this.closedByClient = true
    this.readyState = 3
    this.onclose?.({ code, reason })
  }
  open(): void { this.readyState = 1; this.onopen?.({}) }
  message(data: unknown): void { this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) }) }
  ack(): void { this.message({ header: { tr_cd: 'ohhts_cntg_exst', rsp_cd: '00000', rsp_msg: 'ok' } }) }
  drop(code = 1006): void { this.readyState = 3; this.onclose?.({ code, reason: '' }) }
}

export function fakeSockets(): { WebSocket: WebSocketCtor; sockets: FakeSocket[] } {
  const sockets: FakeSocket[] = []
  const WebSocket = class extends FakeSocket { constructor(url: string) { super(url, sockets) } } as unknown as WebSocketCtor
  return { WebSocket, sockets }
}

/** Lets the stream's promises run until the condition holds. */
export async function until(cond: () => boolean, what = 'condition'): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (cond()) return
    await Promise.resolve()
    await new Promise((r) => setTimeout(r, 0))
  }
  throw new Error(`timed out waiting for ${what}`)
}
