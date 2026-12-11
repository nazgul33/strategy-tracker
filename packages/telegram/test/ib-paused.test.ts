import { describe, expect, test } from 'bun:test'
import { renderIbPausedDay, renderIbStatus, type IbStatusView } from '../src/ib'

const v: IbStatusView = { runId: 7, ticker: 'TQQQ', shares: 10, cashCents: 190_000, kind: null, reverseDay: 0, t: null, assumedDays: 0, waitingCount: 0, paused: null }

describe('renderIbPausedDay', () => {
  test('renderIbPausedDay: one day and many, en and ko, whole', () => {
    const run = { name: 'Tq', ticker: 'TQQQ' }
    expect(renderIbPausedDay({ ...run, days: 2 }, 'en')).toBe('⏸ Tq  TQQQ — paused, so no orders go out today. 2 days wait to be settled on the run page.')
    expect(renderIbPausedDay({ ...run, days: 1 }, 'en')).toBe('⏸ Tq  TQQQ — paused, so no orders go out today. 1 day waits to be settled on the run page.')
    expect(renderIbPausedDay({ ...run, days: 2 }, 'ko')).toBe('⏸ Tq  TQQQ — 일시정지 중이라 오늘은 주문을 보내지 않습니다. 런 페이지에서 확정을 기다리는 날이 2일 있습니다.')
    expect(renderIbPausedDay({ ...run, days: 1 }, 'ko')).toBe('⏸ Tq  TQQQ — 일시정지 중이라 오늘은 주문을 보내지 않습니다. 런 페이지에서 확정을 기다리는 날이 1일 있습니다.')
  })
})

describe('renderIbStatus: the paused lines', () => {
  test('renderIbStatus: ib-status-paused and ib-status-held follow the run line; an active run has neither', () => {
    const lines = (over: Partial<IbStatusView>, lang: 'en' | 'ko' = 'en') => renderIbStatus({ ...v, ...over }, lang).split('\n')
    expect(lines({}).join('\n')).not.toContain('Paused')
    expect(lines({ paused: 'owner' })).toEqual(['IB run #7 TQQQ', 'Paused: no orders go out.', 'Shares: 10  Cash: $1900.00', 'No orders were logged today.'])
    expect(lines({ paused: 'split' })[1]).toBe('Paused for a possible split: answer it on the run page.')
    expect(lines({ paused: 'owner' }, 'ko')[1]).toBe('일시정지: 주문을 보내지 않습니다.')
    expect(lines({ paused: 'split' }, 'ko')[1]).toBe('분할 가능성으로 일시정지: 런 페이지에서 답하세요.')
    const full = lines({ paused: 'owner', assumedDays: 2, waitingCount: 1 })
    expect(full.slice(0, 2)).toEqual(['IB run #7 TQQQ', 'Paused: no orders go out.'])
    expect(full).toContain('2 days wait to be settled on the run page.')
    expect(full).toHaveLength(6)
  })
})
