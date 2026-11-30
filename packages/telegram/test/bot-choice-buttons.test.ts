import { describe, test, expect, spyOn } from 'bun:test'
import { createBot } from '../src/bot'

const BOT_INFO = { id: 1, is_bot: true, first_name: 'b', username: 'b' } as never

// One shared log for the bot's API calls and the handlers, so the order of the two kinds can be read.
function harness(opts: { failEdit?: boolean; blocked?: boolean; onChoice?: () => void } = {}) {
  const log: string[] = []
  const payloads: { method: string; payload: Record<string, unknown> }[] = []
  const bot = createBot({
    token: '1:x',
    allowedChatIds: ['111'],
    onPhoto() {},
    onConfirm: (_c, cbData) => void log.push(`onConfirm ${cbData}`),
    onChoice: (_c, cbData) => {
      log.push(`onChoice ${cbData}`)
      opts.onChoice?.()
    },
    onIbAction: (_c, cbData) => void log.push(`onIbAction ${cbData}`),
    onStatus() {},
    onOrders() {},
    blocked: () => opts.blocked ?? false,
  })
  bot.botInfo = BOT_INFO
  bot.api.config.use(async (_prev, method, payload) => {
    log.push(method)
    payloads.push({ method, payload: payload as Record<string, unknown> })
    if (method === 'editMessageReplyMarkup' && opts.failEdit) throw new Error('message is not modified')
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
  return { log, payloads, press }
}

describe('a pressed strategy question loses its buttons', () => {
  test('the keyboard of the pressed message is taken off after the callback is answered and before the choice is handled', async () => {
    const h = harness()
    await h.press('cs:5:i')
    expect(h.log).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup', 'onChoice cs:5:i'])
    const edit = h.payloads.find((p) => p.method === 'editMessageReplyMarkup')!
    expect(edit.payload).toMatchObject({ chat_id: 111, message_id: 3 })
    expect(edit.payload.reply_markup).toBeUndefined()
  })

  test.each(['cs:5:m', 'cs:5:v', 'cs:5:i', 'cs:5:x', 'cs:5:b', 'cs:5:q', 'cs:99:v', 'cs:x', 'cs:'])('%s: every cs: press, an unknown letter or an old question included', async (data) => {
    const h = harness()
    await h.press(data)
    expect(h.log).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup', `onChoice ${data}`])
  })

  test('a failed removal is logged and the choice is still handled once', async () => {
    const h = harness({ failEdit: true })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await h.press('cs:5:v')
      expect(h.log).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup', 'onChoice cs:5:v'])
      expect(errors).toHaveBeenCalledTimes(1)
      expect(String(errors.mock.calls[0]![0])).toContain('[bot]')
      expect(String(errors.mock.calls[0]![1] ?? errors.mock.calls[0]![0])).toContain('message is not modified')
    } finally {
      errors.mockRestore()
    }
  })

  test('the buttons come off while a photo is parked too (a cs: press is never held back)', async () => {
    const h = harness({ blocked: true })
    await h.press('cs:5:x')
    expect(h.log).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup', 'onChoice cs:5:x'])
  })

  test('a press of an ib:, yes: or no: button removes no keyboard', async () => {
    const h = harness()
    await h.press('ib:f:7:2026-12-08')
    await h.press('yes:9')
    await h.press('no:9')
    await h.press('cs5')
    expect(h.log).toEqual([
      'answerCallbackQuery', 'onIbAction ib:f:7:2026-12-08',
      'answerCallbackQuery', 'onConfirm yes:9',
      'answerCallbackQuery', 'onConfirm no:9',
      'answerCallbackQuery', 'onConfirm cs5',
    ])
  })

  test('a chat that is not allowed has nothing removed', async () => {
    const h = harness()
    await h.press('cs:5:v', 222)
    expect(h.log).toEqual([])
  })
})
