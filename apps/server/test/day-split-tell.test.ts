// The real split message meeting the jobs that cause it: the 07:30 job (a recorded split, a jump), the calendar read, and a morning with no close.
import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { runMorningPipeline } from '../src/pipeline/day'
import { mrSplit } from './mr-split-fixture'
import { listed, setup as calendarSetup, at, WED } from './split-calendar-fixture'
import { quietConsole } from './split-events-fixture'
import { mondayAt, setup, SPLIT_DAY } from './split-hold-jobs-fixture'
import { JUMPED, jumpFixture } from './split-jump-fixture'
import { buttons, type Sent } from './split-tell-fixture'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { buy, cycle1, openCycle } from './vr-day-fixture'

quietConsole()

/** What was sent, with the buttons under it. */
function capture(deps: { send(chatId: string, text: string, extra?: Record<string, unknown>): Promise<unknown> }) {
  const sent: Sent[] = []
  deps.send = async (_chat, text, extra) => { sent.push({ text, ...(extra === undefined ? {} : { extra }) }) }
  /** The messages of run `id` that pause it, and its daily lines. */
  const of = (id: number) => ({
    pause: sent.filter((s) => s.text.includes(`Run ${id} "`) && s.text.includes('" is paused.')),
    line: sent.filter((s) => s.text.startsWith(`Run ${id} "`) && s.text.includes('" is paused since ')),
  })
  return { sent, of }
}

describe('the 07:30 job on a ticker with a recorded split', () => {
  test('each MR and VR run gets one pause message with its question and no line that day; nothing is planned; the next morning one line', async () => {
    const w = await setup({ mr: [10, 20], vr: true, calendar: false, now: mondayAt('12:30') })
    await buy(w.f, w.vrId, 100, 500_000n, '2026-12-01')
    w.f.priceSplits.push({ ticker: 'SOXL', effectiveOn: SPLIT_DAY, numerator: 2, denominator: 1, source: 'provider', recordedAt: '' })
    const { sent, of } = capture(w.deps)
    await runMorningPipeline(w.deps)
    const ids = [...w.mrIds, w.vrId]
    for (const id of ids) {
      expect(of(id).pause).toHaveLength(1)
      expect(of(id).pause[0]!.text).toContain('How many do you hold now?')
      expect(buttons(of(id).pause[0]!).map((b) => b.split(':').slice(0, 2).join(':'))).toEqual(['sp:c', 'sp:n'])
    }
    expect(sent).toHaveLength(ids.length)
    expect(w.f.orders).toEqual([])
    expect(w.f.vr.cycles).toEqual([])
    await runMorningPipeline(w.deps)
    expect(sent).toHaveLength(ids.length)
    w.deps.today = () => '2026-12-08'
    w.deps.now = () => new Date('2026-12-08T12:30:00Z')
    await runMorningPipeline(w.deps)
    for (const id of ids) {
      expect(of(id).line.map((s) => s.text)).toEqual([expect.stringContaining(`is paused since ${SPLIT_DAY}: SOXL split 2 for 1.`)])
    }
    expect(sent).toHaveLength(ids.length * 2)
  })

  test('a jump found by that job: one message per run, with No split; the line from the next morning on', async () => {
    const x = jumpFixture()
    x.clock.at = new Date('2027-02-10T12:30:00Z')
    x.provider.price = JUMPED
    const mr = await x.w.run('mr')
    const vr = await x.w.run('vr')
    await openCycle(x.w.f, cycle1(vr.id))
    const { sent, of } = capture(x.deps)
    await runMorningPipeline(x.deps)
    for (const { id } of [mr, vr]) {
      expect(of(id).pause).toHaveLength(1)
      expect(of(id).pause[0]!.text).toStartWith('A price check compared TQQQ ')
      expect(buttons(of(id).pause[0]!)).toEqual([`sp:n:${id}:2027-02-10`])
    }
    expect(sent).toHaveLength(2)
    expect(x.w.f.vr.cycles).toHaveLength(1)
    x.clock.at = new Date('2027-02-11T12:30:00Z')
    await runMorningPipeline(x.deps)
    for (const { id } of [mr, vr]) {
      expect(of(id).line.map((s) => s.text)).toEqual([expect.stringContaining('TQQQ moved like a split.')])
    }
  })
})

describe('a calendar read that lists a split of today', () => {
  test('each MR and VR run gets one pause message, once however often the list is read', async () => {
    const c = await calendarSetup({ mr: 'TQQQ', vr: 'TQQQ', now: at('17:15') })
    c.f.repos.splitCalendarRepo = c.cal.splitCalendarRepo
    c.f.settings[SPLIT_HOLD_FROM] = '2026-01-01'
    c.f.settings[SPLIT_PAUSE_FROM] = '2026-01-01'
    const mr = (await c.f.repos.runRepo.list())[0]!.id
    await c.f.repos.fillRepo.insert({ runId: mr, bucketIdx: 1, side: 'buy', ticker: 'TQQQ', shares: 10, price: 100_000n, fee: 0, filledOn: '2026-12-01', source: 'manual' })
    await buy(c.f, c.vrId, 10, 100_000n, '2026-12-01')
    const { of } = capture(c.deps)
    c.script.answer = [listed('TQQQ', WED)]
    await c.run()
    await c.run()
    for (const id of [mr, c.vrId]) {
      expect(of(id).pause).toHaveLength(1)
      expect(of(id).pause[0]!.text).toStartWith(`TQQQ split 2 for 1 on ${WED}.`)
      expect(of(id).line).toEqual([])
    }
  })
})

describe('a morning with no close over rows a split voided', () => {
  test('the reason is the job\'s only message of the run, and the second run it asks for sends the list', async () => {
    const m = await mrSplit()
    m.w.recorded()
    await m.pass()
    await m.answer({ kind: 'confirmed' })
    m.deps.fetchLastClose = async () => { throw new Error('no data') }
    m.sent.length = 0
    await runMorningPipeline(m.deps)
    const reason = `Run #${m.id} TQQQ\n${t('today-no-close', 'en')}`
    expect(m.sent).toEqual([reason])
    expect(reason).toContain('Run the morning pipeline again once there is one.')
    m.deps.fetchLastClose = async () => ({ date: '2027-02-09', close: 310_000n })
    m.sent.length = 0
    await runMorningPipeline(m.deps)
    expect(m.sent).toHaveLength(1)
    expect(m.sent[0]).toContain('Sell  LOC  60 sh')
    expect(m.openOf('sell_loc')).toEqual([[60, 330_000n]])
  })
})
