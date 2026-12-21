import { BrokerError } from '../errors'
import type { NoticeHandlers, NoticeStream, WebSocketCtor, WebSocketLike } from '../types'
import { BAD_NOTICE, MERITZ_WS_URL, parseNoticeFrame, subscribeFrame } from './notices'

export const BACKOFF_MS: readonly number[] = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000]
/** The wait after `WSC00110`, the session limit of the app key. */
export const SESSION_LIMIT_BACKOFF_MS = 600_000
const SESSION_LIMIT = 'WSC00110'

export interface NoticeStreamDeps {
  WebSocket: WebSocketCtor
  /** Asked on every connect. */
  token: () => Promise<string>
  sleep: (ms: number) => Promise<void>
  /** Gets codes and counts only: never a frame, a token or a name. */
  log: (line: string) => void
}

/** One live connection, reopened after every drop until `close()`; each open subscribes again. */
export function openNoticeStream(deps: NoticeStreamDeps, h: NoticeHandlers): NoticeStream {
  let closed = false
  let current: WebSocketLike | null = null
  let attempt = 0
  let lastTrouble: string | null = null

  const trouble = (code: string, detail: string) => {
    if (code === lastTrouble) return
    lastTrouble = code
    h.trouble({ code, detail })
  }

  /** One connection; the answer is the wait it asks for, or null for the plain backoff. */
  async function connect(): Promise<number | null> {
    let token: string
    try {
      token = await deps.token()
    } catch (e) {
      const code = e instanceof BrokerError ? e.code : 'token'
      deps.log(`notice stream: no token (${code})`)
      trouble(code, e instanceof Error ? e.message : String(e))
      return null
    }
    if (closed) return null
    return new Promise<number | null>((resolve) => {
      let ws: WebSocketLike
      try {
        ws = new deps.WebSocket(MERITZ_WS_URL)
      } catch {
        deps.log('notice stream: the socket could not be created')
        resolve(null)
        return
      }
      current = ws
      let up = false
      let limit = false
      let done = false
      const finish = () => {
        if (done) return
        done = true
        if (current === ws) current = null
        if (up && !closed) h.state('down')
        resolve(limit ? SESSION_LIMIT_BACKOFF_MS : null)
      }
      const hangUp = () => {
        try { ws.close() } catch { /* already closed */ }
        finish()
      }
      ws.onopen = () => {
        if (done) return
        deps.log('notice stream: open')
        try { ws.send(subscribeFrame(token)) } catch { deps.log('notice stream: the subscribe could not be sent'); hangUp() }
      }
      ws.onmessage = (ev) => {
        if (done || closed) return
        const frame = parseNoticeFrame(ev.data)
        if (frame.kind === 'ack') {
          attempt = 0
          lastTrouble = null
          if (!up) {
            up = true
            deps.log('notice stream: subscribed')
            h.state('up')
          }
        } else if (frame.kind === 'notice') {
          h.notice(frame.notice)
        } else if (frame.kind === 'error') {
          deps.log(`notice stream: error ${frame.code}`)
          trouble(frame.code, frame.detail)
          if (frame.code === BAD_NOTICE) return
          if (frame.code === SESSION_LIMIT) limit = true
          hangUp()
        }
      }
      ws.onclose = (ev) => {
        deps.log(`notice stream: closed ${ev.code}`)
        finish()
      }
      ws.onerror = () => {
        deps.log('notice stream: socket error')
        hangUp()
      }
    })
  }

  async function run(): Promise<void> {
    while (!closed) {
      const asked = await connect()
      if (closed) return
      let wait = asked
      if (wait === null) {
        wait = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]!
        attempt += 1
      }
      deps.log(`notice stream: next try in ${wait} ms`)
      await deps.sleep(wait)
    }
  }

  run().catch(() => deps.log('notice stream: stopped by an unexpected error'))

  return {
    async close() {
      closed = true
      const ws = current
      current = null
      try { ws?.close() } catch { /* already closed */ }
    },
  }
}
