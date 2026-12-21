import { describe, test, expect } from 'bun:test'
import { createBot } from '../src/bot'

const BOT_INFO = { id: 1, is_bot: true, first_name: 'b', username: 'b' } as never

function harness(opts: { withHandler?: boolean } = {}) {
  const log: string[] = []
  const bot = createBot({
    token: '1:x',
    allowedChatIds: ['111'],
    onPhoto() {},
    onConfirm: (_c, cbData) => void log.push(`onConfirm ${cbData}`),
    onChoice() {},
    onIbAction() {},
    ...(opts.withHandler === false ? {} : { onBrokerAction: (chat: string, cbData: string) => void log.push(`onBrokerAction ${chat} ${cbData}`) }),
    onStatus() {},
    onOrders() {},
    blocked: () => true,
  })
  bot.botInfo = BOT_INFO
  bot.api.config.use(async (_prev, method) => {
    log.push(method)
    return { ok: true, result: true } as never
  })
  const press = (data: string) =>
    bot.handleUpdate({
      update_id: 1,
      callback_query: {
        id: 'cb1', from: { id: 5, is_bot: false, first_name: 'u' }, chat_instance: 'ci', data,
        message: { message_id: 3, date: 0, chat: { id: 111, type: 'private', first_name: 'u' } },
      },
    } as never)
  return { log, press }
}

describe('a pressed broker routing question', () => {
  test('a bk: press takes the keyboard off and reaches onBrokerAction even when the chat is blocked', async () => {
    const h = harness()
    await h.press('bk:f:41:7')
    expect(h.log).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup', 'onBrokerAction 111 bk:f:41:7'])
  })

  test('a bk: press with no onBrokerAction does nothing else', async () => {
    const h = harness({ withHandler: false })
    await h.press('bk:f:41:7')
    expect(h.log.some((l) => l.startsWith('onConfirm'))).toBe(false)
  })
})
