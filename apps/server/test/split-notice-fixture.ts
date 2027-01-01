import { spyOn } from 'bun:test'
import type { ISODate } from '@st/calendar'
import type { LangSource } from '@st/telegram/i18n'
import type { IbCycleRepo } from '../src/domain/ib/repo-types'
import { SPLIT_HOLD_FROM, SPLIT_PAUSE_FROM, type RunSplitAnswerRow, type SplitAnswerKind, type SplitEventRow } from '../src/domain/run-split-types'
import { SPLIT_CALENDAR_READ_AT } from '../src/domain/split-calendar-read'
import { makeSplitNotice } from '../src/wire/split-notice'
import { makeSplitCalendarFake, type SeedRow } from './split-calendar-fakes'

// Shared by the split-notice*.test.ts files.
export interface Run { id: number; name: string; ticker: string; status: string; pauseCause?: 'split' | null; createdAt?: string }

export const SPLIT = { ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 }
export const HEAD = 'TQQQ: the provider reports a 2-for-1 split on 2026-12-08. The stored prices were refreshed.'
export const NONE = 'No active or paused run trades it.'
/** The sentences the notice's IB line and its runs-unknown line carry. */
export const HINT = ' Answer on the run\'s page, or with "Split as assumed" under its next orders message.'
export const RUNS_UNKNOWN = 'The runs on this ticker could not be listed. An Infinite Buying run on it assumes the split until you answer it on the run\'s page.'

interface Corr { id: number; kind: 'split' | 'manual' | 'none' | 'cash'; effectiveOn: string; ratioNum?: number; ratioDen?: number }
export interface Opts {
  mr?: Run[]; vr?: Run[]; ib?: Run[]; chats?: string[]; lang?: LangSource; failList?: 'mr' | 'vr' | 'ib'; failSend?: boolean
  /** The corrections of an IB run, by run id; `failCorrections` names the run whose read throws. */
  corrections?: Record<number, Corr[]>; failCorrections?: number
  /** The start day of the latest cycle of an IB run, by run id (or `'fail'`: the read throws); a run not named has no cycle. */
  cycles?: Record<number, string | 'fail'>
  /**
   * The splits already recorded for the ticker (the one being announced is not among them, unless `hold` is given); `failSplits` makes their
   * read throw.
   */
  recorded?: { effectiveOn: string; source: 'provider' | 'owner'; numerator?: number; denominator?: number }[]; failSplits?: boolean
  /**
   * The split hold of the MR and VR runs: `splitHoldFrom` is stored (`from`, 2026-11-20 by default), the announced split is a provider row of
   * the ticker, and `answers` are the answers of each run by id; `failAnswers` names the run whose answers cannot be read.
   */
  hold?: { from?: string; answers?: Record<number, { effectiveOn: string; numerator: number | null; denominator: number | null; kind: SplitAnswerKind }[]>; failAnswers?: number
    /** `splitPauseFrom`, without which no IB run has an open split; `events` are the split events of each run by id. */
    pauseFrom?: string; events?: Record<number, SplitEventRow[]> }
  /**
   * The split calendar the notice reads: the entries of TQQQ (the day of each is a `SeedRow`), the instant of the last complete read
   * (`readAt`: an ISO instant, none by default) and the clock (2026-12-08 at 15:00 UTC); `failRead` makes the entries' read throw.
   */
  calendar?: { entries?: (Partial<SeedRow> & { effectiveOn: string })[]; readAt?: string; failRead?: boolean }
}

export function setup(o: Opts = {}) {
  const rows: { runId: number | null; chatId: string; text: string }[] = []
  const sent: [string, string][] = []
  const correctionReads: number[] = []
  const list = (strategy: 'mr' | 'vr' | 'ib') => async (): Promise<Run[]> => {
    if (o.failList === strategy) throw new Error('db-down')
    return o[strategy] ?? []
  }
  const cal = makeSplitCalendarFake()
  cal.seed((o.calendar?.entries ?? []).map((e) => ({ ticker: 'TQQQ', ...e, effectiveOn: e.effectiveOn as ISODate })))
  const settings: Record<string, string> = o.calendar?.readAt === undefined ? {} : { [SPLIT_CALENDAR_READ_AT]: o.calendar.readAt }
  if (o.hold) settings[SPLIT_HOLD_FROM] = o.hold.from ?? '2026-11-20'
  if (o.hold?.pauseFrom) settings[SPLIT_PAUSE_FROM] = o.hold.pauseFrom
  const holdRepos = {
    splitEventRepo: { listForRun: async (runId: number) => o.hold?.events?.[runId] ?? [] },
    priceSplitPendingRepo: { list: async () => [] }, priceHistoryRepo: { listForTicker: async () => [] }, ibRefPriceRepo: { get: async () => null },
    runSplitRepo: {
      listForRun: async (runId: number): Promise<RunSplitAnswerRow[]> => {
        if (o.hold?.failAnswers === runId) throw new Error('db-down')
        return (o.hold?.answers?.[runId] ?? []).map((a, i) => ({
          id: i + 1, runId, ticker: 'TQQQ', sharesAfter: null, cashInLieuCents: 0, sharesBefore: 0, stateBefore: null, createdAt: 'x', createdAtMs: 0, ...a,
        }) as RunSplitAnswerRow)
      },
    },
  }
  const recorded = [...(o.recorded ?? []), ...(o.hold === undefined ? [] : [{ effectiveOn: SPLIT.effectiveOn, source: 'provider' as const, numerator: SPLIT.numerator, denominator: SPLIT.denominator }])]
  const calendarRepos = {
    splitCalendarRepo: { listForTicker: async (ticker: string) => { if (o.calendar?.failRead) throw new Error('db-down'); return cal.splitCalendarRepo.listForTicker(ticker) } },
    settingsRepo: { getAll: async () => ({ ...settings }) },
  }
  const reads = o.hold !== undefined ? { ...calendarRepos, ...holdRepos } : o.calendar !== undefined ? calendarRepos : {}
  const notice = makeSplitNotice({
    now: () => new Date('2026-12-08T15:00:00Z'),
    repos: {
      ...reads,
      runRepo: { list: list('mr') },
      vrRunRepo: { list: list('vr') },
      ibRunRepo: { list: list('ib') },
      ibCycleRepo: {
        latest: async (runId) => {
          const start = o.cycles?.[runId]
          if (start === 'fail') throw new Error('db-down')
          return start === undefined ? null : ({ runId, startDate: start as ISODate } as NonNullable<Awaited<ReturnType<IbCycleRepo['latest']>>>)
        },
      },
      ibCorrectionRepo: {
        listForRun: async (runId) => {
          correctionReads.push(runId)
          if (o.failCorrections === runId) throw new Error('db-down')
          return (o.corrections?.[runId] ?? []).map((c) => ({
            runId, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: null, note: null, createdAt: 'x', ...c,
          }))
        },
      },
      priceSplitRepo: {
        listForTicker: async (ticker) => {
          if (o.failSplits) throw new Error('db-down')
          return recorded.map((r) => ({ ticker, numerator: 3, denominator: 2, recordedAt: 'x', ...r }))
        },
      },
      notificationRepo: { insert: async (n) => { rows.push(n) } },
    },
    allowedChatIds: o.chats ?? ['c1'],
    send: async (chatId, text) => {
      if (o.failSend) throw new Error('telegram-down')
      sent.push([chatId, text])
    },
    lang: o.lang ?? 'en',
  })
  return { notice, rows, sent, correctionReads }
}

/** Runs `fn` with console.error captured, and answers what was logged. */
export async function logged(fn: () => Promise<void>): Promise<unknown[][]> {
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  try {
    await fn()
    return errors.mock.calls.map((c) => [...c])
  } finally {
    errors.mockRestore()
  }
}
