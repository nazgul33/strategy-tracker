import { t, type Lang } from '@st/telegram/i18n'

const LOST_SEND_WAIT_MS = 5000
// anyone who reaches the port reads it, so it names neither the database nor the host
const IDLE_BODY = 'This server is idle: another server is already running on its database. See the server log.'

export interface PlainTelegram { token: string; allowedChatIds: readonly (string | number)[] }

/** One `sendMessage` per chat, straight to the Bot API over `fetchFn`; never throws, a failure is logged. Nothing is written to the database. */
export async function sendPlain(tg: PlainTelegram | null, text: string, fetchFn: typeof fetch, log: (line: string) => void = logError): Promise<void> {
  if (!tg) return
  await Promise.all(tg.allowedChatIds.map(async (chatId) => {
    try {
      const res = await fetchFn(`https://api.telegram.org/bot${tg.token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text }),
      })
      if (!res.ok) log(`[server] Telegram send to chat ${chatId} failed: HTTP ${res.status}`)
    } catch (e) {
      // a fetch error may quote the request URL, which holds the token
      const message = (e instanceof Error ? e.message : String(e)).replaceAll(tg.token, '<token>')
      log(`[server] Telegram send to chat ${chatId} failed: ${message}`)
    }
  }))
}

export interface IdleDeps {
  database: string; host: string; port: number; lang: Lang
  telegram: PlainTelegram | null
  fetch: typeof fetch
  serve: (o: { port: number; fetch: (req: Request) => Response }) => { stop(): void }
  log?: (line: string) => void
}

/** Logs the English line, sends the line in `lang` once, serves 503 with a fixed English text on every path. Returns the server; it sets no timer and takes no lock. */
export async function runIdle(deps: IdleDeps): Promise<{ stop(): void }> {
  const log = deps.log ?? logError
  const names = { name: deps.database, host: deps.host }
  log(t('server-second-idle', 'en', names))
  const sent = sendPlain(deps.telegram, t('server-second-idle', deps.lang, names), deps.fetch, log)
  // not after the send: a Telegram that does not answer must not hold the 503 back
  const server = deps.serve({
    port: deps.port,
    fetch: () => new Response(IDLE_BODY, { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
  })
  await sent
  return server
}

/** The stop of a running server that lost its lock: logs and sends `server-lock-lost`, then `exit(1)`. Waits at most 5 seconds for the send. */
export async function stopForLostLock(deps: {
  database: string; host: string; lang: Lang; telegram: PlainTelegram | null; fetch: typeof fetch
  exit: (code: number) => void
  log?: (line: string) => void
  after?: (ms: number, fn: () => void) => { stop(): void }   // default setTimeout
}): Promise<void> {
  const log = deps.log ?? logError
  let timer: { stop(): void } | undefined
  try {
    const names = { name: deps.database, host: deps.host }
    log(t('server-lock-lost', 'en', names))
    const late = new Promise<void>((done) => (timer = (deps.after ?? afterTimeout)(LOST_SEND_WAIT_MS, done)))
    await Promise.race([sendPlain(deps.telegram, t('server-lock-lost', deps.lang, names), deps.fetch, log), late])
  } finally {
    // whatever failed, this server must not go on writing
    timer?.stop()
    deps.exit(1)
  }
}

function logError(line: string): void {
  console.error(line)
}

function afterTimeout(ms: number, fn: () => void): { stop(): void } {
  const timer = setTimeout(fn, ms)
  return { stop: () => clearTimeout(timer) }
}
