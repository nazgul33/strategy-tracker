import { describe, test, expect } from 'bun:test'
import { buildIbOrdersKeyboard, createBot } from '../src/bot'

function harness(isBlocked = false, allowedChatIds = ['111']) {
  const log: string[] = []
  const bot = createBot({
    token: '1:x',
    allowedChatIds,
    onPhoto: () => void log.push('onPhoto'),
    onConfirm: (chatId, cbData, approved) => void log.push(`onConfirm ${chatId} ${cbData} ${approved}`),
    onChoice: (chatId, cbData) => void log.push(`onChoice ${chatId} ${cbData}`),
    onStatus: () => void log.push('onStatus'),
    onOrders: () => void log.push('onOrders'),
    onIbAction: (chatId, cbData) => void log.push(`onIbAction ${chatId} ${cbData}`),
    blocked: (chatId) => {
      log.push(`blocked ${chatId}`)
      return isBlocked
    },
  })
  bot.botInfo = { id: 1, is_bot: true, first_name: 'b', username: 'b' } as never
  bot.api.config.use(async (_prev, method) => {
    log.push(method)
    return { ok: true, result: true } as never
  })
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
  return { log, press }
}

describe('bot: an Infinite Buying button', () => {
  test('an `ib:` press reaches onIbAction', async () => {
    const h = harness()
    await h.press('ib:s:7:2026-12-08')
    expect(h.log).toEqual(['answerCallbackQuery', 'blocked 111', 'onIbAction 111 ib:s:7:2026-12-08'])
  })

  test('an `ib:` press in a blocked chat reaches nothing', async () => {
    const h = harness(true)
    await h.press('ib:s:7:2026-12-08')
    expect(h.log).toEqual(['answerCallbackQuery', 'blocked 111'])
  })
})

describe('buildIbOrdersKeyboard: the split rows', () => {
  test('one split is one row with one button', () => {
    expect(buildIbOrdersKeyboard(7, [{ effectiveOn: '2026-12-08', label: 'Split as assumed' }], null)).toEqual({
      inline_keyboard: [[{ text: 'Split as assumed', callback_data: 'ib:s:7:2026-12-08' }]],
    })
  })
})
