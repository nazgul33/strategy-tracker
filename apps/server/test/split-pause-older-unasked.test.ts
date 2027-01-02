import { describe, expect, it } from 'bun:test'
import { openSplitDto } from '../src/domain/split-open'
import { quietConsole } from './split-events-fixture'
import { SPLIT, TODAY, allWorld } from './split-pause-all-fixture'

// The split he is shown is the oldest open one, and every press acts on it. So a Resume that is refused for a newer split first closes the
// older ones that have nothing to answer, and the named split gets its event.
quietConsole()

/** More than three trading days before TODAY, so that the two are two splits. */
const EARLIER = '2027-02-02'
const twoForOne = { effectiveOn: EARLIER, ratioNum: 2, ratioDen: 1 }
const figures = (effectiveOn: string, sharesBefore: number) => (
  { effectiveOn, kind: 'edited', sharesBefore, sharesAfter: sharesBefore * 2, cashInLieuCents: 0 }
)

/**
 * He enters a split on an IB run with a wrong day and answers it on another run; the provider records the real day; he takes back his
 * correction and removes the wrong entry. The run then has the removed split, with nothing to answer, before the recorded one it is asked about.
 */
async function stuck(kind: 'mr' | 'vr') {
  const x = allWorld('10:00', EARLIER)
  const own = await x.w.run('ib')
  const run = await x.run(kind)
  const entered = await x.req('POST', `/ib/runs/${own.id}/splits`, twoForOne)
  expect(entered.status).toBe(201)
  expect((await x.req('POST', `/runs/${run.id}/split-answers`, figures(EARLIER, 30))).status).toBe(201)
  expect(await x.status(run.id)).toBe('active')

  x.setClock('10:00', TODAY)
  x.provider.listed = [SPLIT]
  await x.deps.recordSplits!('TQQQ', [SPLIT])
  expect((await x.req('DELETE', `/ib/runs/${own.id}/corrections/${entered.body.id}`)).status).toBe(204)
  expect((await x.req('DELETE', `/ib/runs/${own.id}/splits/${EARLIER}`)).status).toBe(204)
  expect(await x.status(run.id)).toBe('paused')
  return { x, run }
}

const open = async (x: ReturnType<typeof allWorld>, id: number) => (await x.events(id)).filter((e) => e.closedAt === null).map((e) => [e.effectiveOn, e.found])

describe.each(['mr', 'vr'] as const)('an older split with nothing to answer before a newer question (%s)', (kind) => {
  it('he gets out by the answer he is shown', async () => {
    const { x, run } = await stuck(kind)
    const before = x.about(run.id).length
    // until he presses, the older one is shown, with Resume only
    expect((await x.req('GET', `/runs/${run.id}/split`)).body.hold).toMatchObject({ effectiveOn: EARLIER, found: 'removed', question: false })

    const refused = await x.req('PATCH', `/${kind}/runs/${run.id}`, { status: 'active' })
    expect(refused).toMatchObject({ status: 409, body: { error: 'split-unanswered', split: { effectiveOn: TODAY, found: 'recorded' } } })
    expect((await x.req('GET', `/runs/${run.id}/split`)).body.hold).toMatchObject({ effectiveOn: TODAY, found: 'recorded', question: true })
    expect(await open(x, run.id)).toEqual([[TODAY, 'recorded']])

    // one pause message of each split, whatever runs next
    await x.look()
    await x.look()
    expect(x.about(run.id)).toHaveLength(before)

    expect((await x.req('POST', `/runs/${run.id}/split-answers`, figures(TODAY, 60))).status).toBe(201)
    expect(await x.status(run.id)).toBe('active')
    expect(await open(x, run.id)).toEqual([])
    expect((await x.w.repos.runSplitRepo.listForRun(run.id)).map((a) => [a.effectiveOn, a.sharesAfter])).toEqual([[EARLIER, 60], [TODAY, 120]])
    expect((await x.req('GET', `/runs/${run.id}/split`)).body.hold).toBeNull()
  })

  it('the same by the Telegram buttons', async () => {
    const { x, run } = await stuck(kind)
    await x.press(`sp:r:${run.id}:${EARLIER}`)
    expect(x.sent.at(-1)!.text).toContain(TODAY)
    await x.press(`sp:n:${run.id}:${TODAY}`)
    expect((await x.w.repos.runSplitRepo.listForRun(run.id)).map((a) => [a.effectiveOn, a.kind])).toEqual([[EARLIER, 'edited'], [TODAY, 'none']])
    expect(await x.status(run.id)).toBe('active')
    expect(await open(x, run.id)).toEqual([])
  })
})

describe('the same on an IB run', () => {
  /** A recorded split, which the run counts by itself, before a pending one: only the recorded one has an event, as the pause wrote it. */
  async function two() {
    const x = allWorld('10:00')
    const run = await x.run('ib')
    x.stored()
    x.w.recorded(EARLIER)
    x.w.f.ib.cycles.find((c) => c.runId === run.id)!.startDate = '2027-02-01'
    await x.look()
    expect(await open(x, run.id)).toEqual([[EARLIER, 'recorded']])
    x.w.pending(TODAY)
    // it stays pending: the look of a Resume retries it, and a stored close before it makes the record need the refresh
    x.provider.refreshFails = true
    const shown = async () => openSplitDto(x.w.repos, (await x.w.repos.ibRunRepo.get(run.id).then((r) => ({ ...r!, strategy: 'ib' as const }))), TODAY)
    return { x, run, shown }
  }

  it('after the refused Resume the page shows the asked split, and "No split" lands on it', async () => {
    const { x, run, shown } = await two()
    expect(await shown()).toMatchObject({ effectiveOn: EARLIER, question: false })

    expect(await x.req('PATCH', `/ib/runs/${run.id}`, { status: 'active' }))
      .toMatchObject({ status: 409, body: { error: 'split-unanswered', split: { effectiveOn: TODAY, found: 'pending' } } })
    expect(await shown()).toMatchObject({ effectiveOn: TODAY, found: 'pending', question: true })
    expect(await open(x, run.id)).toEqual([[TODAY, 'pending']])

    // the next pass tells him of it, once
    const before = x.about(run.id).length
    await x.look()
    await x.look()
    expect(x.about(run.id).slice(before).map((s) => s.text.includes(TODAY))).toEqual([true])

    // the page sends "No split" with no day
    const answered = await x.req('POST', `/ib/runs/${run.id}/corrections`, { kind: 'none' })
    expect(answered.status).toBe(201)
    expect((await x.w.repos.ibCorrectionRepo.listForRun(run.id)).map((c) => [c.kind, c.effectiveOn])).toEqual([['none', TODAY]])
    expect(await x.status(run.id)).toBe('active')
    expect(await open(x, run.id)).toEqual([])
  })
})

describe('what the event of the named split keeps', () => {
  /** MR, paused for a recorded split with nothing to answer left open, and a newer one with no event yet, with a fill of its day. */
  async function unwritten() {
    const x = allWorld('10:00')
    const run = await x.run('mr')
    x.stored()
    x.w.event(run.id, { effectiveOn: EARLIER, found: 'removed' })
    await x.w.repos.runRepo.updateStatus(run.id, 'paused')
    x.w.pending(TODAY)
    x.provider.refreshFails = true
    await x.w.repos.fillRepo.insert({ runId: run.id, bucketIdx: 1, side: 'buy', ticker: 'TQQQ', shares: 1, price: 1_000_000n, fee: 0, filledOn: TODAY, source: 'manual' })
    return { x, run }
  }

  it('that fills of its day were booked, so that no list follows their delete and the answer', async () => {
    const { x, run } = await unwritten()
    expect((await x.req('PATCH', `/mr/runs/${run.id}`, { status: 'active' })).status).toBe(409)
    expect((await x.events(run.id)).filter((e) => e.closedAt === null)).toMatchObject([{ effectiveOn: TODAY, found: 'pending', hadFills: true }])
  })
})
