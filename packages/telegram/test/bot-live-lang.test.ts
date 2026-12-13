import { describe, expect, test } from 'bun:test'
import { createBot } from '../src/bot'
import { langOf, t, type Lang } from '../src/i18n'

const BOT_INFO = {
  id: 1, is_bot: true, first_name: 'b', username: 'b', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false,
  can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false, can_manage_bots: false,
  supports_join_request_queries: false, can_connect_to_business_bots: false,
} as const

describe('langOf', () => {
  test('a fixed language is itself, a getter is read on every call', () => {
    let cur: Lang = 'en'
    expect(langOf('ko')).toBe('ko')
    const source = () => cur
    expect(langOf(source)).toBe('en')
    cur = 'ko'
    expect(langOf(source)).toBe('ko')
  })
})

describe('createBot reads the language on every update', () => {
  test('/help and a file reply answer in the language of the moment, with the bot built once', async () => {
    let cur: Lang = 'en'
    const sent: string[] = []
    const bot = createBot({
      token: '1:x', allowedChatIds: ['111'], lang: () => cur,
      onPhoto: () => {}, onConfirm: () => {}, onChoice: () => {}, onIbAction: () => {}, onStatus: () => {}, onOrders: () => {}, blocked: () => false,
    })
    bot.botInfo = BOT_INFO as never
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === 'sendMessage') sent.push(String((payload as { text: string }).text))
      return { ok: true, result: true } as never
    })
    const file = (id: number) =>
      bot.handleUpdate({ update_id: id, message: { message_id: id, date: 0, chat: { id: 111, type: 'private', first_name: 'u' }, document: { file_id: 'd', file_unique_id: 'du', mime_type: 'image/png' } } } as never)
    const help = (id: number) =>
      bot.handleUpdate({ update_id: id, message: { message_id: id, date: 0, chat: { id: 111, type: 'private', first_name: 'u' }, text: '/help', entities: [{ type: 'bot_command', offset: 0, length: 5 }] } } as never)
    await file(1)
    await help(2)
    cur = 'ko'
    await file(3)
    await help(4)
    expect(sent).toEqual([t('photo-as-file', 'en'), t('help', 'en'), t('photo-as-file', 'ko'), t('help', 'ko')])
    expect(t('photo-as-file', 'ko')).not.toBe(t('photo-as-file', 'en'))
  })
})
