import { describe, expect, spyOn, test } from 'bun:test'
import { logIbPlan } from '../src/domain/ib/resend'
import { withRunLock } from '../src/domain/run-lock'
import { inOrder } from '../src/wire/ib-after-split'
import { IB_PREV, IB_TODAY, addIbRun, silence } from './ib-day-fixture'
import { skippedForSplit, type Setup } from './ib-expected-split-fixture'
import { nyNow } from './ny-now-fixture'

const kinds = (s: Setup) => s.f.ib.logs.map((l) => l.kind)

describe('after a split is recorded', () => {
  test('a run skipped for it gets its orders once, with the recorded split as assumed', async () => {
    const restore = silence()
    try {
      const { s, after, record } = await skippedForSplit()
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
      const { s, record } = await skippedForSplit()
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
      const { s, after, record } = await skippedForSplit()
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

  test('a run on another ticker and a paused run get nothing; a run skipped for another reason is sent when the record unblocks it', async () => {
    const restore = silence()
    try {
      const { s, record } = await skippedForSplit()
      const other = await addIbRun(s.f, 'SOXL', 'Sx')
      const paused = await addIbRun(s.f, 'TQQQ', 'T2')
      await s.f.repos.ibRunRepo.updateStatus(paused, 'paused', null)
      const noData = await addIbRun(s.f, 'TQQQ', 'T3')
      const row = { tradeDate: IB_TODAY, kind: 'skipped' as const, ordersJson: '[]', explainJson: '[]', engineVersion: 3 }
      await s.f.repos.ibDayLogRepo.insert({ ...row, runId: other, stateJson: '{"blocked":"split-expected","cycleSeq":1}' })
      await s.f.repos.ibDayLogRepo.insert({ ...row, runId: paused, stateJson: '{"blocked":"split-expected","cycleSeq":1}' })
      await s.f.repos.ibDayLogRepo.insert({ ...row, runId: noData, stateJson: '{"blocked":"no-close","cycleSeq":1}' })
      await record()
      expect(s.f.ib.logs.filter((l) => l.kind === 'resend').map((l) => l.runId).sort((a, b) => a - b)).toEqual([s.runId, noData].sort((a, b) => a - b))
    } finally {
      restore()
    }
  })

  /** Skipped rows of today for the given reasons on extra runs of the ticker, each with its day hold; answers the run ids. */
  async function skippedFor(s: Setup, reasons: string[], startDate?: string): Promise<number[]> {
    const ids: number[] = []
    for (const [i, blocked] of reasons.entries()) {
      const runId = await addIbRun(s.f, 'TQQQ', `W${i}`, startDate)
      await s.f.repos.ibDayLogRepo.insert({ runId, tradeDate: IB_TODAY, kind: 'skipped', stateJson: JSON.stringify({ blocked, cycleSeq: 1 }), ordersJson: '[]', explainJson: '[]', engineVersion: 3 })
      await s.f.repos.ibHoldRepo.insert({ runId, fromDate: IB_TODAY, toDate: '2026-12-09', reason: 'no-data' })
      ids.push(runId)
    }
    return ids
  }

  test('a record sends a run skipped split-pending, split-merge or split-books that it unblocks (N2, 154.3), and lifts its hold', async () => {
    const restore = silence()
    try {
      const { s, record } = await skippedForSplit()
      const ids = await skippedFor(s, ['split-pending', 'split-merge', 'split-books'])
      expect(s.f.ib.holds.map((h) => h.runId).sort()).toEqual([s.runId, ...ids].sort())
      await record()
      expect(s.f.ib.logs.filter((l) => l.kind === 'resend').map((l) => l.runId).sort((a, b) => a - b)).toEqual([s.runId, ...ids].sort((a, b) => a - b))
      expect(s.f.ib.holds).toEqual([])
    } finally {
      restore()
    }
  })

  test('a run still blocked after the record is sent nothing', async () => {
    const restore = silence()
    try {
      const { s, record } = await skippedForSplit()
      // an older entry the split of 12-08 does not answer, ahead of the second run's first day only
      const [blocked] = await skippedFor(s, ['split-pending'], '2026-12-01')
      s.f.cal.seed([{ ticker: 'TQQQ', effectiveOn: '2026-12-02' }])
      await record()
      expect(s.f.ib.logs.filter((l) => l.kind === 'resend').map((l) => l.runId)).toEqual([s.runId])
      expect(s.f.ib.holds.map((h) => h.runId)).toEqual([blocked!])
    } finally {
      restore()
    }
  })

  test('a skipped row of yesterday is not today\'s: nothing is sent', async () => {
    const restore = silence()
    try {
      const { s, record } = await skippedForSplit()
      s.f.ib.logs[0]!.tradeDate = IB_PREV
      await record()
      expect(kinds(s)).toEqual(['skipped'])
    } finally {
      restore()
    }
  })

  test('the reads of the log go through the run lock: while it is held the step waits, and it sends once the lock is let go', async () => {
    const restore = silence()
    let release: (() => void) | undefined
    try {
      const { s, record } = await skippedForSplit()
      const gate = new Promise<void>((r) => { release = r })
      const held = withRunLock(s.runId, () => gate)
      const reads = spyOn(s.f.repos.ibDayLogRepo, 'latestForDate')
      const recording = record()
      const outcome = await Promise.race([recording.then(() => 'done'), new Promise<string>((r) => setTimeout(() => r('waiting'), 50))])
      expect(outcome).toBe('waiting')
      expect(reads).not.toHaveBeenCalled()
      expect(kinds(s)).toEqual(['skipped'])
      release!()
      await held
      expect(await recording).toEqual({ recorded: 1, pending: 0 })
      expect(reads).toHaveBeenCalled()
      expect(kinds(s)).toEqual(['skipped', 'resend'])
    } finally {
      release?.()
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
    // A provisional row is one written before the deploy, or by a Resend before 04:30; the Resend of 10:00 is a sent row.
    const row = { runId: s.runId, tradeDate: IB_TODAY, ordersJson: '[]', explainJson: '[]', engineVersion: 3 }
    if (resend === 'provisional') await s.f.repos.ibDayLogRepo.insert({ ...row, kind: 'provisional', stateJson: '{"cycleSeq":1,"provisional":true}' })
    else await s.f.repos.ibDayLogRepo.insert({ ...row, kind: 'resend', stateJson: '{"cycleSeq":1}' })
    return set
  }

  test('a provisional row of the owner\'s resend does not hide the skip: the reference is stored and the orders are sent once, as final', async () => {
    const restore = silence()
    try {
      const { s, record } = await dismissed('provisional')
      expect(kinds(s)).toEqual(['skipped', 'provisional'])
      expect(s.f.ib.refs).toEqual([])
      await record()
      expect(s.f.ib.refs).toEqual([{ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' }])
      expect(kinds(s)).toEqual(['skipped', 'provisional', 'resend'])
      expect(JSON.parse(s.f.ib.logs[2]!.stateJson)).toMatchObject({ provisional: false, blocked: null })
      expect(s.sent).toHaveLength(2)
      expect(s.sent[1]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.sent[1]).not.toContain('Provisional')
    } finally {
      restore()
    }
  })

  test('the owner\'s Resend at 10:00 of a provisional plan is a sent row: the record leaves the run alone', async () => {
    const restore = silence()
    try {
      const { s, record } = await skippedForSplit({ jobPremarket: null, afterPremarket: 505_000n, at: AT_10_00 })
      await s.f.repos.splitCalendarRepo.dismiss(s.f.cal.rows[0]!.id)
      await logIbPlan((await s.f.repos.ibRunRepo.get(s.runId))!, 'en', { repos: s.f.repos, now: nyNow(IB_TODAY, '10:00') })
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(JSON.parse(s.f.ib.logs[1]!.stateJson)).toMatchObject({ provisional: true })
      await record()
      expect(s.f.ib.refs).toEqual([])
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(s.sent).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('with a sent row there already, nothing is stored or sent', async () => {
    const restore = silence()
    try {
      const { s, record } = await dismissed('sent')
      await record()
      expect(s.f.ib.refs).toEqual([])
      expect(kinds(s)).toEqual(['skipped', 'resend'])
      expect(s.sent).toHaveLength(1)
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
