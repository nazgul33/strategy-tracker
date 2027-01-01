import { describe, expect, spyOn, test } from 'bun:test'
import { SPLIT_CALENDAR_READ_AT } from '../src/pipeline/split-calendar'
import { at, listed, setup } from './split-calendar-fixture'
import { addIbRun, seedCloses, silence, seedRef } from './ib-day-fixture'

const TODAY = '2026-12-16'
const GONE = `Split calendar: the split of AAA listed for ${TODAY} is no longer on the list.`

// A run on AAA that the morning skipped for the entry (announced, missed once), and a list that no longer has it: the next read turns it gone.
async function skippedForEntry(o: { onTicker?: string } = {}) {
  const t = await setup({ owner: ['AAA'], now: at('17:15') }) // 12:15 in New York
  t.f.repos.splitCalendarRepo = t.cal.splitCalendarRepo
  const runId = await addIbRun(t.f, o.onTicker ?? 'AAA', 'Ib', '2026-12-14')
  await seedCloses(t.f, o.onTicker ?? 'AAA', [['2026-12-14', 100_000n], ['2026-12-15', 100_000n]])
  t.cal.seed([{ ticker: 'AAA', effectiveOn: TODAY, announcedAt: 1, missed: 1 }])
  await seedRef(t.f, TODAY, 100_000n, o.onTicker ?? 'AAA')
  await t.f.repos.ibDayLogRepo.insert({
    runId, tradeDate: TODAY, kind: 'skipped', stateJson: '{"blocked":"split-expected","cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3,
  })
  t.script.answer = [listed('CCC', '2026-12-22')]
  return { ...t, runId }
}

describe('a calendar read that turns an entry gone', () => {
  test('sends the waiting run once, then the gone message names it', async () => {
    const restore = silence()
    try {
      const t = await skippedForEntry()
      const log = spyOn(console, 'log')
      await t.run()
      expect(t.sent).toHaveLength(2)
      expect(t.sent[0]).toContain('Infinite Buying orders for 2026-12-16')
      expect(t.sent[0]).toContain('Ib')
      expect(t.sent[1]).toBe(`${GONE} The orders of #${t.runId} Ib that had not gone out yet today were sent.`)
      expect(t.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning'])
      expect(log.mock.calls.filter((c) => c[0] === 'ib orders sent after a calendar read:')).toEqual([['ib orders sent after a calendar read:', { runId: t.runId, ticker: 'AAA' }]])
    } finally {
      restore()
    }
  })

  test('the 20:15 read sends nothing and adds no line', async () => {
    const restore = silence()
    try {
      const t = await skippedForEntry()
      t.clock.now = at('01:15', '2026-12-17') // 20:15 on the 16th in New York
      await t.run()
      expect(t.sent).toEqual([GONE])
      expect(t.f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })

  test('a second read sends nothing', async () => {
    const restore = silence()
    try {
      const t = await skippedForEntry()
      await t.run()
      t.script.answer = [listed('CCC', '2026-12-22'), listed('DDD', '2026-12-23')]
      await t.run()
      expect(t.sent).toHaveLength(2)
      expect(t.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning'])
    } finally {
      restore()
    }
  })

  test('an entry gone on a ticker with no skipped run adds no line and sends no orders', async () => {
    const restore = silence()
    try {
      const t = await skippedForEntry({ onTicker: 'BBB' })
      await t.run()
      expect(t.sent).toEqual([GONE])
      expect(t.f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })

  test('a run that did not wait (no skipped row today) is not sent', async () => {
    const restore = silence()
    try {
      const t = await skippedForEntry()
      t.f.ib.logs.length = 0
      await t.run()
      expect(t.sent).toEqual([GONE])
      expect(t.f.ib.logs).toEqual([])
    } finally {
      restore()
    }
  })

  test('an entry that was gone before the read is not a reason to send', async () => {
    const restore = silence()
    try {
      const t = await skippedForEntry()
      t.cal.rows[0]!.missed = 2
      t.cal.rows[0]!.goneToldAt = 1
      await t.run()
      expect(t.sent).toEqual([])
      expect(t.f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })

  test('a failing sender step is logged and the read goes on to tell the gone message', async () => {
    const restore = silence()
    try {
      const t = await skippedForEntry()
      t.f.repos.ibRunRepo.list = async () => { throw new Error('db down') }
      expect(await t.run()).toEqual({ rows: 1, announced: 1 })
      expect(t.cal.rows[0]!.missed).toBe(2)
      expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBe(at('17:15').toISOString())
      expect(t.sent).toEqual([GONE])
    } finally {
      restore()
    }
  })

  test('a sender step that fails after the entries were read is logged, the read goes on and the notices still go', async () => {
    const restore = silence()
    try {
      const t = await skippedForEntry()
      const error = spyOn(console, 'error')
      const list = t.f.repos.ibRunRepo.list.bind(t.f.repos.ibRunRepo)
      let calls = 0
      t.f.repos.ibRunRepo.list = async () => {
        calls += 1
        if (calls === 3) throw new Error('db down') // before it: the read before the answer, then the split pause's
        return list()
      }
      expect(await t.run()).toEqual({ rows: 1, announced: 1 })
      expect(error.mock.calls.filter((c) => c[0] === '[split-calendar] sending the orders of the entries gone failed:')).toEqual([
        ['[split-calendar] sending the orders of the entries gone failed:', 'Error: db down'],
      ])
      expect(t.cal.rows[0]!.missed).toBe(2)
      expect(t.f.settings[SPLIT_CALENDAR_READ_AT]).toBe(at('17:15').toISOString())
      expect(t.sent).toEqual([GONE])
      expect(t.f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })
})
