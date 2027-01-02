import { describe, expect, it } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { makeCaptureRouting } from '../src/wire/capture-route'
import { PNG_B64, staticVision } from './wire-capture-fakes'
import { fill, visionOf } from './capture-route-ib-fixture'
import { quietConsole } from './split-events-fixture'
import { HALVED, PREV, SPLIT, TODAY, allWorld, type AllWorld } from './split-pause-all-fixture'

// What the pause message tells him to do about an order that filled. For MR and VR a fill of the split's day cannot be booked before his
// answer, so its screenshot has to wait in Pending, and then no new list is made; a fill from before that day can be booked only before it.
quietConsole()

const KINDS = ['mr', 'vr'] as const
const answer = { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 }

/** One run, paused by the recorded 2 for 1 of TODAY at 10:00. */
async function paused(kind: (typeof KINDS)[number]) {
  const x = allWorld('10:00')
  const run = await x.run(kind)
  x.stored()
  x.provider.close = HALVED
  x.provider.listed = [SPLIT]
  await x.deps.recordSplits!('TQQQ', [SPLIT])
  expect(await x.status(run.id)).toBe('paused')
  return { x, run }
}

const typed = (x: AllWorld, kind: string, id: number) => (
  x.req('POST', `/${kind}/runs/${id}/fills`, { side: 'buy', shares: 3, price: '60.40', filledOn: TODAY })
)
const screenshot = async (x: AllWorld, kind: 'mr' | 'vr') => {
  const route = makeCaptureRouting({
    maskScreenshots: false, repos: x.w.repos, getVision: staticVision(), today: () => TODAY,
    fetchImpl: visionOf([fill('TQQQ', { date: TODAY, price: '60.40' })]),
  })
  await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: kind }, async () => {})
}

describe.each(KINDS)('a fill of the split\'s day on a paused run (%s)', (kind) => {
  it('typed, it is refused until he answers', async () => {
    const { x, run } = await paused(kind)
    expect(await typed(x, kind, run.id)).toMatchObject({ status: 409, body: { error: 'split-held' } })
  })

  it('answered first, the reply knows nothing of the fill', async () => {
    const { x, run } = await paused(kind)
    const res = await x.req('POST', `/runs/${run.id}/split-answers`, answer)
    expect(res.body.today.kind).not.toBe('fill')
  })

  it('its screenshot sent first waits in Pending, and the answer makes no new list for it', async () => {
    const { x, run } = await paused(kind)
    await screenshot(x, kind)
    const before = x.sent.length
    const res = await x.req('POST', `/runs/${run.id}/split-answers`, answer)
    expect(res.body.today).toMatchObject({ kind: 'fill', fills: [{ side: 'buy', shares: 3, waiting: true }] })
    expect(x.sent).toHaveLength(before)
    expect(await x.status(run.id)).toBe('active')
  })
})

const typedBefore = (x: AllWorld, kind: string, id: number) => (
  x.req('POST', `/${kind}/runs/${id}/fills`, { side: 'buy', shares: 3, price: '120.10', filledOn: PREV })
)
/** Confirms the one row its screenshot left waiting, and answers why it was refused, or null. */
async function confirmShot(x: AllWorld, kind: 'mr' | 'vr', runId: number): Promise<string | null> {
  if (kind === 'mr') {
    const [row] = (await x.req('GET', '/mr/pending')).body
    const res = await x.req('POST', `/mr/pending/${row.id}/confirm`, {})
    return res.status === 200 ? null : res.body.error
  }
  const { groups } = (await x.req('GET', `/vr/runs/${runId}/pending/view`)).body
  const res = await x.req('POST', `/vr/runs/${runId}/pending/confirm-checked`, {
    accept: null,
    groups: groups.map((g: any) => ({
      day: g.day, side: g.side, version: g.version, settle: null, delete: [], keep: [],
      take: g.lines.flatMap((l: any) => (l.left ? [{ key: l.left.key }] : [])),
    })),
  })
  const [day] = res.body.days
  return day.booked === 1 ? null : day.refused[0].error
}
const shotBefore = async (x: AllWorld, kind: 'mr' | 'vr') => {
  const route = makeCaptureRouting({
    maskScreenshots: false, repos: x.w.repos, getVision: staticVision(), today: () => TODAY,
    fetchImpl: visionOf([fill('TQQQ', { date: PREV, price: '120.10' })]),
  })
  await route({ image: { base64: PNG_B64, mime: 'image/png' }, pinnedRunId: null, strategy: kind }, async () => {})
}
const answerWith = (x: AllWorld, id: number, sharesBefore: number) => (
  x.req('POST', `/runs/${id}/split-answers`, { ...answer, sharesBefore, sharesAfter: sharesBefore * 2 })
)

describe.each(KINDS)('a fill from before the split\'s day on a paused run (%s)', (kind) => {
  it('typed before the answer it is booked, and the answer counts it', async () => {
    const { x, run } = await paused(kind)
    expect((await typedBefore(x, kind, run.id)).status).toBeLessThan(300)
    expect((await answerWith(x, run.id, 30)).body.error).toBe('split-stale')
    expect((await answerWith(x, run.id, 33)).status).toBe(201)
  })

  it('its screenshot confirmed before the answer does the same', async () => {
    const { x, run } = await paused(kind)
    await shotBefore(x, kind)
    expect(await confirmShot(x, kind, run.id)).toBeNull()
    expect((await answerWith(x, run.id, 33)).status).toBe(201)
  })

  it('answered with its screenshot only waiting, the new list goes out and neither way books it', async () => {
    const { x, run } = await paused(kind)
    await shotBefore(x, kind)
    const res = await answerWith(x, run.id, 30)
    expect([res.status, res.body.today.kind]).toEqual([201, expect.not.stringMatching('fill')])
    expect(await confirmShot(x, kind, run.id)).toBe('split-answered')
    expect(await typedBefore(x, kind, run.id)).toMatchObject({ status: 409, body: { error: 'split-answered' } })
  })
})

it('mr with no shares: yesterday\'s buy is booked before the answer, which then counts it', async () => {
  const x = allWorld('10:00')
  const run = await x.w.run('mr', 0)
  x.stored()
  await x.w.repos.orderRepo.insertMany([{ runId: run.id, tradeDate: PREV, kind: 'buy_loc', bucketIdx: 0, limitPrice: 1_201_000n, shares: 3, status: 'open' }])
  x.provider.close = HALVED
  x.provider.listed = [SPLIT]
  await x.deps.recordSplits!('TQQQ', [SPLIT])
  expect(await x.status(run.id)).toBe('paused')
  expect((await typedBefore(x, 'mr', run.id)).status).toBeLessThan(300)
  expect((await answerWith(x, run.id, 3)).status).toBe(201)
})

describe('what the pause message says to do', () => {
  it.each(KINDS)('%s: to send the screenshot before he answers', async (kind) => {
    const x = allWorld('10:00')
    const run = await x.run(kind)
    x.stored()
    if (kind === 'mr') await x.w.repos.orderRepo.insertMany([{ runId: run.id, tradeDate: TODAY, kind: 'buy_loc', bucketIdx: 0, limitPrice: 1_201_000n, shares: 3, status: 'open' }])
    x.provider.close = HALVED
    x.provider.listed = [SPLIT]
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    const text = x.about(run.id).at(-1)!.text
    expect(text).toContain(t('split-pause-filled-shot', 'en'))
    expect(text).toContain('book a fill from before the split\'s day')
    expect(text).not.toContain(t('split-pause-filled', 'en'))
  })

  it.each(KINDS)('%s, paused by himself: to book the fill after he answers, as no screenshot is taken for it', async (kind) => {
    const x = allWorld('10:00')
    const run = await x.run(kind)
    x.stored()
    if (kind === 'mr') await x.w.repos.orderRepo.insertMany([{ runId: run.id, tradeDate: TODAY, kind: 'buy_loc', bucketIdx: 0, limitPrice: 1_201_000n, shares: 3, status: 'open' }])
    expect((await x.req('PATCH', `/${kind}/runs/${run.id}`, { status: 'paused' })).status).toBe(200)
    x.provider.close = HALVED
    x.provider.listed = [SPLIT]
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    const text = x.about(run.id).at(-1)!.text
    expect(text).toContain(t('split-pause-filled-after', 'en'))
    expect(text).toContain('book a fill from before the split\'s day before you answer')
    expect(text).not.toContain(t('split-pause-filled-shot', 'en'))
    expect(await typed(x, kind, run.id)).toMatchObject({ status: 409, body: { error: 'split-held' } })
    await screenshot(x, kind)
    expect((await x.req('GET', kind === 'mr' ? '/mr/pending' : `/vr/runs/${run.id}/pending/view`)).body).toEqual(
      kind === 'mr' ? [] : expect.objectContaining({ groups: [] }),
    )
    expect((await x.req('POST', `/runs/${run.id}/split-answers`, answer)).status).toBe(201)
    expect((await typed(x, kind, run.id)).status).toBeLessThan(300)
  })

  // An order of the day before may have filled, so the run is asked rather than answered by itself.
  it('with no shares the fill is spoken of once', async () => {
    const x = allWorld('10:00')
    const run = await x.w.run('mr', 0)
    x.stored()
    const order = { runId: run.id, kind: 'buy_loc', bucketIdx: 0, limitPrice: 1_201_000n, shares: 3, status: 'open' } as const
    await x.w.repos.orderRepo.insertMany([{ ...order, tradeDate: PREV }, { ...order, tradeDate: TODAY }])
    x.provider.close = HALVED
    x.provider.listed = [SPLIT]
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    const text = x.about(run.id).at(-1)!.text
    expect(text).toContain(t('split-pause-filled-shot', 'en'))
    expect(text).toContain(t('split-pause-ask-no-shares-listed', 'en'))
    expect(text.match(/filled/g)).toHaveLength(1)
  })

  it('ib: to book the fill', async () => {
    const x = allWorld('10:00')
    const run = await x.run('ib')
    x.stored()
    await x.ibSent(run.id)
    x.provider.close = HALVED
    x.provider.listed = [SPLIT]
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    const text = x.about(run.id).at(-1)!.text
    expect(text).toContain(t('split-pause-filled', 'en'))
    expect(text).not.toContain(t('split-pause-filled-shot', 'en'))
  })
})
