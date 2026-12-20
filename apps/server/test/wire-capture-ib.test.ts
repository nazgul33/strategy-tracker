import { describe, expect, test } from 'bun:test'
import { defaultIbSettings } from '@st/strategies/infinite-buying'
import { t } from '@st/telegram/i18n'
import { PNG_B64, makeCapture } from './wire-capture-fakes'

const TQQQ_BUY = (async () => ({
  ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills: [{ side: 'buy', ticker: 'TQQQ', shares: 3, price: '45.15', date: '2026-11-10' }] }) } }] }),
})) as unknown as typeof fetch

async function withIbRun(lang: 'en' | 'ko' = 'en') {
  const h = makeCapture({ fetchImpl: TQQQ_BUY, lang })
  const id = await h.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 2_000_000), ticker: 'TQQQ', name: 'I', costPpm: 0, startDate: '2026-11-01' })
  return { h, id }
}

describe('a Telegram photo pinned to an IB run', () => {
  test('is answered with the IB message as plain text, and takes the fill in as waiting', async () => {
    const { h, id } = await withIbRun()
    await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, `#${id}`, 10)
    expect(h.sent).toEqual([{
      chatId: '777',
      text: `IB run #${id} TQQQ: fills waiting: 1. Confirm on the run's Pending tab in the web app.\nOf those: 1 on a day with no orders.`,
      extra: { reply_parameters: { message_id: 10, allow_sending_without_reply: true } },
    }])
    expect(h.ib.pending.map((p) => [p.runId, p.status])).toEqual([[id, 'pending']])
    expect(h.ib.fills).toEqual([])
  })

  test('the same photo again says it was already taken in, in Korean when the bot speaks Korean', async () => {
    const { h, id } = await withIbRun('ko')
    await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, `#${id}`, 10)
    await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' }, `#${id}`, 11)
    expect(h.sent.map((m) => m.text).at(-1)).toBe(t('ib-capture-duplicate', 'ko', { id, ticker: 'TQQQ' }))
    expect(h.ib.pending).toHaveLength(1)
  })
})

describe('the strategy label of the no-run and ambiguous lines', () => {
  test('each strategy has its own key, and ib reads IB in both languages', () => {
    expect(t('capture-choice-ib', 'en')).toBe('IB')
    expect(t('capture-choice-ib', 'ko')).toBe('IB')
    expect(t('capture-no-run', 'en', { ticker: 'TQQQ', strategy: t('capture-choice-ib', 'en') })).toBe('No active IB run for TQQQ — use /capture <runId> to pick one.')
  })
})
