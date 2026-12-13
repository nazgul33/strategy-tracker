import type { IbClosing, IbFillRow, NewIbFill } from '../src/domain/ib/repo-types'
import type { makeIbSettleFake } from './ib-fakes-settle'

/** `ibFillRepo.insertMany` over the fake's own fills, as `repos-ib.ts` writes it: in order, with the closing, and none of it stays when a fill fails. */
export function makeIbInsertMany(store: { fills: IbFillRow[]; settle: ReturnType<typeof makeIbSettleFake>; addFill: (f: NewIbFill) => number }) {
  return async function insertMany(runId: number, fs: NewIbFill[], closing?: IbClosing): Promise<number[]> {
    const start = store.fills.length
    return store.settle.withClosing(runId, closing, () => {
      try {
        return fs.map((f) => {
          if (f.runId !== runId) throw new Error(`insertMany: fill.runId ${f.runId} differs from runId ${runId}`)
          return store.addFill(f)
        })
      } catch (e) {
        store.fills.splice(start)
        throw e
      }
    })
  }
}
