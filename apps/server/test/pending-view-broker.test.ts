import { expect, test } from 'bun:test'
import { linesOf, type ViewItem, type ViewSide } from '../src/domain/pending-view'

const side = (key: string, source: ViewSide['source'], price: bigint, shares = 10): ViewSide => ({
  key, side: 'sell', filledOn: '2026-12-18', orderPrice: null, orderType: null, shares, orderedShares: null, price, fee: null, shot: null, badge: null,
  source, bucket: null, captureId: null, hasImage: false, imageKept: false, edited: false, tags: [], handOnly: null, disabled: null, notAlone: null,
})
const item = (key: string, source: ViewSide['source'], price: bigint, shares?: number): ViewItem => ({ view: side(key, source, price, shares), orderKey: null, link: null })

test('a right side of source broker on a booked-only or differs line is hand only from-broker', () => {
  const only = linesOf('sell', [], [item('R1', 'broker', 1_500_000n)]).lines
  expect(only[0]!.kind).toBe('booked-only')
  expect(only[0]!.right!.handOnly).toBe('from-broker')
  const d = linesOf('sell', [item('L1', 'typed', 1_500_000n, 5)], [item('R1', 'broker', 1_500_000n, 10)]).lines
  expect(d[0]!.kind).toBe('differs')
  expect(d[0]!.right!.handOnly).toBe('from-broker')
})

test('a right side of source broker on a same or update line is not hand only', () => {
  const same = linesOf('sell', [item('L1', 'typed', 1_500_000n)], [item('R1', 'broker', 1_500_000n)]).lines
  expect(same[0]!.kind).toBe('same')
  expect(same[0]!.right!.handOnly).toBeNull()
  const rightFee = item('R1', 'broker', 1_500_000n)
  rightFee.view.fee = 25
  const leftFee = item('L1', 'typed', 1_500_000n)
  leftFee.view.fee = 10
  leftFee.link = 'R1'
  const upd = linesOf('sell', [leftFee], [rightFee]).lines
  expect(upd[0]!.kind).toBe('update')
  expect(upd[0]!.right!.handOnly).toBeNull()
})

test('a left side of source broker is never given from-screenshot or from-broker', () => {
  const l = linesOf('sell', [item('L1', 'broker', 1_500_000n)], []).lines
  expect(l[0]!.left!.handOnly).toBeNull()
})
