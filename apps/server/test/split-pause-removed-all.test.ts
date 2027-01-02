import { describe, expect, it } from 'bun:test'
import { SPLIT_PAUSE_FROM } from '../src/domain/run-split-types'
import { ensureSplitPause } from '../src/wire/split-pause-from'
import { quietConsole } from './split-events-fixture'
import { CLOSE, HALVED, SPLIT, TODAY, TOMORROW, allWorld, type AllWorld } from './split-pause-all-fixture'

// Design, "Testing", "A removed split": entered on IB run X; IB run Y resumed, an MR and a VR run answered with figures; removed on X.
quietConsole()

const twoForOne = { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 }
const answer = { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 }

/** The new IB lists among the messages from `from` on. */
const newLists = (x: AllWorld, from: number) => x.sent.slice(from).filter((s) => s.text.startsWith('New orders for today'))
/** The lists sent to X among the messages from `from` on, a first one of the day or a new one. */
const listsOfX = (x: AllWorld, from = 0) => x.sent.slice(from).filter((s) => s.text.startsWith('x-TQQQ  TQQQ — Infinite Buying orders') || s.text.startsWith('New orders for today'))
const openOf = async (x: AllWorld, id: number) => (await x.events(id)).filter((e) => e.closedAt === null)

/**
 * X entered at 10:00 a split the prices never showed, and is sent no list while it counts it (the price of the day is from before it); Y was
 * resumed, MR and VR answered with figures; X's own correction is taken back, so the split can be removed.
 */
async function answered() {
  const x = allWorld('10:00')
  const own = await x.run('ib', 'TQQQ', 'x-TQQQ')
  const other = await x.run('ib', 'TQQQ', 'y-TQQQ')
  const mr = await x.run('mr')
  const vr = await x.run('vr')
  x.stored()
  x.provider.price = CLOSE
  const entered = await x.req('POST', `/ib/runs/${own.id}/splits`, twoForOne)
  expect(entered.status).toBe(201)
  await x.ib('10:00', 'retry')
  expect(listsOfX(x)).toEqual([])
  expect(x.sent.filter((s) => s.text.startsWith('x-TQQQ') && s.text.includes('is from before the split this run counts'))).toHaveLength(1)
  await x.press(`sp:r:${other.id}:${TODAY}`)
  for (const run of [mr, vr]) expect((await x.req('POST', `/runs/${run.id}/split-answers`, answer)).status).toBe(201)
  for (const run of [own, other, mr, vr]) expect(await x.status(run.id)).toBe('active')
  expect((await x.req('DELETE', `/ib/runs/${own.id}/corrections/${entered.body.id}`)).status).toBe(204)
  const remove = () => x.req('DELETE', `/ib/runs/${own.id}/splits/${TODAY}`)
  return { x, own, other, mr, vr, remove, rest: [other, mr, vr] }
}

describe('a removed split, through the real route', () => {
  it('X gets its list on the true price and is not paused; Y, MR and VR are paused, told once and sent nothing', async () => {
    const { x, own, other, rest, remove } = await answered()
    const before = x.sent.length
    expect((await remove()).status).toBe(204)
    expect(await x.status(own.id)).toBe('active')
    expect(listsOfX(x, before).map((s) => [s.text.includes('Reference price: $120.10'), s.text.includes('Shares: 30')])).toEqual([[true, true]])
    for (const run of rest) {
      expect(await x.status(run.id)).toBe('paused')
      expect(await openOf(x, run.id)).toMatchObject([{ found: 'removed' }])
      expect(x.sent.slice(before).filter((s) => x.about(run.id).includes(s))).toHaveLength(1)
    }
    // one pause message each and X's list: nothing else
    expect(x.sent.slice(before)).toHaveLength(4)
    expect(x.about(other.id).at(-1)!.text).toContain('This run counted it: 60 shares. It counts 30 shares now.')
    for (const run of rest.slice(1)) expect(x.about(run.id).at(-1)!.text).toContain('Your answer of 60 shares stands.')

    await x.look()
    expect(x.sent.slice(before).filter((s) => x.about(other.id).includes(s))).toHaveLength(1)
  })

  it('Resume on each: all three go on', async () => {
    const { x, rest, remove } = await answered()
    await remove()
    for (const run of rest) {
      await x.press(x.about(run.id).at(-1)!.buttons.find((b) => b.startsWith('sp:r:'))!)
      expect(await x.status(run.id)).toBe('active')
      expect(await openOf(x, run.id)).toEqual([])
    }
  })

  it('the take-back on MR and VR, then Resume', async () => {
    const { x, mr, vr, remove } = await answered()
    await remove()
    for (const run of [mr, vr]) {
      const [stored] = await x.w.repos.runSplitRepo.listForRun(run.id)
      expect((await x.req('DELETE', `/runs/${run.id}/split-answers/${stored!.id}`)).status).toBe(200)
      expect(await x.w.repos.runSplitRepo.listForRun(run.id)).toEqual([])
      expect(await x.status(run.id)).toBe('paused')
      await x.press(`sp:r:${run.id}:${TODAY}`)
      expect(await x.status(run.id)).toBe('active')
    }
  })

  it('the take-back refused: a fill booked after the answer keeps it, and Resume still works', async () => {
    const { x, vr, remove } = await answered()
    await remove()
    await x.w.repos.vrFillRepo.insert({ runId: vr.id, side: 'buy', shares: 1, price: HALVED, fee: 0, filledOn: TODAY, source: 'manual' })
    x.w.f.vr.fills.at(-1)!.createdAt = '2099-01-01 00:00:00'
    const [stored] = await x.w.repos.runSplitRepo.listForRun(vr.id)
    const res = await x.req('DELETE', `/runs/${vr.id}/split-answers/${stored!.id}`)
    expect([res.status, res.body.error]).toEqual([409, 'split-answer-used'])
    await x.press(`sp:r:${vr.id}:${TODAY}`)
    expect(await x.status(vr.id)).toBe('active')
  })

  it('the pause write of Y fails: Y plans nothing and the next pass pauses it', async () => {
    const { x, other, mr, vr, remove } = await answered()
    const repo = x.w.repos.splitEventRepo
    const open = repo.open.bind(repo)
    const cancel = x.w.repos.ibDayCancelRepo.cancel.bind(x.w.repos.ibDayCancelRepo)
    repo.open = async (write) => {
      if (write.runId === other.id) throw new Error('database down')
      return open(write)
    }
    x.w.repos.ibDayCancelRepo.cancel = async (write) => {
      if (write.runId === other.id) throw new Error('database down')
      return cancel(write)
    }
    const before = x.sent.length
    await remove()
    expect([await x.status(other.id), await x.status(mr.id), await x.status(vr.id)]).toEqual(['active', 'paused', 'paused'])
    expect(newLists(x, before).filter((s) => s.text.includes(`run ${other.id}.`))).toEqual([])

    repo.open = open
    x.w.repos.ibDayCancelRepo.cancel = cancel
    await x.ib('11:00', 'retry')
    expect(await x.status(other.id)).toBe('paused')
    expect(await openOf(x, other.id)).toMatchObject([{ found: 'removed' }])
  })

  it('entered again with another ratio before the Resumes: paused still, nothing sent, Resume goes on', async () => {
    const { x, own, rest, remove } = await answered()
    await remove()
    const before = x.sent.length
    expect((await x.req('POST', `/ib/runs/${own.id}/splits`, { ...twoForOne, ratioNum: 3 })).status).toBe(201)
    for (const run of rest) expect(await x.status(run.id)).toBe('paused')
    // the price of the day is from before the split X counts again: its list is cancelled and no other goes out
    expect(x.sent.slice(before).filter((s) => s.text.startsWith('⚠️ x-TQQQ') && s.text.includes('Cancel at your broker'))).toHaveLength(1)
    expect(listsOfX(x, before)).toEqual([])
    expect((await x.req('GET', `/ib/runs/${own.id}`)).body.plan).toMatchObject({ blocked: 'price-old-terms', orders: [] })
    for (const run of rest) {
      await x.press(`sp:r:${run.id}:${TODAY}`)
      expect(await x.status(run.id)).toBe('active')
    }
  })

  it('entered again with another ratio after the Resumes: all three are paused once more and told both ratios; the answers stand', async () => {
    const { x, own, mr, vr, rest, remove } = await answered()
    await remove()
    for (const run of rest) await x.press(`sp:r:${run.id}:${TODAY}`)
    expect((await x.req('POST', `/ib/runs/${own.id}/splits`, { ...twoForOne, ratioNum: 3 })).status).toBe(201)
    for (const run of rest) {
      expect(await x.status(run.id)).toBe('paused')
      expect(x.about(run.id).at(-1)!.text).toContain('is 3 for 1 now, not 2 for 1.')
    }
    for (const run of [mr, vr]) expect(await x.w.repos.runSplitRepo.listForRun(run.id)).toMatchObject([{ numerator: 2, sharesAfter: 60 }])
    for (const run of rest) {
      await x.press(`sp:r:${run.id}:${TODAY}`)
      expect(await x.status(run.id)).toBe('active')
    }
  })

  it('a split from before the migration: the first start notes who counted it, and its removal pauses them', async () => {
    const x = allWorld('10:00', TOMORROW)
    const own = await x.run('ib', 'TQQQ', 'x-TQQQ')
    const other = await x.run('ib', 'TQQQ', 'y-TQQQ')
    const mr = await x.run('mr')
    const vr = await x.run('vr')
    x.stored()
    x.w.close(TODAY, HALVED)
    x.provider.price = HALVED
    x.provider.close = HALVED
    x.w.recorded(SPLIT.date, 2, 1, 'owner')
    for (const run of [mr, vr]) x.w.answer(run.id)
    delete x.w.f.settings[SPLIT_PAUSE_FROM]
    await ensureSplitPause(x.w.repos as never, TOMORROW, x.deps.now!())
    for (const run of [own, other, mr, vr]) {
      expect(await x.status(run.id)).toBe('active')
      expect(await openOf(x, run.id)).toEqual([])
    }
    expect(x.sent).toEqual([])

    expect((await x.req('DELETE', `/ib/runs/${own.id}/splits/${TODAY}`)).status).toBe(204)
    expect([await x.status(own.id), await x.status(other.id), await x.status(mr.id), await x.status(vr.id)]).toEqual(['active', 'paused', 'paused', 'paused'])
  })

  it('an MR run that had not answered gets "gone"', async () => {
    const x = allWorld('10:00')
    const own = await x.run('ib', 'TQQQ', 'x-TQQQ')
    const mr = await x.run('mr')
    x.stored()
    x.provider.price = HALVED
    x.provider.close = HALVED
    const entered = await x.req('POST', `/ib/runs/${own.id}/splits`, twoForOne)
    expect(await x.status(mr.id)).toBe('paused')
    await x.req('DELETE', `/ib/runs/${own.id}/corrections/${entered.body.id}`)
    // the price of the day is back in the old terms: nothing is left that looks like the split
    x.w.f.ib.refs.splice(0)
    x.provider.price = null
    expect((await x.req('DELETE', `/ib/runs/${own.id}/splits/${TODAY}`)).status).toBe(204)
    expect(await x.events(mr.id)).toMatchObject([{ closedBy: 'gone' }])
    expect(x.about(mr.id).at(-1)!.text).toContain('The expected split of TQQQ is gone. Resume the run.')
    await x.press(x.about(mr.id).at(-1)!.buttons.find((b) => b.startsWith('sp:r:'))!)
    expect(await x.status(mr.id)).toBe('active')
  })
})
