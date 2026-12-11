import { describe, expect, spyOn, test } from 'bun:test'
import type { OHLCBar, SplitEvent } from '@st/market-data'
import { buildIbOrdersKeyboard } from '@st/telegram'
import { makeSplitRecorder } from '../src/market/splits'
import { runIbMorning } from '../src/pipeline/ib-day'
import { cycleStartsOf } from '../src/wire/split-cycles'
import { makeSplitNotice } from '../src/wire/split-notice'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses } from './ib-day-fixture'

const FRI = '2026-12-04'
const SPLIT: SplitEvent = { date: IB_TODAY, numerator: 2, denominator: 1 }
const bar = (date: string, close: bigint): OHLCBar => ({ date, open: close, high: close, low: close, close })

describe('a split notice that never reaches Telegram', () => {
  test('after a split notice whose sends all fail, the run\'s next orders message explains the assumed split and carries its button', async () => {
    const s = await ibDaySetup({}, { premarket: 505_000n })
    s.f.ib.cycles[0]!.startDate = FRI
    await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, FRI)
    await seedCloses(s.f, 'TQQQ', [[FRI, 1_000_000n], [IB_PREV, 1_000_000n]])
    const noticeSends: string[] = []
    const notice = makeSplitNotice({
      repos: s.f.repos, allowedChatIds: ['c1', 'c2'], lang: 'en',
      send: async (chatId) => { noticeSends.push(chatId); throw new Error('telegram down') },
    })
    s.deps.recordSplits = makeSplitRecorder({
      cycleStarts: cycleStartsOf(s.f.repos), fetchBars: async () => ({ bars: [bar(FRI, 500_000n), bar(IB_PREV, 500_000n)], splits: [] }),
      repos: s.f.repos, today: s.deps.today, onRecorded: notice,
    })
    const error = spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(await s.deps.recordSplits('TQQQ', [SPLIT])).toEqual({ recorded: 1, pending: 0 })
    } finally { error.mockRestore() }

    expect(noticeSends).toEqual(['c1', 'c2'])
    expect(s.f.notifications.map((n) => n.chatId)).toEqual(['c1', 'c2'])
    expect(s.sent).toEqual([])

    expect(await runIbMorning(s.deps, { kind: 'early' })).toEqual({ sent: 1, paused: 0, skipped: 0, waiting: 0, failed: 0 })
    expect(s.sent).toHaveLength(1)
    const lines = s.sent[0]!.split('\n')
    expect(lines[1]).toBe('The provider reports a 2-for-1 split on 2026-12-08. Assumed until you answer: 20 shares at $50.00, was 10 at $100.00.')
    expect(lines[2]).toBe('Answer with the button, or on the run page: split as assumed, fix shares and price, or no split.')
    expect(s.sentExtras).toEqual([{ reply_markup: buildIbOrdersKeyboard(s.runId, [{ effectiveOn: IB_TODAY, label: 'Split as assumed' }], null) }])
    expect(JSON.stringify(s.sentExtras[0])).toContain(`ib:s:${s.runId}:${IB_TODAY}`)
  })
})
