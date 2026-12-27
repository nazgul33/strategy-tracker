import { describe, expect, test } from 'bun:test'
import { type Lang } from '@st/telegram/i18n'
import type { IbCaptureOutcome } from '../src/domain/ib/capture'
import type { IbPendingLabel } from '../src/domain/ib/pending-labels'
import { ibCaptureMessage } from '../src/wire/ib-capture-message'
import { ZERO_LABELS } from './capture-route-ib-fixture'

const labels = (l: Partial<Record<IbPendingLabel, number>> = {}): Record<IbPendingLabel, number> =>
  ({ ...ZERO_LABELS, ...l })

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
})

describe('ibCaptureMessage in Korean', () => {

  test('the waiting message has the exact Korean text', () => {
    expect(msg(waiting(3), 'ko')).toBe("IB 런 #100001 TQQQ: 체결 3건이 확인을 기다립니다. 웹 앱의 런 페이지 '확인 대기' 탭에서 확인하세요.")
  })
})
