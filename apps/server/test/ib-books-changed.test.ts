import { describe, expect, spyOn, test } from 'bun:test'
import { loggedSeq } from '../src/domain/ib/log-light'
import { takeSendTurn } from '../src/domain/send-turns'
import { noticeBooksChanged, type IbAfterWriteDeps } from '../src/wire/ib-after-write'
import { order } from './ib-assumed-fixture'
import { REACHED, TP_PRICE, TUE, WED, setup } from './ib-after-candles-fixture'
import { IB_PREV, IB_TODAY, ibFill, silence } from './ib-day-fixture'
import { fixedDay } from './ib-plan-fixture'

const CHANGED = 'no longer match the books'

const lateFill = async (o?: Parameters<typeof fixedDay>[0]) => {
  const day = await fixedDay(o)
  await ibFill(day.f, day.runId, 'buy', 5, 90_000n, IB_PREV)
  return day
}
const notices = (sent: readonly string[]) => sent.filter((s) => s.includes(CHANGED))
const settled = <T>(p: Promise<T>) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 30))])
/** Whether a message of the run taken now would go at once: no earlier turn of the run is held. */
const turnFree = async (repos: { ibDayLogRepo: object }, runId: number) => {
  const turn = takeSendTurn(repos.ibDayLogRepo, runId)
  const free = await settled(turn.wait())
  turn.done()
  return free
}

describe('noticeBooksChanged', () => {
  test('the notice goes out once per run and day', async () => {
    const { f, run, after, sent } = await lateFill()
    expect([await noticeBooksChanged(run, after), await noticeBooksChanged(run, after)]).toEqual([true, false])
    expect(notices(sent)).toEqual([
      'Tq  TQQQ — The orders sent today (2026-12-08) no longer match the books. They stay as sent, nothing is sent again; changes apply from the next trading morning. Check them at your broker.',
    ])
    expect(f.ib.logs.filter((l) => l.kind === 'changed')).toHaveLength(1)
    expect(f.ib.logs.at(-1)).toMatchObject({ kind: 'changed', tradeDate: IB_TODAY, ordersJson: '[]', delivery: null, parts: null })
    expect(f.ib.plans).toHaveLength(2)
  })

  test('nothing differs: nothing is sent or marked', async () => {
    const { f, runId, run, after, sent } = await fixedDay()
    expect(await noticeBooksChanged(run, after)).toBe(false)
    expect(notices(sent)).toEqual([])
    expect(await f.repos.ibDayNoticeRepo.has(runId, IB_TODAY, 'books-changed')).toBe(false)
  })

  test('a notice that reached no chat is tried again, a told one is not', async () => {
    const { f, runId, run, after, chats, sent } = await lateFill()
    const off = silence()
    try {
      chats.down = true
      expect(await noticeBooksChanged(run, after)).toBe(false)
    } finally {
      off()
    }
    expect(await f.repos.ibDayNoticeRepo.has(runId, IB_TODAY, 'books-changed')).toBe(false)
    expect(f.ib.logs.filter((l) => l.kind === 'changed')).toEqual([])
    expect(notices(sent)).toEqual([])
    chats.down = false
    expect(await noticeBooksChanged(run, after)).toBe(true)
    expect(await noticeBooksChanged(run, after)).toBe(false)
    await ibFill(f, runId, 'buy', 1, 80_000n, IB_PREV) // the books move again the same day
    expect(await noticeBooksChanged(run, after)).toBe(false)
    expect(notices(sent)).toHaveLength(1)
  })

  test('a stored day with no cycle number and the same orders is told nothing', async () => {
    const { f, run, after, sent } = await fixedDay()
    for (const p of f.ib.plans) p.cycleSeq = null
    expect(await noticeBooksChanged(run, after)).toBe(false)
    expect(notices(sent)).toEqual([])
  })

  test('a stored day with no cycle number whose orders differ is not called finished', async () => {
    const { f, run, after, sent } = await lateFill()
    for (const p of f.ib.plans) p.cycleSeq = null
    expect(await noticeBooksChanged(run, after)).toBe(true)
    expect(sent.at(-1)).toContain(CHANGED)
    expect(sent.at(-1)).not.toContain('finished cycle')
  })

  test('a mark that cannot be removed is logged with its run and day', async () => {
    const { f, runId, run, after, chats } = await lateFill()
    f.repos.ibDayNoticeRepo.remove = async () => { throw new Error('database down') }
    chats.down = true
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await noticeBooksChanged(run, after)).toBe(false)
      expect(errors.mock.calls).toContainEqual([
        '[ib-orders-changed] mark not removed, the notice is not tried again for the day:', { runId, tradeDate: IB_TODAY }, 'Error: database down',
      ])
    } finally {
      errors.mockRestore()
    }
  })

  test('with no Telegram chat the recorded web copy counts as told', async () => {
    const { run, after } = await lateFill({ allowedChatIds: [] })
    expect([await noticeBooksChanged(run, after), await noticeBooksChanged(run, after)]).toEqual([true, false])
  })

  test('with no Telegram chat a copy that was not recorded is not told', async () => {
    const { f, runId, run, after } = await lateFill({ allowedChatIds: [] })
    f.repos.notificationRepo.insert = async () => { throw new Error('database down') }
    const off = silence()
    try {
      expect(await noticeBooksChanged(run, after)).toBe(false)
    } finally {
      off()
    }
    expect(await f.repos.ibDayNoticeRepo.has(runId, IB_TODAY, 'books-changed')).toBe(false)
  })

  test('two calls at once tell once', async () => {
    const { run, after, sent } = await lateFill()
    expect((await Promise.all([noticeBooksChanged(run, after), noticeBooksChanged(run, after)])).sort()).toEqual([false, true])
    expect(notices(sent)).toHaveLength(1)
  })

  test('the log row of the notice belongs to the cycle of the orders', async () => {
    const { f, runId, run, after, sent } = await fixedDay()
    await ibFill(f, runId, 'sell', 10, 115_000n, IB_PREV)
    expect(await noticeBooksChanged(run, after)).toBe(true)
    expect(sent.at(-1)).toContain('belong to a finished cycle')
    expect(loggedSeq(f.ib.logs.at(-1)!.stateJson)).toBe(1)
  })

  test('a job run that was taken over tells nothing and claims nothing', async () => {
    const { f, runId, run, after, sent } = await lateFill()
    expect(await noticeBooksChanged(run, after, { stillCurrent: () => false })).toBe(false)
    expect(notices(sent)).toEqual([])
    expect(await f.repos.ibDayNoticeRepo.has(runId, IB_TODAY, 'books-changed')).toBe(false)
  })

  test('a log row that cannot be written leaves the notice told', async () => {
    const { f, run, after, sent } = await lateFill()
    f.repos.ibDayLogRepo.insert = async () => { throw new Error('database down') }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect([await noticeBooksChanged(run, after), await noticeBooksChanged(run, after)]).toEqual([true, false])
      expect(errors.mock.calls).toHaveLength(1)
    } finally {
      errors.mockRestore()
    }
    expect(notices(sent)).toHaveLength(1)
  })

  test('a run that waits to be settled is told of the finished cycle, with the assumed days and their button', async () => {
    const t = await setup({ tuesday: [order('sell', 'limit', 'take-profit', TP_PRICE, 100)] })
    await t.sentAt(WED, '04:30', [order('buy', 'loc', 'main', 310_000n, 12)])
    t.candle(TUE, '17:30', 'post', REACHED)
    const after: IbAfterWriteDeps = {
      repos: t.f.repos, allowedChatIds: t.deps.allowedChatIds, send: t.deps.send, lang: 'en', today: t.deps.today, now: t.deps.now,
    }
    expect(await noticeBooksChanged((await t.f.repos.ibRunRepo.get(t.runId))!, after)).toBe(true)
    expect(t.messages).toHaveLength(1)
    const lines = t.messages[0]!.text.split('\n')
    expect(lines[0]).toContain(`The orders sent today (${WED}) no longer match the books.`)
    expect(lines[1]).toBe('The cycle now looks finished: the orders sent today belong to a finished cycle.')
    expect(lines.some((l) => l.startsWith(TUE))).toBe(true)
    expect(t.messages[0]!.extra).toEqual({ reply_markup: { inline_keyboard: [[{ text: 'Filled as assumed', callback_data: `ib:f:${t.runId}:${TUE}` }]] } })
  })

  test('with an orders message of the run still in flight the notice goes out after it', async () => {
    const { f, runId, run, after, sent } = await lateFill()
    const before = sent.length
    const orders = takeSendTurn(f.repos.ibDayLogRepo, runId) // taken by the orders message whose send has not ended
    const told = noticeBooksChanged(run, after)
    expect(await settled(told)).toBe(false)
    expect(sent).toHaveLength(before)
    sent.push('the orders')
    orders.done()
    expect(await told).toBe(true)
    expect(sent.slice(before)).toEqual(['the orders', expect.stringContaining(CHANGED)])
  })

  test('no turn is left held: told, not told, a throwing send and no claim all leave the next message free', async () => {
    const { f, runId, run, after, chats } = await lateFill()
    const off = silence()
    try {
      chats.down = true
      expect(await noticeBooksChanged(run, after)).toBe(false) // reached nobody
      expect(await turnFree(f.repos, runId)).toBe(true)
      chats.down = false
      expect(await noticeBooksChanged(run, { ...after, lang: () => { throw new Error('the send broke') } })).toBe(false)
      expect(await turnFree(f.repos, runId)).toBe(true)
      expect(await noticeBooksChanged(run, after, { stillCurrent: () => false })).toBe(false) // no claim
      expect(await turnFree(f.repos, runId)).toBe(true)
      expect(await noticeBooksChanged(run, after)).toBe(true)
      expect(await turnFree(f.repos, runId)).toBe(true)
      expect(await noticeBooksChanged(run, after)).toBe(false) // told already
      expect(await turnFree(f.repos, runId)).toBe(true)
    } finally {
      off()
    }
  })
})
