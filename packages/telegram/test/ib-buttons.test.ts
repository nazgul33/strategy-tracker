import { describe, test, expect } from 'bun:test'
import { buildIbOrdersKeyboard, createBot } from '../src/bot'
import { t, type MsgKey } from '../src/i18n'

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

  test('any data that starts with `ib:` is handed over as it is', async () => {
    const h = harness()
    await h.press('ib:x:1')
    await h.press('ib:')
    expect(h.log.filter((l) => l.startsWith('on'))).toEqual(['onIbAction 111 ib:x:1', 'onIbAction 111 ib:'])
  })

  test('an `ib:` press in a blocked chat reaches nothing', async () => {
    const h = harness(true)
    await h.press('ib:s:7:2026-12-08')
    expect(h.log).toEqual(['answerCallbackQuery', 'blocked 111'])
  })

  test('an `ib:` press in a chat that is not allowed reaches nothing', async () => {
    const h = harness()
    await h.press('ib:s:7:2026-12-08', 222)
    expect(h.log).toEqual([])
  })

  test('yes/no and cs presses are routed as before', async () => {
    const h = harness()
    await h.press('yes:9')
    await h.press('no:9')
    await h.press('cs:5:v')
    expect(h.log).toEqual([
      'answerCallbackQuery', 'blocked 111', 'onConfirm 111 yes:9 true',
      'answerCallbackQuery', 'blocked 111', 'onConfirm 111 no:9 false',
      'answerCallbackQuery', 'editMessageReplyMarkup', 'onChoice 111 cs:5:v',
    ])
  })

  test('in a blocked chat a cs press still reaches onChoice and a yes press reaches nothing', async () => {
    const h = harness(true)
    await h.press('cs:5:v')
    await h.press('yes:9')
    expect(h.log).toEqual(['answerCallbackQuery', 'editMessageReplyMarkup', 'onChoice 111 cs:5:v', 'answerCallbackQuery', 'blocked 111'])
  })

  test('data that only resembles the prefix still goes to onConfirm', async () => {
    const h = harness()
    await h.press('ib5')
    await h.press('ibs:1')
    expect(h.log.filter((l) => l.startsWith('on'))).toEqual(['onConfirm 111 ib5 false', 'onConfirm 111 ibs:1 false'])
  })
})

describe('buildIbOrdersKeyboard: the split rows', () => {
  test('one split is one row with one button', () => {
    expect(buildIbOrdersKeyboard(7, [{ effectiveOn: '2026-12-08', label: 'Split as assumed' }], null)).toEqual({
      inline_keyboard: [[{ text: 'Split as assumed', callback_data: 'ib:s:7:2026-12-08' }]],
    })
  })

  test('several splits get a row each, in the order given', () => {
    const splits = [{ effectiveOn: '2026-12-03', label: 'A' }, { effectiveOn: '2026-12-08', label: 'B' }]
    expect(buildIbOrdersKeyboard(200001, splits, null)).toEqual({
      inline_keyboard: [
        [{ text: 'A', callback_data: 'ib:s:200001:2026-12-03' }],
        [{ text: 'B', callback_data: 'ib:s:200001:2026-12-08' }],
      ],
    })
  })

  test('the callback data stays within 64 bytes for the largest run id', () => {
    const [[button]] = buildIbOrdersKeyboard(2_147_483_647, [{ effectiveOn: '2026-12-08', label: 'x' }], null).inline_keyboard
    expect(Buffer.byteLength(button!.callback_data, 'utf8')).toBeLessThanOrEqual(64)
  })
})

describe('the texts of the split button and its answers', () => {
  const split = { name: 'Tq', ticker: 'TQQQ', num: 2, den: 1, date: '2026-12-08' }
  test.each<[MsgKey, Record<string, string | number>, string, string]>([
    ['ib-btn-split-assumed', {}, 'Split as assumed', '가정대로 분할'],
    ['ib-btn-split-assumed-dated', { date: '2026-12-08' }, 'Split as assumed (2026-12-08)', '가정대로 분할 (2026-12-08)'],
    [
      'ib-split-confirmed', split,
      'Tq  TQQQ — The 2-for-1 split of 2026-12-08 is booked as assumed. No figure changes.',
      'Tq  TQQQ — 2026-12-08의 2대 1 분할을 가정대로 기록했습니다. 수치는 바뀌지 않습니다.',
    ],
    ['ib-split-already', {}, 'That split is already answered.', '이미 답한 분할입니다.'],
    ['ib-split-gone', {}, 'There is no such split to answer any more.', '답할 분할이 더 이상 없습니다.'],
    ['ib-action-failed', {}, 'That did not work. Answer on the run page.', '처리하지 못했습니다. 런 페이지에서 답하세요.'],
  ])('%s', (key, params, en, ko) => {
    expect(t(key, 'en', params)).toBe(en)
    expect(t(key, 'ko', params)).toBe(ko)
  })
})
