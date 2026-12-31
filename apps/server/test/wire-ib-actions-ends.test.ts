import { describe, expect, test } from 'bun:test'
import { buildIbCycleEndKeyboard } from '@st/telegram'
import { t } from '@st/telegram/i18n'
import { renderIbCycleEndBlocked, renderIbCycleEnds } from '@st/telegram/ib'
import { confirmDataOf, fillsSetup, logged, type FillsSetup } from './ib-actions-fixture'
import { A_DAY, A_NEXT, A_START, A_TICKER, order } from './ib-assumed-fixture'
import { FRI, WED } from './ib-assumed-http-fixture'

const THU = '2026-12-03'
const NOW = { name: 'Tq', ticker: 'TQQQ', seq: 1 }
const LABELS = { confirm: 'Confirm', cancel: 'Cancel' }
const withKeyboard = (s: FillsSetup, confirmData: string) => ({ reply_markup: buildIbCycleEndKeyboard(s.runId, confirmData, LABELS) })

/** 10 shares booked; Monday's orders sell them all at the close ($34.50): the cycle ends on the morning of 12-08. */
async function sellOut(): Promise<FillsSetup> {
  const s = await fillsSetup()
  await s.fill('buy', 10, 300_000n, A_START)
  await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 10)])
  await s.close(A_DAY, 345_000n)
  await s.close(A_NEXT, 330_000n)
  await s.ref(WED, 320_000n)
  return s
}
const sellOutBook = [{ date: A_DAY, fills: [{ side: 'sell' as const, kind: 'quarter', shares: 10, price: 345_000n }] }]

describe('onIbAction: "Filled as assumed" that would end the cycle', () => {
  test('ib:f: answers the warning with its days and two buttons; nothing is booked or sent', async () => {
    const s = await sellOut()
    const stored = s.stored()
    expect(await logged(() => s.press(A_DAY))).toEqual([])
    const token = confirmDataOf(s.messages[0]!).split(':')[4]!
    expect(token).toMatch(/^[0-9a-f]{12}$/)
    expect(s.messages).toEqual([{ chatId: 'c1', text: renderIbCycleEnds({ ...NOW, endsOn: A_NEXT, book: sellOutBook }, 'en'), extra: withKeyboard(s, `ib:fc:${s.runId}:${A_DAY}:${token}`) }])
    expect(s.messages[0]!.text).toContain('2026-12-07: Sell 10 sh @ $34.50 (quarter sell)')
    expect(s.stored()).toEqual(stored)
  })

  test('ib:fc: books with the flag, answers as a settle and sends the skipped day its first orders; a second ib:fc: answers ib-settled-nothing', async () => {
    const s = await sellOut()
    await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: WED, kind: 'skipped', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
    await s.press(A_DAY)
    expect(await logged(() => s.confirm(A_DAY))).toEqual([])
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(s.f.ib.settles).toMatchObject([{ how: 'assumed', endedCycle: true }])
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    // The warning, the reply of a settle, then the first orders of cycle 2 (logged as a morning row).
    expect(s.messages).toHaveLength(3)
    expect(s.messages[1]).toEqual({ chatId: 'c1', text: 'Tq  TQQQ — Booked as assumed: 2026-12-07 (1 fill).' })
    expect(s.messages[2]!.text.startsWith(`Tq  TQQQ — Infinite Buying orders for ${WED} (cycle 2)`)).toBe(true)
    expect(s.logRows().at(-1)).toEqual(['morning', WED])

    await s.confirm(A_DAY)
    expect(s.texts().slice(3)).toEqual([`Tq  TQQQ — Nothing is left to book as assumed up to ${A_DAY}.`])
    expect(s.f.ib.settles).toHaveLength(1)
    expect(s.f.ib.cycles).toHaveLength(2)
  })

  test('ib:x: answers ib-cycle-end-cancelled and writes nothing', async () => {
    const s = await sellOut()
    await s.press(A_DAY)
    const stored = s.stored()
    await s.pressData(`ib:x:${s.runId}`)
    expect(s.messages.slice(1)).toEqual([{ chatId: 'c1', text: t('ib-cycle-end-cancelled', 'en') }])
    expect(s.messages[1]!.text).toBe('Nothing was booked.')
    expect(s.stored()).toEqual(stored)
  })
})

describe('onIbAction: "Split as assumed" that would end the cycle', () => {
  // 20 shares bought on 12-02, 10 sold on 12-03; a 1-for-20 split on 12-04 takes what is left.
  async function reverseSplit(): Promise<FillsSetup> {
    const s = await fillsSetup()
    await s.fill('buy', 20, 500_000n, '2026-12-02')
    await s.fill('sell', 10, 600_000n, THU, 'quarter')
    await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: FRI, numerator: 1, denominator: 20 }, [])
    return s
  }

  test('ib:s: whose answer ends the cycle asks; ib:sc: books the answer and replies ib-split-confirmed', async () => {
    const s = await reverseSplit()
    const stored = s.stored()
    await s.pressData(`ib:s:${s.runId}:${FRI}`)
    const confirmData = confirmDataOf(s.messages[0]!)
    expect(confirmData).toMatch(new RegExp(`^ib:sc:${s.runId}:${FRI}:[0-9a-f]{12}$`))
    expect(s.messages).toEqual([{ chatId: 'c1', text: renderIbCycleEnds({ ...NOW, endsOn: FRI, book: [] }, 'en'), extra: withKeyboard(s, confirmData) }])
    expect(s.messages[0]!.text.split('\n')).toHaveLength(3)
    expect(s.stored()).toEqual(stored)
    expect(s.f.ib.corrections).toEqual([])

    await s.pressData(confirmData)
    expect(s.messages.slice(1)).toEqual([{ chatId: 'c1', text: t('ib-split-confirmed', 'en', { ...NOW, num: 1, den: 20, date: FRI }) }])
    expect(s.f.ib.corrections).toHaveLength(1)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    // A second Confirm finds the split answered already (the end-morning refusal reads as that).
    await s.pressData(confirmData)
    expect(s.texts().at(-1)).toBe(t('ib-split-already', 'en'))
  })

  test('a plain ib:s: press after the end answers ib-split-already, stores nothing and logs no error', async () => {
    const s = await reverseSplit()
    await s.pressData(`ib:s:${s.runId}:${FRI}`)
    await s.pressData(confirmDataOf(s.messages[0]!))
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    const stored = s.stored()
    const errors = await logged(() => s.pressData(`ib:s:${s.runId}:${FRI}`))
    expect(errors).toEqual([])
    expect(s.texts().at(-1)).toBe(t('ib-split-already', 'en'))
    expect(s.stored()).toEqual(stored)
  })

  test('a blocked end (a flagged day) answers the blocked reply with that day and no keyboard, for ib:f: and ib:s:', async () => {
    const f = await sellOut()
    await f.sent(FRI, [order('buy', 'loc', 'main', 320_000n, 2)])
    await f.press(A_DAY)
    expect(f.messages).toEqual([{ chatId: 'c1', text: renderIbCycleEndBlocked({ ...NOW, days: [{ date: FRI, why: 'flagged' }] }, 'en') }])
    expect(f.messages[0]!.text.split('\n')[1]).toBe(`${FRI}: could not be assumed; book it with "Edit and book"`)
    expect(f.f.ib.cycles).toHaveLength(1)

    const s = await reverseSplit()
    await s.sent(A_START, [order('buy', 'loc', 'main', 320_000n, 2)])
    await s.pressData(`ib:s:${s.runId}:${FRI}`)
    expect(s.messages).toEqual([{ chatId: 'c1', text: renderIbCycleEndBlocked({ ...NOW, days: [{ date: A_START, why: 'flagged' }] }, 'en') }])
    expect(s.f.ib.corrections).toEqual([])
  })
})
