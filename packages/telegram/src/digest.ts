import { formatUsd } from '@st/core'
import type { Run, DayPlan, DayContext, PlannedOrder, Notice } from '@st/core'
import { dayInfo, type DayInfo } from '@st/calendar'
import type { Lang } from './i18n'
import { t, bucketNo, isMsgKey } from './i18n'

export type { Lang }

/** `ctx` without a close leaves the trade date line out. `same`: the orders are ones he had already, and the digest begins by saying so. */
export function renderDigest(
  run: Run, plan: DayPlan, ctx: DayContext | Pick<DayContext, 'tradeDate'>, lang: Lang, ages?: Record<number, number>, same?: boolean,
): string[] {
  const lines: string[] = []
  if (same) lines.push(t('today-same', lang))
  lines.push(t('header', lang, { name: run.name, ticker: run.ticker }))
  if ('lastClose' in ctx) lines.push(t('trade-date', lang, { date: ctx.tradeDate, price: formatUsd(ctx.lastClose), lastDate: ctx.lastCloseDate }))
  for (const o of plan.orders.filter((x) => x.kind === 'buy_loc')) {
    lines.push(buyLine(o, lang))
  }
  const sells = plan.orders
    .filter((x) => x.kind === 'sell_loc' || x.kind === 'stop_sell')
    .sort((a, b) => a.bucketIndex - b.bucketIndex || sellRank(a) - sellRank(b))
  for (const o of sells) lines.push(o.kind === 'stop_sell' ? stopSellLine(o, lang) : sellLocLine(o, lang, ages))
  const marketSells = plan.orders.filter((x) => x.kind === 'market_sell').sort((a, b) => a.bucketIndex - b.bucketIndex)
  for (const o of marketSells) lines.push(marketSellLine(o, lang, ages))
  const consumedNotices = new Set<number>()
  for (const o of plan.skips) {
    // Legacy plans store params.bucket as a string (String(b.index)); compare both sides as strings.
    const idx = plan.notices.findIndex((n, i) => !consumedNotices.has(i) && String(n.params?.bucket) === String(o.bucketIndex))
    let reason = ''
    if (idx >= 0) {
      consumedNotices.add(idx)
      const n = plan.notices[idx]
      reason = noticeText(n, lang)
    }
    lines.push(`${t('skip', lang)}  ${o.kind}  bucket ${bucketNo(o.bucketIndex)}  ${reason}`.trim())
  }
  plan.notices.forEach((n, i) => {
    if (consumedNotices.has(i)) return
    lines.push(noticeText(n, lang))
  })

  const chunks: string[] = []
  let cur = ''
  for (const l of lines) {
    const add = cur ? cur + '\n' + l : l
    if (add.length > 4000) {
      if (cur) chunks.push(cur)
      cur = l
    } else {
      cur = add
    }
  }
  if (cur) chunks.push(cur)
  return chunks.length ? chunks : ['']
}

// A notice's code arrives as data (core's Notice.code is a string): a code the catalog lacks reads as itself.
function noticeText(n: Notice, lang: Lang): string {
  return isMsgKey(n.code) ? t(n.code, lang, n.params) : n.code
}

function buyLine(o: PlannedOrder, lang: Lang): string {
  const verb = lang === 'ko' ? '매수' : 'Buy'
  return `${verb}  LOC  ${o.shares} sh  @ ${formatUsd(o.limitPrice)}  → bucket ${bucketNo(o.bucketIndex)}`
}

function orderAge(o: PlannedOrder, ages?: Record<number, number>): number | undefined {
  return o.ageDays ?? ages?.[o.bucketIndex]
}

function sellLocLine(o: PlannedOrder, lang: Lang, ages?: Record<number, number>): string {
  const verb = lang === 'ko' ? '매도' : 'Sell'
  const age = orderAge(o, ages)
  const ageClause = age !== undefined ? `  (${t('age', lang, { n: age })})` : ''
  return `${verb}  LOC  ${o.shares} sh  @ ${formatUsd(o.limitPrice)}  → bucket ${bucketNo(o.bucketIndex)}${ageClause}`
}

function sellRank(o: PlannedOrder): number {
  return o.kind === 'stop_sell' ? 1 : 0
}

// limitPrice on a stop_sell is the trigger price; the order fills at market once triggered.
function stopSellLine(o: PlannedOrder, lang: Lang): string {
  return `${t('stop-verb', lang)}  STOP  ${o.shares} sh  ${t('stop-label', lang)} ${formatUsd(o.limitPrice)}  → bucket ${bucketNo(o.bucketIndex)}`
}

function marketSellLine(o: PlannedOrder, lang: Lang, ages?: Record<number, number>): string {
  const age = orderAge(o, ages)
  const ageClause = age !== undefined ? `  (${t('age-forced', lang, { n: age })})` : ''
  if (lang === 'ko') {
    return `매도  MARKET  ${o.shares} sh  bucket ${bucketNo(o.bucketIndex)}${ageClause}`
  }
  return `Market  SELL  ${o.shares} sh  bucket ${bucketNo(o.bucketIndex)}${ageClause}`
}

export function renderClosed(day: DayInfo, lang: Lang): string {
  const name = day.holidayName ? (lang === 'ko' ? day.holidayName.ko : day.holidayName.en) : null
  if (name) return t('closed-named', lang, { name })
  return t('closed', lang)
}

export function renderReminder(lang: Lang): string {
  return t('reminder', lang)
}
