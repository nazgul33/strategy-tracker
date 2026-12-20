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

/** The wire groups of a pending view as list-like rows: their left sides in wire form (prices and order prices as strings), the ShownRow fields less updatesFill; sorted by filledOn, then id. The one mapping the HTTP tests and the e2e scripts share. */
export function shownRowsOf(groups: readonly WireGroup[]): Record<string, any>[] {
  const rows = groups.flatMap((g) => g.lines.flatMap((l): Record<string, any>[] => {
    const v = l.left
    if (v === null) return []
    const mark = v.tags.find((t: { t: string }) => t.t === 'mark')
    return [{
      id: idOf(v.key), captureId: v.captureId, side: v.side, shares: v.shares, price: v.price, fee: v.fee, filledOn: v.filledOn, orderPrice: v.orderPrice,
      dateRead: !v.tags.some((t: { t: string }) => t.t === 'undated'), dupPrice: mark?.price ?? null,
      dupOf: mark === undefined ? null : { price: mark.price, kind: mark.kind, on: mark.on, shares: mark.shares, orderPrice: mark.orderPrice ?? null },
      hasImage: v.hasImage, imageKept: v.imageKept, edited: v.edited,
    }]
  }))
  return rows.sort((a, b) => (a.filledOn === b.filledOn ? a.id - b.id : a.filledOn < b.filledOn ? -1 : 1))
}

/** GET .../pending/view, as `shownRowsOf` maps it. */
export async function httpShown(req: VrReq, runId: number): Promise<Record<string, any>[]> {
  return shownRowsOf(await viewOf(req, runId))
}
