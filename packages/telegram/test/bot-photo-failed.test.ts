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

function harness(opts: { getFileFails?: boolean; sendFails?: boolean; lang?: 'en' | 'ko' } = {}) {
  const photos: string[] = []
  const sent: string[] = []
  const bot = createBot({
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
  bot.api.config.use(async (_prev, method, payload) => {
    if (method === 'getFile') {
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
        photo: [{ file_id: 'f', file_unique_id: 'u', width: 1, height: 1 }],
      },
    } as never)
  return { photos, sent, photo }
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

  test('a chat that is not allowed gets no reply', async () => {
    const h = harness({ getFileFails: true })
    await h.photo(222)
    expect(h.sent).toEqual([])
  })
})
