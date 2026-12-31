import { CHOICE_TTL_MS } from '../domain/capture-choice'
import type { CaptureChoiceRepo } from '../domain/capture-choice'
import { backfillDayPlans, type IbBackfillRepos } from '../domain/ib/plan-backfill'
import { sweepVrIdempotency } from '../domain/vr/idempotency'
import { todayEt } from '../domain/ny-time'
import type { ISODate } from '@st/core'

const SIM_DRAFT_MAX_AGE_DAYS = 7

type BootSweepRepos = {
  simRepo: { sweepDrafts(before: Date): Promise<number> }
  captureImageRepo: { sweepOrphans(today: ISODate): Promise<number[]> }
  captureChoiceRepo: Pick<CaptureChoiceRepo, 'deleteOlderThan' | 'requeueUnfinished'>
  ibDayLogRepo: { sweepPendingDelivery(): Promise<number> } & IbBackfillRepos['ibDayLogRepo']
  ibDayPlanRepo: IbBackfillRepos['ibDayPlanRepo']
  vrIdempotencyRepo?: { sweep(olderThan: Date): Promise<number> }
}

// Housekeeping must never keep the server from booting: each step logs its own
// failure and the boot continues. Runs before the bot and HTTP server start, so no
// confirm is mid-flight while the screenshot janitor deletes. Steps: stale sim
// drafts, orphaned screenshots (the image rule over every image; only images are
// deleted, calls, reads and decisions never), then
// screenshots parked longer than their 24 hours (its unanswered counts are returned, per chat, for the caller to report once the bot
// exists; a failing sweep returns none), then every IB orders message still `pending`, which the server that began it never finished
// (it is marked `none`), and last every claimed photo whose take-in never finished (its per-chat counts are returned
// for the caller to tell and ask about once the bot exists), then the VR idempotency keys older than 24 hours, and last the IB days sent
// before the stored plan get their parts (`backfillDayPlans`).
export async function runBootSweeps(repos: BootSweepRepos, now: Date): Promise<{ expiredChoices: { chatId: string; unanswered: number }[]; requeued: { chatId: string; count: number }[] }> {
  try {
    const swept = await repos.simRepo.sweepDrafts(new Date(now.getTime() - SIM_DRAFT_MAX_AGE_DAYS * 86_400_000))
    console.log(`[main] swept ${swept} stale sim draft(s) older than ${SIM_DRAFT_MAX_AGE_DAYS} days`)
  } catch (e) {
    console.error('[main] sim draft sweep failed (continuing):', e)
  }
  try {
    const ids = await repos.captureImageRepo.sweepOrphans(todayEt(now) as ISODate)
    if (ids.length) console.log(`[main] swept orphaned screenshots for capture ids: ${ids.join(', ')}`)
  } catch (e) {
    console.error('[main] screenshot sweep failed (continuing):', e)
  }
  let expiredChoices: { chatId: string; unanswered: number }[] = []
  try {
    expiredChoices = await repos.captureChoiceRepo.deleteOlderThan(new Date(now.getTime() - CHOICE_TTL_MS))
    const n = expiredChoices.reduce((sum, c) => sum + c.unanswered, 0)
    if (n) console.log(`[main] deleted ${n} unanswered expired screenshot(s)`)
  } catch (e) {
    console.error('[main] expired question sweep failed (continuing):', e)
  }
  try {
    const n = await repos.ibDayLogRepo.sweepPendingDelivery()
    if (n > 0) console.log(`[main] marked ${n} unfinished IB orders message(s) undelivered`)
  } catch (e) {
    console.error('[main] IB delivery sweep failed (continuing):', e)
  }
  let requeued: { chatId: string; count: number }[] = []
  try {
    requeued = await repos.captureChoiceRepo.requeueUnfinished()
    const n = requeued.reduce((sum, c) => sum + c.count, 0)
    if (n) console.log(`[main] re-queued ${n} unfinished screenshot(s)`)
  } catch (e) {
    console.error('[main] screenshot re-queue failed (continuing):', e)
  }
  if (repos.vrIdempotencyRepo) {
    const n = await sweepVrIdempotency(repos.vrIdempotencyRepo, now)
    if (n > 0) console.log(`[main] swept ${n} VR idempotency key(s) older than 24 hours`)
  }
  try {
    const n = await backfillDayPlans(repos, (m) => console.error(`[main] ${m}`))
    if (n > 0) console.log(`[main] ib day plans: ${n} parts written`)
  } catch (e) {
    console.error('[main] IB day plan backfill failed (continuing):', e)
  }
  return { expiredChoices, requeued }
}
