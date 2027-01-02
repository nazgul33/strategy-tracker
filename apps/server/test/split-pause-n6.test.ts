import { describe, expect, it } from 'bun:test'
import { quietConsole } from './split-events-fixture'
import { CLOSE, HALVED, PREV, SPLIT, TODAY, allWorld, type AllWorld } from './split-pause-all-fixture'

// N6 of the design: for each row 1 to 26 of section 8, what the pause message asks for resumes the run, rows 1 to 16 also with fills on the
// split's day. The 07:30 line of each finding is `split-pause-lines.test.ts`.
quietConsole()

type Kind = 'mr' | 'vr' | 'ib'
/** What a message names: a button of it, or the act of its sentence. */
type Ask = 'shares' | 'ratio' | 'resume' | 'enter' | 'none' | 'count' | 'sure' | 'fills'

const ENTER = 'Enter the split, or answer "no split", on the run page.'
const RATIO = 'enter the ratio and your share count on the run page'
const FILLS = 'delete each on the run page, answer, then book each again'
const twoForOne = { effectiveOn: TODAY, ratioNum: 2, ratioDen: 1 }

const created = async (x: AllWorld, path: string, body: unknown) => {
  const res = await x.req('POST', path, body)
  expect([res.status < 300, path, res.body?.error]).toEqual([true, path, undefined])
  return res.body
}

/** The finding of each row, as the server comes to it. */
const find = {
  recorded: async (x: AllWorld, numerator = 2) => {
    const split = { ...SPLIT, numerator }
    x.stored()
    x.provider.close = HALVED
    x.provider.listed = [split]
    await x.deps.recordSplits!('TQQQ', [split])
  },
  pending: async (x: AllWorld) => {
    x.stored()
    x.provider.listed = [SPLIT]
    x.provider.refreshFails = true
    await x.deps.recordSplits!('TQQQ', [SPLIT])
    await x.look()
  },
  due: async (x: AllWorld) => { x.stored(); x.w.due(); await x.look() },
  jump: async (x: AllWorld) => { x.stored(); x.provider.price = HALVED; await x.hooks.look('TQQQ') },
  /** Neither of the last two closes is stored, and the fetch fails: IB's late pass. */
  missing: async (x: AllWorld) => {
    x.w.close('2027-02-05', CLOSE)
    x.deps.fetchLastClose = async () => { throw new Error('no close') }
    await x.ib('07:00', 'retry')
  },
}

/** Enters the 2 for 1 on an IB run, which the prices have not shown. */
async function enter(x: AllWorld, ibId: number) {
  x.stored()
  x.provider.price = CLOSE
  return created(x, `/ib/runs/${ibId}/splits`, twoForOne)
}
const otherIb = (x: AllWorld) => x.run('ib', 'TQQQ', 'x-TQQQ')
/** Takes back the entry: the correction first, then the split. */
async function remove(x: AllWorld, ibId: number, correctionId: number) {
  expect((await x.req('DELETE', `/ib/runs/${ibId}/corrections/${correctionId}`)).status).toBe(204)
  expect((await x.req('DELETE', `/ib/runs/${ibId}/splits/${TODAY}`)).status).toBe(204)
}

/** The case of one row: the run under test and what brings it to the row's message. `fill` books a fill of the split's day, in the rows that have one. */
interface Case { x: AllWorld; id: number; fill: () => Promise<void> }
interface Row {
  row: number
  what: string
  kind: Kind
  /** The newest message asks for these, in order; none for a run that was never paused. */
  asks: Ask[]
  /** The asks with a fill of the split's day, when they differ. */
  withFills?: Ask[]
  /** The share count after the split, of the held 30. */
  after?: number
  stop: (c: Case) => Promise<void>
}

const found = (how: (x: AllWorld) => Promise<unknown>) => async ({ x, fill }: Case) => { await fill(); await how(x) }
const byEntry = async ({ x, fill }: Case) => { const ib = await otherIb(x); await fill(); await enter(x, ib.id) }

/** Rows 1 to 8 of MR and 9 to 16 of VR are the same cases. */
const figureRows = (kind: 'mr' | 'vr', base: number): Row[] => {
  const rows: Omit<Row, 'kind'>[] = [
    { row: 0, what: 'recorded', asks: ['shares'], withFills: ['fills'], stop: found(find.recorded) },
    { row: 1, what: 'pending', asks: ['shares'], withFills: ['fills'], stop: found(find.pending) },
    { row: 2, what: 'calendar entry due', asks: ['shares'], withFills: ['fills'], stop: found(find.due) },
    { row: 3, what: 'jump', asks: ['ratio'], withFills: ['fills'], stop: found(find.jump) },
    { row: 4, what: 'entered on an IB run', asks: ['shares'], withFills: ['fills'], stop: byEntry },
    {
      row: 5, what: 'his split removed on an IB run, not answered', asks: ['resume'],
      stop: async ({ x, fill }) => {
        const ib = await otherIb(x)
        await fill()
        const entry = await enter(x, ib.id)
        // the price of the day back in the old terms: nothing is left that looks like the split
        x.w.f.ib.refs.splice(0)
        x.provider.price = null
        await remove(x, ib.id, entry.id)
      },
    },
    {
      row: 5, what: 'his split removed on an IB run, answered', asks: ['resume'],
      stop: async (c) => {
        const ib = await otherIb(c.x)
        const entry = await enter(c.x, ib.id)
        await act(c, 'shares', 60)
        await c.fill()
        await remove(c.x, ib.id, entry.id)
      },
    },
    {
      row: 6, what: 'ratio amended', asks: ['shares'], withFills: ['fills'], after: 90,
      stop: async ({ x, fill }) => { await fill(); await find.recorded(x); await find.recorded(x, 3) },
    },
    {
      row: 7, what: 'recorded after his "no split"', asks: ['shares'], withFills: ['fills'],
      stop: async (c) => {
        await find.jump(c.x)
        await act(c, 'none', 60)
        expect(await c.x.status(c.id)).toBe('active')
        await c.fill()
        await find.recorded(c.x)
        expect(c.x.about(c.id).at(-1)!.text).toContain('Your "no split" still stands')
      },
    },
  ]
  return rows.map((r) => ({ ...r, row: base + r.row, kind }))
}

const ibRows: Row[] = [
  { row: 17, what: 'recorded', kind: 'ib', asks: ['resume'], stop: ({ x }) => find.recorded(x) },
  { row: 18, what: 'pending', kind: 'ib', asks: ['enter'], stop: ({ x }) => find.pending(x) },
  { row: 19, what: 'calendar entry due', kind: 'ib', asks: ['none'], stop: ({ x }) => find.due(x) },
  { row: 20, what: 'jump', kind: 'ib', asks: ['enter'], stop: ({ x }) => find.jump(x) },
  { row: 21, what: 'closes missing', kind: 'ib', asks: ['none'], stop: ({ x }) => find.missing(x) },
  { row: 22, what: 'entered on this run, which a split had paused', kind: 'ib', asks: ['enter'], stop: ({ x }) => find.due(x) },
  { row: 22, what: 'entered on this run, active', kind: 'ib', asks: [], stop: async ({ x, id }) => { await enter(x, id) } },
  { row: 23, what: 'entered on another IB run', kind: 'ib', asks: ['resume'], stop: async ({ x }) => { await enter(x, (await otherIb(x)).id) } },
  { row: 24, what: 'removed on this run', kind: 'ib', asks: [], stop: async ({ x, id }) => { await remove(x, id, (await enter(x, id)).id) } },
  {
    row: 24, what: 'removed on another IB run', kind: 'ib', asks: ['resume'],
    stop: async (c) => {
      const ib = await otherIb(c.x)
      const entry = await enter(c.x, ib.id)
      await act(c, 'resume', 60)
      await remove(c.x, ib.id, entry.id)
    },
  },
  {
    row: 25, what: 'ratio amended', kind: 'ib', asks: ['resume'],
    stop: async (c) => {
      await find.recorded(c.x)
      await act(c, 'resume', 60)
      await find.recorded(c.x, 3)
      expect(c.x.about(c.id).at(-1)!.text).toContain('is 3 for 1 now, not 2 for 1.')
    },
  },
  ...(['count', 'sure'] as const).map((ask): Row => ({
    row: 26, what: `recorded after his "no split", ${ask}`, kind: 'ib', asks: ask === 'count' ? ['count', 'resume'] : ['sure'],
    stop: async (c) => {
      await find.due(c.x)
      await act(c, 'none', 60)
      expect(await c.x.status(c.id)).toBe('active')
      await find.recorded(c.x)
    },
  })),
]

const ROWS: Row[] = [...figureRows('mr', 1), ...figureRows('vr', 9), ...ibRows]

/** Reads the run's newest message for what is asked, and does it. `after`: the share count of an answer. */
async function act({ x, id }: Case, ask: Ask, after: number) {
  const message = x.sent.filter((s) => s.text.includes(`Run ${id} "`) || s.buttons.some((b) => b.includes(`:${id}:`))).at(-1)!
  const press = async (prefix: string, shows = '') => {
    const button = message.buttons.find((b) => b.startsWith(`${prefix}:${id}:`) && b.endsWith(shows))
    expect(button, message.text).toBeDefined()
    await x.press(button!)
  }
  const names = (sentence: string) => expect(message.text).toContain(sentence)
  /** The day of the split as the run page shows it. */
  const day = async () => (await x.events(id)).filter((e) => e.closedAt === null).at(-1)?.effectiveOn ?? TODAY
  const answer = (over: object = {}) => created(x, `/runs/${id}/split-answers`, { effectiveOn: TODAY, kind: 'edited', sharesBefore: 30, sharesAfter: after, cashInLieuCents: 0, ...over })

  if (ask === 'shares') return press('sp:c', `:${after}`)
  if (ask === 'resume') return press('sp:r')
  if (ask === 'count') return press('sp:k')
  if (ask === 'sure') return press('sp:s')
  if (ask === 'ratio') { names(RATIO); await answer({ numerator: 2, denominator: 1 }); return }
  if (ask === 'enter') { names(ENTER); await created(x, `/ib/runs/${id}/splits`, { ...twoForOne, effectiveOn: await day() }); return }
  if (ask === 'none') {
    // MR and VR have a button for it (row 8's first answer), IB the sentence.
    if (message.buttons.some((b) => b.startsWith(`sp:n:${id}:`))) return press('sp:n')
    names(ENTER)
    await created(x, `/ib/runs/${id}/corrections`, { kind: 'none', effectiveOn: await day() })
    return
  }
  names(FILLS)
  const path = `/${(await x.w.repos.runRepo.get(id)) ? 'mr' : 'vr'}/runs/${id}/fills`
  const ofDay = (await x.req('GET', path)).body.filter((f: { filledOn: string }) => f.filledOn >= TODAY)
  expect(ofDay).toHaveLength(1)
  for (const f of ofDay) expect((await x.req('DELETE', `${path}/${f.id}`)).status).toBeLessThan(300)
  // The count before the split, and the ratio where the split has none.
  await answer(message.text.includes('A price check compared') ? { numerator: 2, denominator: 1 } : {})
  for (const f of ofDay) await created(x, path, { side: f.side, shares: f.shares, price: '60.40', filledOn: f.filledOn })
}

async function runRow(r: Row, fills: boolean) {
  const x = allWorld('10:00')
  const run = await x.run(r.kind)
  let booked = false
  const c: Case = {
    x, id: run.id,
    fill: async () => {
      if (!fills) return
      booked = true
      await created(x, `/${r.kind}/runs/${run.id}/fills`, { side: 'buy', shares: 1, price: '60.40', filledOn: TODAY })
    },
  }
  await r.stop(c)
  const asks = (fills ? r.withFills : undefined) ?? r.asks
  if (asks.length > 0) expect(await x.status(run.id)).toBe('paused')
  for (const ask of asks) await act(c, ask, r.after ?? 60)
  expect(await x.status(run.id)).toBe('active')
  expect((await x.events(run.id)).filter((e) => e.closedAt === null)).toEqual([])
  expect(booked).toBe(fills)
}

describe('N6: for each row 1 to 26, what the message asks for resumes the run', () => {
  it('no row of the table is left out', () => {
    expect([...new Set(ROWS.map((r) => r.row))]).toEqual(Array.from({ length: 26 }, (_, i) => i + 1))
  })

  it.each(ROWS.map((r) => [r.row, r.kind, r.what, r] as const))('row %i (%s): %s', async (_row, _kind, _what, r) => {
    await runRow(r, false)
  })

  it.each(ROWS.filter((r) => r.row <= 16).map((r) => [r.row, r.kind, r.what, r] as const))('row %i (%s), with a fill on the split\'s day: %s', async (_row, _kind, _what, r) => {
    await runRow(r, true)
  })

  // PREV is a day of the books before every split of the table.
  it('a fill of the day before leaves the question with its button', async () => {
    const x = allWorld('10:00')
    const mr = await x.run('mr')
    await created(x, `/mr/runs/${mr.id}/fills`, { side: 'buy', shares: 1, price: '120.10', filledOn: PREV })
    await find.recorded(x)
    expect(x.about(mr.id).at(-1)!.buttons.map((b) => b.split(':')[1])).toEqual(['c', 'n'])
  })
})
