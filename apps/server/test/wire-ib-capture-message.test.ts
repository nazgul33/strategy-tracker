import { describe, expect, test } from 'bun:test'
import { t, type Lang } from '@st/telegram/i18n'
import type { IbCaptureOutcome } from '../src/domain/ib/capture'
import type { IbPendingLabel } from '../src/domain/ib/pending-labels'
import { ibCaptureMessage } from '../src/wire/ib-capture-message'

const labels = (l: Partial<Record<IbPendingLabel, number>> = {}): Record<IbPendingLabel, number> =>
  ({ 'as-expected': 0, differs: 0, 'already-booked': 0, 'not-expected': 0, 'no-orders': 0, 'not-checked': 0, ...l })

const waiting = (n: number, extra: { dropped?: number; possibleDuplicates?: number; labels?: Partial<Record<IbPendingLabel, number>> } = {}): IbCaptureOutcome =>
  ({ waiting: n, dropped: extra.dropped ?? 0, possibleDuplicates: extra.possibleDuplicates ?? 0, labels: labels(extra.labels) })

const msg = (outcome: IbCaptureOutcome, lang: Lang = 'en') => ibCaptureMessage({ runId: 100001, ticker: 'TQQQ', outcome }, lang)

const HEAD = "IB run #100001 TQQQ: fills waiting: 3. Confirm on the run's Pending tab in the web app."

describe('ibCaptureMessage in English', () => {
  test('three waiting, two as expected and one not expected, one dropped: three lines in order', () => {
    expect(msg(waiting(3, { dropped: 1, labels: { 'as-expected': 2, 'not-expected': 1 } }))).toBe(
      [HEAD, 'Of those: 2 as expected, 1 not expected.', 'Dropped as already booked, waiting or rejected: 1.'].join('\n'),
    )
  })

  test('each label has its own words, listed in the order of the table', () => {
    const all = { 'as-expected': 1, differs: 2, 'already-booked': 3, 'not-expected': 4, 'no-orders': 5, 'not-checked': 6 }
    expect(msg(waiting(21, { labels: all })).split('\n')[1]).toBe(
      'Of those: 1 as expected, 2 differing from the order, 3 for an order already booked, 4 not expected, 5 on a day with no orders, 6 not checked yet.',
    )
    expect(msg(waiting(4, { labels: { 'no-orders': 1, differs: 3 } })).split('\n')[1]).toBe('Of those: 3 differing from the order, 1 on a day with no orders.')
    expect(msg(waiting(1, { labels: { 'not-checked': 1 } })).split('\n')[1]).toBe('Of those: 1 not checked yet.')
  })

  test('already booked has its words, between differs and not expected', () => {
    expect(msg(waiting(5, { labels: { 'not-expected': 2, 'already-booked': 3 } })).split('\n')[1]).toBe('Of those: 3 for an order already booked, 2 not expected.')
    expect(msg(waiting(5, { labels: { 'not-expected': 2, 'already-booked': 3 } }), 'ko').split('\n')[1]).toBe('이 중 이미 기록된 주문의 것 3건, 주문에 없던 것 2건.')
  })

  test('labels with no count are left out of the list', () => {
    expect(msg(waiting(3, { labels: { differs: 3 } }))).toBe(`${HEAD}\nOf those: 3 differing from the order.`)
  })

  test('the labels line is left out when no label has a count', () => {
    expect(msg(waiting(3))).toBe(HEAD)
  })

  test('possible duplicates come last, after the dropped line', () => {
    expect(msg(waiting(3, { dropped: 2, possibleDuplicates: 1, labels: { 'as-expected': 3 } }))).toBe(
      [
        HEAD,
        'Of those: 3 as expected.',
        'Dropped as already booked, waiting or rejected: 2.',
        'Marked as possible duplicates: 1. Check them before confirming. On a day with no orders sent, every booked fill of the side counts.',
      ].join('\n'),
    )
    expect(msg(waiting(3, { possibleDuplicates: 1 }))).toBe(`${HEAD}\nMarked as possible duplicates: 1. Check them before confirming. On a day with no orders sent, every booked fill of the side counts.`)
  })

  test('nothing waiting: the none line, with the dropped count', () => {
    expect(msg(waiting(0, { dropped: 3 }))).toBe(
      'IB run #100001 TQQQ: nothing new to confirm. Fills in this screenshot already booked, waiting or rejected: 3.',
    )
  })

  test('duplicate: nothing was added and no fills are said to wait', () => {
    const text = msg('duplicate')
    expect(text).toBe('IB run #100001 TQQQ: this screenshot was already taken in for this run. Nothing was added.')
    expect(text).not.toContain('waiting')
  })

  test('an ib-outcome event can be passed in directly', () => {
    const event = { type: 'ib-outcome' as const, runId: 100001, ticker: 'TQQQ', outcome: waiting(3) }
    expect(ibCaptureMessage(event, 'en')).toBe(HEAD)
  })
})

describe('ibCaptureMessage in Korean', () => {
  const base = { id: 100001, ticker: 'TQQQ' }
  const outcome = waiting(21, { dropped: 2, possibleDuplicates: 1, labels: { 'as-expected': 1, differs: 2, 'already-booked': 3, 'not-expected': 4, 'no-orders': 5, 'not-checked': 6 } })

  test('every line is the Korean catalog text with its placeholders filled', () => {
    const list = ['as-expected', 'differs', 'already-booked', 'not-expected', 'no-orders', 'not-checked']
      .map((k, n) => t(`ib-capture-label-${k}`, 'ko', { n: n + 1 }))
      .join(', ')
    expect(msg(outcome, 'ko')).toBe([
      t('ib-capture-waiting', 'ko', { ...base, n: 21 }),
      t('ib-capture-labels', 'ko', { list }),
      t('ib-capture-dropped', 'ko', { n: 2 }),
      t('ib-capture-possible-dup', 'ko', { n: 1 }),
    ].join('\n'))
    expect(msg(outcome, 'ko')).not.toContain('{')
    expect(msg(outcome, 'ko')).not.toBe(msg(outcome, 'en'))
  })

  test('none and duplicate use the Korean catalog', () => {
    expect(msg(waiting(0, { dropped: 3 }), 'ko')).toBe(t('ib-capture-none', 'ko', { ...base, n: 3 }))
    expect(msg('duplicate', 'ko')).toBe(t('ib-capture-duplicate', 'ko', base))
    for (const text of [msg(waiting(0, { dropped: 3 }), 'ko'), msg('duplicate', 'ko')]) {
      expect(text).toContain('100001')
      expect(text).toContain('TQQQ')
      expect(text).not.toContain('{')
    }
  })

  test('the waiting message has the exact Korean text', () => {
    expect(msg(waiting(3), 'ko')).toBe("IB 런 #100001 TQQQ: 체결 3건이 확인을 기다립니다. 웹 앱의 런 페이지 '확인 대기' 탭에서 확정하세요.")
  })
})
