import { expect, test } from 'bun:test'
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
} as const

async function send(body: string, chat: number) {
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
    blocked: () => {
      log.push('blocked')
      return false
    },
  })
  bot.botInfo = BOT_INFO as never
  bot.api.config.use(async (_prev, method) => {
    calls.push(method)
    return { ok: true, result: true } as never
  })
  await bot.handleUpdate({
    update_id: 1,
    message: {
      message_id: 1,
      date: 0,
      chat: { id: chat, type: 'private', first_name: 'u' },
      text: body,
      entities: [{ type: 'bot_command', offset: 0, length: body.length }],
    },
  } as never)
  return { log, calls }
}

test.each(['/start', '/status', '/orders', '/help'])('%s from a chat that is not allowed calls no handler, never asks blocked and sends nothing', async (body) => {
  expect(await send(body, 222)).toEqual({ log: [], calls: [] })
})

test.each([
  ['/start', ['blocked'], ['sendMessage']],
  ['/status', ['blocked', 'onStatus'], []],
  ['/orders', ['blocked', 'onOrders'], []],
  ['/help', ['blocked'], ['sendMessage']],
])('%s from the allowed chat is answered', async (body, log, calls) => {
  expect(await send(body, 111)).toEqual({ log, calls })
})
