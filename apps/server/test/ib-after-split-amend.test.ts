import { describe, expect, spyOn, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { makeSplitRecorder, type RecordedContext } from '../src/market/splits'
import { withRunLock } from '../src/domain/run-lock'
import { makeIbAfterSplit } from '../src/wire/ib-after-split'
import { IB_PREV, IB_TODAY, ibFill, noneCorrection, silence } from './ib-day-fixture'
import { AT_09_40, FRI, SPLIT, bar, skippedForSplit, type Setup } from './ib-expected-split-fixture'

const REPLACE = t('ib-orders-replace', 'en')
const FROM = { numerator: 2, denominator: 1 }
const THREE = { date: IB_TODAY, numerator: 3, denominator: 1 }
const AT_16_30 = new Date(`${IB_TODAY}T21:30:00Z`) // winter: New York is UTC-5

/**
 * A run skipped for the calendar's 2-for-1 split and sent its orders on that basis when the provider's record came (09:40); the
 * provider's row is then 2-for-1. `amend` is the provider's report of 3-for-1 through the real recorder, whose `onRecorded` is the step
 * under test with the context the recorder builds (`ctx`, left as it is by default).
 */
async function sentOnTwoForOne(o: { secondRun?: boolean } = {}) {
  const set = await skippedForSplit(o)
  const { s } = set
  if (set.second !== null) {
    // like the first run: holding 10 shares since Friday, so that the split changes its orders
    s.f.ib.cycles.find((c) => c.runId === set.second)!.startDate = FRI
    await ibFill(s.f, set.second, 'buy', 10, 1_000_000n, FRI)
  }
  await set.record()
  const clock = { at: AT_09_40() }
  const hooks = { send: s.deps.send }
  const after = makeIbAfterSplit({
    repos: s.f.repos, allowedChatIds: ['c1'], send: (chat, text, extra) => hooks.send(chat, text, extra), lang: 'en', today: () => IB_TODAY, now: () => clock.at,
  })
  const contexts: RecordedContext[] = []
  const amend = makeSplitRecorder({
    cycleStarts: async () => [], fetchBars: async () => ({ bars: [bar(FRI, 333_300n), bar('2026-12-07', 333_300n)], splits: [] }),
    repos: s.f.repos, today: () => IB_TODAY,
    onRecorded: async (split, ctx) => { contexts.push(ctx); await after(split, ctx) },
  })
  const sentRows = () => s.f.ib.logs.filter((l) => l.kind === 'morning' || l.kind === 'resend')
  return { ...set, clock, hooks, after, contexts, sentRows, amend: () => amend('TQQQ', [THREE]) }
}

/** The provider's row is made 3-for-1 with nothing after it, so that the plan differs from the orders sent: only the step's context decides. */
const recordedAlone = (s: Setup) => makeSplitRecorder({
  cycleStarts: async () => [], fetchBars: async () => ({ bars: [bar(FRI, 333_300n)], splits: [] }),
  repos: s.f.repos, today: () => IB_TODAY, onRecorded: async () => {},
})('TQQQ', [THREE])

describe('after a corrected ratio the changed orders are sent again', () => {
  test('an active run assuming the split, with orders sent today that change, gets exactly one replacing message', async () => {
    const restore = silence()
    try {
      const { s, amend, contexts, sentRows } = await sentOnTwoForOne()
      expect(s.sent).toHaveLength(2)
      expect(sentRows()).toHaveLength(1)
      expect(await amend()).toEqual({ recorded: 1, pending: 0 })
      expect(contexts).toHaveLength(1)
      expect(contexts[0]!.amendedFrom).toEqual(FROM)
      expect(s.sent).toHaveLength(3)
      expect(s.sent[2]).toContain(`Infinite Buying orders for ${IB_TODAY}`)
      expect(s.sent[2]).toContain(REPLACE)
      expect(s.sent[2]).toContain('Assumed until you answer: 30 sh')
      expect(sentRows()).toHaveLength(2)
      expect(s.sentExtras[2]).toMatchObject({ reply_markup: { inline_keyboard: [[{ callback_data: `ib:s:${s.runId}:${IB_TODAY}` }]] } })

      // the same report again amends nothing
      await amend()
      expect(s.sent).toHaveLength(3)
    } finally {
      restore()
    }
  })

  test('orders that come out equal send nothing', async () => {
    const restore = silence()
    try {
      const { s, after, sentRows } = await sentOnTwoForOne()
      await after({ ticker: 'TQQQ', effectiveOn: SPLIT.date }, { amendedFrom: FROM })
      expect(s.sent).toHaveLength(2)
      expect(sentRows()).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a paused run gets nothing', async () => {
    const restore = silence()
    try {
      const { s, amend, sentRows } = await sentOnTwoForOne()
      await s.f.repos.ibRunRepo.updateStatus(s.runId, 'paused', null)
      await amend()
      expect(s.sent).toHaveLength(2)
      expect(sentRows()).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('a run that answered the day gets nothing, the run beside it with no answer does; one that answered none is not sent either', async () => {
    const restore = silence()
    try {
      const { s, second, amend, sentRows } = await sentOnTwoForOne({ secondRun: true })
      expect(s.sent).toHaveLength(4)
      await noneCorrection(s.f, s.runId, IB_TODAY)
      await amend()
      expect(sentRows().map((l) => l.runId)).toEqual([s.runId, second!, second!])
      expect(s.sent).toHaveLength(5)
      expect(s.sent[4]).toContain(REPLACE)
    } finally {
      restore()
    }
  })

  test('a run whose latest cycle began after the split gets nothing', async () => {
    const restore = silence()
    try {
      const { s, after, sentRows } = await sentOnTwoForOne()
      await recordedAlone(s)
      // the run's cycle began on 2026-12-04: a split of 12-03 is none it assumes, however its orders differ from the ones sent
      await after({ ticker: 'TQQQ', effectiveOn: '2026-12-03' }, { amendedFrom: FROM })
      expect(s.sent).toHaveLength(2)
      expect(sentRows()).toHaveLength(1)

      await after({ ticker: 'TQQQ', effectiveOn: SPLIT.date }, { amendedFrom: FROM })
      expect(s.sent).toHaveLength(3)
    } finally {
      restore()
    }
  })

  test('after 16:00 New York nothing is sent', async () => {
    const restore = silence()
    try {
      const { s, amend, clock, sentRows } = await sentOnTwoForOne()
      clock.at = AT_16_30
      await amend()
      expect(s.sent).toHaveLength(2)
      expect(sentRows()).toHaveLength(1)
    } finally {
      restore()
    }
  })

  test('with amendedFrom null no replacing message goes to a run that was not waiting', async () => {
    const restore = silence()
    try {
      const { s, after, sentRows } = await sentOnTwoForOne()
      await recordedAlone(s)
      const day = { ticker: 'TQQQ', effectiveOn: SPLIT.date }
      await after(day, { amendedFrom: null })
      await after(day)
      expect(s.sent).toHaveLength(2)
      expect(sentRows()).toHaveLength(1)

      await after(day, { amendedFrom: FROM })
      expect(s.sent).toHaveLength(3)
      expect(s.sent[2]).toContain(REPLACE)
    } finally {
      restore()
    }
  })

  test('a run the step already sent is not sent twice', async () => {
    const restore = silence()
    try {
      // the provider's row is recorded with no step after it: the run still waits (skipped for the split, no sent row)
      const { s } = await skippedForSplit()
      // the step's own send books a fill, so that the plan now differs from the row it just logged: the only thing that keeps the amendment from replacing it is `skip`
      let booked = false
      const after = makeIbAfterSplit({
        repos: s.f.repos, allowedChatIds: ['c1'], lang: 'en', today: () => IB_TODAY, now: AT_09_40,
        send: async (chat, text, extra) => {
          await s.deps.send(chat, text, extra)
          if (!booked) { booked = true; await ibFill(s.f, s.runId, 'buy', 1, 1_000_000n, IB_PREV) }
        },
      })
      await makeSplitRecorder({
        cycleStarts: async () => [], fetchBars: async () => ({ bars: [bar(FRI, 500_000n)], splits: [] }),
        repos: s.f.repos, today: () => IB_TODAY, onRecorded: async () => {},
      })('TQQQ', [SPLIT])
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped'])
      await after({ ticker: 'TQQQ', effectiveOn: SPLIT.date }, { amendedFrom: FROM })
      expect(booked).toBe(true)
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['skipped', 'morning'])
      expect(s.sent).toHaveLength(2)
      expect(s.sent.some((text) => text.includes(REPLACE))).toBe(false)
    } finally {
      restore()
    }
  })

  test('a run whose corrections cannot be read is left out and the failure is logged; the next run is still sent', async () => {
    const error = spyOn(console, 'error').mockImplementation(() => {})
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      const { s, second, amend, sentRows } = await sentOnTwoForOne({ secondRun: true })
      const read = s.f.repos.ibCorrectionRepo.listForRun.bind(s.f.repos.ibCorrectionRepo)
      s.f.repos.ibCorrectionRepo.listForRun = async (id) => { if (id === s.runId) throw new Error('db down'); return read(id) }
      await amend()
      expect(sentRows().map((l) => l.runId)).toEqual([s.runId, second!, second!])
      expect(s.sent).toHaveLength(5)
      expect(error.mock.calls.filter((c) => c[0] === 'ib orders after a corrected split failed:' && (c[1] as { runId: number }).runId === s.runId)).toHaveLength(1)
    } finally {
      error.mockRestore()
      log.mockRestore()
    }
  })

  test('no run lock is held while a message is sent, and a failing send does not stop the next run', async () => {
    const restore = silence()
    try {
      const { s, second, amend, sentRows, hooks } = await sentOnTwoForOne({ secondRun: true })
      const real = hooks.send
      // a failing send is caught and logged inside `sendChangedOrders` (`ib orders after a settle failed:`), not by `resendAfterAmendment`
      const free = async (id: number) => Promise.race([withRunLock(id, async () => true), new Promise<boolean>((r) => setTimeout(() => r(false), 200))])
      const lockFree: boolean[] = []
      let calls = 0
      hooks.send = async (chat, text, extra) => {
        lockFree.push(await free(s.runId), await free(second!))
        if (++calls === 1) throw new Error('telegram down')
        await real(chat, text, extra)
      }
      await amend()
      expect(calls).toBe(2)
      expect(sentRows().map((l) => l.runId)).toEqual([s.runId, second!, s.runId, second!])
      expect(s.sent).toHaveLength(5)
      expect(lockFree).toEqual([true, true, true, true])
    } finally {
      restore()
    }
  })
})
