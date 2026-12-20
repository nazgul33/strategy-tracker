/**
 * The VR scripts' two helpers over the pending view: the view's left sides read back as list-like rows, and the press (Confirm checked) that ticks
 * chosen rows. The mapping and the press body are the server tests' own (`apps/server/test/vr-http-press.ts`).
 */
import { pressGroupsOf, shownRowsOf, type WireGroup } from '../apps/server/test/vr-http-press'
import { jsonOf } from './e2e-ctx'

/** `path` is relative to /api, as the scripts' `call` and the demo's `d.req` take it; the smoke's `c.req` answers a `Response` or a promise of one. */
export type VrCall = (method: string, path: string, body?: unknown) => Response | Promise<Response>

async function groupsOf(call: VrCall, runId: number): Promise<WireGroup[]> {
  const res = await call('GET', `/vr/runs/${runId}/pending/view`)
  if (res.status !== 200) throw new Error(`e2e-vr-press: the view answered ${res.status}: ${await res.text()}`)
  const body: { groups: WireGroup[] } = await jsonOf(res)
  return body.groups
}

/** The view's left sides as the old list's rows: id, captureId, side, shares, price, fee, filledOn, orderPrice, dateRead, dupPrice, dupOf, hasImage, imageKept, edited (wire strings); filledOn then id. */
export async function shownOf(call: VrCall, runId: number): Promise<any[]> {
  return shownRowsOf(await groupsOf(call, runId))
}

/** Ticks the rows in the view (an update line also deletes its fill) and posts confirm-checked; throws for a row the view does not show. */
export async function pressVrRows(call: VrCall, runId: number, ids: readonly number[], keep: readonly number[] = []): Promise<Response> {
  const groups = pressGroupsOf(await groupsOf(call, runId), ids, keep, 'pressVrRows')
  return call('POST', `/vr/runs/${runId}/pending/confirm-checked`, { groups, accept: null })
}
