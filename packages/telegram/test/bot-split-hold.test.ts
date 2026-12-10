import { describe, expect, test } from 'bun:test'
import { createBot } from '../src/bot'

const BOT_INFO = { id: 1, is_bot: true, first_name: 'b', username: 'b' } as never

function harness(opts: { blocked?: boolean; withHandler?: boolean } = {}) {
  const log: string[] = []
  const bot = createBot({
    token: '1:x',
    allowedChatIds: ['111'],
    onPhoto() {},
    onConfirm: (_c, cbData) => void log.push(`onConfirm ${cbData}`),
    onChoice: (_c, cbData) => void log.push(`onChoice ${cbData}`),
    onIbAction: (_c, cbData) => void log.push(`onIbAction ${cbData}`),
    ...(opts.withHandler === false ? {} : { onSplitHold: (chat: string, cbData: string) => void log.push(`onSplitHold ${chat} ${cbData}`) }),
    onStatus() {},
    onOrders() {},
    blocked: () => opts.blocked ?? false,
  })
  bot.botInfo = BOT_INFO
  bot.api.config.use(async (_prev, method) => {
    log.push(method)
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

describe('a pressed split hold button', () => {
  test('an sp: press reaches onSplitHold, and is not a confirm', async () => {
    const h = harness()
    await h.press('sp:c:7:2027-03-15:2500')
    await h.press('sp:n:7:2027-03-15')
    expect(h.log).toEqual([
      'answerCallbackQuery', 'onSplitHold 111 sp:c:7:2027-03-15:2500',
      'answerCallbackQuery', 'onSplitHold 111 sp:n:7:2027-03-15',
    ])
  })

  test('a press while a screenshot is parked does nothing else', async () => {
    const h = harness({ blocked: true })
    await h.press('sp:c:7:2027-03-15:2500')
    expect(h.log).toEqual(['answerCallbackQuery'])
  })

  test('a chat that is not allowed is ignored', async () => {
    const h = harness()
    await h.press('sp:c:7:2027-03-15:2500', 222)
    expect(h.log).toEqual([])
  })

  test('without a handler the press is dropped, not booked as a confirm', async () => {
    const h = harness({ withHandler: false })
    await h.press('sp:c:7:2027-03-15:2500')
    expect(h.log).toEqual(['answerCallbackQuery'])
  })
})
