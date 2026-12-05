import type { IbOrder, IbOrderKind } from '@st/strategies/infinite-buying'
import { A_START, assumedKit, assumedOf, assumedRun, order } from './ib-assumed-fixture'
import { ibSetup } from './ib-http-fixture'

/** Wednesday 2026-12-09, 10:00 New York: the order day is 12-09, so 12-07 and 12-08 can be assumed days and a fill can be dated 12-09. */
export const WED_AM = '2026-12-09T15:00:00Z'
export const WED = '2026-12-09'
/** Tuesday 2026-12-08, 10:00 New York: the order day is 12-08. */
export const TUE_AM_ISO = '2026-12-08T15:00:00Z'
export const FRI = '2026-12-04'

export const refused = (error: string) => ({ status: 422, body: { error } })
export const SETTLE_FIRST = refused('ib-settle-first')

/** A sell the close always fills. */
export const sellAtClose = (shares: number): IbOrder[] => [order('sell', 'moc', 'quarter', null, shares)]

/** The body of a typed fill with no fee, so the cash figures of a case are whole. */
export const fillBody = (side: 'buy' | 'sell', shares: number, price: string, filledOn: string, orderKind?: IbOrderKind) =>
  ({ side, shares, price, fee: '0', filledOn, ...(orderKind === undefined ? {} : { orderKind }) })

/** The assumed-fills run (`assumedRun`) behind the HTTP app with the clock at `nowIso`, and the kit that seeds its days. */
export async function assumedHttp(nowIso = WED_AM, over: Parameters<typeof ibSetup>[1] = {}) {
  const s = await ibSetup(nowIso, over)
  const runId = await assumedRun(s.f)
  const kit = assumedKit(s.f, runId)
  const at = (path: string) => `/api/ib/runs/${runId}${path}`
  return {
    ...s, runId, ...kit,
    /** `shares` bought at $31.50 on the run's first day, seeded: with 100 of them $6,850 of cash is left. */
    hold: (shares: number) => kit.fill('buy', shares, 315_000n, A_START),
    addFill: (body: unknown) => s.req('POST', at('/fills'), body),
    editFill: (id: number, body: unknown) => s.req('PUT', at(`/fills/${id}`), body),
    deleteFill: (id: number) => s.req('DELETE', at(`/fills/${id}`)),
    addCorrection: (body: unknown) => s.req('POST', at('/corrections'), body),
    removeCorrection: (id: number) => s.req('DELETE', at(`/corrections/${id}`)),
    enterSplit: (body: unknown) => s.req('POST', at('/splits'), body),
    removeSplit: (day: string, body?: unknown) => s.req('DELETE', at(`/splits/${day}`), body),
    /** "Filled as assumed" for every assumed day up to `through`. */
    settle: (through: unknown, accept: { acceptCycleEnd?: boolean } = {}) => s.req('POST', at('/assumed'), { through, ...accept }),
    /** "Edit and book" for one day. */
    settleByHand: (day: string, fills: unknown, accept: { acceptCycleEnd?: boolean } = {}) => s.req('PUT', at(`/assumed/${day}`), { fills, ...accept }),
    /** The run paused for a suspected split from `fromDate` (the order day by default): a "fix shares and price" answer that covers it is then accepted. */
    splitHold: async (fromDate: string = WED) => {
      await s.f.repos.ibRunRepo.updateStatus(runId, 'paused', 'split-suspected')
      await s.f.repos.ibHoldRepo.insert({ runId, fromDate, toDate: null, reason: 'split-suspected' })
    },
    /** The `seen` of a waiting row as listed now: what a page would send with its confirm. */
    seenOf: async (pid: number) => {
      const row = (await s.req('GET', at('/pending'))).body.find((r: { id: number }) => r.id === pid)
      return { label: row.label, kind: row.bookKind, marked: row.dupPrice !== null }
    },
    detail: async () => (await s.req('GET', at(''))).body,
    books: async () => (await s.req('GET', at(''))).body.books,
    /** The assumed days of the latest cycle, each with its flag, as a reader on `orderDay` sees them. */
    flags: async (orderDay = WED) => assumedOf(await kit.partsAt(orderDay)).days.map((d) => [d.date, d.flag]),
    marks: () => s.f.ib.settled.map((d) => [d.tradeDate, d.how]),
    /** A copy of everything a write can change: a refused write leaves it equal. */
    stored: () => structuredClone({
      fills: s.f.ib.fills, corrections: s.f.ib.corrections, settled: s.f.ib.settled, settles: s.f.ib.settles, cycles: s.f.ib.cycles, priceSplits: s.f.priceSplits,
    }),
  }
}
export type AssumedHttp = Awaited<ReturnType<typeof assumedHttp>>
