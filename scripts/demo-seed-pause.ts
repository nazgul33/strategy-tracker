/**
 * The runs of the demo seed that show the split pause (see demo-seed.ts), each with a 2-for-1 split of "today" recorded by the real recorder:
 * K, an MR run paused with its morning orders to cancel and a question; L, a VR run the same with its ladder; M, an IB run paused with the
 * day's sent list voided; N, an IB run resumed while the price of today is still on the old share count, so it is blocked and told why.
 */
import { prevTradingDay, type ISODate } from '../packages/calendar/src/index'
import { parseUsd } from '../packages/core/src/money'
import { t } from '../packages/telegram/src/i18n'
import { makeSplitRecorder } from '../apps/server/src/market/splits'
import { runMorningPipeline, type DayDeps } from '../apps/server/src/pipeline/day'
import { runIbMorning } from '../apps/server/src/pipeline/ib-day'
import { cycleStartsOf } from '../apps/server/src/wire/split-cycles'
import { ensureSplitHoldFrom } from '../apps/server/src/wire/split-hold-from'
import { afterRecord } from '../apps/server/src/wire/split-hooks'
import { ensureSplitPause } from '../apps/server/src/wire/split-pause-from'
import { DEFAULT_MR_PARAMS } from '../packages/strategies/src/mean-reversion'
import { check, closeStory, morningOf, nyInstant, openStory, threeDays, usdS, type Made, type Shared, type Story } from './demo-seed-kit'

/** As a server's first start on this day stores them: splits dated from today on pause runs. */
export async function startSplitPause(s: Shared): Promise<void> {
  await ensureSplitHoldFrom(s.repos.settingsRepo, s.today)
  await ensureSplitPause(s.repos, s.today, s.at)
}

/** A split reaches only a run made before its day, and the database stamps a new run with the machine's time. */
async function madeBefore(s: Shared, id: number): Promise<void> {
  await s.db.$client.query('UPDATE strategy_runs SET created_at = FROM_UNIXTIME(?) WHERE id = ?', [nyInstant(s.P(3), '04:00').getTime() / 1000, id])
}

/** The recorder over the stored closes of the ticker, halved: the provider's answer once it knows a 2-for-1 split of today. */
async function recordSplit(s: Shared, deps: DayDeps, ticker: string): Promise<void> {
  const split = { date: s.today, numerator: 2, denominator: 1 }
  const record = makeSplitRecorder({
    fetchBars: async () => ({
      bars: (await s.repos.priceHistoryRepo.listForTicker(ticker)).map((r) => {
        const half = r.close / 2n
        return { date: r.tradeDate as ISODate, open: half, high: half, low: half, close: half }
      }),
      splits: [split],
    }),
    repos: s.repos, today: deps.today, now: deps.now, cycleStarts: cycleStartsOf(s.repos), onRecorded: afterRecord(() => deps),
  })
  const done = await record(ticker, [split])
  check(done.recorded === 1, `${ticker}: the 2-for-1 split of ${s.today} is recorded (${JSON.stringify(done)})`)
}

// ---- K and L: a mean reversion and a VR run, on a morning job of their own -------------------------------------------------------------

/** Jobs and routes on one clock for the runs of one ticker, which closes at 40.00; `restore` puts the HTTP app back. */
function mrVrStory(s: Shared, ticker: string) {
  let day = s.today
  let at = nyInstant(day, '07:30')
  const { runRepo, vrRunRepo, ibRunRepo } = s.repos
  const only = <T extends { list(): Promise<{ ticker: string }[]> }>(repo: T): T => ({ ...repo, list: async () => (await repo.list()).filter((r) => r.ticker === ticker) })
  const deps: DayDeps = {
    today: () => day,
    now: () => at,
    fetchLastClose: async () => ({ date: prevTradingDay(day), close: parseUsd('40.00') }),
    persistClose: (tk, tradeDate, close) => s.repos.priceHistoryRepo.upsertClose({ ticker: tk, tradeDate, close }),
    crossCheck: async () => ({ agree: true }),
    send: async (_chat, text) => { s.sent.push({ text }) },
    allowedChatIds: [],
    repos: { ...s.repos, runRepo: only(runRepo), vrRunRepo: only(vrRunRepo), ibRunRepo: only(ibRunRepo) },
    params: () => DEFAULT_MR_PARAMS,
    digestLang: 'en',
  }
  const was = { today: s.http.today, now: s.http.now }
  const clock = (on: ISODate, hhmm: string): void => { day = on; at = nyInstant(on, hhmm) }
  s.http.today = () => day
  s.http.now = () => at
  const post = async (path: string, body: unknown): Promise<any> => {
    const res = await s.c.req('POST', path, body, s.c.token)
    check(res.status === 201, `${ticker}: POST /api${path} -> 201 (got ${res.status})`)
    return res.json()
  }
  return { deps, clock, post, morning: () => runMorningPipeline(deps), restore: () => { s.http.today = was.today; s.http.now = was.now } }
}

export async function storyK(s: Shared): Promise<Made> {
  const ticker = 'DEMOK'
  const name = 'K: MR paused by a split'
  const k = mrVrStory(s, ticker)
  const { id } = await k.post('/mr/runs', {
    name, ticker, poolCents: 1_000_000, costPpm: 1_000,
    seed: { cashCents: 400_000, buckets: [{ shares: 25, buyPrice: '40.00', filledOn: s.P(5) }, { shares: 25, buyPrice: '40.00', filledOn: s.P(4) }] },
  })
  await madeBefore(s, id)
  await k.morning()
  k.clock(s.today, '10:00')
  await recordSplit(s, k.deps, ticker)
  k.restore()
  return { id, name, ticker, label: 'K', look: 'MR run page: the split banner with this morning\'s orders to cancel, the question (50 shares before) and Resume refused until it is answered' }
}

export async function storyL(s: Shared): Promise<Made> {
  const ticker = 'DEMOL'
  const name = 'L: VR paused by a split'
  const k = mrVrStory(s, ticker)
  k.clock(s.P(3), '07:30')
  const { id } = await k.post('/vr/runs', { name, ticker, cashCents: 800_000 })
  await madeBefore(s, id)
  await k.morning()
  await k.post(`/vr/runs/${id}/fills`, { side: 'buy', shares: 100, price: '40.00', fee: '0.50', filledOn: s.P(3) })
  k.clock(s.P(2), '07:30')
  await k.morning()
  k.clock(s.today, '10:00')
  await recordSplit(s, k.deps, ticker)
  k.restore()
  return { id, name, ticker, label: 'L', look: 'VR run page: the split banner with the ladder\'s orders to cancel and the question (100 shares before)' }
}

// ---- M and N: two IB runs ------------------------------------------------------------------------------------------------------------

/** Three played days, and today's price still near the last close, on the old share count. */
async function playedIb(s: Shared, ticker: string, name: string): Promise<Story> {
  const st = openStory(s, ticker, name)
  await threeDays(s, st)
  await madeBefore(s, st.id)
  st.pre[s.today] = st.closes[s.P(1)]!
  return st
}

/** The split is recorded at `hhmm`; from then on the provider answers every past close in the new terms. */
async function recordForIb(s: Shared, st: Story, hhmm: string): Promise<void> {
  await recordSplit(s, { ...st.k.deps(s.today), now: () => nyInstant(s.today, hhmm) }, st.ticker)
  for (const day of Object.keys(st.closes)) st.closes[day] = usdS(parseUsd(st.closes[day]!) / 2n)
}

export async function storyM(s: Shared): Promise<Made> {
  const st = await playedIb(s, 'DEMOM', 'M: IB paused, list voided')
  await morningOf(st, s.today)
  await recordForIb(s, st, '10:00')
  closeStory(st)
  return { id: st.id, name: st.name, ticker: st.ticker, label: 'M', look: 'Run page: the split banner with the voided list\'s orders to cancel and Resume; the day is cancelled' }
}

export async function storyN(s: Shared): Promise<Made> {
  const st = await playedIb(s, 'DEMON', 'N: IB, price on the old count')
  const stale = st.pre[s.today]!
  await recordForIb(s, st, '04:00')
  st.k.clock(s.today, '04:15')
  const resumed = await st.k.send('PATCH', `/ib/runs/${st.id}`, { status: 'active' })
  check(resumed.status === 200, `DEMON: Resume before the morning -> 200 (got ${resumed.status})`)
  st.pre[s.today] = stale
  const counts: any = await runIbMorning({ ...st.k.deps(s.today), now: () => nyInstant(s.today, '04:30') }, { kind: 'early' })
  check(counts.sent === 0, `DEMON ${s.today}: the 04:30 job sends no list on the price of ${stale} (${JSON.stringify(counts)})`)
  closeStory(st)
  return {
    id: st.id, name: st.name, ticker: st.ticker, label: 'N',
    look: 'Run page: active, no orders, because the price of today does not fit the split',
  }
}

// ---- the checks of this module --------------------------------------------------------------------------------------------------------
export async function verifyPause(s: Shared, made: Made[]): Promise<void> {
  const get = async (path: string): Promise<any> => {
    const res = await s.c.req('GET', path, undefined, s.c.token)
    if (res.status !== 200) throw new Error(`GET /api${path} -> ${res.status}`)
    return res.json()
  }
  const [k, l, m, n] = ['K', 'L', 'M', 'N'].map((label) => made.find((x) => x.label === label)!) as [Made, Made, Made, Made]
  const notices = async (id: number): Promise<string[]> => ((await get(`/runs/${id}/notifications`)) as { text: string }[]).map((x) => x.text)
  const head = (x: Made) => t('split-pause-head', 'en', { ticker: x.ticker, ratio: t('split-pause-ratio', 'en', { num: 2, den: 1 }), day: s.today, id: x.id, name: x.name })
  for (const [x, path, kind] of [[k, `/mr/runs/${k.id}`, 'morning'], [l, `/vr/runs/${l.id}`, 'ladder']] as const) {
    const body = await get(path)
    const run = body.run ?? body
    const split = await get(`/runs/${x.id}/split`)
    check(run.status === 'paused' && run.pauseCause === 'split' && split.hold?.effectiveOn === s.today && split.hold.question === true,
      `${x.ticker}: paused for the split of ${s.today} with a question: ${run.status} ${run.pauseCause} ${JSON.stringify(split.hold)}`)
    check(split.cancel?.orders.length >= 3 && !split.cancel.unreadable, `${x.ticker}: its page lists ${split.cancel?.orders.length} ${kind} orders to cancel`)
    check((await notices(x.id)).filter((text) => text.startsWith(head(x))).length === 1, `${x.ticker}: one pause message is recorded`)
  }
  const dm = await get(`/ib/runs/${m.id}`)
  check(dm.run.status === 'paused' && dm.run.pauseCause === 'split' && dm.fixed?.cancelled?.cause === 'split' && dm.fixed.cancelled.splitOn === s.today,
    `DEMOM: paused for the split, today's list voided: ${dm.run.status} ${dm.run.pauseCause} ${JSON.stringify(dm.fixed?.cancelled)}`)
  check(dm.dayCancel?.orders.length >= 2 && (await notices(m.id)).some((text) => text.startsWith(head(m))), `DEMOM: its page lists the voided orders (${dm.dayCancel?.orders.length}) and the pause message is recorded`)
  const dn = await get(`/ib/runs/${n.id}`)
  check(dn.run.status === 'active' && dn.plan.blocked === 'price-old-terms' && dn.plan.orders.length === 0,
    `DEMON: active, blocked by the price on the old count: ${dn.run.status} ${dn.plan.blocked}`)
  const why = t('ib-no-orders-old-price', 'en', { name: n.name, ticker: n.ticker, date: s.today, before: '', after: '', next: '' }).split('(')[0]!
  check((await notices(n.id)).filter((text) => text.startsWith(why)).length === 1, 'DEMON: told once why no orders went out')
}
