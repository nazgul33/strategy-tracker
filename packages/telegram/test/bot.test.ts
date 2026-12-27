import { describe, test, expect, spyOn } from 'bun:test'
import { buildChoiceKeyboard, createBot } from '../src/bot'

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
} as const

/** `parked`: `blocked` answers true; `bare`: the optional button handlers are not given. */
function harness(opts: { parked?: boolean; bare?: boolean; failAnswer?: boolean; failEdit?: boolean } = {}) {
  // One shared log for the bot's API calls, `blocked` and the handlers, so the order of the three can be read.
  const log: string[] = []
  const payloads: { method: string; payload: unknown }[] = []
  const photos: unknown[][] = []
  const optional = opts.bare ? {} : {
    onSplitHold: (chat: string, cbData: string) => void log.push(`onSplitHold ${chat} ${cbData}`),
    onSplitCalendarAnswer: (chat: string, cbData: string) => void log.push(`onSplitCalendarAnswer ${chat} ${cbData}`),
    onBrokerAction: (chat: string, cbData: string) => void log.push(`onBrokerAction ${chat} ${cbData}`),
  }
  const bot = createBot({
    token: '1:x',
    allowedChatIds: ['111'],
    fetchImpl: (async () => new Response(new Uint8Array([1, 2, 3]))) as unknown as typeof fetch,
    onPhoto: (...args) => {
      log.push('onPhoto')
      photos.push(args)
    },
    onConfirm: (chat, cbData, approved) => void log.push(`onConfirm ${chat} ${cbData} ${approved}`),
    onChoice: (chat, cbData) => void log.push(`onChoice ${chat} ${cbData}`),
    onIbAction: (chat, cbData) => void log.push(`onIbAction ${chat} ${cbData}`),
    ...optional,
    onStatus: () => void log.push('onStatus'),
    onOrders: () => void log.push('onOrders'),
    blocked: (chatId) => {
      log.push(`blocked ${chatId}`)
      return opts.parked ?? false
    },
  })
  bot.botInfo = BOT_INFO as never
  bot.api.config.use(async (_prev, method, payload) => {
    log.push(method)
    payloads.push({ method, payload })
    if (method === 'answerCallbackQuery' && opts.failAnswer) throw new Error('expired query')
    if (method === 'editMessageReplyMarkup' && opts.failEdit) throw new Error('message is not modified')
    if (method === 'getFile') return { ok: true, result: { file_id: 'f2', file_unique_id: 'u2', file_path: 'photos/p.jpg' } } as never
    return { ok: true, result: true } as never
  })
  const message = (extra: Record<string, unknown>, chat = 111, id = 1) =>
    bot.handleUpdate({ update_id: id, message: { message_id: id, date: 0, chat: { id: chat, type: 'private', first_name: 'u' }, ...extra } } as never)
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
  return { log, payloads, photos, message, press }
}

const text = (body: string) =>
  ({ text: body, ...(body.startsWith('/') ? { entities: [{ type: 'bot_command', offset: 0, length: body.length }] } : {}) })
const PHOTO = { photo: [{ file_id: 'f1', file_unique_id: 'u1', width: 1, height: 1 }, { file_id: 'f2', file_unique_id: 'u2', width: 2, height: 2 }] }
const STICKER = { sticker: { file_id: 's', file_unique_id: 'su', type: 'regular', width: 1, height: 1, is_animated: false, is_video: false } }
const file = (mimeType?: string) => ({ document: { file_id: 'd', file_unique_id: 'du', ...(mimeType === undefined ? {} : { mime_type: mimeType }) } })

// `ownsButtons`: the press takes its keyboard off and is handled even while a screenshot is parked; any other waits for `blocked`.
const PRESSES: [data: string, handled: string, ownsButtons: boolean][] = [
  ['yes:9', 'onConfirm 111 yes:9 true', false],
  ['no:9', 'onConfirm 111 no:9 false', false],
  ['cs5', 'onConfirm 111 cs5 false', false],
  ['ib:s:7:2026-12-08', 'onIbAction 111 ib:s:7:2026-12-08', false],
  ['sp:c:7:2027-03-15:2500', 'onSplitHold 111 sp:c:7:2027-03-15:2500', false],
  ['sp:n:7:2027-03-15', 'onSplitHold 111 sp:n:7:2027-03-15', false],
  ['cs:5:v', 'onChoice 111 cs:5:v', true],
  ['sc:a:abcdef012345', 'onSplitCalendarAnswer 111 sc:a:abcdef012345', true],
  ['sc:k:abcdef012345', 'onSplitCalendarAnswer 111 sc:k:abcdef012345', true],
  ['bk:f:41:7', 'onBrokerAction 111 bk:f:41:7', true],
]

describe('a pressed button', () => {
  test.each(PRESSES)('%s is answered first, then reaches its handler', async (data, handled, ownsButtons) => {
    for (const parked of [false, true]) {
      const h = harness({ parked })
      await h.press(data)
      const after = ownsButtons ? ['editMessageReplyMarkup', handled] : ['blocked 111', ...(parked ? [] : [handled])]
      expect(h.log, `parked ${parked}`).toEqual(['answerCallbackQuery', ...after])
      expect(h.payloads[0]!.payload).toMatchObject({ callback_query_id: 'cb1' })
      if (!ownsButtons) continue
      const edit = h.payloads[1]!.payload as Record<string, unknown>
      expect(edit).toMatchObject({ chat_id: 111, message_id: 3 })
      expect(edit.reply_markup).toBeUndefined()
    }
  })

  // Without its handler a press is dropped, never booked as a confirm.
  test.each([
    ['sp:c:7:2027-03-15:2500', ['answerCallbackQuery', 'blocked 111']],
    ['sc:a:abcdef012345', ['answerCallbackQuery', 'editMessageReplyMarkup']],
    ['bk:f:41:7', ['answerCallbackQuery', 'editMessageReplyMarkup']],
  ])('%s without a handler reaches no other one', async (data, log) => {
    const h = harness({ bare: true })
    await h.press(data)
    expect(h.log).toEqual(log)
  })

  test.each([
    ['cs:5:v', 'onChoice 111 cs:5:v', '[bot] removing the strategy question buttons failed:'],
    ['sc:k:abcdef012345', 'onSplitCalendarAnswer 111 sc:k:abcdef012345', '[bot] removing the split calendar question buttons failed:'],
  ])('%s: a failed removal of the buttons is logged and the press is still handled once', async (data, handled, line) => {
    const h = harness({ failEdit: true })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await h.press(data)
      expect(h.log).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup', handled])
      expect(errors.mock.calls).toEqual([[line, expect.stringContaining('message is not modified')]])
    } finally {
      errors.mockRestore()
    }
  })

  test('a failed answerCallbackQuery is logged and onConfirm still runs', async () => {
    const h = harness({ failAnswer: true })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await h.press('yes:9')
      expect(h.log).toEqual(['answerCallbackQuery', 'blocked 111', 'onConfirm 111 yes:9 true'])
      expect(errors).toHaveBeenCalled()
    } finally {
      errors.mockRestore()
    }
  })

  test('a handler error is logged and long polling keeps handling the next update', async () => {
    const seen: string[] = []
    const bot = createBot({
      token: '1:x',
      allowedChatIds: ['111'],
      onPhoto() {},
      onConfirm: (_chatId, cbData) => {
        seen.push(cbData)
        if (cbData === 'yes:1') throw new Error('boom')
      },
      onChoice() {},
      onIbAction() {},
      onStatus() {},
      onOrders() {},
      blocked: () => false,
    })
    bot.botInfo = BOT_INFO as never
    const update = (id: number, data: string) => ({
      update_id: id,
      callback_query: {
        id: `cb${id}`,
        from: { id: 5, is_bot: false, first_name: 'u' },
        chat_instance: 'ci',
        data,
        message: { message_id: 3, date: 0, chat: { id: 111, type: 'private', first_name: 'u' } },
      },
    })
    let polls = 0
    bot.api.config.use(async (_prev, method) => {
      if (method !== 'getUpdates') return { ok: true, result: true } as never
      polls++
      if (polls === 1) return { ok: true, result: [update(1, 'yes:1'), update(2, 'yes:2')] } as never
      await bot.stop()
      return { ok: true, result: [] } as never
    })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await bot.start()
      expect(seen).toEqual(['yes:1', 'yes:2'])
      expect(errors.mock.calls).toEqual([['[bot] update failed:', 'Error: boom']])
    } finally {
      errors.mockRestore()
    }
  })
})

test('a chat that is not allowed reaches nothing: no handler, no blocked, no API call', async () => {
  const h = harness({ parked: true })
  for (const m of [text('/status'), text('hello'), file('image/png'), PHOTO]) await h.message(m, 222)
  await h.press('yes:9', 222)
  await h.press('sc:a:abcdef012345', 222)
  expect(h.log).toEqual([])
})

describe('a message while a screenshot may be parked', () => {
  test.each([
    ['/start', text('/start'), ['sendMessage']],
    ['/status', text('/status'), ['onStatus']],
    ['/orders', text('/orders'), ['onOrders']],
    ['/help', text('/help'), ['sendMessage']],
    ['plain text', text('hello'), []],
    ['a sticker', STICKER, []],
    ['a file with no mime_type', file(), []],
    ['an image file', file('image/png'), ['sendMessage']],
  ])('%s asks blocked first and does nothing more when it answers true', async (_name, body, whenFree) => {
    for (const parked of [false, true]) {
      const h = harness({ parked })
      await h.message(body)
      expect(h.log, `parked ${parked}`).toEqual(['blocked 111', ...(parked ? [] : whenFree)])
    }
  })

  test('a photo never asks blocked and reaches onPhoto with its caption and its message id', async () => {
    const h = harness({ parked: true })
    await h.message({ ...PHOTO, caption: '#7' }, 111, 42)
    await h.message(PHOTO, 111, 43)
    const image = { base64: Buffer.from([1, 2, 3]).toString('base64'), mime: 'image/jpeg' }
    expect(h.photos).toEqual([['111', image, '#7', 42], ['111', image, undefined, 43]])
    expect(h.log).toEqual(['getFile', 'onPhoto', 'getFile', 'onPhoto'])
  })
})

test('buildChoiceKeyboard makes two rows: Mean reversion, VR, IB; then Cancel', () => {
  expect(buildChoiceKeyboard('42', { mr: 'A', vr: 'B', ib: 'C', cancel: 'D' })).toEqual({
    inline_keyboard: [
      [
        { text: 'A', callback_data: 'cs:42:m' },
        { text: 'B', callback_data: 'cs:42:v' },
        { text: 'C', callback_data: 'cs:42:i' },
      ],
      [{ text: 'D', callback_data: 'cs:42:x' }],
    ],
  })
})
