import { describe, expect, test } from 'bun:test'
import { t, type Lang } from '@st/telegram/i18n'
import { PNG_B64, activeRun, makeCapture } from './wire-capture-fakes'
import { asker } from './wire-capture-question-fixture'

// The language is read on every handler call: a getter that turns from en to ko between two actions changes the second reply, with nothing rebuilt.
const live = (): { get(): Lang; set(l: Lang): void } => {
  let cur: Lang = 'en'
  return { get: () => cur, set: (l) => void (cur = l) }
}

describe('the capture handlers read the language on every call', () => {
  test('/status and /orders answer in the language of the moment', async () => {
    const lang = live()
    const h = makeCapture({ runs: [], lang: lang.get })
    await h.handlers.onStatus('777')
    lang.set('ko')
    await h.handlers.onStatus('777')
    await h.handlers.onOrders('777')
    expect(h.sent[0]!.text).toBe(t('no-runs', 'en'))
    expect(h.sent[1]!.text).toBe(t('no-runs', 'ko'))
    expect(h.sent[2]!.text).toBe(t('no-orders', 'ko', { date: '2026-11-10' }))
    expect(h.sent[1]!.text).not.toBe(h.sent[0]!.text)
  })

  test('the strategy question and its buttons follow the language', async () => {
    const lang = live()
    const a = await asker({ lang: lang.get })
    await a.photo(10)
    lang.set('ko')
    await a.photo(11)
    await a.press('cs:1:x')
    const buttons = (i: number) => (a.sent[i]!.extra!.reply_markup as { inline_keyboard: { text: string }[][] }).inline_keyboard
    expect(a.sent[0]!.text).toBe(t('capture-choice-question', 'en'))
    expect(buttons(0)[1]![0]!.text).toBe(t('capture-choice-cancel', 'en'))
    // the cancel answer moves the second photo to the front: its question comes out in Korean
    const korean = a.sent.filter((m) => m.text === t('capture-choice-question', 'ko'))
    expect(korean.length).toBeGreaterThan(0)
    expect(buttons(a.sent.indexOf(korean[0]!))[1]![0]!.text).toBe(t('capture-choice-cancel', 'ko'))
  })

  test('the expiry line follows the language', async () => {
    const lang = live()
    const a = await asker({ lang: lang.get })
    await a.photo(42)
    a.sent.length = 0
    lang.set('ko')
    a.hours(25)
    await a.handlers.blocked('777')
    expect(a.sent.map((m) => m.text)).toEqual([t('capture-expired', 'ko', { n: 1 })])
  })

  test('the confirm replies follow the language', async () => {
    const lang = live()
    const h = makeCapture({ runs: [activeRun(1, 'NVDA')], lang: lang.get })
    await h.handlers.onPhoto('777', { base64: PNG_B64, mime: 'image/png' })
    const id = /^cs:(\d+):m$/.exec(((h.sent.at(-1)!.extra!.reply_markup as { inline_keyboard: { callback_data: string }[][] }).inline_keyboard[0]![0]!).callback_data)![1]!
    await h.handlers.onChoice('777', `cs:${id}:m`)
    const p = h.pending[0]!
    h.sent.length = 0
    await h.handlers.onConfirm('777', `no:${p.id}`, false)
    lang.set('ko')
    await h.handlers.onConfirm('777', `no:${p.id}`, false)
    expect(h.sent.map((m) => m.text)).toEqual([t('rejected-line', 'en'), t('confirm-err-already-handled', 'ko')])
  })
})
