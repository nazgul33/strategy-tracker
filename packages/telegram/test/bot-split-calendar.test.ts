import { describe, test, expect, spyOn } from 'bun:test'
import { createBot } from '../src/bot'

const BOT_INFO = { id: 1, is_bot: true, first_name: 'b', username: 'b' } as never

function harness(opts: { failEdit?: boolean; blocked?: boolean; withHandler?: boolean } = {}) {
  const log: string[] = []
  const bot = createBot({
    token: '1:x',
    allowedChatIds: ['111'],
    onPhoto() {},
    onConfirm: (_c, cbData) => void log.push(`onConfirm ${cbData}`),
    onChoice: (_c, cbData) => void log.push(`onChoice ${cbData}`),
    onIbAction: (_c, cbData) => void log.push(`onIbAction ${cbData}`),
    ...(opts.withHandler === false ? {} : { onSplitCalendarAnswer: (chat: string, cbData: string) => void log.push(`onSplitCalendarAnswer ${chat} ${cbData}`) }),
    onStatus() {},
    onOrders() {},
    blocked: () => opts.blocked ?? false,
  })
  bot.botInfo = BOT_INFO
  bot.api.config.use(async (_prev, method) => {
    log.push(method)
    if (method === 'editMessageReplyMarkup' && opts.failEdit) throw new Error('message is not modified')
    return { ok: true, result: true } as never
  })
  const press = (data: string, chat = 111) =>
    bot.handleUpdate({
      update_id: 1,
      callback_query: {
        id: 'cb1', from: { id: 5, is_bot: false, first_name: 'u' }, chat_instance: 'ci', data,
        message: { message_id: 3, date: 0, chat: { id: chat, type: 'private', first_name: 'u' } },
      },
    } as never)
  return { log, press }
}

describe('a pressed split calendar question', () => {
  test('an sc: press takes the buttons off, then calls onSplitCalendarAnswer, even while a screenshot is parked', async () => {
    for (const blocked of [false, true]) {
      const h = harness({ blocked })
      await h.press('sc:a:abcdef012345')
      await h.press('sc:k:abcdef012345')
      expect(h.log).toEqual([
        'answerCallbackQuery', 'editMessageReplyMarkup', 'onSplitCalendarAnswer 111 sc:a:abcdef012345',
        'answerCallbackQuery', 'editMessageReplyMarkup', 'onSplitCalendarAnswer 111 sc:k:abcdef012345',
      ])
    }
  })

  test('a failed removal is logged and the answer is still handled once', async () => {
    const h = harness({ failEdit: true })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await h.press('sc:k:abcdef012345')
      expect(h.log).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup', 'onSplitCalendarAnswer 111 sc:k:abcdef012345'])
      expect(errors.mock.calls.map((c) => String(c[0]))).toEqual(['[bot] removing the split calendar question buttons failed:'])
    } finally {
      errors.mockRestore()
    }
  })

  test('without a handler a press only loses its buttons; a chat that is not allowed has nothing', async () => {
    const h = harness({ withHandler: false })
    await h.press('sc:a:abcdef012345')
    await h.press('sc:a:abcdef012345', 222)
    expect(h.log).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup'])
  })
})
