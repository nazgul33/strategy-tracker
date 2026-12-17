import type { AssumedHttp } from './ib-assumed-http-fixture'

type Tick = { take?: string[]; delete?: string[]; settle?: number[] }
type ViewGroup = { day: string; version: string; key: string; lines: { left: { key: string; disabled: string | null } | null }[] }

/** The press tools of an IB run over HTTP: the url and the body the web would send for ticks (`{ [day]: { take, delete, settle } }`) read from the view. */
export function press<S extends AssumedHttp>(s: S) {
  const url = `/api/ib/runs/${s.runId}/pending/confirm-checked`
  const viewGroups = async (): Promise<ViewGroup[]> => (await s.req('GET', `/api/ib/runs/${s.runId}/pending/view`)).body.groups
  const bodyFor = async (ticks: Record<string, Tick>, accept: unknown = null) => ({
    groups: (await viewGroups()).filter((g) => ticks[g.key] !== undefined).map((g) => ({
      day: g.day, version: g.version, take: (ticks[g.key]!.take ?? []).map((key) => ({ key })), delete: ticks[g.key]!.delete ?? [], keep: [],
      ...(ticks[g.key]!.settle === undefined ? {} : { settle: { filled: ticks[g.key]!.settle } }),
    })),
    accept,
  })
  const post = async (ticks: Record<string, Tick>, accept: unknown = null) => s.req('POST', url, await bodyFor(ticks, accept))
  /** The press of a page that ticks every screenshot row it may: each day's rows that are not greyed. */
  const postAll = async (accept: unknown = null) => {
    const ticks: Record<string, Tick> = {}
    for (const g of await viewGroups()) {
      const take = g.lines.flatMap((l) => (l.left !== null && l.left.key.startsWith('L') && l.left.disabled === null ? [l.left.key] : []))
      if (take.length > 0) ticks[g.key] = { take }
    }
    return post(ticks, accept)
  }
  /** The press of one waiting row alone: its day's group with the row ticked (and kept, with `keep`), and the day's accept when one is given. */
  const bookRow = async (pid: number, accept?: Record<string, unknown>, keep?: boolean): Promise<{ status: number; body: any }> => {
    const key = `L${pid}`
    const g = (await viewGroups()).find((x) => x.lines.some((l) => l.left !== null && l.left.key === key))
    if (g === undefined) throw new Error(`no view group holds ${key}`)
    return s.req('POST', url, {
      groups: [{ day: g.day, version: g.version, take: [{ key }], delete: [], keep: keep ? [key] : [] }],
      accept: accept === undefined ? null : { day: g.day, ...accept },
    })
  }
  const resends = () => s.f.ib.logs.filter((l) => l.kind === 'resend').length
  return { ...s, url, bodyFor, post, postAll, bookRow, resends }
}
