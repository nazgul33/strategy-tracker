import { describe, expect, test } from 'bun:test'
import { editIbPending } from '../src/domain/ib/pending'
import { ibViewGroups } from '../src/domain/ib/pending-view'
import type { ViewGroup, ViewSide } from '../src/domain/pending-view'
import { A_DAY, A_NEXT } from './ib-assumed-fixture'
import { threeDays, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'
import { viewRows } from './ib-view-rows'

const groups = async (t: ConfirmSetup): Promise<ViewGroup[]> => ibViewGroups(t.run, t.deps, await t.partsAt(WED))
const leftOf = (gs: ViewGroup[], id: number): { group: ViewGroup; side: ViewSide } => {
  for (const group of gs) for (const l of group.lines) if (l.left?.key === `L${id}`) return { group, side: l.left }
  throw new Error(`no left side L${id}`)
}
const names = (side: ViewSide) => side.tags.map((tag) => tag.t)
const MAIN = { side: 'buy', type: 'loc', kind: 'main', price: 314_000n, shares: 12, outcome: 'filled', fillPrice: 310_200n } as const

describe('the matched order and the saved kind of a waiting row are tags of its left side', () => {
  test('a row on an assumed day carries its matched order; a saved kind adds its own tag and the order stays the matched one', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const before = leftOf(await groups(t), id)
    expect(before.group.replaced.length).toBeGreaterThan(0)
    expect(before.side.tags).toContainEqual({ t: 'ib-order', ...MAIN })
    expect(names(before.side)).not.toContain('saved-kind')
    await editIbPending(t.run, id, { side: 'buy', shares: 12, price: '31.02', filledOn: A_DAY, orderKind: 'average' }, t.deps)
    const { side } = leftOf(await groups(t), id)
    expect(side.tags).toContainEqual({ t: 'saved-kind', kind: 'average' })
    expect(side.tags).toContainEqual({ t: 'books-as', kind: 'average' })
    expect(side.tags).toContainEqual({ t: 'ib-order', ...MAIN })
  })

  test('a row with no matched order has no ib-order tag, with or without a saved kind', async () => {
    const t = await threeDays()
    const id = await t.pending({ side: 'sell', shares: 2, price: 362_000n })
    const { side } = leftOf(await groups(t), id)
    expect(side.tags).toContainEqual({ t: 'ib-label', label: 'not-expected', planShares: null })
    expect(names(side)).not.toContain('ib-order')
    expect(names(side)).not.toContain('saved-kind')
    await editIbPending(t.run, id, { side: 'sell', shares: 2, price: '36.20', filledOn: A_DAY, orderKind: 'quarter' }, t.deps)
    const saved = leftOf(await groups(t), id).side
    expect(saved.tags).toContainEqual({ t: 'saved-kind', kind: 'quarter' })
    expect(names(saved)).not.toContain('ib-order')
  })

  test('a row shown under another day\'s group carries the order it matches on its stored day, and its saved kind', async () => {
    const t = await threeDays()
    await t.pending({ captureId: 7, filledOn: A_DAY })
    const id = await t.pending({ captureId: 7, filledOn: A_NEXT, dateRead: false, shares: 10, price: 300_000n, orderPrice: 305_500n })
    await editIbPending(t.run, id, { side: 'buy', shares: 10, price: '30.00', filledOn: A_NEXT, orderKind: 'ladder' }, t.deps)
    const { group, side } = leftOf(await groups(t), id)
    expect([group.day, side.filledOn]).toEqual([A_DAY, A_NEXT])
    expect(side.tags).toContainEqual({ t: 'undated', day: A_DAY, shot: 1, placed: true })
    expect(side.tags).toContainEqual({ t: 'saved-kind', kind: 'ladder' })
    expect(side.tags).toContainEqual({ t: 'ib-order', side: 'buy', type: 'loc', kind: 'average', price: 305_500n, shares: 12, outcome: 'not-filled', fillPrice: null })
  })

  test('viewRows reads a row back from the view: its figures, its tags and its greying', async () => {
    const t = await threeDays()
    const id = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    expect(await viewRows(t)).toEqual([{
      id, day: A_DAY, side: 'buy', shares: 12, price: 310_200n, fee: null, filledOn: A_DAY, orderPrice: 314_000n, captureId: 7, hasImage: true, imageKept: false,
      edited: false, dateRead: true, label: 'as-expected', planShares: null, bookKind: 'main', orderKind: null, order: MAIN, dupPrice: null, grownFrom: null,
      disabled: null, handOnly: null,
    }])
  })
})
