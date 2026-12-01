import { describe, expect, spyOn, test } from 'bun:test'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { inOrder, makeIbAfterSplit } from '../src/wire/ib-after-split'
import { IB_PREV, IB_TODAY, addIbRun, silence } from './ib-day-fixture'
import { FRI, SPLIT, bar, waiting, type Setup } from './ib-expected-split-fixture'

const AT_09_40 = () => new Date(`${IB_TODAY}T14:40:00Z`) // winter: New York is UTC-5

/**
 * A run skipped at 07:00 for the split the calendar lists, then the provider's report of it at 09:40 through the real recorder, whose
 * `onRecorded` is the step under test.
 */
async function skipped() {
  const s = await waiting({ premarket: 505_000n })
  expect(await runIbMorning(s.deps, { last: true })).toMatchObject({ skipped: 1 })
  const after = makeIbAfterSplit({
    repos: s.f.repos, allowedChatIds: ['c1'], send: s.deps.send, lang: 'en', today: () => IB_TODAY, now: AT_09_40,
  })
  const record = makeSplitRecorder({
    fetchBars: async () => ({ bars: [bar(FRI, 500_000n), bar(IB_PREV, 500_000n)], splits: [] }), repos: s.f.repos, today: () => IB_TODAY,
    onRecorded: async (split) => after(split),
  })
  return { s, after, record: () => record('TQQQ', [SPLIT]) }
}
const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)

describe('after a split is recorded', () => {
  test('a run skipped for it gets its orders once, with the recorded split as assumed', async () => {
    const restore = silence()
    try {
      const { s, after, record } = await skipped()
      expect(await record()).toEqual({ recorded: 1, pending: 0 })
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(s.f.ib.logs[1]).toMatchObject({ tradeDate: IB_TODAY })
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.sent[1]).toContain('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.')
      expect(s.sent[1]).toContain('$50.50')
      expect(s.sentExtras[1]).toMatchObject({ reply_markup: { inline_keyboard: [[{ callback_data: `ib:s:${s.runId}:${IB_TODAY}` }]] } })
      expect(s.f.notifications).toHaveLength(2)

      // a second record, or any later call, sends nothing: the run has a sent row today
      await after({ ticker: 'TQQQ' })
      await after({ ticker: 'tqqq' })
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(s.sent).toHaveLength(2)
    } finally {
      restore()
    }
  })

  test('a run that already has a sent row today gets nothing', async () => {
    const restore = silence()
    try {
      const { s, record } = await skipped()
      await s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind: 'resend', stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
      await record()
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a run still blocked by another entry gets nothing, and one more entry once it is answered sends', async () => {
    const restore = silence()
    try {
      const { s, after, record } = await skipped()
      // an older entry the split of 12-08 does not answer (four trading days apart); the run starts before it
      s.f.ib.cycles[0]!.startDate = '2026-12-01'
      const [older] = s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-02' }])
      await record()
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.sent).toHaveLength(1)

      await s.f.repos.splitCalendarRepo.dismiss(older!.id)
      await after({ ticker: 'TQQQ' })
      expect(kinds(s)).toEqual(['skipped', 'resend'])
    } finally {
      restore()
    }
  })

  test('a run on another ticker, a paused run and a run skipped for another reason get nothing', async () => {
    const restore = silence()
    try {
      const { s, record } = await skipped()
      const other = await addIbRun(s.f, 'SOXL', 'Sx')
      const paused = await addIbRun(s.f, 'TQQQ', 'T2')
      await s.f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
      const noData = await addIbRun(s.f, 'TQQQ', 'T3')
      const row = { tradeDate: IB_TODAY, kind: 'skipped' as const, ordersJson: '[]', explainJson: '[]', engineVersion: 3 }
      await s.f.repos.ibDayLogRepo.insert({ ...row, runId: other, stateJson: '{"blocked":"split-expected","cycleSeq":1}' })
      await s.f.repos.ibDayLogRepo.insert({ ...row, runId: paused, stateJson: '{"blocked":"split-expected","cycleSeq":1}' })
      await s.f.repos.ibDayLogRepo.insert({ ...row, runId: noData, stateJson: '{"blocked":"no-close","cycleSeq":1}' })
      await record()
      expect(s.f.ib.logs.filter((l) => l.kind === 'resend').map((l) => l.runId)).toEqual([s.runId])
    } finally {
      restore()
    }
  })

  test('a skipped row of yesterday is not today\'s: nothing is sent', async () => {
    const restore = silence()
    try {
      const { s, record } = await skipped()
      s.f.ib.logs[0]!.tradeDate = IB_PREV
      await record()
      expect(kinds(s)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })

  test('a failing read is logged and does not reject', async () => {
    const restore = silence()
    try {
      const { s, after } = await skipped()
      s.f.repos.ibRunRepo.list = async () => { throw new Error('db down') }
      await after({ ticker: 'TQQQ' })
      expect(kinds(s)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })
})

describe('inOrder', () => {
  test('runs the steps in order; a step that rejects is logged and the next one still runs', async () => {
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      const seen: string[] = []
      await inOrder<[string]>('[splits] a step failed:', [
        async (x) => { seen.push(`a ${x}`) },
        async () => { throw new Error('boom') },
        async (x) => { seen.push(`c ${x}`) },
      ])('one')
      expect(seen).toEqual(['a one', 'c one'])
      expect(error).toHaveBeenCalledTimes(1)
      expect(String(error.mock.calls[0]![1])).toContain('boom')
    } finally {
      error.mockRestore()
    }
  })
})
