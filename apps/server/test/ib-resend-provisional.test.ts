import { describe, expect, test } from 'bun:test'
import type { NyNow } from '../src/domain/ib/order-day'
import { resendIfChanged } from '../src/domain/ib/resend'
import { t } from '@st/telegram/i18n'
import { makeFakes } from './http-fakes'
import { IB_PREV, IB_TODAY, ibFill, ibRunInput, seedCloses } from './ib-day-fixture'
import { nyNow } from './ny-now-fixture'

const TUE_10H: NyNow = nyNow(IB_TODAY, '10:00')

/** A run on TQQQ since Monday 2026-12-07 whose close is stored and whose Tuesday has no reference price: the plan is provisional. */
async function setup() {
  const f = makeFakes()
  const runId = await f.repos.ibRunRepo.create(ibRunInput('TQQQ', 'Tq'))
  await seedCloses(f, 'TQQQ', [[IB_PREV, 100_000n]])
  const deps = { repos: f.repos, now: TUE_10H }
  const run = async () => (await f.repos.ibRunRepo.get(runId))!
  return { f, runId, deps, run }
}

describe('resendIfChanged with afterProvisional', () => {
  const withRef = async () => {
    const s = await setup()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    return s
  }

  test('afterProvisional: a final newest sent row answers null and writes nothing', async () => {
    const s = await withRef()
    expect(await resendIfChanged(await s.run(), 'en', s.deps)).not.toBeNull()
    await ibFill(s.f, s.runId, 'buy', 5, 100_000n, IB_PREV)
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { onlyReplace: true, afterProvisional: true })).toBeNull()
    expect(s.f.ib.logs).toHaveLength(1)
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { onlyReplace: true })).not.toBeNull()
    expect(s.f.ib.logs).toHaveLength(2)
  })

  test('afterProvisional: no sent row answers null', async () => {
    const s = await withRef()
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { afterProvisional: true })).toBeNull()
    expect(s.f.ib.logs).toEqual([])
  })

  test('afterProvisional: a provisional newest sent row and a final plan that differs logs one resend row', async () => {
    const s = await setup()
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { sendProvisional: true })).not.toBeNull()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: IB_TODAY, price: 101_000n, source: 'premarket' })
    const res = await resendIfChanged(await s.run(), 'en', s.deps, { onlyReplace: true, afterProvisional: true })
    expect(res).not.toBeNull()
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['resend', 'resend'])
    expect(res!.chunks[0]!.split('\n').slice(1, 3)).toEqual([t('ib-orders-replace', 'en'), t('ib-orders-replace-provisional', 'en')])
  })
})

describe('resendIfChanged with sendProvisional', () => {
  test('sendProvisional sends a provisional plan: a resend row with provisional: true', async () => {
    const s = await setup()
    const res = (await resendIfChanged(await s.run(), 'en', s.deps, { sendProvisional: true }))!
    expect(res.plan).toMatchObject({ provisional: true, blocked: null })
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['resend', IB_TODAY]])
    expect(JSON.parse(s.f.ib.logs[0]!.stateJson)).toMatchObject({ provisional: true })
    expect(res.chunks.join('\n')).toContain('If one is stored before 09:30 New York, the orders that replace these are sent by themselves')
  })

  test('without sendProvisional a provisional plan answers null and writes nothing', async () => {
    const s = await setup()
    expect(await resendIfChanged(await s.run(), 'en', s.deps)).toBeNull()
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { sendProvisional: false })).toBeNull()
    expect(s.f.ib.logs).toEqual([])
  })

  test('sendProvisional with orders equal to the last sent ones answers null', async () => {
    const s = await setup()
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { sendProvisional: true })).not.toBeNull()
    expect(await resendIfChanged(await s.run(), 'en', s.deps, { sendProvisional: true })).toBeNull()
    expect(s.f.ib.logs).toHaveLength(1)
  })
})
