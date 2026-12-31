import { describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { provisionalOnly } from '../src/domain/ib/delivery'
import type { IbLogKind } from '../src/domain/ib/repo-types'
import { runIbMorning } from '../src/pipeline/ib-day'
import { holdSplitJumps } from '../src/wire/ib-split-jump'
import { order, assumedKit } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'
import { premarketSetup } from './ib-premarket-fixture'

type Setup = Awaited<ReturnType<typeof ibDaySetup>>

const PROV = t('ib-skipped-provisional', 'en')
const none = { sent: 0, paused: 0, skipped: 0, waiting: 0, failed: 0 }
const lastLine = (text: string | undefined) => text?.split('\n').at(-1)

const logRow = (s: Pick<Setup, 'f' | 'runId'>, kind: IbLogKind, at?: number) =>
  s.f.repos.ibDayLogRepo.insert({ runId: s.runId, tradeDate: IB_TODAY, kind, stateJson: '{"cycleSeq":1}', ordersJson: '[]', explainJson: '[]', engineVersion: 3, ...(at === undefined ? {} : { at }) })

/** A run with no close at all, so the 04:30 pass skips it as no-data. */
async function noData(): Promise<Setup> {
  const s = await ibDaySetup({}, { close: 'throw' })
  await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n]])
  return s
}

/** Cycle 1 holds 10 shares and the orders sent on IB_PREV sell them at that day's close: the run waits to be settled. */
async function waiting(): Promise<Setup> {
  const s = await ibDaySetup()
  s.f.ib.cycles[0]!.startDate = '2026-12-02'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await assumedKit(s.f, s.runId).sent(IB_PREV, [order('sell', 'loc', 'quarter', 1_050_000n, 10)])
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, 1_100_000n]])
  return s
}

/** A run holding 10 shares, with the closes of Friday and Monday. */
async function holding(close: bigint, premarket?: bigint): Promise<Setup> {
  const s = await ibDaySetup({}, { premarket: premarket ?? null })
  s.f.ib.cycles[0]!.startDate = '2026-12-01'
  await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n], [IB_PREV, close]])
  return s
}

describe('provisionalOnly', () => {
  test('true when the newest orders row of the day is provisional, false for none, a morning row, or a later morning or resend row', async () => {
    const s = await ibDaySetup()
    const repo = s.f.repos.ibDayLogRepo
    expect(await provisionalOnly(repo, s.runId, IB_TODAY)).toBe(false)
    await logRow(s, 'skipped')
    await logRow(s, 'paused')
    expect(await provisionalOnly(repo, s.runId, IB_TODAY)).toBe(false)
    await logRow(s, 'provisional')
    expect(await provisionalOnly(repo, s.runId, IB_TODAY)).toBe(true)
    expect(await provisionalOnly(repo, s.runId, IB_PREV)).toBe(false)
    await logRow(s, 'morning')
    expect(await provisionalOnly(repo, s.runId, IB_TODAY)).toBe(false)
    await logRow(s, 'provisional')
    expect(await provisionalOnly(repo, s.runId, IB_TODAY)).toBe(true)
    await logRow(s, 'resend')
    expect(await provisionalOnly(repo, s.runId, IB_TODAY)).toBe(false)
  })
})

describe('a skip after provisional orders', () => {
  test('a skip after a pre-04:30 provisional row ends with the provisional line, and the day stays unassumed', async () => {
    const restore = silence()
    try {
      const s = await noData()
      await logRow(s, 'provisional')
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(s.sent).toHaveLength(1)
      expect(lastLine(s.sent[0])).toBe(PROV)
      expect(s.sent[0]!.split('\n')).toHaveLength(2)
      expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['provisional', 'skipped'])
      expect(s.f.notifications[0]).toMatchObject({ runId: s.runId, text: s.sent[0] })
    } finally {
      restore()
    }
  })

  test('after a morning row, or with no row, it does not', async () => {
    const restore = silence()
    try {
      const plain = await noData()
      expect(await runIbMorning(plain.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(plain.sent[0]).not.toContain(PROV)

      const sent = await noData()
      await logRow(sent, 'provisional')
      await logRow(sent, 'morning')
      expect(await runIbMorning(sent.deps, { kind: 'early' })).toEqual({ ...none })
      expect(sent.sent.join('\n')).not.toContain(PROV)
    } finally {
      restore()
    }
  })

  test('the waiting message of an unsettled day ends with it too, after the assumed days', async () => {
    const restore = silence()
    try {
      const s = await waiting()
      await logRow(s, 'provisional')
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(s.sent).toHaveLength(1)
      expect(lastLine(s.sent[0])).toBe(PROV)
      expect(s.sent[0]!.split('\n')[0]).not.toContain(PROV)

      const plain = await waiting()
      expect(await runIbMorning(plain.deps, { kind: 'early' })).toEqual({ ...none, skipped: 1 })
      expect(plain.sent[0]).not.toContain(PROV)
    } finally {
      restore()
    }
  })
})

describe('the split and jump hold messages after provisional orders', () => {
  test('the split hold of the pass (the closes moved like a split) ends with it; without a provisional row it does not', async () => {
    const restore = silence()
    try {
      const s = await holding(500_000n)
      await logRow(s, 'provisional')
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, paused: 1 })
      expect(s.sent).toHaveLength(1)
      expect(lastLine(s.sent[0])).toBe(t('ib-skipped-provisional', 'en'))
      expect(s.sent[0]).toContain(t('ib-split-answer', 'en'))

      const plain = await holding(500_000n)
      expect(await runIbMorning(plain.deps, { kind: 'early' })).toEqual({ ...none, paused: 1 })
      expect(lastLine(plain.sent[0])).toBe(t('ib-split-answer', 'en'))
    } finally {
      restore()
    }
  })

  test('the jump hold of the pass (a stored pre-market price that moved like a split) ends with it; without a provisional row it does not', async () => {
    const restore = silence()
    try {
      const s = await holding(1_000_000n)
      await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' })
      await logRow(s, 'provisional')
      expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ ...none, paused: 1 })
      expect(s.sent).toHaveLength(1)
      expect(s.sent[0]).toContain(t('ib-split-head-premarket', 'en', { name: 'Tq', ticker: 'TQQQ' }))
      expect(lastLine(s.sent[0])).toBe(PROV)

      const plain = await holding(1_000_000n)
      await plain.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 505_000n, source: 'premarket' })
      expect(await runIbMorning(plain.deps, { kind: 'early' })).toEqual({ ...none, paused: 1 })
      expect(lastLine(plain.sent[0])).toBe(t('ib-split-answer', 'en'))
    } finally {
      restore()
    }
  })

  test('holdSplitJumps (pre-market step, reference route, resume): a provisional-only day ends with the line; with a sent row the cancel line shows and the provisional line does not', async () => {
    const restore = silence()
    try {
      const env = (s: Awaited<ReturnType<typeof premarketSetup>>) => ({
        repos: s.f.repos, today: s.deps.today, now: s.deps.now,
        notify: { allowedChatIds: s.deps.allowedChatIds, send: s.deps.send, notificationRepo: s.deps.repos.notificationRepo }, lang: 'en' as const,
      })
      const make = async () => {
        const s = await premarketSetup()
        await ibFill(s.f, s.runId, 'buy', 10, 100_000n, IB_PREV)
        s.at('04:00')
        s.f.ib.refs.push({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 50_500n, source: 'premarket', pricedAt: null })
        return s
      }

      const provisional = await make()
      await logRow(provisional, 'provisional')
      expect(await holdSplitJumps(env(provisional), 'TQQQ', await provisional.f.repos.ibRunRepo.list())).toEqual([provisional.runId])
      expect(provisional.sent).toHaveLength(1)
      expect(lastLine(provisional.sent[0])).toBe(PROV)

      const confirmed = await make()
      await logRow(confirmed, 'provisional')
      await logRow(confirmed, 'morning', Date.parse(`${IB_TODAY}T04:30:00-05:00`) / 1000)
      expect(await holdSplitJumps(env(confirmed), 'TQQQ', await confirmed.f.repos.ibRunRepo.list())).toEqual([confirmed.runId])
      expect(confirmed.sent[0]).toContain(t('ib-split-sent-cancel', 'en', { time: '04:30' }))
      expect(confirmed.sent[0]).not.toContain(PROV)

      const plain = await make()
      expect(await holdSplitJumps(env(plain), 'TQQQ', await plain.f.repos.ibRunRepo.list())).toEqual([plain.runId])
      expect(plain.sent[0]).not.toContain(PROV)
    } finally {
      restore()
    }
  })
})
