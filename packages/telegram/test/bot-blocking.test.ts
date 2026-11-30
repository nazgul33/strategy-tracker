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

function harness(isBlocked: boolean) {
  const log: string[] = []
  const calls: string[] = []
  const bot = createBot({
    token: '1:x',
    allowedChatIds: ['111'],
    onPhoto: () => void log.push('onPhoto'),
    onConfirm: () => void log.push('onConfirm'),
    onChoice: () => void log.push('onChoice'),
    onIbAction: () => void log.push('onIbAction'),
    onStatus: () => void log.push('onStatus'),
    onOrders: () => void log.push('onOrders'),
    blocked: (chatId) => {
      log.push(`blocked:${chatId}`)
      return isBlocked
    },
  })
  bot.botInfo = BOT_INFO as never
  bot.api.config.use(async (_prev, method) => {
    calls.push(method)
    if (method === 'getFile') return { ok: true, result: { file_id: 'f', file_unique_id: 'u', file_path: 'p.jpg' } } as never
    return { ok: true, result: true } as never
  })
  const message = (extra: Record<string, unknown>, chat = 111, id = 1) =>
    bot.handleUpdate({ update_id: id, message: { message_id: id, date: 0, chat: { id: chat, type: 'private', first_name: 'u' }, ...extra } } as never)
  const text = (body: string, chat = 111) =>
    message({ text: body, ...(body.startsWith('/') ? { entities: [{ type: 'bot_command', offset: 0, length: body.length }] } : {}) }, chat)
  const press = (data: string, chat = 111) =>
    bot.handleUpdate({
      update_id: 1,
      callback_query: {
        id: 'cb1',
        from: { id: 5, is_bot: false, first_name: 'u' },
        chat_instance: 'ci',
        data,
        message: { message_id: 3, date: 0, chat: { id: chat, type: 'private', first_name: 'u' } },
      },
    } as never)
  return { log, calls, message, text, press }
}

describe('blocked: the chat has a screenshot parked', () => {
  test.each(['/start', '/status', '/orders', '/help', '/nope', 'hello'])('%s asks blocked first and does nothing when it answers true', async (body) => {
    const h = harness(true)
    await h.text(body)
    expect(h.log).toEqual(['blocked:111'])
    expect(h.calls).toEqual([])
  })

  test('a sticker and a file ask blocked too', async () => {
    const h = harness(true)
    await h.message({ sticker: { file_id: 's', file_unique_id: 'su', type: 'regular', width: 1, height: 1, is_animated: false, is_video: false } }, 111, 1)
    await h.message({ document: { file_id: 'd', file_unique_id: 'du' } }, 111, 2)
    expect(h.log).toEqual(['blocked:111', 'blocked:111'])
    expect(h.calls).toEqual([])
  })

  test('a yes: press asks blocked first; blocked -> onConfirm is not called, the callback is still answered', async () => {
    const h = harness(true)
    await h.press('yes:9')
    await h.press('no:9')
    expect(h.log).toEqual(['blocked:111', 'blocked:111'])
    expect(h.calls).toEqual(['answerCallbackQuery', 'answerCallbackQuery'])
  })

  test('a photo and a cs: press never ask blocked', async () => {
    const h = harness(true)
    const download = spyOn(globalThis, 'fetch').mockImplementation((async () => new Response(new Uint8Array([1]))) as never)
    try {
      await h.message({ photo: [{ file_id: 'f', file_unique_id: 'u', width: 1, height: 1 }] })
      await h.press('cs:5:v')
    } finally {
      download.mockRestore()
    }
    expect(h.log).toEqual(['onPhoto', 'onChoice'])
    expect(h.calls).toEqual(['getFile', 'answerCallbackQuery', 'editMessageReplyMarkup'])
  })
})

describe('blocked: nothing is parked', () => {
  test('/status reaches onStatus and plain text reaches nothing', async () => {
    const h = harness(false)
    await h.text('/status')
    await h.text('hello')
    expect(h.log).toEqual(['blocked:111', 'onStatus', 'blocked:111'])
    expect(h.calls).toEqual([])
  })

  test('/orders reaches onOrders and a yes: press reaches onConfirm', async () => {
    const h = harness(false)
    await h.text('/orders')
    await h.press('yes:9')
    expect(h.log).toEqual(['blocked:111', 'onOrders', 'blocked:111', 'onConfirm'])
  })

  test('a chat that is not allowed never reaches blocked', async () => {
    const h = harness(true)
    await h.text('/status', 222)
    await h.text('hello', 222)
    await h.press('yes:9', 222)
    expect(h.log).toEqual([])
    expect(h.calls).toEqual([])
  })
})
