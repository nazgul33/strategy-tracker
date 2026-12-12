export const now = new Date('2026-11-20T12:00:00Z')

export const noReviews = { listUnfrozenKept: async () => [], insertIgnore: async () => {} }

export function unfrozen(id: number) {
  return {
    id, runId: 1, ticker: 'AAPL', captureId: id * 10, status: 'confirmed' as const, side: 'buy', shares: 2, price: 1_000_000n, fee: null, filledOn: '2026-11-04',
    detectedSide: 'buy', detectedShares: 2, detectedPrice: 1_000_000n, detectedFilledOn: '2026-11-04', detectedFee: null, detectedAt: '2026-11-04 00:00:00',
  }
}

export function makeRepos(over: { sweepDrafts?: (d: Date) => Promise<number>; sweepOrphans?: () => Promise<number[]>; listUnfrozenKept?: () => Promise<any[]>; sweepPendingDelivery?: () => Promise<number>; deleteOlderThan?: (d: Date) => Promise<{ chatId: string; unanswered: number }[]>; requeueUnfinished?: () => Promise<{ chatId: string; count: number }[]> } = {}) {
  const draftArgs: Date[] = []
  const choiceCutoffs: Date[] = []
  const inserted: number[] = []
  const calls: string[] = []
  let orphanCalls = 0
  const repos = {
    visionReviewRepo: {
      listUnfrozenKept: async () => {
        calls.push('listUnfrozenKept')
        return over.listUnfrozenKept ? over.listUnfrozenKept() : []
      },
      insertIgnore: async (row: { pendingFillId: number }) => { inserted.push(row.pendingFillId) },
    },
    simRepo: {
      sweepDrafts: async (d: Date) => {
        calls.push('sweepDrafts')
        draftArgs.push(d)
        return over.sweepDrafts ? over.sweepDrafts(d) : 0
      },
    },
    captureImageRepo: {
      sweepOrphans: async () => {
        calls.push('sweepOrphans')
        orphanCalls++
        return over.sweepOrphans ? over.sweepOrphans() : []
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
  return { repos, draftArgs, choiceCutoffs, inserted, calls, orphanCalls: () => orphanCalls }
}
