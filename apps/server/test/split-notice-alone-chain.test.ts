import { afterEach, beforeEach, describe, expect, it, spyOn, type Mock } from 'bun:test'
import { makeSplitRecorder } from '../src/market/splits'
import { cycleStartsOf } from '../src/wire/split-cycles'
import { makeSplitNotice } from '../src/wire/split-notice'
import { ibRunInput } from './ib-day-fixture'
import { setup, SPLIT } from './split-recorder-fixture'

describe('the recorder and the split notice together: a split recorded alone', () => {
  let log: Mock<typeof console.log>
  beforeEach(() => { log = spyOn(console, 'log').mockImplementation(() => {}) })
  afterEach(() => { log.mockRestore() })

  it('an alone split an IB run assumes is told with the plain head, not "The stored prices were refreshed."', async () => {
    const s = await setup({ from: '2026-12-15', to: '2026-12-16', today: '2026-12-17' }) // no stored price before the split day
    await s.f.repos.ibRunRepo.create(ibRunInput('AAA', 'Aa', '2026-12-10'))
    s.f.ib.cycles[0]!.startDate = '2026-12-10'
    const sent: [string, string][] = []
    const notice = makeSplitNotice({
      repos: s.f.repos, allowedChatIds: ['c1'], lang: 'en', send: async (chatId, text) => { sent.push([chatId, text]) },
    })
    const record = makeSplitRecorder({
      fetchBars: s.fetchBars, repos: s.f.repos, today: () => s.today, cycleStarts: cycleStartsOf(s.f.repos), onRecorded: notice,
    })

    expect(await record('AAA', [SPLIT])).toEqual({ recorded: 1, pending: 0 })

    expect(s.calls).toEqual([])
    expect(sent).toHaveLength(1)
    const [head, ib] = sent[0]![1].split('\n')
    expect(head).toBe('AAA: the provider reports a 2-for-1 split on 2026-12-15. No stored price is dated before it, so none changed.')
    expect(sent[0]![1]).not.toContain('The stored prices were refreshed.')
    expect(ib).toStartWith('IB runs assume it until you answer: #')
  })
})
