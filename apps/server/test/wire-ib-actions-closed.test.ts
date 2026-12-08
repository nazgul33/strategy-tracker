import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { fillsSetup, logged, threeDays, type FillsSetup } from './ib-actions-fixture'
import { DAY_ORDERS } from './ib-assumed-fixture'

const C = '2026-12-09'
const LATER = '2026-12-10'
const MON_AM = '2026-12-14T15:00:00Z'
/** The closes `threeDays` and `closedRun` store, with their highs. */
const CLOSES: [string, bigint, bigint][] = [
  ['2026-12-04', 312_000n, 312_000n], ['2026-12-07', 310_200n, 365_000n], ['2026-12-08', 320_000n, 320_000n], [C, 310_000n, 311_000n],
]
const CLOSED_EN = `Tq  TQQQ was closed on ${C}: nothing dated after that day can be booked.`
const CLOSED_KO = `Tq  TQQQ 런은 ${C}에 종료되었습니다. 그 이후 날짜로는 기록할 수 없습니다.`

/** The run of `threeDays` closed on C = 2026-12-09, with C's orders and close stored, a provider 2-for-1 split dated 2026-12-10, on Monday 2026-12-14. */
async function closedRun(lang: 'en' | 'ko' = 'en'): Promise<FillsSetup> {
  const s = await fillsSetup({ lang, at: MON_AM })
  await threeDays(s)
  await s.sent(C, DAY_ORDERS)
  await s.close(C, 310_000n, 311_000n)
  await s.f.repos.ibRunRepo.updateStatus(s.runId, 'closed', null, C)
  await s.f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: LATER, numerator: 2, denominator: 1 }, [])
  // The split adjusts the stored closes: the run reads them back as they were.
  for (const [day, close, high] of CLOSES) await s.close(day, close / 2n, high / 2n)
  return s
}

describe('onIbAction: a closed run', () => {
  test('ib:s: of the later split replies ib-closed-after whole (name, ticker, 2026-12-09) and writes nothing', async () => {
    const s = await closedRun()
    const before = structuredClone(s.f.ib.corrections)
    const stored = s.stored()
    expect(await logged(() => s.pressData(`ib:s:${s.runId}:${LATER}`))).toEqual([])
    expect(s.messages).toEqual([{ chatId: 'c1', text: CLOSED_EN }])
    expect(s.f.ib.corrections).toEqual(before)
    expect(s.stored()).toEqual(stored)
  })

  test('ib:f: of day C settles as before', async () => {
    const s = await closedRun()
    expect(await logged(() => s.press(C))).toEqual([])
    expect(s.texts()).toHaveLength(1)
    expect(s.texts()[0]).toStartWith('Tq  TQQQ — Booked as assumed:')
    expect(s.marks()).toContainEqual([C, 'assumed'])
    expect(s.texts()[0]).toContain(`${C} (`)
  })

  test('the ko reply names the run, the ticker and the date', async () => {
    expect(t('ib-closed-after', 'ko', { name: 'Tq', ticker: 'TQQQ', date: C })).toBe(CLOSED_KO)
    const s = await closedRun('ko')
    await s.pressData(`ib:s:${s.runId}:${LATER}`)
    expect(s.texts()).toEqual([CLOSED_KO])
  })
})
