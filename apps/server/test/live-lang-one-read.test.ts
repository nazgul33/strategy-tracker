import { describe, expect, test } from 'bun:test'
import { prevTradingDay } from '@st/calendar'
import { t, type Lang } from '@st/telegram/i18n'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, addIbRun, ibDaySetup } from './ib-day-fixture'
import { setupRefusal } from './split-calendar-refusal-fixture'

// A getter that turns over on every read: a message built from two reads comes out half en and half ko.
const flipping = (): (() => Lang) => {
  let n = 0
  return () => (n++ % 2 === 0 ? 'en' : 'ko')
}

describe('one message is worded from one read of the language', () => {
  test('the refusal question and its two buttons are in the same language', async () => {
    const s = await setupRefusal()
    s.deps.digestLang = flipping()
    s.store(10, 4)
    await s.quiet(() => s.run())
    const question = s.sends.find((m) => m.extra !== undefined)!
    const labels = (question.extra!.reply_markup as { inline_keyboard: { text: string }[][] }).inline_keyboard.flat().map((b) => b.text)
    const lang: Lang = question.text.startsWith('⚠️ Split calendar') ? 'en' : 'ko'
    expect(labels).toEqual([t('calendar-refusal-accept', lang), t('calendar-refusal-keep', lang)])
  })

  test('the 04:30 IB orders text and its button are in the same language', async () => {
    const days: string[] = []
    for (let d = IB_PREV; days.length < 2; d = prevTradingDay(d)) days.unshift(d)
    const s = await ibDaySetup({ digestLang: flipping() }, { runs: 0 })
    const runId = await addIbRun(s.f, 'TQQQ', 'Tq', days[0]!)
    const kit = assumedKit(s.f, runId)
    for (const day of days) {
      await kit.sent(day, [order('buy', 'loc', 'main', 110_000n, 1)])
      await kit.close(day, 105_000n)
    }
    await runIbMorning(s.deps, { kind: 'early' })
    const withButtons = s.sentExtras.findIndex((e) => e !== undefined)
    expect(withButtons).toBeGreaterThanOrEqual(0)
    const buttons = (s.sentExtras[withButtons]!.reply_markup as { inline_keyboard: { text: string }[][] }).inline_keyboard.flat().map((b) => b.text)
    const lang: Lang = buttons[0] === t('ib-btn-filled-assumed', 'en') ? 'en' : 'ko'
    expect(buttons).toEqual([t('ib-btn-filled-assumed', lang)])
    // the text carries the assumed-day line of the same language
    expect(s.sent[withButtons]).toContain(t('ib-assumed-day', lang, { date: IB_PREV, close: '$10.50' }))
  })
})
