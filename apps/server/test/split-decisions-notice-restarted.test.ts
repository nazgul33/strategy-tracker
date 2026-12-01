import { describe, expect, test } from 'bun:test'
import { NOT_SEEN, setup, WHERE, withoutDaily } from './split-decisions-notice-fixture'

const RESTARTED = (t: string, ratio: string, date: string, on: string) =>
  `The split calendar listed ${t} ${ratio} for ${date}; the price provider has not reported it, and this ticker's candles were started again on ${on} after its prices changed. ${WHERE}`

// AAA's entry of 12-10 is not seen when the job runs on 12-16; its bound is the fifth trading day before it, 12-03
async function notSeen(o: { restartedOn: string | null; lang?: 'en' | 'ko' }) {
  const t = await setup({ owner: ['AAA'], lang: o.lang })
  await t.seed('AAA')
  t.entry('AAA', '2026-12-10')
  t.bars.tickerRows.get('AAA')!.restartedOn = o.restartedOn
  await t.run()
  return t
}

describe('the message of a not-seen item', () => {
  test('says the candles were started again when the ticker was, on or after the bound', async () => {
    const t = await notSeen({ restartedOn: '2026-12-03' })
    expect(withoutDaily(t.sent)).toEqual([RESTARTED('AAA', '2-for-1', '2026-12-10', '2026-12-03')])
  })

  test('is the text that says nothing of a restart for a restart before the bound and for none', async () => {
    expect(withoutDaily((await notSeen({ restartedOn: '2026-12-02' })).sent)).toEqual([NOT_SEEN('AAA', '2-for-1', '2026-12-10')])
    expect(withoutDaily((await notSeen({ restartedOn: null })).sent)).toEqual([NOT_SEEN('AAA', '2-for-1', '2026-12-10')])
  })

  test('in Korean names the day of the restart', async () => {
    const t = await notSeen({ restartedOn: '2026-12-09', lang: 'ko' })
    const told = t.sent.filter((m) => !m.includes('\n') && m.endsWith('설정 페이지의 "결정이 필요한 항목"에서 결정하세요.'))
    expect(told).toHaveLength(1)
    expect(told[0]).toContain('2026-12-09에 다시 시작되었습니다')
  })
})
