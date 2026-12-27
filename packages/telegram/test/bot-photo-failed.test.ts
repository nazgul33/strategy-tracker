import { describe, test, expect, spyOn } from 'bun:test'
import { createBot } from '../src/bot'

const BOT_INFO = {
  id: 1,
  is_bot: true,
  first_name: 'b',
  username: 'b',
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
  can_connect_to_business_bots: false,
} as const

function harness(
  opts: {
    getFileFails?: boolean
    getFileHangs?: boolean
    sendFails?: boolean
    fetchImpl?: typeof fetch
    downloadTimeoutMs?: number
    fileSize?: number
  } = {},
) {
  const photos: string[] = []
  const sent: string[] = []
  let getFileCalls = 0
  const bot = createBot({
    fetchImpl: opts.fetchImpl,
    downloadTimeoutMs: opts.downloadTimeoutMs,
    token: '1:x',
    allowedChatIds: ['111'],
    onPhoto: () => void photos.push('onPhoto'),
    onConfirm: () => {},
    onChoice: () => {},
    onIbAction: () => {},
    onStatus: () => {},
    onOrders: () => {},
    blocked: () => false,
  })
  bot.botInfo = BOT_INFO as never
  bot.api.config.use(async (_prev, method, payload, signal) => {
    if (method === 'getFile') {
      getFileCalls++
      if (opts.getFileHangs) {
        return new Promise((_res, rej) => {
          signal?.addEventListener('abort', () => rej(new Error('aborted')))
        }) as never
      }
      if (opts.getFileFails) throw new Error('getFile down')
      return { ok: true, result: { file_id: 'f', file_unique_id: 'u', file_path: 'p.jpg' } } as never
    }
    if (method === 'sendMessage') {
      if (opts.sendFails) throw new Error('send down')
      sent.push(String((payload as { text: string }).text))
    }
    return { ok: true, result: true } as never
  })
  const photo = () =>
    bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: 111, type: 'private', first_name: 'u' },
        photo: [{ file_id: 'f', file_unique_id: 'u', width: 1, height: 1, file_size: opts.fileSize }],
      },
    } as never)
  return { photos, sent, photo, getFileCalls: () => getFileCalls }
}

const quiet = () => spyOn(console, 'error').mockImplementation(() => {})

/** Every failure is logged, hands nothing to onPhoto and answers with the one line. */
async function refused(opts: Parameters<typeof harness>[0]) {
  const log = quiet()
  try {
    const h = harness(opts)
    await h.photo()
    expect(h.photos).toEqual([])
    expect(h.sent).toEqual(['Could not download this screenshot from Telegram. Send it again.'])
    expect(log.mock.calls.map((c) => String(c[0]))).toContain('[bot] photo download failed:')
    return { ...h, errors: log.mock.calls.map((c) => String(c[1])) }
  } finally {
    log.mockRestore()
  }
}

const OVER_CAP = 8 * 1024 * 1024 + 1

describe('a photo that cannot be downloaded', () => {
  test('getFile throws: one reply line, onPhoto is not called, the error is logged', async () => {
    await refused({ getFileFails: true })
  })

  test('the file download answers 404: the same reply, onPhoto is not called, the status is logged', async () => {
    const h = await refused({ fetchImpl: (async () => new Response('Not Found', { status: 404 })) as unknown as typeof fetch })
    expect(h.errors).toContain('Error: HTTP 404')
  })

  test('the reply cannot be sent either: it is logged, nothing escapes the handler', async () => {
    const log = quiet()
    try {
      const h = harness({ getFileFails: true, sendFails: true })
      await h.photo()
      expect(h.photos).toEqual([])
      expect(log.mock.calls.map((c) => String(c[0]))).toContain('[bot] photo download reply failed:')
    } finally {
      log.mockRestore()
    }
  })

  test('a download that never resolves times out with photo-download-failed and no onPhoto', async () => {
    let aborted = false
    const never = ((_url: unknown, init?: { signal?: AbortSignal }) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener('abort', () => {
          aborted = true
          rej(new Error('aborted'))
        })
      })) as unknown as typeof fetch
    await refused({ fetchImpl: never, downloadTimeoutMs: 20 })
    expect(aborted).toBe(true)
  })

  test('a getFile that never resolves times out with photo-download-failed and no onPhoto', async () => {
    await refused({ getFileHangs: true, downloadTimeoutMs: 20 })
  })

  const answering = (response: () => Response) => {
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return response()
    }) as unknown as typeof fetch
    return { fetchImpl, calls: () => calls }
  }

  test('a photo over 8 MB by file_size is refused without downloading', async () => {
    const download = answering(() => new Response('x'))
    const h = await refused({ fetchImpl: download.fetchImpl, fileSize: OVER_CAP })
    expect(download.calls()).toBe(0)
    expect(h.getFileCalls()).toBe(0)
  })

  test('a photo over 8 MB by content-length is refused with the body cancelled', async () => {
    let cancelled = false
    // A short body under an over-cap length: only the header check can refuse it.
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(1))
        c.close()
      },
      cancel() {
        cancelled = true
      },
    })
    await refused({ fetchImpl: answering(() => new Response(body, { headers: { 'content-length': String(OVER_CAP) } })).fetchImpl })
    expect(cancelled).toBe(true)
  })

  test('a photo whose body turns out to be over 8 MB is refused', async () => {
    const download = answering(() => new Response(new Uint8Array(OVER_CAP)))
    await refused({ fetchImpl: download.fetchImpl })
    expect(download.calls()).toBe(1)
  })
})
