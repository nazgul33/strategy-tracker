import { idOf, type PressGroup } from '../src/domain/pending-press'

export type VrReq = (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>

type WireLine = { kind: string; left: any | null; right: any | null }
export type WireGroup = { day: string; side: 'buy' | 'sell'; version: string; lines: WireLine[] }

const viewOf = async (req: VrReq, runId: number): Promise<WireGroup[]> => {
  const res = await req('GET', `/api/vr/runs/${runId}/pending/view`)
  if (res.status !== 200) throw new Error(`vr-http-press: the view answered ${res.status}: ${JSON.stringify(res.body)}`)
  return res.body.groups
}

type ViewGroup = {
  day: string; side: PressGroup['side']; version: string
  lines: readonly { kind: string; left: { key: string; disabled: string | null } | null; right: { key: string } | null }[]
}

/** The press groups for ticking the rows `ids` of a pending view (an update line also deletes the fill it replaces; `keep` ids also keep their screenshot): the one rule the in-process and the HTTP tests share. Throws, prefixed with `who`, for a row the view does not show or whose box is disabled. */
export function pressGroupsOf(view: readonly ViewGroup[], ids: readonly number[], keep: readonly number[], who: string): PressGroup[] {
  const lefts = new Map(view.flatMap((g) => g.lines.flatMap((l) => (l.left === null ? [] : [[idOf(l.left.key), l.left] as const]))))
  for (const id of ids) {
    const left = lefts.get(id)
    if (left === undefined) throw new Error(`${who}: row ${id} is not in the view`)
    if (left.disabled !== null) throw new Error(`${who}: row ${id} is disabled: ${left.disabled}`)
  }
  const sent: PressGroup[] = []
  for (const g of view) {
    const ticked = g.lines.filter((l) => l.left !== null && ids.includes(idOf(l.left.key)))
    if (ticked.length === 0) continue
    const keys = ticked.map((l) => l.left!.key)
    sent.push({
      day: g.day, side: g.side, version: g.version, settle: null,
      take: keys.map((key) => ({ key })), delete: ticked.filter((l) => l.kind === 'update').map((l) => l.right!.key), keep: keys.filter((key) => keep.includes(idOf(key))),
    })
  }
  return sent
}

/** GET .../pending/view, then POST .../pending/confirm-checked with the groups `pressRows` would send; answers the press response. Throws for a row the view does not show or whose box is disabled. */
export async function httpBook(req: VrReq, runId: number, ids: readonly number[], keep: readonly number[] = []): Promise<{ status: number; body: any }> {
  const groups = pressGroupsOf(await viewOf(req, runId), ids, keep, 'httpBook')
  return req('POST', `/api/vr/runs/${runId}/pending/confirm-checked`, { groups, accept: null })
}

type RowMark<P> = { t: 'mark'; price: P; kind: string | null; on: string | null; shares: number | null; orderPrice?: P | null }

/** The left side of a view line as `shownRowsOf` reads it; `P` is the price type (`bigint` in process, `string` on the wire). */
export interface RowLeft<P> {
  key: string; captureId: number | null; side: 'buy' | 'sell'; shares: number; price: P | null; fee: number | null; filledOn: string; orderPrice: P | null
  hasImage: boolean; imageKept: boolean; edited: boolean
  tags: readonly ({ t: string } | RowMark<P>)[]
}

/** One waiting row as the view's left side shows it (`updatesFill` is the in-process fixture's). */
export interface ShownRow<P> {
  id: number; captureId: number | null; side: 'buy' | 'sell'; shares: number; price: P | null; fee: number | null; filledOn: string; orderPrice: P | null
  dateRead: boolean
  dupPrice: P | null
  dupOf: { price: P; kind: string | null; on: string | null; shares: number | null; orderPrice: P | null } | null
  hasImage: boolean; imageKept: boolean; edited: boolean
}

/** The groups of a pending view as list-like rows: their left sides (`P` is `bigint` in process, `string` on the wire), sorted by filledOn, then id. The one mapping the HTTP tests, the in-process fixture and the e2e scripts share. */
export function shownRowsOf<P>(groups: readonly { lines: readonly { left: RowLeft<P> | null }[] }[]): ShownRow<P>[] {
  const rows = groups.flatMap((g) => g.lines.flatMap((l): ShownRow<P>[] => {
    const v = l.left
    if (v === null) return []
    const mark = v.tags.find((t): t is RowMark<P> => t.t === 'mark')
    return [{
      id: idOf(v.key), captureId: v.captureId, side: v.side, shares: v.shares, price: v.price, fee: v.fee, filledOn: v.filledOn, orderPrice: v.orderPrice,
      dateRead: !v.tags.some((t) => t.t === 'undated'), dupPrice: mark?.price ?? null,
      dupOf: mark === undefined ? null : { price: mark.price, kind: mark.kind, on: mark.on, shares: mark.shares, orderPrice: mark.orderPrice ?? null },
      hasImage: v.hasImage, imageKept: v.imageKept, edited: v.edited,
    }]
  }))
  return rows.sort((a, b) => (a.filledOn === b.filledOn ? a.id - b.id : a.filledOn < b.filledOn ? -1 : 1))
}

/** GET .../pending/view, as `shownRowsOf` maps it. */
export async function httpShown(req: VrReq, runId: number): Promise<ShownRow<string>[]> {
  return shownRowsOf<string>(await viewOf(req, runId))
}
