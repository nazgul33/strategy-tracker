import { describe, test, expect, spyOn } from 'bun:test'
import { createBot } from '../src/bot'
import { t } from '../src/i18n'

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
    lang?: 'en' | 'ko'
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
    lang: opts.lang,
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
  const photo = (chat = 111) =>
    bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: chat, type: 'private', first_name: 'u' },
        photo: [{ file_id: 'f', file_unique_id: 'u', width: 1, height: 1, file_size: opts.fileSize }],
      },
    } as never)
  return { photos, sent, photo, getFileCalls: () => getFileCalls }
}

const quiet = () => spyOn(console, 'error').mockImplementation(() => {})

describe('a photo that cannot be downloaded', () => {
  test('getFile throws: one reply line, onPhoto is not called, the error is logged', async () => {
    const log = quiet()
    try {
      const h = harness({ getFileFails: true })
      await h.photo()
      expect(h.photos).toEqual([])
      expect(h.sent).toEqual(['Could not download this screenshot from Telegram. Send it again.'])
      expect(log.mock.calls.map((c) => String(c[0]))).toContain('[bot] photo download failed:')
    } finally {
      log.mockRestore()
    }
  })

  test('the file download throws: the same reply, in Korean when the bot speaks Korean', async () => {
    const log = quiet()
    const download = spyOn(globalThis, 'fetch').mockImplementation((async () => {
      throw new TypeError('network down')
    }) as never)
    try {
      const h = harness({ lang: 'ko' })
      await h.photo()
      expect(h.photos).toEqual([])
      expect(h.sent).toEqual([t('photo-download-failed', 'ko')])
    } finally {
      download.mockRestore()
      log.mockRestore()
    }
  })

  test('the file download answers 404: the same reply, onPhoto is not called, the status is logged', async () => {
    const log = quiet()
    const download = spyOn(globalThis, 'fetch').mockImplementation((async () =>
      new Response('Not Found', { status: 404 })) as never)
    try {
      const h = harness()
      await h.photo()
      expect(h.photos).toEqual([])
      expect(h.sent).toEqual([t('photo-download-failed', 'en')])
      expect(log.mock.calls.map((c) => String(c[0]))).toContain('[bot] photo download failed:')
      expect(log.mock.calls.map((c) => String(c[1]))).toContain('Error: HTTP 404')
    } finally {
      download.mockRestore()
      log.mockRestore()
    }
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
    const log = quiet()
    try {
      let aborted = false
      const never = ((_url: unknown, init?: { signal?: AbortSignal }) =>
        new Promise((_res, rej) => {
          init?.signal?.addEventListener('abort', () => {
            aborted = true
            rej(new Error('aborted'))
          })
        })) as unknown as typeof fetch
      const h = harness({ fetchImpl: never, downloadTimeoutMs: 20 })
      await h.photo()
      expect(aborted).toBe(true)
      expect(h.photos).toEqual([])
      expect(h.sent).toEqual([t('photo-download-failed', 'en')])
    } finally {
      log.mockRestore()
    }
  })

  test('a getFile that never resolves times out with photo-download-failed and no onPhoto', async () => {
    const log = quiet()
    try {
      const h = harness({ getFileHangs: true, downloadTimeoutMs: 20 })
      await h.photo()
      expect(h.photos).toEqual([])
      expect(h.sent).toEqual([t('photo-download-failed', 'en')])
    } finally {
      log.mockRestore()
    }
  })

  test('a content-length over the cap is refused and the body is cancelled', async () => {
    const log = quiet()
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(1))
      },
      cancel() {
        cancelled = true
      },
    })
    const fetchImpl = (async () =>
      new Response(body, { headers: { 'content-length': String(8 * 1024 * 1024 + 1) } })) as unknown as typeof fetch
    try {
      const h = harness({ fetchImpl })
      await h.photo()
      expect(cancelled).toBe(true)
      expect(h.photos).toEqual([])
      expect(h.sent).toEqual([t('photo-download-failed', 'en')])
    } finally {
      log.mockRestore()
    }
  })

  test('a photo over 8 MB by file_size is refused without downloading', async () => {
    const log = quiet()
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return new Response('x')
    }) as unknown as typeof fetch
    try {
      const h = harness({ fetchImpl, fileSize: 8 * 1024 * 1024 + 1 })
      await h.photo()
      expect(calls).toBe(0)
      expect(h.getFileCalls()).toBe(0)
      expect(h.photos).toEqual([])
      expect(h.sent).toEqual([t('photo-download-failed', 'en')])
    } finally {
      log.mockRestore()
    }
  })

  test('a body over the cap is refused', async () => {
    const log = quiet()
    let calls = 0
    const fetchImpl = (async () => {
      calls++
      return new Response(new Uint8Array(8 * 1024 * 1024 + 1))
    }) as unknown as typeof fetch
    try {
      const h = harness({ fetchImpl })
      await h.photo()
      expect(calls).toBe(1)
      expect(h.photos).toEqual([])
      expect(h.sent).toEqual([t('photo-download-failed', 'en')])
    } finally {
      log.mockRestore()
    }
  })

  test('a chat that is not allowed gets no reply', async () => {
    const h = harness({ getFileFails: true })
    await h.photo(222)
    expect(h.sent).toEqual([])
  })
})
