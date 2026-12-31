import { test, expect } from 'bun:test'
import type { IbPlanView } from '../src/domain/ib/view'
import { logRow } from '../src/domain/ib/day-log'
import type { IbDayLogRepo } from '../src/domain/ib/repo-types'
import { SENT_KINDS } from '../src/domain/ib/sent-orders'

export interface DeliverySetup { repo: IbDayLogRepo; runId: number }

// logRow reads only the date, the orders and the explanation of a plan apart from the state it keeps whole.
const plan = (date: string) => ({ date, orders: [], explain: [] }) as unknown as IbPlanView

/** The delivery cases of the daily log, run on the fake and on the database. `make` hands out a fresh run each call. */
export function dayDeliveryCases(make: () => Promise<DeliverySetup>) {
  test('a morning row from logRow is pending; a skipped row is null; setDelivery writes by id', async () => {
    const { repo, runId } = await make()
    const morning = await repo.insert(logRow('morning', runId, 1, plan('2026-12-07')))
    const skipped = await repo.insert(logRow('skipped', runId, 1, plan('2026-12-07')))
    expect((await repo.get(runId, morning))!.delivery).toBe('pending')
    expect((await repo.get(runId, skipped))!.delivery).toBeNull()
    await repo.setDelivery(morning, 'telegram')
    expect((await repo.get(runId, morning))!.delivery).toBe('telegram')
    expect((await repo.get(runId, skipped))!.delivery).toBeNull()
  })

  test('sweepPendingDelivery turns every pending row none and answers the count', async () => {
    const { repo, runId } = await make()
    await repo.sweepPendingDelivery() // the database is shared: rows other suites left pending are cleared first, so the count below is this test's (this holds while `bun test` runs files one after another, as it does by default)
    const a = await repo.insert(logRow('morning', runId, 1, plan('2026-12-07')))
    const b = await repo.insert(logRow('resend', runId, 1, plan('2026-12-07')))
    const c = await repo.insert(logRow('resend', runId, 1, plan('2026-12-08')))
    const d = await repo.insert(logRow('paused', runId, 1, plan('2026-12-08')))
    await repo.setDelivery(c, 'telegram')
    expect(await repo.sweepPendingDelivery()).toBe(2)
    expect((await repo.get(runId, a))!.delivery).toBe('none')
    expect((await repo.get(runId, b))!.delivery).toBe('none')
    expect((await repo.get(runId, c))!.delivery).toBe('telegram')
    expect((await repo.get(runId, d))!.delivery).toBeNull()
    expect(await repo.sweepPendingDelivery()).toBe(0)
  })

  test('listSent, sentForDates and latestForDate carry the delivery', async () => {
    const { repo, runId } = await make()
    const morning = await repo.insert(logRow('morning', runId, 1, plan('2026-12-07')))
    const resend = await repo.insert(logRow('resend', runId, 1, plan('2026-12-07')))
    const skipped = await repo.insert(logRow('skipped', runId, 1, plan('2026-12-07')))
    await repo.setDelivery(morning, 'none')
    await repo.setDelivery(resend, 'web')
    expect((await repo.listSent(runId, '2026-12-07')).map((r) => [r.id, r.delivery])).toEqual([[morning, 'none'], [resend, 'web']])
    expect((await repo.sentForDates(runId, ['2026-12-07'])).map((r) => [r.id, r.delivery])).toEqual([[morning, 'none'], [resend, 'web']])
    const latest = await repo.latestForDate(runId, '2026-12-07', SENT_KINDS)
    expect([latest!.id, latest!.kind, latest!.delivery]).toEqual([resend, 'resend', 'web'])
    expect((await repo.latestForDate(runId, '2026-12-07', ['skipped']))!.id).toBe(skipped)
  })
}
