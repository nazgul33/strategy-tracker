import { describe, expect, test } from 'bun:test'
import { prevTradingDay } from '@st/calendar'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, addIbRun, ibDaySetup } from './ib-day-fixture'

const SENT_ONE = { sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 }

/** Eight assumed days, each with a buy of 1 its close filled, the newest being yesterday. */
async function eightDays(lang: 'en' | 'ko' = 'en') {
  const days: string[] = []
  for (let d = IB_PREV; days.length < 8; d = prevTradingDay(d)) days.unshift(d)
  const s = await ibDaySetup({ digestLang: lang }, { runs: 0 })
  const runId = await addIbRun(s.f, 'TQQQ', 'Tq', days[0]!)
  const kit = assumedKit(s.f, runId)
  for (const day of days) {
    await kit.sent(day, [order('buy', 'loc', 'main', 110_000n, 1)])
    await kit.close(day, 105_000n)
  }
  return { ...s, runId, days }
}

describe('the IB 04:30 job: more than five assumed days', () => {
  test('the message explains the newest five and sums up the three older ones; the log row keeps all eight', async () => {
    const s = await eightDays()
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    const lines = s.sent[0]!.split('\n')
    expect(lines[1]).toBe(`3 older days also wait to be settled (${s.days[0]} to ${s.days[2]}); see the run page.`)
    expect(lines.filter((l) => l.endsWith('Assumed from the close $10.50:')).map((l) => l.slice(0, 10))).toEqual(s.days.slice(3))
    // The button still settles through the newest day, and the log row and the notice's books count every day.
    expect(s.sentExtras).toEqual([{ reply_markup: { inline_keyboard: [[{ text: 'Filled as assumed', callback_data: `ib:f:${s.runId}:${IB_PREV}` }]] } }])
    const state = JSON.parse(s.f.ib.logs.at(-1)!.stateJson)
    expect(state.assumedDays.map((d: { date: string }) => d.date)).toEqual(s.days)
    expect(s.sent[0]).toContain('Shares: 8')
  })

  test('in Korean', async () => {
    const s = await eightDays('ko')
    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual(SENT_ONE)
    expect(s.sent[0]!.split('\n')[1]).toBe(`그 이전 3일(${s.days[0]} ~ ${s.days[2]})도 확정을 기다리고 있습니다. 런 페이지를 확인하세요.`)
  })
})
