import { describe, expect, test } from 'bun:test'
import { parseUsd } from '@st/core'
import { pressSetup, D, type PressFixture } from './mr-confirm-checked-fixture'

const BUY = `${D}:buy`
const SELL = `${D}:sell`

/** Two fills' conflicting screenshots of the fill: `fills` read at another price, each its own screenshot, both citing the one correction. */
async function citedCorrection(t: PressFixture, fillShares = 44) {
  const fillId = await t.book('buy', fillShares, '60.00', { bucketIdx: 2 })
  const read = (price: string) => ({ side: 'buy' as const, ticker: 'AAPL', shares: fillShares, price, fee: '0.00', date: D })
  await t.shot([read('60.50')], 'A')
  await t.shot([read('60.50')], 'B')
  const [correction] = t.f._stores.corrections
  return { fillId, correctionId: correction!.id }
}

describe('confirmCheckedMr: the steps of a day', () => {
  test('the step order: deletes highest id first, in-place edits, bookings buys before sells, clears', async () => {
    const t = await pressSetup()
    const same = await t.row({ shares: 10, price: 1_000_000n })
    const e = await t.book('buy', 10, '100.00', { bucketIdx: 0 })
    const a = await t.book('buy', 10, '90.00', { bucketIdx: 1 })
    const b = await t.book('buy', 4, '81.00', { bucketIdx: 2 })
    const x = await t.book('buy', 10, '200.00', { bucketIdx: 3 })
    const y = await t.book('buy', 10, '190.00', { bucketIdx: 4 })
    const c = await t.correction(a, { proposedPrice: 910_000n })
    const replacing = await t.row({ shares: 4, price: 800_000n })
    const fresh = await t.row({ shares: 3, price: 500_000n })
    const sell = await t.row({ side: 'sell', shares: 3, price: 1_200_000n })
    const log: string[] = []
    const { fillRepo, pendingRepo } = t.f.repos
    const del = fillRepo.deleteById!, upd = fillRepo.update!, ins = fillRepo.insert, decide = pendingRepo.decide
    fillRepo.deleteById = async (r, id) => { log.push(`delete ${id}`); return del(r, id) }
    fillRepo.update = async (r, id, p) => { log.push(`update ${id}`); return upd(r, id, p) }
    fillRepo.insert = async (fill) => { log.push(`insert ${fill.side}`); return ins(fill) }
    pendingRepo.decide = async (id, status, edited, record) => { log.push(`decide ${id}`); return decide(id, status, edited, record) }

    const res = await t.press({
      [BUY]: { take: [`C${c}`, `L${replacing}`, `L${fresh}`], delete: [`R${a}`, `R${b}`, `R${x}`, `R${y}`] },
      [SELL]: { take: [{ key: `L${sell}`, bucketIdx: 0 }] },
    })

    expect(res.days).toEqual([{ day: D, groups: [BUY, SELL], status: 'done', booked: 2, deleted: 2, cleared: 1, applied: 2, settled: 0, refused: [] }])
    expect(log).toEqual([`delete ${y}`, `delete ${x}`, `update ${a}`, `update ${b}`, `decide ${replacing}`, `decide ${fresh}`, 'insert buy', `decide ${sell}`, 'insert sell', `decide ${same}`])
    expect(t.f._stores.fills.map((f) => f.id).slice(0, 3)).toEqual([e, a, b])
    expect(t.f._stores.fills.map((f) => f.side)).toEqual(['buy', 'buy', 'buy', 'buy', 'sell'])
    expect(t.f._stores.pending.map((p) => [p.id, p.status])).toEqual([[same, 'confirmed'], [replacing, 'confirmed'], [fresh, 'confirmed'], [sell, 'confirmed']])
    expect(t.f._stores.corrections[0]!.status).toBe('applied')
  })

  test('a correction applied rebooks the fill and writes confirmed for each citing read', async () => {
    const t = await pressSetup()
    const { fillId, correctionId } = await citedCorrection(t)
    expect(t.f._stores.records.reads.map((r) => [r.disposition, r.correctionId])).toEqual([['conflict', correctionId], ['conflict', correctionId]])
    const line = await t.keyOf(`C${correctionId}`)
    expect(line.kind).toBe('update')

    const res = await t.press({ [BUY]: { take: [`C${correctionId}`], delete: [`R${fillId}`] } })

    expect(res.days[0]).toMatchObject({ status: 'done', booked: 0, deleted: 0, applied: 1, cleared: 0 })
    expect((await t.fills()).map((f) => [f.id, f.price, f.bucketIdx])).toEqual([[fillId, parseUsd('60.50'), 2]])
    expect(t.f._stores.corrections[0]!.status).toBe('applied')
    expect(t.f._stores.records.decisions).toMatchObject([
      { outcome: 'confirmed', final: { side: 'buy', shares: 44, price: parseUsd('60.50'), filledOn: D } },
      { outcome: 'confirmed', final: { side: 'buy', shares: 44, price: parseUsd('60.50'), filledOn: D } },
    ])
    expect(t.f._stores.records.decisions.map((d) => d.readId).sort()).toEqual(t.f._stores.records.reads.map((r) => r.id).sort())
    expect(t.f._stores.ledger.filter((l) => l.kind === 'adjust')).toHaveLength(1)
  })

  test('a correction on a fill that is not the newest of its bucket is applied', async () => {
    const t = await pressSetup()
    const old = await t.book('buy', 5, '100.00', { bucketIdx: 0 })
    const newest = await t.book('buy', 5, '99.00', { bucketIdx: 0 })
    const c = await t.correction(old, { proposedPrice: 1_005_000n })
    const line = await t.keyOf(`C${c}`)
    expect(line.right).toMatchObject({ key: `R${old}`, notAlone: 'not-last', disabled: null })

    const res = await t.press({ [BUY]: { take: [`C${c}`], delete: [`R${old}`] } })

    expect(res.days[0]).toMatchObject({ status: 'done', applied: 1, deleted: 0 })
    expect((await t.fills()).map((f) => [f.id, f.price, f.bucketIdx])).toEqual([[old, parseUsd('100.50'), 0], [newest, parseUsd('99.00'), 0]])
  })

  test('a correction\'s right alone deletes the fill and dismisses the correction with rejected decisions in the same transaction', async () => {
    const t = await pressSetup()
    const { fillId, correctionId } = await citedCorrection(t)

    const res = await t.press({ [BUY]: { delete: [`R${fillId}`] } })

    expect(res.days[0]).toMatchObject({ status: 'done', deleted: 1, applied: 0, booked: 0 })
    expect(await t.fills()).toEqual([])
    expect(t.f._stores.corrections.find((c) => c.id === correctionId)!.status).toBe('dismissed')
    expect(t.f._stores.records.decisions).toMatchObject([{ outcome: 'rejected', final: null }, { outcome: 'rejected', final: null }])

    // a day refused after the delete and the dismiss leaves both undone
    const u = await pressSetup('undone')
    const cited = await citedCorrection(u)
    const sell = await u.row({ side: 'sell', shares: 5, price: 1_100_000n })
    await u.book('buy', 10, '100.00', { bucketIdx: 5, filledOn: '2026-11-02' })
    await u.book('buy', 10, '95.00', { bucketIdx: 6, filledOn: '2026-11-03' })
    const kept = await u.books()
    const refused = await u.press({ [BUY]: { delete: [`R${cited.fillId}`] }, [SELL]: { take: [`L${sell}`] } })
    expect(refused.days[0]).toMatchObject({ status: 'refused', error: 'choose-bucket' })
    expect(await u.books()).toEqual(kept)
  })

  test('a replace in place keeps the fill\'s id and bucket, with 12.3456 kept exact', async () => {
    const t = await pressSetup()
    const fillId = await t.book('buy', 10, '12.00', { bucketIdx: 3 })
    const row = await t.row({ shares: 8, price: 123_456n, fee: 7 })
    expect((await t.keyOf(`L${row}`)).kind).toBe('differs')

    const res = await t.press({ [BUY]: { take: [`L${row}`], delete: [`R${fillId}`] } })

    expect(res.days[0]).toMatchObject({ status: 'done', applied: 1, booked: 0, deleted: 0, cleared: 0 })
    expect(await t.fills()).toMatchObject([{ id: fillId, bucketIdx: 3, shares: 8, price: 123_456n, fee: 7, filledOn: D }])
    expect(t.f._stores.pending.find((p) => p.id === row)).toMatchObject({ status: 'confirmed', bucketIdx: 3, price: 123_456n })
    expect(t.f._stores.records.decisions).toMatchObject([{ outcome: 'confirmed', final: { shares: 8, price: 123_456n, fee: 7, filledOn: D } }])
    expect((await t.f.repos.bucketRepo.loadState(t.runId)).buckets[3]).toMatchObject({ state: 'held', shares: 8 })
  })

  test('not-last refuses a delete only: a tick on an older booked-only fill makes the day stale, while a replace or a correction on that fill still works', async () => {
    const t = await pressSetup()
    const old = await t.book('buy', 5, '100.00', { bucketIdx: 0 })
    const newest = await t.book('buy', 5, '80.00', { bucketIdx: 0 })
    const row = await t.row({ shares: 5, price: 810_000n })
    const lone = await t.keyOf(`R${old}`)
    expect(lone).toMatchObject({ kind: 'booked-only', right: { disabled: 'not-last' } })
    const before = await t.books()
    const stale = await t.press({ [BUY]: { delete: [`R${old}`] } })
    expect(stale.days[0]).toMatchObject({ status: 'stale', refused: [{ key: `R${old}`, error: 'pending-view-changed' }] })
    expect(await t.books()).toEqual(before)

    const replace = await pressSetup('replace')
    const first = await replace.book('buy', 5, '100.00', { bucketIdx: 0 })
    await replace.book('buy', 5, '70.00', { bucketIdx: 0 })
    const pair = await replace.row({ shares: 6, price: 1_010_000n })
    expect(await replace.keyOf(`L${pair}`)).toMatchObject({ kind: 'differs', right: { key: `R${first}`, notAlone: 'not-last' } })
    const res = await replace.press({ [BUY]: { take: [`L${pair}`], delete: [`R${first}`] } })
    expect(res.days[0]).toMatchObject({ status: 'done', applied: 1 })
    expect((await replace.fills()).map((f) => [f.id, f.shares, f.price])).toEqual([[first, 6, parseUsd('101.00')], [first + 1, 5, parseUsd('70.00')]])
    expect([newest, row].every((id) => id > 0)).toBe(true)
  })

  test('choose-bucket and bucket-changed are named on their line, the day\'s other keys held', async () => {
    const t = await pressSetup()
    await t.book('buy', 10, '100.00', { bucketIdx: 0, filledOn: '2026-11-02' })
    await t.book('buy', 10, '90.00', { bucketIdx: 1, filledOn: '2026-11-03' })
    const fresh = await t.row({ shares: 3, price: 500_000n })
    const sell = await t.row({ side: 'sell', shares: 4, price: 1_050_000n })
    const before = await t.books()

    const choose = await t.press({ [BUY]: { take: [`L${fresh}`] }, [SELL]: { take: [`L${sell}`] } })
    expect(choose.days[0]).toMatchObject({
      status: 'refused', error: 'choose-bucket',
      refused: [{ key: `L${fresh}`, error: 'pending-day-held', by: `L${sell}` }, { key: `L${sell}`, error: 'choose-bucket' }],
    })
    expect(await t.books()).toEqual(before)

    // the page offered bucket 1 as empty to start; it is held now
    const changed = await t.press({ [BUY]: { take: [{ key: `L${fresh}`, bucketIdx: 1, bucketIntent: 'start' }] } })
    expect(changed.days[0]).toMatchObject({ status: 'refused', error: 'bucket-changed', refused: [{ key: `L${fresh}`, error: 'bucket-changed' }] })
    expect(await t.books()).toEqual(before)
  })

  test('a bucket pick sent with a replace\'s or an apply\'s left key is refused invalid-body on that line; a correction taken without its fill too', async () => {
    const t = await pressSetup()
    const fillId = await t.book('buy', 10, '12.00', { bucketIdx: 3 })
    const other = await t.book('buy', 10, '40.00', { bucketIdx: 4 })
    const row = await t.row({ shares: 8, price: 125_000n })
    const fresh = await t.row({ shares: 2, price: 700_000n })
    const c = await t.correction(other, { proposedPrice: 410_000n })
    const before = await t.books()

    const replace = await t.press({ [BUY]: { take: [{ key: `L${row}`, bucketIdx: 3 }, `L${fresh}`], delete: [`R${fillId}`] } })
    expect(replace.days[0]).toMatchObject({
      status: 'refused', error: 'invalid-body',
      refused: [{ key: `L${row}`, error: 'invalid-body' }, { key: `L${fresh}`, error: 'pending-day-held', by: `L${row}` }, { key: `R${fillId}`, error: 'invalid-body' }],
    })
    const apply = await t.press({ [BUY]: { take: [{ key: `C${c}`, bucketIntent: 'add', bucketIdx: 4 }], delete: [`R${other}`] } })
    expect(apply.days[0]).toMatchObject({ status: 'refused', error: 'invalid-body', refused: [{ key: `C${c}`, error: 'invalid-body' }, { key: `R${other}`, error: 'invalid-body' }] })
    const alone = await t.press({ [BUY]: { take: [`C${c}`] } })
    expect(alone.days[0]).toMatchObject({ status: 'refused', error: 'invalid-body', refused: [{ key: `C${c}`, error: 'invalid-body' }] })
    expect(await t.books()).toEqual(before)
  })

  test('two open corrections on one fill: the New button\'s ticks leave the unpaired one out, so the day goes through', async () => {
    const t = await pressSetup()
    const fillId = await t.book('buy', 10, '12.00', { bucketIdx: 3 })
    const first = await t.correction(fillId, { proposedPrice: 130_000n })
    const second = await t.correction(fillId, { proposedPrice: 125_000n })
    const fresh = await t.row({ shares: 2, price: 700_000n })
    const lines = (await t.groups()).flatMap((g) => g.lines)
    expect(lines.find((l) => l.left?.key === `C${second}`)).toMatchObject({ kind: 'new', left: { disabled: 'correction-unpaired' } })
    const newTicks = lines.filter((l) => l.kind === 'new' && l.left !== null && l.left.disabled === null && l.left.handOnly === null).map((l) => l.left!.key)
    expect(newTicks).toEqual([`L${fresh}`])

    const res = await t.press({ [BUY]: { take: newTicks } })

    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1, applied: 0, refused: [] })
    expect(t.f._stores.corrections.map((c) => [c.id, c.status])).toEqual([[first, 'open'], [second, 'open']])
  })

  test('same cleared: confirmed with its decision, the fill unchanged', async () => {
    const t = await pressSetup()
    const { ids } = await t.shot([{ side: 'buy', ticker: 'AAPL', shares: 10, price: '100.00', fee: '0.05', date: D }], 'same')
    const fillId = await t.book('buy', 10, '100.00', { bucketIdx: 2, fee: '0.05' })
    expect(await t.keyOf(`L${ids[0]}`)).toMatchObject({ kind: 'same', left: { disabled: 'same' }, right: { disabled: 'same' } })
    const fillBefore = (await t.fills())[0]!
    const books = await t.books()

    const res = await t.press({})

    expect(res.days[0]).toMatchObject({ status: 'done', cleared: 1, booked: 0, deleted: 0, applied: 0 })
    expect((await t.fills())[0]).toEqual(fillBefore)
    expect(t.f._stores.pending[0]).toMatchObject({ id: ids[0], status: 'confirmed' })
    expect(t.f._stores.records.decisions).toMatchObject([{ outcome: 'confirmed', final: { side: 'buy', shares: 10, price: parseUsd('100.00'), fee: 5, filledOn: D } }])
    expect((await t.books()).run).toEqual(books.run)
    expect((await t.books()).ledger).toEqual(books.ledger)
    expect(fillId).toBe(fillBefore.id)
  })

  test('a same line whose row is greyed ticker-mismatch is not cleared', async () => {
    const t = await pressSetup()
    const { ids } = await t.shot([{ side: 'buy', ticker: 'MSFT', shares: 10, price: '100.00', fee: '0.05', date: D }], 'other-ticker')
    await t.book('buy', 10, '100.00', { bucketIdx: 2, fee: '0.05' })
    expect(await t.keyOf(`L${ids[0]}`)).toMatchObject({ kind: 'same', left: { disabled: 'ticker-mismatch' } })

    const res = await t.press({})

    expect(res.days[0]).toMatchObject({ cleared: 0, booked: 0, deleted: 0 })
    expect(t.f._stores.pending[0]).toMatchObject({ id: ids[0], status: 'pending' })
  })

  test('a refused third step rolls back the first two', async () => {
    const t = await pressSetup()
    await t.book('buy', 10, '100.00', { bucketIdx: 0, filledOn: '2026-11-02' })
    await t.book('buy', 10, '90.00', { bucketIdx: 1, filledOn: '2026-11-03' })
    const gone = await t.book('buy', 10, '200.00', { bucketIdx: 3 })
    const replaced = await t.book('buy', 4, '81.00', { bucketIdx: 2 })
    const row = await t.row({ shares: 4, price: 800_000n })
    const sell = await t.row({ side: 'sell', shares: 3, price: 1_200_000n })
    const before = await t.books()

    const res = await t.press({ [BUY]: { take: [`L${row}`], delete: [`R${gone}`, `R${replaced}`] }, [SELL]: { take: [`L${sell}`] } })

    expect(res.days[0]).toMatchObject({
      status: 'refused', error: 'choose-bucket', booked: 0, deleted: 0, applied: 0,
      refused: [{ key: `L${row}`, error: 'pending-day-held', by: `L${sell}` }, { key: `R${gone}`, error: 'pending-day-held', by: `L${sell}` }, { key: `R${replaced}`, error: 'pending-day-held', by: `L${sell}` }, { key: `L${sell}`, error: 'choose-bucket' }],
    })
    expect(await t.books()).toEqual(before)
    expect((await t.fills()).map((f) => f.id)).toContain(gone)
  })

  test('a sell on a later day whose bucket only an earlier buy of the same press creates is refused choose-bucket; a second press books it', async () => {
    const t = await pressSetup()
    await t.book('buy', 10, '100.00', { bucketIdx: 0, filledOn: '2026-11-02' })
    const buy = await t.row({ shares: 5, price: 900_000n, filledOn: '2026-11-06' })
    const sell = await t.row({ side: 'sell', shares: 3, price: 1_050_000n, filledOn: '2026-11-09' })
    const body = await t.bodyOf({ '2026-11-06:buy': { take: [`L${buy}`] }, '2026-11-09:sell': { take: [`L${sell}`] } })

    const first = await t.pressBody(body)

    expect(first.days.map((d) => [d.day, d.status, d.error ?? null])).toEqual([['2026-11-06', 'done', null], ['2026-11-09', 'refused', 'choose-bucket']])
    expect((await t.fills()).map((f) => f.bucketIdx)).toEqual([0, 1])
    expect(t.f._stores.pending.map((p) => [p.id, p.status])).toEqual([[buy, 'confirmed'], [sell, 'pending']])

    const second = await t.press({ '2026-11-09:sell': { take: [{ key: `L${sell}`, bucketIdx: 1 }] } })
    expect(second.days[0]).toMatchObject({ status: 'done', booked: 1 })
    expect((await t.fills()).at(-1)).toMatchObject({ side: 'sell', bucketIdx: 1, shares: 3 })
  })

  test('an earlier day\'s booking that changes a later day\'s bucket choices does not make the later day stale', async () => {
    const t = await pressSetup()
    await t.book('buy', 10, '100.00', { bucketIdx: 0, filledOn: '2026-11-02' })
    const buy = await t.row({ shares: 5, price: 900_000n, filledOn: '2026-11-06' })
    const sell = await t.row({ side: 'sell', shares: 3, price: 1_050_000n, filledOn: '2026-11-09' })
    const body = await t.bodyOf({ '2026-11-06:buy': { take: [`L${buy}`] }, '2026-11-09:sell': { take: [{ key: `L${sell}`, bucketIdx: 0 }] } })
    const offered = (await t.keyOf(`L${sell}`, '2026-11-09')).left!.pick!.held.map((h) => h.index)
    expect(offered).toEqual([0])

    const res = await t.pressBody(body)

    expect(res.days.map((d) => [d.day, d.status])).toEqual([['2026-11-06', 'done'], ['2026-11-09', 'done']])
    expect((await t.fills()).map((f) => [f.side, f.bucketIdx, f.filledOn])).toEqual([['buy', 0, '2026-11-02'], ['buy', 1, '2026-11-06'], ['sell', 0, '2026-11-09']])
  })

  test('a same-day buy and sell: the buy books first and the sell finds its bucket', async () => {
    const t = await pressSetup()
    const sell = await t.row({ side: 'sell', shares: 4, price: 1_050_000n })
    const buy = await t.row({ shares: 10, price: 1_000_000n })

    const res = await t.press({ [BUY]: { take: [`L${buy}`] }, [SELL]: { take: [`L${sell}`] } })

    expect(res.days[0]).toMatchObject({ status: 'done', booked: 2 })
    expect((await t.fills()).map((f) => [f.side, f.bucketIdx, f.shares])).toEqual([['buy', 0, 10], ['sell', 0, 4]])
    expect((await t.f.repos.bucketRepo.loadState(t.runId)).buckets[0]).toMatchObject({ state: 'held', shares: 6 })
  })

  test('an undated row ticked is booked on the group\'s day and its decision records that day', async () => {
    const t = await pressSetup()
    const intake = '2026-11-14'
    await t.row({ captureId: 7, filledOn: '2026-11-06', price: 970_000n }, { captureId: 7, filledOn: '2026-11-06', price: 970_000n })
    const undated = await t.row({ captureId: 7, filledOn: intake, price: 960_000n }, { captureId: 7, filledOn: null, price: 960_000n })
    const line = await t.keyOf(`L${undated}`, '2026-11-06')
    expect(line.left).toMatchObject({ handOnly: 'undated', disabled: null })

    const res = await t.press({ '2026-11-06:buy': { take: [`L${undated}`] } })

    expect(res.days[0]).toMatchObject({ status: 'done', booked: 1 })
    expect(await t.fills()).toMatchObject([{ filledOn: '2026-11-06', price: 960_000n }])
    expect(t.f._stores.pending.find((p) => p.id === undated)).toMatchObject({ status: 'confirmed', filledOn: '2026-11-06' })
    expect(t.f._stores.records.decisions).toMatchObject([{ outcome: 'confirmed', final: { filledOn: '2026-11-06', price: 960_000n } }])
  })
})
