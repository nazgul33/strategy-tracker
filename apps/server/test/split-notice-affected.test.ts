import { describe, test, expect, spyOn } from 'bun:test'
import { t } from '@st/telegram/i18n'
import * as telegramSplits from '@st/telegram/splits'
import { HEAD, HINT, logged, NONE, RUNS_UNKNOWN, setup, SPLIT, type Run } from './split-notice-fixture'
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

  test('all runs left out reads split-recorded-none-affected', async () => {
    const s = setup({
      ib: [run(200001, 'Ib')], cycles: { 200001: '2026-12-09' },
      mr: [run(1, 'Mr', { createdAt: '2026-12-09 14:00:00' })],
    })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toEqual([['c1', [HEAD, t('split-recorded-none-affected', 'en')].join('\n')]])
  })

  test('no run on the ticker at all still reads split-recorded-none', async () => {
    const s = setup({ mr: [run(1, 'Mr', { ticker: 'SOXL' })] })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent).toEqual([['c1', `${HEAD}\n${NONE}`]])
  })

  test('the none-affected line in Korean', async () => {
    const s = setup({ lang: 'ko', ib: [run(200001, 'Ib')], cycles: { 200001: '2026-12-09' } })
    await s.notice(SPLIT, ctxOf(false))
    expect(s.sent[0]![1].split('\n')[1]).toBe('영향을 받는 활성 또는 일시정지 런이 없습니다. 이 종목의 런(IB는 현재 사이클)은 분할 이후에 시작했습니다.')
  })
})

describe('makeSplitNotice: the head and the summary', () => {
  test('refreshed false with replacedOwner uses the plain head', async () => {
    const s = setup({ vr: [run(100001, 'Vr')] })
    await s.notice(SPLIT, ctxOf(true, { refreshed: false }))
    expect(s.sent[0]![1].split('\n')[0]).toBe(t('split-recorded-head-replaced-plain', 'en', { ticker: 'TQQQ', num: 2, den: 1, date: '2026-12-08' }))
  })

  test('refreshed true with replacedOwner keeps the head that says the prices were refreshed', async () => {
    const s = setup()
    await s.notice(SPLIT, ctxOf(true))
    expect(s.sent[0]![1].split('\n')[0]).toBe(t('split-recorded-head-replaced', 'en', { ticker: 'TQQQ', num: 2, den: 1, date: '2026-12-08' }))
  })

  test('announce false sends and records nothing', async () => {
    const s = setup({ ib: [run(200001, 'Ib')] })
    await s.notice(SPLIT, ctxOf(false, { announce: false, older: [{ effectiveOn: '2026-11-02', numerator: 2, denominator: 1 }] }))
    expect(s.rows).toEqual([])
    expect(s.sent).toEqual([])
  })

  test('the older line closes the notice, oldest first', async () => {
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
    const ko = setup({ lang: 'ko' })
    await ko.notice(SPLIT, ctxOf(false, { older }))
    expect(ko.sent[0]![1].split('\n').at(-1)).toBe('알림 없이 기록한 이전 분할 2건: 2026-10-05 3대 2, 2026-11-02 1대 4.')
  })

  test('a notice whose runs cannot be listed keeps the refreshed head and the amendment head', async () => {
    const plain = setup({ failList: 'ib' })
    await logged(() => plain.notice(SPLIT, ctxOf(true, { refreshed: false })))
    expect(plain.sent[0]![1]).toBe(`${t('split-recorded-head-replaced-plain', 'en', { ticker: 'TQQQ', num: 2, den: 1, date: '2026-12-08' })}\n${RUNS_UNKNOWN}`)
    const amended = setup({ failList: 'mr' })
    await logged(() => amended.notice(SPLIT, ctxOf(false, { amendedFrom: { numerator: 3, denominator: 2 } })))
    expect(amended.sent[0]![1]).toBe(`${t('split-amended-head', 'en', { ticker: 'TQQQ', num: 2, den: 1, date: '2026-12-08', oldNum: 3, oldDen: 2 })}\n${RUNS_UNKNOWN}`)
  })

  test('a notice whose runs cannot be listed still ends with the older line', async () => {
    const s = setup({ failList: 'ib' })
    await logged(() => s.notice(SPLIT, ctxOf(false, { older: [{ effectiveOn: '2026-10-05', numerator: 3, denominator: 2 }] })))
    expect(s.sent[0]![1].split('\n')).toEqual([HEAD, RUNS_UNKNOWN, 'Also recorded 1 older split(s) without a notice: 2026-10-05 3-for-2.'])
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
