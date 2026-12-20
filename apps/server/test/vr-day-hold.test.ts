import { describe, test, expect, spyOn } from 'bun:test'
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing'
import { t } from '@st/telegram/i18n'
import { runMorningPipeline } from '../src/pipeline/day'
import { makeQueueHandlers } from '../src/wire/capture-queue'
import { makeInlineLane } from '../src/wire/capture-lane'
import { BUY_HEAD, WARN_EN, buy, cycle1, openCycle, sell, setup, waitingFill } from './vr-day-fixture'
import { NO_RECORD } from './decision-fakes'

const HELD = (n: number) =>
  `Q  TQQQ — VR: screenshot fills waiting to be confirmed: ${n}. This morning's cycle step is held; orders already placed still stand. `
  + 'Confirm or reject the waiting fills on the run\'s Pending tab; a later morning run continues once none are waiting. Once nothing waits, \'Run morning pipeline\' in the web app continues today.'
const HELD_QUESTION =
  'Q  TQQQ — VR: a screenshot sent on Telegram is still waiting for its strategy, so this morning\'s cycle step is held; '
  + 'orders already placed still stand. Choose a strategy there (a screenshot expires 24 hours after it was sent); '
  + 'a later morning run continues once none is waiting. Once nothing waits, \'Run morning pipeline\' in the web app continues today.'

// The hold of a step that is due names the due day and the re-anchor day from the due day on (the cycles of `dueWithWaiting` are due on 2026-12-07).
const DUE_LINE = '\nThe cycle step has been due since 2026-12-07. If it is still held on 2026-12-21, the schedule restarts from the day it clears, and the deposits of the skipped cycles are not booked.'
const dueLineKo = () => '\n' + t('vr-cycle-held-overdue', 'ko', { due: '2026-12-07', reanchor: '2026-12-21' })

const NOW = new Date('2026-12-07T13:00:00Z')
const AT = { now: () => NOW }
const HOUR = 3_600_000
const stamp = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')

// A parked Telegram photo, created `hoursAgo` before NOW.
async function question(f: Awaited<ReturnType<typeof setup>>['f'], hoursAgo = 10, pinnedRunId: number | null = null) {
  const id = await f.repos.captureChoiceRepo.park({
    chatId: 'c1', messageId: 7, pinnedRunId, image: { base64: 'QUJD', mime: 'image/png' }, receivedOn: '2026-12-04',
  })
  f.choices.find((c) => c.id === id)!.createdAt = stamp(NOW.getTime() - hoursAgo * HOUR)
  return id
}

async function dueWithWaiting(n: number, over: Parameters<typeof setup>[0] = {}) {
  const s = await setup(over, { deposit: 25_000 })
  await openCycle(s.f, cycle1(s.vrId))
  await buy(s.f, s.vrId, 100, 500_000n, '2026-11-20')
  const ids = await waitingFill(s.f, s.vrId, n)
  return { ...s, ids }
}

describe('VR morning job: a Telegram photo waiting for its strategy holds the cycle', () => {
  test('a due cycle with an open question and no waiting fill is held: no cycle, no deposit, the question message', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(0, AT)
    await question(f)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(1)
    expect(f.vr.cash.map((m) => m.kind)).toEqual(['open'])
    expect(sent).toEqual([HELD_QUESTION + DUE_LINE])
    expect(f.notifications).toEqual([expect.objectContaining({ runId: vrId, chatId: 'c1', text: HELD_QUESTION + DUE_LINE })])
  })

  test('claimed but not yet taken in still holds the cycle; once the take-in has finished, the next run opens it', async () => {
    const { f, deps, sent } = await dueWithWaiting(0, AT)
    const id = await question(f)
    await runMorningPipeline(deps)
    expect(await f.repos.captureChoiceRepo.answer(id, 'vr', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    sent.length = 0
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(1)
    expect(sent).toEqual([]) // still held; the hold line already went out today
    await f.repos.captureChoiceRepo.finish(id)
    sent.length = 0
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('answered, the next run opens the cycle', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(0, AT)
    const id = await question(f)
    await runMorningPipeline(deps)
    expect(await f.repos.captureChoiceRepo.answer(id, 'vr', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    await f.repos.captureChoiceRepo.finish(id)
    sent.length = 0
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(2)
    expect(sent.at(-1)).toContain('VR cycle 2')
  })

  test('cancelled, the next run opens the cycle', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(0, AT)
    const id = await question(f)
    await runMorningPipeline(deps)
    expect(await f.repos.captureChoiceRepo.answer(id, 'cancel', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    sent.length = 0
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(2)
    expect(sent.at(-1)).toContain('VR cycle 2')
  })

  test('a photo parked 25 hours ago no longer holds', async () => {
    const { f, deps, vrId } = await dueWithWaiting(0, AT)
    await question(f, 25)
    await runMorningPipeline(deps)
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('a photo parked 23 hours ago still holds', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(0, AT)
    await question(f, 23)
    await runMorningPipeline(deps)
    expect(sent).toEqual([HELD_QUESTION + DUE_LINE])
    expect(f.vr.cycles).toHaveLength(1)
  })

  test('a parked photo holds the cycle step of every active VR run', async () => {
    const { f, deps, sent, vrId } = await setup(AT)
    await f.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'SOXL', name: 'R', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-20' })
    await buy(f, vrId, 100, 500_000n, '2026-12-04')
    await question(f)
    await runMorningPipeline(deps)
    expect(sent).toHaveLength(2)
    expect(sent[0]).toBe(HELD_QUESTION)
    expect(sent[1]).toBe(HELD_QUESTION.replace('Q  TQQQ', 'R  SOXL'))
    expect(f.vr.cycles).toEqual([])
    expect(f.notifications.map((n) => n.chatId)).toEqual(['c1', 'c1'])
  })

  test('waiting fills and an open question: the waiting-fills message', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(2, AT)
    await question(f)
    await runMorningPipeline(deps)
    expect(sent).toEqual([HELD(2) + DUE_LINE])
    expect(f.vr.cycles).toHaveLength(1)
  })

  test('mid-cycle with shares and an open question: nothing is sent or changed', async () => {
    const { f, deps, sent, vrId } = await setup({ ...AT, today: () => '2026-12-01' }, { close: { date: '2026-11-30', close: 520_000n } })
    await openCycle(f, cycle1(vrId))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    await question(f)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(sent).toEqual([])
    expect(f.notifications).toEqual([])
    expect(f.vr.cycles).toHaveLength(1)
  })

  test('shares and no cycle yet, an open question: cycle 1 is not opened', async () => {
    const { f, deps, sent, vrId } = await setup(AT)
    await buy(f, vrId, 100, 500_000n, '2026-12-04')
    await question(f)
    await runMorningPipeline(deps)
    expect(sent).toEqual([HELD_QUESTION])
    expect(f.vr.cycles).toEqual([])
  })

  test('the question held message in Korean', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(0, { ...AT, digestLang: 'ko' })
    await question(f)
    await runMorningPipeline(deps)
    expect(sent[0]).toBe(t('vr-cycle-held-question', 'ko', { name: 'Q', ticker: 'TQQQ' }) + dueLineKo())
    expect(sent[0]).toContain('TQQQ')
    expect(sent[0]).not.toContain('{')
  })
})

describe('VR morning job: waiting fills hold the cycle', () => {
  test('a due cycle with two waiting fills is held: no cycle, no deposit, one message', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(2)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(1)
    expect(f.vr.cash.map((m) => m.kind)).toEqual(['open'])
    expect(sent).toEqual([HELD(2) + DUE_LINE])
    expect(f.notifications).toEqual([expect.objectContaining({ runId: vrId, chatId: 'c1', text: HELD(2) + DUE_LINE })])
  })

  test('cleared the next day, the cycle opens on the original anchor', async () => {
    const { f, deps, sent, vrId, ids } = await dueWithWaiting(2)
    await runMorningPipeline(deps)
    for (const id of ids) await f.repos.vrPendingRepo.reject(vrId, id, NO_RECORD)
    sent.length = 0
    const next = { ...deps, today: () => '2026-12-08', fetchLastClose: async () => ({ date: '2026-12-07', close: 520_000n }) }
    expect(await runMorningPipeline(next)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(2)
    expect(f.vr.cycles[1]).toMatchObject({ seq: 2, scheduledStart: '2026-12-07', startDate: '2026-12-08' })
    expect(f.vr.cash.filter((m) => m.kind === 'deposit')).toEqual([expect.objectContaining({ amountCents: 25_000, movedOn: '2026-12-08' })])
    expect(sent.at(-1)).toContain('VR cycle 2: 2026-12-08 to 2026-12-20')
  })

  test('a second morning run the same day sends the hold message once', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(2)
    await runMorningPipeline(deps)
    await runMorningPipeline(deps)
    expect(sent).toEqual([HELD(2) + DUE_LINE])
    expect(f.notifications).toHaveLength(1)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-held')).toBe(true)
    expect(f.vr.cycles).toHaveLength(1)
  })

  test('the hold message is sent again the next day, and a message that could not be recorded is sent again the same day', async () => {
    const { f, deps, sent } = await dueWithWaiting(2)
    await runMorningPipeline(deps)
    await runMorningPipeline({ ...deps, today: () => '2026-12-08', fetchLastClose: async () => ({ date: '2026-12-07', close: 520_000n }) })
    expect(sent).toHaveLength(2)
    expect(sent[1]).toStartWith(HELD(2).slice(0, 80))
    const insert = f.repos.notificationRepo.insert
    f.repos.notificationRepo.insert = async () => { throw new Error('db down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    const next = { ...deps, today: () => '2026-12-09', fetchLastClose: async () => ({ date: '2026-12-08', close: 520_000n }) }
    try {
      await runMorningPipeline(next)
    } finally {
      errors.mockRestore()
      f.repos.notificationRepo.insert = insert
    }
    await runMorningPipeline(next)
    await runMorningPipeline(next)
    expect(sent.filter((x) => x.startsWith('Q  TQQQ — VR: screenshot fills waiting'))).toHaveLength(4)
  })

  test('a hold past the due day names the due day and the re-anchor day', async () => {
    const { f, deps, sent, vrId } = await setup({ today: () => '2026-12-22', fetchLastClose: async () => ({ date: '2026-12-21', close: 520_000n }) })
    await openCycle(f, cycle1(vrId, { scheduledStart: '2026-12-07', startDate: '2026-12-07' }))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    await waitingFill(f, vrId, 2)
    await runMorningPipeline(deps)
    expect(sent).toEqual([
      HELD(2) + '\nThe cycle step has been due since 2026-12-21. If it is still held on 2027-01-04, the schedule restarts from the day it clears, and the deposits of the skipped cycles are not booked.',
    ])
  })

  test('the question hold past the due day carries the same schedule line, in Korean too', async () => {
    const { f, deps, sent, vrId } = await setup({ ...AT, digestLang: 'ko', today: () => '2026-12-22', fetchLastClose: async () => ({ date: '2026-12-21', close: 520_000n }) })
    await openCycle(f, cycle1(vrId, { scheduledStart: '2026-12-07', startDate: '2026-12-07' }))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    await question(f)
    await runMorningPipeline(deps)
    const overdue = t('vr-cycle-held-overdue', 'ko', { due: '2026-12-21', reanchor: '2027-01-04' })
    expect(sent).toEqual([t('vr-cycle-held-question', 'ko', { name: 'Q', ticker: 'TQQQ' }) + '\n' + overdue])
    expect(overdue).toContain('2027-01-04')
    expect(overdue).not.toContain('{')
  })

  test('shares and no cycle, one waiting fill: cycle 1 is not opened until the list is clear', async () => {
    const { f, deps, sent, vrId } = await setup()
    await buy(f, vrId, 100, 500_000n, '2026-12-04')
    const [id] = await waitingFill(f, vrId, 1)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(sent).toEqual([HELD(1)])
    expect(f.vr.cycles).toEqual([])
    await f.repos.vrPendingRepo.reject(vrId, id!, NO_RECORD)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(1)
    expect(f.vr.cycles[0]).toMatchObject({ seq: 1, scheduledStart: '2026-12-07', startDate: '2026-12-07', openShares: 100 })
  })

  test('no shares and no cycle, the opening buy awaits confirmation: held, not the buy instruction', async () => {
    const { f, deps, sent, vrId } = await setup({ fetchLastClose: async () => ({ date: '2026-12-04', close: 500_000n }) })
    const [id] = await waitingFill(f, vrId, 1)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(sent).toEqual([HELD(1)])
    expect(sent[0]).not.toContain(BUY_HEAD)
    expect(f.vr.cycles).toEqual([])
    const fill = { runId: vrId, side: 'buy' as const, shares: 1, price: 500_000n, fee: 0, filledOn: '2026-12-04', source: 'capture' as const }
    await f.repos.vrPendingRepo.writeDay({ runId: vrId, confirm: [{ rowId: id!, fill, record: NO_RECORD }], deleteFillIds: [], clear: [], stamp: [] })
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles[0]).toMatchObject({ seq: 1, openShares: 1 })
  })

  test('mid-cycle with shares and waiting fills: nothing is sent or changed', async () => {
    const { f, deps, sent, vrId } = await setup({ today: () => '2026-12-01' }, { close: { date: '2026-11-30', close: 520_000n } })
    await openCycle(f, cycle1(vrId))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    await waitingFill(f, vrId, 2)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(sent).toEqual([])
    expect(f.notifications).toEqual([])
    expect(f.vr.cycles).toHaveLength(1)
  })

  test('mid-cycle with no shares and waiting fills: the buy instruction is held', async () => {
    const { f, deps, sent, vrId } = await setup()
    await openCycle(f, cycle1(vrId))
    await buy(f, vrId, 100, 500_000n, '2026-11-20')
    await sell(f, vrId, 100, 500_000n, '2026-11-25')
    await waitingFill(f, vrId, 1)
    await runMorningPipeline({ ...deps, today: () => '2026-12-01', fetchLastClose: async () => ({ date: '2026-11-30', close: 520_000n }) })
    expect(sent).toEqual([HELD(1)])
    expect(sent[0]).not.toContain(BUY_HEAD)
    expect(f.vr.cycles).toHaveLength(1)
  })

  test('a due cycle, waiting fills and a stale close: the held message only, the run completes', async () => {
    const { f, deps, sent } = await dueWithWaiting(2, { fetchLastClose: async () => ({ date: '2026-12-03', close: 520_000n }) })
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(sent).toEqual([HELD(2) + DUE_LINE])
    expect(sent.join('\n')).not.toContain(WARN_EN(100001, 'TQQQ'))
    expect(f.vr.cycles).toHaveLength(1)
  })

  test('a failed close fetch with waiting fills on a due cycle is not reported as a data error either', async () => {
    const { deps, sent } = await dueWithWaiting(1, { fetchLastClose: async () => { throw new Error('yahoo down') } })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await runMorningPipeline(deps)).toBe('sent')
    } finally {
      errors.mockRestore()
    }
    expect(sent).toEqual([HELD(1) + DUE_LINE])
  })

  test('the hold is per run: a second run without waiting fills still gets its buy instruction', async () => {
    const { f, deps, sent, vrId } = await setup()
    await f.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'SOXL', name: 'R', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-20' })
    await waitingFill(f, vrId, 1)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(sent).toHaveLength(2)
    expect(sent[0]).toBe(HELD(1))
    expect(sent[1]).toStartWith('R  SOXL — VR buy instruction')
  })

  test('the held message in Korean', async () => {
    const { deps, sent } = await dueWithWaiting(2, { digestLang: 'ko' })
    await runMorningPipeline(deps)
    expect(sent[0]).toBe(t('vr-cycle-held', 'ko', { name: 'Q', ticker: 'TQQQ', n: 2 }) + dueLineKo())
    expect(sent[0]).toContain('TQQQ')
    expect(sent[0]).toContain('2')
    expect(sent[0]).not.toContain('{')
  })

  test('the notice is logged under the vr-held kind when sending fails, and the run still completes', async () => {
    const { f, deps, vrId } = await dueWithWaiting(1, { send: async () => { throw new Error('telegram down') } })
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await runMorningPipeline(deps)).toBe('sent')
      expect(errors).toHaveBeenCalledWith('notice failed:', 'vr-held', expect.objectContaining({ runId: vrId, chatId: 'c1' }), 'Error: telegram down')
    } finally {
      errors.mockRestore()
    }
    expect(f.vr.cycles).toHaveLength(1)
  })
})

const HELD_QUEUED =
  'Q  TQQQ — VR: a screenshot for this run is queued and being read, so this morning\'s cycle step is held; orders already placed still stand. '
  + 'A later morning run continues once it is in. Once nothing waits, \'Run morning pipeline\' in the web app continues today.'

describe('VR morning job: what holds a run, and the reminder about a parked question', () => {
  test('a photo pinned to another run does not hold', async () => {
    const { f, deps, vrId } = await dueWithWaiting(0, AT)
    await question(f, 10, vrId + 1)
    await runMorningPipeline(deps)
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('a photo pinned to this run gets the queued wording', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(0, AT)
    await question(f, 10, vrId)
    await runMorningPipeline(deps)
    expect(sent).toEqual([HELD_QUEUED + DUE_LINE])
    expect(f.vr.cycles).toHaveLength(1)
    expect(await f.repos.vrDayNoticeRepo.has(vrId, '2026-12-07', 'vr-held')).toBe(true)
  })

  test('the queued wording is said once a day, and in Korean', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(0, { ...AT, digestLang: 'ko' })
    await question(f, 10, vrId)
    await runMorningPipeline(deps)
    await runMorningPipeline(deps)
    const text = t('vr-cycle-held-queued', 'ko', { name: 'Q', ticker: 'TQQQ' })
    expect(sent).toHaveLength(1)
    expect(sent[0]).toBe(text + dueLineKo())
    expect(text).toContain('TQQQ')
    expect(text).not.toContain('{')
    expect(text).toContain('아침 파이프라인 실행')
  })

  test('waiting fills win over a queued photo: the waiting-fills wording', async () => {
    const { f, deps, sent, vrId } = await dueWithWaiting(2, AT)
    await question(f, 10, vrId)
    await runMorningPipeline(deps)
    expect(sent[0]).toBe(HELD(2) + DUE_LINE)
  })

  test('a claimed photo pinned to this run still holds, until it is finished', async () => {
    const { f, deps, vrId } = await dueWithWaiting(0, AT)
    const id = await question(f, 10, vrId)
    await f.repos.captureChoiceRepo.answer(id, 'pinned', new Date('2000-01-01T00:00:00Z'))
    await runMorningPipeline(deps)
    expect(f.vr.cycles).toHaveLength(1)
    await f.repos.captureChoiceRepo.finish(id)
    await runMorningPipeline(deps)
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('a stranded claim in a quiet chat is opened again by the morning and asked about; it no longer holds as a queued read', async () => {
    const sentToChat: { chatId: string; text: string }[] = []
    const { f, deps, vrId, sent } = await dueWithWaiting(0, AT)
    const queue = makeQueueHandlers({
      repos: { captureChoiceRepo: f.repos.captureChoiceRepo }, lang: 'en', chatIds: ['c1'], today: () => '2026-12-07', now: () => NOW,
      send: async (chatId, text) => { sentToChat.push({ chatId, text }) }, route: async () => {}, reply: async () => {},
    })
    deps.requeueStranded = queue.requeueStranded
    deps.remindParked = queue.remindParked
    const id = await question(f)
    // claimed, then the take-in's last step threw: image kept, no read anywhere
    expect(await f.repos.captureChoiceRepo.answer(id, 'vr', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.choices.find((c) => c.id === id)).toMatchObject({ answer: null })
    expect(sent).toEqual([HELD_QUESTION + DUE_LINE])
    expect(sentToChat.map((m) => m.chatId)).toEqual(['c1'])
    expect(sentToChat[0]!.text).toBe('Which strategy is this screenshot for?')
    expect(f.vr.cycles).toHaveLength(1)
    await f.repos.captureChoiceRepo.answer(id, 'cancel', new Date('2000-01-01T00:00:00Z'))
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(f.vr.cycles).toHaveLength(2)
    void vrId
  })

  function pinnedQueue(f: Awaited<ReturnType<typeof setup>>['f'], deps: Awaited<ReturnType<typeof setup>>['deps'], over: { fail?: boolean } = {}) {
    const routed: unknown[] = []
    const asked: string[] = []
    const queue = makeQueueHandlers({
      repos: { captureChoiceRepo: over.fail ? { ...f.repos.captureChoiceRepo, front: async () => { throw new Error('db down') } } as typeof f.repos.captureChoiceRepo : f.repos.captureChoiceRepo },
      lang: 'en', chatIds: ['c1'], today: () => '2026-12-07', now: () => NOW,
      send: async (_c, text) => { asked.push(text) }, route: async (req) => { routed.push(req) }, reply: async () => {},
      lane: makeInlineLane(),
    })
    deps.requeueStranded = queue.requeueStranded
    deps.takeInPinned = queue.takeInPinnedFronts
    return { routed, asked, queue }
  }

  test('a stranded pinned claim is read by the morning and the due run takes its step the same morning', async () => {
    const { f, deps, vrId } = await dueWithWaiting(0, AT)
    const { routed } = pinnedQueue(f, deps)
    const id = await question(f, 10, vrId)
    expect(await f.repos.captureChoiceRepo.answer(id, 'pinned', new Date('2000-01-01T00:00:00Z'))).toBe(true)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(routed).toHaveLength(1)
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('a pinned open row is claimed and read by the morning and the due run takes its step the same morning', async () => {
    const { f, deps, vrId } = await dueWithWaiting(0, AT)
    const { routed } = pinnedQueue(f, deps)
    await question(f, 10, vrId)
    expect(await runMorningPipeline(deps)).toBe('sent')
    expect(routed).toHaveLength(1)
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('an un-pinned open row is neither asked nor claimed by takeInPinned', async () => {
    const { f, deps } = await dueWithWaiting(0, AT)
    const { routed, asked, queue } = pinnedQueue(f, deps)
    const id = await question(f)
    await queue.takeInPinnedFronts()
    expect(routed).toEqual([])
    expect(asked).toEqual([])
    expect(f.choices.find((c) => c.id === id)).toMatchObject({ answer: null })
  })

  test('a failing takeInPinned does not stop the walk', async () => {
    const { f, deps } = await dueWithWaiting(0, { ...AT, takeInPinned: async () => { throw new Error('db down') } })
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await runMorningPipeline(deps)).toBe('sent')
    } finally {
      err.mockRestore()
    }
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('a failing queue read in takeInPinnedFronts is logged, never thrown', async () => {
    const { f, deps } = await dueWithWaiting(0, AT)
    const { queue } = pinnedQueue(f, deps, { fail: true })
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      await queue.takeInPinnedFronts()
    } finally {
      err.mockRestore()
    }
  })

  test('the order: requeueStranded, then takeInPinned, then the wait for reads', async () => {
    const calls: string[] = []
    const { deps } = await dueWithWaiting(0, {
      ...AT,
      requeueStranded: async () => { calls.push('requeue') },
      takeInPinned: async () => { calls.push('take') },
      captureInflight: { count: () => { calls.push('wait'); return 0 }, begin: () => () => {}, waitIdle: async () => true } as never,
    })
    await runMorningPipeline(deps)
    expect(calls.slice(0, 3)).toEqual(['requeue', 'take', 'wait'])
  })

  test('a failing re-queue does not fail the morning', async () => {
    const { f, deps } = await dueWithWaiting(0, { ...AT, requeueStranded: async () => { throw new Error('db down') } })
    const err = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await runMorningPipeline(deps)).toBe('sent')
    } finally {
      err.mockRestore()
    }
    expect(f.vr.cycles).toHaveLength(2)
  })

  test('a held morning calls remindParked once, however many runs the question holds', async () => {
    let calls = 0
    const { f, deps, vrId } = await dueWithWaiting(0, { ...AT, remindParked: async () => { calls++ } })
    await f.repos.vrRunRepo.create({ ...DEFAULT_VR_SETTINGS, ticker: 'SOXL', name: 'R', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-20' })
    await buy(f, vrId + 1, 100, 500_000n, '2026-12-04')
    await question(f)
    await runMorningPipeline(deps)
    expect(calls).toBe(1)
  })

  test('no reminder when no run is held by a question: waiting fills only, a queued photo, nothing held, or a question that holds nothing due', async () => {
    let calls = 0
    const remindParked = async () => { calls++ }
    const waiting = await dueWithWaiting(2, { ...AT, remindParked })
    await runMorningPipeline(waiting.deps)
    const queued = await dueWithWaiting(0, { ...AT, remindParked })
    await question(queued.f, 10, queued.vrId)
    await runMorningPipeline(queued.deps)
    const free = await dueWithWaiting(0, { ...AT, remindParked })
    await runMorningPipeline(free.deps)
    const mid = await setup({ ...AT, remindParked, today: () => '2026-12-01' }, { close: { date: '2026-11-30', close: 520_000n } })
    await openCycle(mid.f, cycle1(mid.vrId))
    await buy(mid.f, mid.vrId, 100, 500_000n, '2026-11-20')
    await question(mid.f)
    await runMorningPipeline(mid.deps)
    expect(calls).toBe(0)
  })

  test('a failing reminder does not fail the morning', async () => {
    const { f, deps, sent } = await dueWithWaiting(0, { ...AT, remindParked: async () => { throw new Error('telegram down') } })
    await question(f)
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await runMorningPipeline(deps)).toBe('sent')
    } finally {
      errors.mockRestore()
    }
    expect(sent).toHaveLength(1)
  })
})
