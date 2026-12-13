export const now = new Date('2026-11-20T12:00:00Z')

export function makeRepos(over: { sweepDrafts?: (d: Date) => Promise<number>; sweepOrphans?: (today: string) => Promise<number[]>; sweepPendingDelivery?: () => Promise<number>; deleteOlderThan?: (d: Date) => Promise<{ chatId: string; unanswered: number }[]>; requeueUnfinished?: () => Promise<{ chatId: string; count: number }[]> } = {}) {
  const draftArgs: Date[] = []
  const choiceCutoffs: Date[] = []
  const calls: string[] = []
  let orphanCalls = 0
  const orphanDays: string[] = []
  const repos = {
    simRepo: {
      sweepDrafts: async (d: Date) => {
        calls.push('sweepDrafts')
        draftArgs.push(d)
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
    },
  }
  return { repos, draftArgs, choiceCutoffs, calls, orphanDays, orphanCalls: () => orphanCalls }
}
