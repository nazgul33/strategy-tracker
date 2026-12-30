import { describe, expect, test } from 'bun:test'
import { CATALOG, t } from '@st/telegram/i18n'
import { runIdle, sendPlain, stopForLostLock, type IdleDeps } from '../src/wire/server-idle'

const TOKEN = '123:secret-token'
const tg = { token: TOKEN, allowedChatIds: [11, '-22'] }
const HOST = '0f3c9a1b2d4e'
const IDLE_EN = `Another server is already running on database st_db_prod. One database takes one server. This server (${HOST}) is idle. If it should not use this database, stop it and give it a database of its own. If it is the right one, stop the other server, then restart this one.`
const LOST_EN = `This server (${HOST}) stopped: another server took database st_db_prod.`
const BODY = 'This server is idle: another server is already running on its database. See the server log.'

function recordingFetch(answer: () => Promise<Response> = async () => new Response('{"ok":true}')) {
  const calls: { url: string; method?: string; body: unknown }[] = []
  const fetchFn = (async (input: unknown, init?: RequestInit) => {
    calls.push({ url: String(input), method: init?.method, body: JSON.parse(String(init?.body)) })
    return answer()
  }) as typeof fetch
  return { calls, fetchFn }
}

function idle(over: Partial<IdleDeps> = {}) {
  const logged: string[] = []
  const served: { port: number; fetch: (req: Request) => Response }[] = []
  let stops = 0
  const net = recordingFetch()
  const deps: IdleDeps = {
    database: 'st_db_prod', host: HOST, port: 8080, lang: 'en', telegram: tg, fetch: net.fetchFn,
    serve: (o) => {
      served.push(o)
      return { stop: () => void stops++ }
    },
    log: (line) => logged.push(line),
    ...over,
  }
  return { deps, logged, served, calls: net.calls, stops: () => stops }
}

function lost(answer?: () => Promise<Response>) {
  const net = recordingFetch(answer)
  const events: string[] = []
  const timers: { ms: number; fn: () => void; stopped: boolean }[] = []
  const deps: Parameters<typeof stopForLostLock>[0] = {
    database: 'st_db_prod', host: HOST, lang: 'en', telegram: tg,
    fetch: ((input: string, init?: RequestInit) => {
      events.push('send')
      return net.fetchFn(input, init)
    }) as typeof fetch,
    exit: (code) => void events.push(`exit ${code}`),
    log: (line) => events.push(`log ${line}`),
    after: (ms, fn) => {
      const timer = { ms, fn, stopped: false }
      timers.push(timer)
      return { stop: () => void (timer.stopped = true) }
    },
  }
  return { deps, events, timers, calls: net.calls }
}

describe('sendPlain', () => {
  test('sendPlain posts one sendMessage per allowed chat to https://api.telegram.org/bot<token>/sendMessage with chat_id and text', async () => {
    const net = recordingFetch()
    await sendPlain(tg, 'hello', net.fetchFn)
    const url = `https://api.telegram.org/bot${TOKEN}/sendMessage`
    expect(net.calls).toEqual([
      { url, method: 'POST', body: { chat_id: 11, text: 'hello' } },
      { url, method: 'POST', body: { chat_id: '-22', text: 'hello' } },
    ])
  })

  test('sendPlain with no telegram does nothing; a rejected fetch or a non-200 is logged and does not throw', async () => {
    const logged: string[] = []
    const log = (line: string) => void logged.push(line)
    const none = recordingFetch()
    await sendPlain(null, 'hello', none.fetchFn, log)
    expect(none.calls).toEqual([])
    expect(logged).toEqual([])

    let n = 0
    const net = recordingFetch(async () => {
      if (n++ === 0) throw new Error(`unable to connect to https://api.telegram.org/bot${TOKEN}/sendMessage`)
      return new Response('nope', { status: 403 })
    })
    await sendPlain(tg, 'hello', net.fetchFn, log)
    expect(net.calls).toHaveLength(2)
    expect(logged).toHaveLength(2)
    expect(logged[0]).toContain('unable to connect')
    expect(logged[1]).toContain('403')
    expect(logged.join('\n')).not.toContain(TOKEN)
  })
})

describe('runIdle', () => {
  test('runIdle logs the English line, sends the Korean line when lang is ko, and serves on the port', async () => {
    const { deps, logged, served, calls, stops } = idle({ lang: 'ko' })
    const server = await runIdle(deps)
    expect(logged).toEqual([IDLE_EN])
    const ko = t('server-second-idle', 'ko', { name: 'st_db_prod', host: HOST })
    expect(ko).toContain(`(${HOST})`)
    expect(calls.map((c) => c.body)).toEqual([{ chat_id: 11, text: ko }, { chat_id: '-22', text: ko }])
    expect(served.map((s) => s.port)).toEqual([8080])
    server.stop()
    expect(stops()).toBe(1)
  })

  test('the idle server answers 503 on /, /api/health and /api/mr/runs, naming neither the database nor the host', async () => {
    const { deps, served } = idle({ lang: 'ko' })
    await runIdle(deps)
    for (const [path, method] of [['/', 'GET'], ['/api/health', 'GET'], ['/api/mr/runs', 'POST']] as const) {
      const res = served[0]!.fetch(new Request(`http://localhost${path}`, { method }))
      expect(res.status).toBe(503)
      expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8')
      expect(await res.text()).toBe(BODY)
    }
  })

  test('the idle server serves while the send is still waiting', async () => {
    const hung = recordingFetch(() => new Promise<Response>(() => {}))
    const { deps, served } = idle({ fetch: hung.fetchFn })
    void runIdle(deps)
    expect(served).toHaveLength(1)
  })

  test('runIdle with no telegram still serves 503', async () => {
    const { deps, served, calls } = idle({ telegram: null })
    await runIdle(deps)
    expect(calls).toEqual([])
    expect(served[0]!.fetch(new Request('http://localhost/')).status).toBe(503)
  })
})

describe('stopForLostLock', () => {
  test('stopForLostLock sends "This server (<host>) stopped: another server took database st_db_prod." and exits with 1', async () => {
    const { deps, events, timers, calls } = lost()
    await stopForLostLock(deps)
    expect(calls.map((c) => c.body)).toEqual([{ chat_id: 11, text: LOST_EN }, { chat_id: '-22', text: LOST_EN }])
    expect(events).toEqual([`log ${LOST_EN}`, 'send', 'send', 'exit 1'])
    expect(timers.map((x) => x.stopped)).toEqual([true])
  })

  test('it sends the Korean line when lang is ko and logs the English one', async () => {
    const { deps, events, calls } = lost()
    await stopForLostLock({ ...deps, lang: 'ko' })
    expect(events[0]).toBe(`log ${LOST_EN}`)
    expect(calls[0]!.body).toEqual({ chat_id: 11, text: t('server-lock-lost', 'ko', { name: 'st_db_prod', host: HOST }) })
  })

  test('it exits with 1 when the send fails', async () => {
    const { deps, events } = lost(() => Promise.reject(new Error('offline')))
    await stopForLostLock(deps)
    expect(events.filter((e) => e.startsWith('exit'))).toEqual(['exit 1'])
  })

  test('it exits within 5 seconds when the send never answers', async () => {
    const { deps, events, timers } = lost(() => new Promise<Response>(() => {}))
    const done = stopForLostLock(deps)
    await Promise.resolve()
    expect(timers.map((x) => x.ms)).toEqual([5000])
    expect(events).not.toContain('exit 1')
    timers[0]!.fn()
    await done
    expect(events.filter((e) => e.startsWith('exit'))).toEqual(['exit 1'])
  })

  test('it exits with 1 when the log throws', async () => {
    const { deps, events } = lost()
    const log = () => {
      throw new Error('stderr is closed')
    }
    await stopForLostLock({ ...deps, log }).catch(() => {})
    expect(events.filter((e) => e.startsWith('exit'))).toEqual(['exit 1'])
  })
})

describe('the server lines', () => {
  test('the catalog has both keys in en and ko, and the name and the host are filled', () => {
    for (const key of ['server-second-idle', 'server-lock-lost'] as const) {
      expect(CATALOG[key].en).toContain('{name}')
      expect(CATALOG[key].ko).toContain('{name}')
      expect(CATALOG[key].en).toContain('({host})')
      expect(CATALOG[key].ko).toContain('({host})')
    }
    expect(t('server-lock-lost', 'en', { name: 'x', host: 'h' })).toBe('This server (h) stopped: another server took database x.')
  })
})
