import type { AssumedHttp } from './ib-assumed-http-fixture'

type Tick = { take?: string[]; delete?: string[]; settle?: number[] }
type ViewGroup = { day: string; version: string; key: string; lines: { left: { key: string; disabled: string | null } | null }[] }

/** The press tools of an IB run over HTTP: the url and the body the web would send for ticks (`{ [day]: { take, delete, settle } }`) read from the view. */
export function press(s: AssumedHttp) {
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
  const resends = () => s.f.ib.logs.filter((l) => l.kind === 'resend').length
  return { ...s, url, bodyFor, post, postAll, resends }
}
