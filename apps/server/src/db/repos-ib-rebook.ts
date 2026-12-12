import { and, eq, inArray, max, sql } from 'drizzle-orm'
import * as s from './schema'
import type { Db } from './db-type'
import { writeClosing } from './repos-ib-settle'
import type { IbRebook, IbRebookResult } from '../domain/ib/repo-types'

/**
 * `ibFillRepo.rebook`: the later fills deleted, the write stored with its closing, the next cycle opened after the run's greatest fill id and
 * the later fills stored after it, all in one transaction.
 */
export async function rebookFills(db: Db, runId: number, plan: IbRebook): Promise<IbRebookResult> {
  const foreign = [plan.insert, ...plan.moved].find((f) => f !== undefined && f.runId !== runId)
  if (foreign !== undefined) throw new Error(`ib rebook for run ${runId} was given a fill of run ${foreign.runId}`)
  if (plan.next.runId !== runId) throw new Error(`ib rebook for run ${runId} was given a cycle of run ${plan.next.runId}`)
  return db.transaction(async (tx) => {
    if (plan.deleteIds.length > 0) await tx.delete(s.ibFills).where(and(eq(s.ibFills.runId, runId), inArray(s.ibFills.id, plan.deleteIds)))
    if (plan.update !== undefined) {
      const { id, patch: p } = plan.update
      await tx.update(s.ibFills)
        .set({
          side: p.side, shares: p.shares, price: p.price, fee: p.fee, filledOn: p.filledOn, orderKind: p.orderKind,
          ...(p.dayPart === undefined ? {} : { dayPart: p.dayPart }),
          source: sql`CASE WHEN ${s.ibFills.source} = 'assumed' THEN 'manual' ELSE ${s.ibFills.source} END`,
        })
        .where(and(eq(s.ibFills.id, id), eq(s.ibFills.runId, runId)))
    }
    const id = plan.insert === undefined ? null : (await tx.insert(s.ibFills).values(plan.insert))[0].insertId
    await writeClosing(tx, runId, plan.closing)
    const [high] = await tx.select({ n: max(s.ibFills.id) }).from(s.ibFills).where(eq(s.ibFills.runId, runId))
    await tx.insert(s.ibCycles).values({ ...plan.next, openFillId: Math.max(high?.n ?? 0, plan.next.openFillId) })
    const movedIds: number[] = []
    for (const f of plan.moved) movedIds.push((await tx.insert(s.ibFills).values(f))[0].insertId)
    return { id, movedIds }
  })
}
