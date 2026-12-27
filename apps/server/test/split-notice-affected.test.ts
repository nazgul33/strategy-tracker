import { describe, test, expect, spyOn } from 'bun:test'
import { t } from '@st/telegram/i18n'
import * as telegramSplits from '@st/telegram/splits'
import { HEAD, HINT, logged, setup, SPLIT, type Run } from './split-notice-fixture'
import { ctxOf } from './recorded-ctx'

// SPLIT is the provider's 2-for-1 of 2026-12-08.
const run = (id: number, name: string, extra: Partial<Run> = {}): Run => ({ id, name, ticker: 'TQQQ', status: 'active', ...extra })

describe('makeSplitNotice: the runs a split does not touch are left out', () => {
  test('an IB run whose latest cycle began after the split and an MR or VR run created on or after it are left out', async () => {
    const s = setup({
      hold: {},
      ib: [run(200001, 'Ib new cycle'), run(200002, 'Ib old cycle'), run(200003, 'Ib on the day'), run(200004, 'Ib no cycle')],
      cycles: { 200001: '2026-12-09', 200002: '2026-12-01', 200003: '2026-12-08' },
      mr: [run(1, 'Mr new', { createdAt: '2026-12-09 14:00:00' }), run(2, 'Mr same day', { createdAt: '2026-12-08 14:00:00' }), run(3, 'Mr unknown')],
      vr: [run(100001, 'Vr new', { createdAt: '2026-12-10 14:00:00' }), run(100002, 'Vr old', { createdAt: '2026-11-01 14:00:00' })],
    })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toEqual([['c1', [
      HEAD,
      `IB runs assume it until you answer: #200002 Ib old cycle, #200003 Ib on the day, #200004 Ib no cycle.${HINT}`,
      'MR and VR runs on it are held until you answer: #3 Mr unknown, #100002 Vr old. Answer on Telegram or on the run\'s page.',
    ].join('\n')]])
  })

  test('a cycle that cannot be read keeps the run, and the failure is logged', async () => {
    const s = setup({ ib: [run(200001, 'Unread')], cycles: { 200001: 'fail' } })
    const errors = await logged(() => s.notice(SPLIT, ctxOf(false)))
    expect(errors).toEqual([['[splits] split notice: the cycle of an IB run could not be read:', 200001, 'TQQQ', '2026-12-08', 'Error: db-down']])
    expect(s.sent).toEqual([['c1', `${HEAD}\nIB runs assume it until you answer: #200001 Unread.${HINT}`]])
  })

  test('a paused run is left out the same way, and a closed one is not counted', async () => {
    const s = setup({
      ib: [run(200001, 'Paused new', { status: 'paused' }), run(200002, 'Closed old', { status: 'closed' })],
      cycles: { 200001: '2026-12-09', 200002: '2026-12-01' },
    })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toEqual([['c1', [HEAD, t('split-recorded-none-affected', 'en')].join('\n')]])
  })

})

describe('makeSplitNotice: the head and the summary', () => {
  test('announce false sends and records nothing', async () => {
    const s = setup({ ib: [run(200001, 'Ib')] })
    await s.notice(SPLIT, ctxOf(false, { announce: false, older: [{ effectiveOn: '2026-11-02', numerator: 2, denominator: 1 }] }))
    expect(s.rows).toEqual([])
    expect(s.sent).toEqual([])
  })

  test('the older splits of the context close the notice, after the near owner split, oldest first', async () => {
    const older = [
      { effectiveOn: '2026-10-05', numerator: 3, denominator: 2 },
      { effectiveOn: '2026-11-02', numerator: 1, denominator: 4 },
    ]
    const s = setup({ ib: [run(200001, 'Ib')], recorded: [{ effectiveOn: '2026-12-07', source: 'owner' }] })
    await s.notice(SPLIT, ctxOf(false, { older }))
    expect(s.sent[0]![1].split('\n')).toEqual([
      HEAD,
      `IB runs assume it until you answer: #200001 Ib.${HINT}`,
      'A split entered by hand is recorded for 2026-12-07. If it is the same split, take its answers back and remove it, or it counts twice.',
      'Also recorded 2 older split(s) without a notice: 2026-10-05 3-for-2, 2026-11-02 1-for-4.',
    ])
  })

  test('a renderer that throws is logged as such, not as could not be listed', async () => {
    const spy = spyOn(telegramSplits, 'renderSplitRecorded').mockImplementation(() => { throw new Error('render-broke') })
    try {
      const s = setup({ ib: [run(200001, 'Ib')] })
      const errors = await logged(async () => { await expect(s.notice(SPLIT, ctxOf(false))).rejects.toThrow('render-broke') })
      expect(spy).toHaveBeenCalledTimes(1)
      expect(errors.some((line) => line.some((part) => String(part).includes('could not be listed')))).toBe(false)
      expect(s.sent).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })
})
