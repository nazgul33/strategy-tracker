import type { IbDayLogRow, IbSentRow, NewIbDayPart } from '../src/domain/ib/repo-types'

export const now = new Date('2026-11-20T12:00:00Z')

export function makeRepos(over: { sweepDrafts?: (d: Date) => Promise<number>; sweepOrphans?: (today: string) => Promise<number[]>; sweepPendingDelivery?: () => Promise<number>; unplanned?: () => Promise<{ id: number; runId: number; tradeDate: string; at: number }[]>; deleteOlderThan?: (d: Date) => Promise<{ chatId: string; unanswered: number }[]>; requeueUnfinished?: () => Promise<{ chatId: string; count: number }[]> } = {}) {
  const choiceCutoffs: Date[] = []
  const calls: string[] = []
  let orphanCalls = 0
  const orphanDays: string[] = []
  const repos = {
    simRepo: {
      sweepDrafts: async (d: Date) => {
        calls.push('sweepDrafts')
        return over.sweepDrafts ? over.sweepDrafts(d) : 0
      },
    },
    captureImageRepo: {
      sweepOrphans: async (today: string) => {
        calls.push('sweepOrphans')
        orphanCalls++
        orphanDays.push(today)
        return over.sweepOrphans ? over.sweepOrphans(today) : []
      },
    },
    captureChoiceRepo: {
      deleteOlderThan: async (d: Date) => {
        choiceCutoffs.push(d)
        return over.deleteOlderThan ? over.deleteOlderThan(d) : []
      },
      requeueUnfinished: async () => {
        calls.push('requeueUnfinished')
        return over.requeueUnfinished ? over.requeueUnfinished() : []
      },
    },
    ibDayLogRepo: {
      sweepPendingDelivery: async () => {
        return over.sweepPendingDelivery ? over.sweepPendingDelivery() : 0
      },
      unplanned: async (): Promise<{ id: number; runId: number; tradeDate: string; at: number }[]> => (over.unplanned ? over.unplanned() : []),
      get: async (_runId: number, _id: number): Promise<IbDayLogRow | null> => null,
      sentForDates: async (_runId: number, _dates: readonly string[]): Promise<IbSentRow[]> => [],
    },
    ibDayPlanRepo: { backfill: async (_parts: readonly NewIbDayPart[]): Promise<number> => 0 },
  }
  return { repos, choiceCutoffs, calls, orphanDays, orphanCalls: () => orphanCalls }
}
