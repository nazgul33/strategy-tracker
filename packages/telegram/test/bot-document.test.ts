import { describe, test, expect, spyOn } from 'bun:test'
import { ALBUMS_REMEMBERED, createBot } from '../src/bot'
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

function harness(opts: { blocked?: boolean; sendFails?: boolean; lang?: 'en' | 'ko' } = {}) {
  const log: string[] = []
  const sent: string[] = []
  const bot = createBot({
    token: '1:x',
    allowedChatIds: ['111'],
    lang: opts.lang,
    onPhoto: () => void log.push('onPhoto'),
    onConfirm: () => void log.push('onConfirm'),
    onChoice: () => void log.push('onChoice'),
    onIbAction: () => void log.push('onIbAction'),
    onStatus: () => void log.push('onStatus'),
    onOrders: () => void log.push('onOrders'),
    blocked: (chatId) => {
      log.push(`blocked:${chatId}`)
      return opts.blocked ?? false
    },
  })
  bot.botInfo = BOT_INFO as never
  bot.api.config.use(async (_prev, method, payload) => {
    if (method === 'sendMessage') {
      if (opts.sendFails) throw new Error('send down')
      sent.push(String((payload as { text: string }).text))
    }
    return { ok: true, result: true } as never
  })
  const file = (mimeType: string | undefined, chat = 111, album?: string) =>
    bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1,
        date: 0,
        chat: { id: chat, type: 'private', first_name: 'u' },
        document: { file_id: 'd', file_unique_id: 'du', ...(mimeType === undefined ? {} : { mime_type: mimeType }) },
        ...(album === undefined ? {} : { media_group_id: album }),
      },
    } as never)
  return { log, sent, file }
}

describe('an image sent as a file', () => {
  test('is answered with the photo-as-file line; onPhoto is not called', async () => {
    const h = harness()
    await h.file('image/png')
    expect(h.sent).toEqual(['Send the screenshot as a photo, not as a file.'])
    expect(h.log).toEqual(['blocked:111'])
  })

  test('is answered in Korean when the bot speaks Korean', async () => {
    const h = harness({ lang: 'ko' })
    await h.file('image/jpeg')
    expect(h.sent).toEqual([t('photo-as-file', 'ko')])
    expect(h.sent[0]).not.toBe(t('photo-as-file', 'en'))
  })

  test('a file that is not an image gets no reply, nor a file with no mime_type', async () => {
    const h = harness()
    await h.file('application/pdf')
    await h.file(undefined)
    expect(h.sent).toEqual([])
    expect(h.log).toEqual(['blocked:111', 'blocked:111'])
  })

  test('blocked: no photo-as-file line', async () => {
    const h = harness({ blocked: true })
    await h.file('image/png')
    expect(h.sent).toEqual([])
    expect(h.log).toEqual(['blocked:111'])
  })

  test('in a chat that is not allowed it reaches nothing', async () => {
    const h = harness()
    await h.file('image/png', 222)
    expect(h.sent).toEqual([])
    expect(h.log).toEqual([])
  })

  test('the reply cannot be sent: it is logged, nothing escapes the handler', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const h = harness({ sendFails: true })
      await h.file('image/png')
      expect(log.mock.calls.map((c) => String(c[0]))).toContain('[bot] photo-as-file reply failed:')
    } finally {
      log.mockRestore()
    }
  })
})

describe('an album of image files', () => {
  const LINE = 'Send the screenshot as a photo, not as a file.'

  test('gets one line; a second album its own; each file outside an album its own', async () => {
    const h = harness()
    for (let i = 0; i < 3; i++) await h.file('image/png', 111, 'A')
    await h.file('image/png', 111, 'B')
    await h.file('image/jpeg', 111, 'B')
    await h.file('image/png')
    await h.file('image/png')
    expect(h.sent).toEqual([LINE, LINE, LINE, LINE])
  })

  test('a file that is not an image uses up nothing of its album', async () => {
    const h = harness()
    await h.file('application/pdf', 111, 'A')
    await h.file('image/png', 111, 'A')
    await h.file('image/png', 111, 'A')
    expect(h.sent).toEqual([LINE])
  })

  test('while the chat is blocked nothing is remembered', async () => {
    const h = harness({ blocked: true })
    await h.file('image/png', 111, 'A')
    expect(h.sent).toEqual([])
  })

  test('at most ALBUMS_REMEMBERED albums are remembered: the oldest is forgotten first', async () => {
    const h = harness()
    await h.file('image/png', 111, 'first')
    for (let i = 0; i < ALBUMS_REMEMBERED; i++) await h.file('image/png', 111, `album-${i}`)
    await h.file('image/png', 111, 'first')
    expect(h.sent).toHaveLength(ALBUMS_REMEMBERED + 2)
    await h.file('image/png', 111, `album-${ALBUMS_REMEMBERED - 1}`)
    expect(h.sent).toHaveLength(ALBUMS_REMEMBERED + 2)
  })
})
