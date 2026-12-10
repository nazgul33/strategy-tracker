import { describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import type { RefusalAnswer } from '../src/pipeline/split-calendar-refusal'
import { makeSplitCalendarActions } from '../src/wire/split-calendar-actions'

const TOKEN = 'abcdef012345'

function setup(answer: RefusalAnswer | Error, lang: 'en' | 'ko' = 'en') {
  const asked: [string, string][] = []
  const sent: [string, string][] = []
  const actions = makeSplitCalendarActions({
    answer: async (token, kind) => {
      asked.push([token, kind])
      if (answer instanceof Error) throw answer
      return answer
    },
    send: async (chat, text) => { sent.push([chat, text]) },
    lang,
  })
  return { actions, asked, sent }
}

describe('the split calendar buttons', () => {
  test.each<[string, RefusalAnswer, string]>([
    ['sc:a:' + TOKEN, { result: 'accepted', missing: 8 }, t('calendar-refusal-accepted', 'en', { missing: 8 })],
    ['sc:a:' + TOKEN, { result: 'accepted-later' }, t('calendar-refusal-accepted-later', 'en')],
    ['sc:k:' + TOKEN, { result: 'kept' }, t('calendar-refusal-kept', 'en')],
    ['sc:k:' + TOKEN, { result: 'stale', none: true }, t('calendar-refusal-stale', 'en', { state: t('calendar-refusal-stale-none', 'en') })],
    ['sc:a:' + TOKEN, { result: 'stale', none: false }, t('calendar-refusal-stale', 'en', { state: t('calendar-refusal-stale-newer', 'en') })],
  ])('each answer replies its text in the pressing chat: %s %j', async (data, answer, reply) => {
    const s = setup(answer)
    await s.actions.onSplitCalendarAnswer('42', data)
    expect(s.asked).toEqual([[TOKEN, data[3] === 'a' ? 'accept' : 'keep']])
    expect(s.sent).toEqual([['42', reply]])
  })

  test('the reply follows the language', async () => {
    const s = setup({ result: 'kept' }, 'ko')
    await s.actions.onSplitCalendarAnswer('42', `sc:k:${TOKEN}`)
    expect(s.sent).toEqual([['42', t('calendar-refusal-kept', 'ko')]])
  })

  test('bad data does nothing', async () => {
    const s = setup({ result: 'kept' })
    for (const data of ['', 'sc:', 'sc:a:', 'sc:x:' + TOKEN, 'sc:a:ABCDEF012345', 'sc:a:abcdef01234', 'sc:a:abcdef0123456', 'sc:a:' + TOKEN + ':1', 'cs:5:i']) {
      await s.actions.onSplitCalendarAnswer('42', data)
    }
    expect(s.asked).toEqual([])
    expect(s.sent).toEqual([])
  })

  test('a failure is logged and never thrown', async () => {
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const s = setup(new Error('db down'))
      await s.actions.onSplitCalendarAnswer('42', `sc:a:${TOKEN}`)
      expect(s.sent).toEqual([])
      expect(error.mock.calls.map((c) => c.join(' '))).toEqual(['[split-calendar] answer failed: Error: db down'])
    } finally {
      error.mockRestore()
    }
  })
})
