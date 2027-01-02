import { describe, expect, spyOn, test } from 'bun:test'
import { withRunLock } from '../src/domain/run-lock'
import { inOrder } from '../src/wire/ib-after-split'
import { IB_TODAY, addIbRun, silence, seedRef } from './ib-day-fixture'
import { skippedForSplit, type Setup } from './ib-expected-split-fixture'
import { nyNow } from './ny-now-fixture'
import { deferred } from './deferred'
import { fixSent, insertResend } from './ib-plan-fixture'
import { nyInstant } from '../src/sim/ib-sim-prices'

const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)

describe('after a split is recorded', () => {
  test('a run skipped for it gets its orders once, with the recorded split as assumed', async () => {
    const restore = silence()
    try {
      const { s, after, record } = await skippedForSplit()
      expect(await record()).toEqual({ recorded: 1, pending: 0 })
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      expect(s.f.ib.logs[1]).toMatchObject({ tradeDate: IB_TODAY })
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.sent[1]).toContain('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 20 sh at $50.00, was 10 at $100.00.')
      expect(s.sent[1]).toContain('$50.50')
      expect(s.sentExtras[1]).toMatchObject({ reply_markup: { inline_keyboard: [[{ callback_data: `ib:s:${s.runId}:${IB_TODAY}` }]] } })
      expect(s.f.notifications).toHaveLength(2)

      // a second record, or any later call, sends nothing: the run has a sent row today
      await after({ ticker: 'TQQQ' })
      await after({ ticker: 'tqqq' })
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      expect(s.sent).toHaveLength(2)
    } finally {
      restore()
    }
  })

  test('a run that already has a sent row today gets nothing, and no price is fetched or stored', async () => {
    const restore = silence()
    try {
      const { s, record, preCalls } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n })
      // The day goes out between the cancel's look and the sender's: the second list of the runs is the sender's.
      const list = s.f.repos.ibRunRepo.list.bind(s.f.repos.ibRunRepo)
      let lists = 0
      s.f.repos.ibRunRepo.list = async () => {
        if (++lists === 2) await insertResend(s.f.repos, s.runId)
        return list()
      }
      await record()
      expect(s.f.ib.refs).toEqual([])
      expect(preCalls).toEqual([])
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a run still blocked by another entry gets nothing and stores no reference, and one more entry once it is answered sends', async () => {
    const restore = silence()
    try {
      const { s, after, record, preCalls } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n })
      // an older entry the split of 12-08 does not answer (four trading days apart); the run starts before it
      s.f.ib.cycles[0]!.startDate = '2026-12-01'
      const [older] = s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-02' }])
      await record()
      expect(s.f.ib.refs).toEqual([])
      expect(preCalls).toEqual([])
      expect(kinds(s)).toEqual(['skipped'])
      expect(s.sent).toHaveLength(1)

      await s.f.repos.splitCalendarRepo.dismiss(older!.id)
      await after({ ticker: 'TQQQ' })
      expect(kinds(s)).toEqual(['skipped', 'morning'])
    } finally {
      restore()
    }
  })

  test('a run on another ticker and a paused run get nothing; a run skipped for another reason is sent when the record unblocks it', async () => {
    const restore = silence()
    try {
      const { s, record } = await skippedForSplit()
      const other = await addIbRun(s.f, 'SOXL', 'Sx')
      const paused = await addIbRun(s.f, 'TQQQ', 'T2')
      await s.f.repos.ibRunRepo.updateStatus(paused, 'paused')
      const noData = await addIbRun(s.f, 'TQQQ', 'T3')
      const row = { tradeDate: IB_TODAY, kind: 'skipped' as const, ordersJson: '[]', explainJson: '[]', engineVersion: 3 }
      await s.f.repos.ibDayLogRepo.insert({ ...row, runId: other, stateJson: '{"blocked":"split-expected","cycleSeq":1}' })
      await s.f.repos.ibDayLogRepo.insert({ ...row, runId: paused, stateJson: '{"blocked":"split-expected","cycleSeq":1}' })
      await s.f.repos.ibDayLogRepo.insert({ ...row, runId: noData, stateJson: '{"blocked":"no-close","cycleSeq":1}' })
      await record()
      expect(s.f.ib.logs.filter((l) => l.kind === 'morning').map((l) => l.runId).sort((a, b) => a - b)).toEqual([s.runId, noData].sort((a, b) => a - b))
    } finally {
      restore()
    }
  })

  /** Skipped rows of today for the given reasons on extra runs of the ticker, each with its day hold; answers the run ids. */
  async function skippedFor(s: Setup, reasons: string[], name = 'W', startDate?: string): Promise<number[]> {
    const ids: number[] = []
    for (const [i, blocked] of reasons.entries()) {
      const runId = await addIbRun(s.f, 'TQQQ', `${name}${i}`, startDate)
      await s.f.repos.ibDayLogRepo.insert({ runId, tradeDate: IB_TODAY, kind: 'skipped', stateJson: JSON.stringify({ blocked, cycleSeq: 1 }), ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
      await s.f.repos.ibHoldRepo.insert({ runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' })
      ids.push(runId)
    }
    return ids
  }

  test('a record sends a run skipped split-pending, split-merge or split-books that it unblocks (N2, 154.3), and lifts its hold; a run still blocked after it is sent nothing', async () => {
    const restore = silence()
    try {
      const { s, record } = await skippedForSplit()
      const ids = await skippedFor(s, ['split-pending', 'split-merge', 'split-books'])
      // an older entry the split of 12-08 does not answer, ahead of the last run's first day only
      const [blocked] = await skippedFor(s, ['split-pending'], 'B', '2026-12-01')
      s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-02' }])
      expect(s.f.ib.holds.map((h) => h.runId).sort()).toEqual([s.runId, ...ids, blocked!].sort())
      await record()
      expect(s.f.ib.logs.filter((l) => l.kind === 'morning').map((l) => l.runId).sort((a, b) => a - b)).toEqual([s.runId, ...ids].sort((a, b) => a - b))
      expect(s.f.ib.holds.map((h) => h.runId)).toEqual([blocked!])
    } finally {
      restore()
    }
  })

  test('the reads of the log go through the run lock: while it is held the step waits, and it sends once the lock is let go', async () => {
    const restore = silence()
    const { promise: gate, release } = deferred()
    try {
      const { s, record } = await skippedForSplit()
      const held = withRunLock(s.runId, () => gate)
      const reads = spyOn(s.f.repos.ibDayLogRepo, 'latestForDate')
      const recording = record()
      const outcome = await Promise.race([recording.then(() => 'done'), new Promise<string>((r) => setTimeout(() => r('waiting'), 50))])
      expect(outcome).toBe('waiting')
      expect(reads).not.toHaveBeenCalled()
      expect(kinds(s)).toEqual(['skipped'])
      release()
      await held
      expect(await recording).toEqual({ recorded: 1, pending: 0 })
      expect(reads).toHaveBeenCalled()
      expect(kinds(s)).toEqual(['skipped', 'morning'])
    } finally {
      release()
      restore()
    }
  })

  test('a failing read is logged and does not reject', async () => {
    const restore = silence()
    try {
      const { s, after } = await skippedForSplit()
      s.f.repos.ibRunRepo.list = async () => { throw new Error('db down') }
      await after({ ticker: 'TQQQ' })
      expect(kinds(s)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })
})

describe('after a split is recorded: rows that came after the skip', () => {
  const AT_10_00 = new Date(`${IB_TODAY}T15:00:00Z`) // winter: New York is UTC-5

  /** Skipped at 07:00 with no reference stored; the owner dismisses the entry, and `resend` is what happens next. */
  async function dismissed(resend: 'provisional' | 'sent') {
    const set = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n, at: AT_10_00 })
    const { s } = set
    await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
    // A provisional row is one written before a day needed a price of its own; the Resend of 10:00 is a sent row.
    const row = { runId: s.runId, tradeDate: IB_TODAY, ordersJson: '[]', explainJson: '[]', engineVersion: 3 }
    if (resend === 'provisional') await s.f.repos.ibDayLogRepo.insert({ ...row, kind: 'provisional', stateJson: '{"cycleSeq":1,"provisional":true}' })
    else await s.f.repos.ibDayLogRepo.insert({ ...row, kind: 'resend', stateJson: '{"cycleSeq":1}' })
    return set
  }

  test('an old provisional row does not hide the skip: the reference is stored and the orders are sent once, as final', async () => {
    const restore = silence()
    try {
      const { s, record } = await dismissed('provisional')
      expect(kinds(s)).toEqual(['skipped', 'provisional'])
      expect(s.f.ib.refs).toEqual([])
      await record()
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket', pricedAt: nyInstant(IB_TODAY, '04:30') }])
      expect(kinds(s)).toEqual(['skipped', 'provisional', 'morning'])
      expect(JSON.parse(s.f.ib.logs[2]!.stateJson)).toMatchObject({ provisional: false, blocked: null })
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.sent[1]).not.toContain('Provisional')
    } finally {
      restore()
    }
  })

  test('a day fixed at 10:00 on a stored price is a sent row: the record cancels it and sends no orders', async () => {
    const restore = silence()
    try {
      const { s, record } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n, at: AT_10_00 })
      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      await seedRef(s.f, IB_TODAY, 1_000_000n)
      await fixSent(s.f.repos, s.runId, IB_TODAY, '10:00')
      expect(kinds(s)).toEqual(['skipped', 'morning'])
      await record()
      // the price the day was fixed on is from before the split: the record dropped it
      expect(s.f.ib.refs).toEqual([])
      expect(kinds(s)).toEqual(['skipped', 'morning', 'cancelled'])
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain('Cancel at your broker')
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
