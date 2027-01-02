import { describe, expect, it } from 'bun:test'
import { afterRecord } from '../src/wire/split-hooks'
import { ctxOf } from './recorded-ctx'
import { quietConsole } from './split-events-fixture'
import { CLOSE, HALVED, SPLIT, TODAY, TOMORROW, allWorld, type AllWorld } from './split-pause-all-fixture'

quietConsole()

const JUMP = 'A price check compared'
const LINE = 'is paused since'
const jumps = (x: AllWorld) => x.sent.filter((s) => s.text.includes(JUMP))
const lines = (x: AllWorld) => x.sent.filter((s) => s.text.includes(LINE))
const ladders = (x: AllWorld) => x.sent.filter((s) => s.text.includes('VR cycle'))

/** One finding and one pause message for each of the three runs. */
async function expectOneEach(x: AllWorld, runs: readonly { id: number; strategy: 'mr' | 'vr' | 'ib' }[]) {
  for (const run of runs) {
    expect(await x.events(run.id)).toMatchObject([{ found: 'jump', closedAt: null }])
    expect(await x.status(run.id)).toBe('paused')
    expect(x.about(run.id).filter((s) => s.text.includes(JUMP))).toHaveLength(1)
  }
  expect(jumps(x)).toHaveLength(3)
}

describe('MR, VR and IB on one ticker, through the wiring', () => {
  it('the jump is found by the 04:30 pass: one finding, one message per run', async () => {
    const x = allWorld()
    const runs = await x.three()
    x.provider.price = HALVED
    await x.ib('04:30')
    await expectOneEach(x, runs)

    const told = x.sent.length
    for (const hm of ['05:00', '06:00']) await x.ib(hm)
    await x.ib('07:00', 'retry')
    await x.rest()
    await expectOneEach(x, runs)
    // the message of 04:30 is the day's line of each run
    expect(x.sent.slice(told)).toEqual([])

    await x.morning('07:30', TOMORROW)
    expect(lines(x)).toHaveLength(3)
    for (const run of runs) expect(x.about(run.id).filter((s) => s.text.includes(LINE))).toHaveLength(1)
  })

  it('no price before 07:30: found at 07:30, the same', async () => {
    const x = allWorld()
    const runs = await x.three()
    await x.early()
    for (const run of runs) expect(await x.events(run.id)).toEqual([])

    x.provider.price = HALVED
    await x.morning()
    await expectOneEach(x, runs)
  })

  it('the 07:30 job and the 07:30 pass at once: no second message, no second line, both end', async () => {
    const x = allWorld()
    const runs = await x.three()
    await x.early()
    x.provider.price = HALVED
    x.setClock('07:30')
    await Promise.all([x.morning('07:30'), x.ib('07:30', 'retry')])
    await expectOneEach(x, runs)
    expect(lines(x)).toEqual([])
  })

  it('no hang: the next pass records the pending split he answered, IB and MR', async () => {
    const x = allWorld('04:30')
    const [mr, ib] = [await x.run('mr'), await x.run('ib')]
    x.stored()
    x.provider.price = HALVED
    x.provider.listed = [SPLIT]
    x.provider.refreshFails = true
    await x.ib('04:30')
    await x.morning()
    expect([await x.status(mr.id), await x.status(ib.id)]).toEqual(['paused', 'paused'])

    expect((await x.req('POST', `/ib/runs/${ib.id}/splits`, { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    const answered = await x.req('POST', `/runs/${mr.id}/split-answers`, { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 })
    expect(answered.body).toMatchObject({ today: { kind: 'none', why: 'prices-pending' } })
    expect([await x.status(mr.id), await x.status(ib.id)]).toEqual(['active', 'active'])

    x.provider.refreshFails = false
    x.provider.close = HALVED
    x.w.f.pendingSplits[0]!.lastTriedAtMs = 0
    const before = x.sent.length
    const passed = await Promise.race([x.ib('08:00', 'retry'), Bun.sleep(2000).then(() => 'hung' as const)])
    expect(passed).not.toBe('hung')
    const after = x.sent.slice(before).map((s) => s.text)
    expect(after.filter((t) => t.includes('Infinite Buying orders') && t.includes('ib-TQQQ'))).toHaveLength(1)
    expect(after.filter((t) => t.startsWith('mr-TQQQ') && t.includes('Trade date'))).toHaveLength(1)
    expect(await x.w.repos.priceSplitPendingRepo.list('TQQQ')).toEqual([])
  })

  it('N7: a ticker with only an MR run, and one with only a VR run: the real look, one real message each', async () => {
    for (const kind of ['mr', 'vr'] as const) {
      const x = allWorld('07:30')
      const run = await x.run(kind)
      x.provider.price = HALVED
      await x.morning()
      expect(await x.status(run.id)).toBe('paused')
      expect(x.about(run.id).filter((s) => s.text.includes(JUMP))).toHaveLength(1)
      expect(jumps(x)).toHaveLength(1)
    }
  })

  it('the trigger of the 07:30 job pressed twice: one line for each paused run', async () => {
    const x = allWorld('19:00')
    const runs = await x.three()
    x.stored()
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    x.provider.close = HALVED

    x.setClock('07:30', TOMORROW)
    for (const _ of [1, 2]) expect((await x.req('POST', '/trigger/morning')).status).toBe(200)
    expect(lines(x)).toHaveLength(3)
    for (const run of runs) expect(x.about(run.id).filter((s) => s.text.includes(LINE))).toHaveLength(1)
  })

  it('a VR run that answered a pending split gets its ladder once when the record comes', async () => {
    const x = allWorld('10:45')
    const vr = await x.run('vr')
    x.stored()
    x.provider.price = HALVED
    x.provider.listed = [SPLIT]
    x.provider.refreshFails = true
    expect((await x.deps.recordSplits!('TQQQ', [SPLIT])).pending).toBe(1)
    await x.look()
    const answered = await x.req('POST', `/runs/${vr.id}/split-answers`, { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 })
    expect(answered.body).toMatchObject({ today: { kind: 'none', why: 'prices-pending' } })
    expect(await x.events(vr.id)).toMatchObject([{ ordersWait: true }])
    expect(ladders(x)).toEqual([])

    x.provider.refreshFails = false
    x.provider.close = HALVED
    x.w.f.pendingSplits[0]!.lastTriedAtMs = 0
    expect((await x.deps.recordSplits!('TQQQ', [])).recorded).toBe(1)
    expect(ladders(x)).toHaveLength(1)
    expect(await x.events(vr.id)).toMatchObject([{ ordersWait: false }])

    await afterRecord(() => x.deps)({ ticker: 'TQQQ', effectiveOn: TODAY, numerator: 2, denominator: 1 }, ctxOf(false))
    expect(ladders(x)).toHaveLength(1)
  })

  // The recorder itself drops a pending split its refresh no longer lists; a recorded row it never removes, so that case drops the row.
  it.each(['pending', 'recorded'] as const)('N1: recorded, dropped, recorded again by the real recorder: paused until he answers (%s)', async (first) => {
    const x = allWorld('10:00')
    const runs = await x.three()
    const [mr, vr, ib] = runs
    const allPaused = async () => expect(await Promise.all(runs.map((r) => x.status(r.id)))).toEqual(['paused', 'paused', 'paused'])
    x.stored()
    x.provider.close = HALVED
    x.provider.listed = [SPLIT]
    x.provider.refreshFails = first === 'pending'
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    await x.look()
    await allPaused()

    x.provider.listed = []
    x.provider.refreshFails = false
    if (first === 'pending') {
      x.setClock('10:00', TOMORROW)
      x.w.f.pendingSplits[0]!.lastTriedAtMs = 0
      await x.deps.recordSplits!('TQQQ', [])
    } else x.w.f.priceSplits.length = 0
    expect([x.w.f.pendingSplits, x.w.f.priceSplits]).toEqual([[], []])
    await x.morning('07:30', TOMORROW)
    await allPaused()

    x.provider.listed = [SPLIT]
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    expect(x.w.f.priceSplits).toHaveLength(1)
    await x.look()
    await allPaused()
    // open again where it was told to be gone
    for (const r of runs) expect((await x.events(r.id)).filter((e) => e.closedAt === null).map((e) => e.found)).toEqual(['recorded'])
    expect(ladders(x)).toEqual([])
    expect(await x.w.repos.orderRepo.listForRun(mr.id)).toEqual([])

    for (const run of [mr, vr]) await x.req('POST', `/runs/${run.id}/split-answers`, { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 })
    await x.press(`sp:r:${ib.id}:${TODAY}`)
    expect(await Promise.all(runs.map((r) => x.status(r.id)))).toEqual(['active', 'active', 'active'])
  })

  it('one pause of three fails: the other two are told, the third plans nothing and is paused by the next pass', async () => {
    const x = allWorld()
    const runs = await x.three()
    const [mr, vr, ib] = runs
    const events = x.w.repos.splitEventRepo
    const open = events.open.bind(events)
    let failing = true
    events.open = async (write) => {
      if (failing && write.runId === mr.id) throw new Error('database down')
      return open(write)
    }
    x.provider.price = HALVED
    await x.ib('04:30')
    await x.morning()
    expect([await x.status(mr.id), await x.status(vr.id), await x.status(ib.id)]).toEqual(['active', 'paused', 'paused'])
    expect(x.about(vr.id).filter((s) => s.text.includes(JUMP))).toHaveLength(1)
    expect(x.about(ib.id).filter((s) => s.text.includes(JUMP))).toHaveLength(1)
    expect(await x.w.repos.orderRepo.listForRun(mr.id)).toEqual([])

    failing = false
    await x.ib('08:00', 'retry')
    await expectOneEach(x, runs)
  })

  it('a split recorded in the evening: paused at once, no orders, the daily line next morning', async () => {
    const x = allWorld('19:00')
    const runs = await x.three()
    x.stored()
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    for (const run of runs) expect(await x.status(run.id)).toBe('paused')
    expect(x.sent.filter((s) => s.text.includes('split 2 for 1 on'))).toHaveLength(3)
    expect(ladders(x)).toEqual([])
    expect(await x.w.repos.orderRepo.listForRun(runs[0].id)).toEqual([])
    expect(await x.w.repos.ibDayPlanRepo.full(runs[2].id, TODAY)).toEqual([])

    x.provider.close = HALVED
    await x.morning('07:30', TOMORROW)
    expect(lines(x)).toHaveLength(3)
    expect(await x.w.repos.orderRepo.listForRun(runs[0].id)).toEqual([])
    expect(await x.w.repos.ibDayPlanRepo.full(runs[2].id, TOMORROW)).toEqual([])
  })

  it('a Resume before the morning pass stores no price of the day; the 04:30 pass fetches its own', async () => {
    const x = allWorld('19:00', '2027-02-09')
    const ib = await x.run('ib')
    x.w.close('2027-02-08', CLOSE)
    expect((await x.req('PATCH', `/ib/runs/${ib.id}`, { status: 'paused' })).status).toBe(200)

    x.setClock('04:10', TODAY)
    x.provider.price = HALVED
    expect(await x.req('PATCH', `/ib/runs/${ib.id}`, { status: 'active' })).toMatchObject({ status: 200 })
    expect(await x.w.repos.ibRefPriceRepo.get('TQQQ', TODAY)).toBeNull()

    x.provider.price = CLOSE
    await x.ib('04:30', 'early', TODAY)
    expect(await x.w.repos.ibRefPriceRepo.get('TQQQ', TODAY)).toMatchObject({ price: CLOSE })
    expect(await x.status(ib.id)).toBe('active')
  })

  it('the clock of the hooks is live: a close crossed after the wiring sends nothing', async () => {
    const x = allWorld('10:00')
    const ib = await x.run('ib')
    x.stored()
    x.provider.price = CLOSE
    x.setClock('16:05')
    expect(await x.hooks.sendToday(ib.id)).toEqual({ kind: 'none', why: 'after-close' })
    x.setClock('10:00')
    expect(await x.hooks.sendToday(ib.id)).toEqual({ kind: 'sent', same: false })
  })

  it('a Resume with no stored price of the day fetches one and sends the list', async () => {
    const x = allWorld('10:00')
    const ib = await x.run('ib')
    x.stored()
    expect((await x.req('PATCH', `/ib/runs/${ib.id}`, { status: 'paused' })).status).toBe(200)
    x.provider.price = CLOSE
    const res = await x.req('PATCH', `/ib/runs/${ib.id}`, { status: 'active' })
    expect(res.body).toMatchObject({ today: { kind: 'sent' } })
    expect(await x.w.repos.ibRefPriceRepo.get('TQQQ', TODAY)).toMatchObject({ price: CLOSE })
  })
})

describe('an answer on a paused run sends its list once', () => {
  const LIST = { mr: (t: string) => t.startsWith('mr-TQQQ') && t.includes('Trade date'), vr: (t: string) => t.includes('VR cycle'), ib: (t: string) => t.includes('orders') && t.includes('Infinite Buying') && t.includes('ib-TQQQ') }

  it.each(['mr', 'vr', 'ib'] as const)('%s', async (kind) => {
    const x = allWorld('10:00')
    const run = await x.run(kind)
    x.stored()
    x.provider.price = HALVED
    x.provider.listed = [SPLIT]
    x.provider.close = HALVED
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    expect(await x.status(run.id)).toBe('paused')
    const before = x.sent.length
    if (kind === 'ib') await x.press(`sp:r:${run.id}:${TODAY}`)
    else expect((await x.req('POST', `/runs/${run.id}/split-answers`, { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: 60, cashInLieuCents: 0 })).status).toBe(201)
    expect(await x.status(run.id)).toBe('active')
    await x.ib('11:00', 'retry')
    await x.look()
    expect(x.sent.slice(before).map((s) => s.text).filter(LIST[kind])).toHaveLength(1)
  })
})
