import { expect, test } from 'bun:test'
import { ibViewGroups } from '../src/domain/ib/pending-view'
import { A_DAY, A_NEXT } from './ib-assumed-fixture'
import { threeDays, WED } from './ib-pending-confirm-fixture'

test('a row dated after a closed run\'s close date is greyed run-closed by its group\'s day; a row on or before it is not; after-today comes first', async () => {
  const t = await threeDays()
  const onClose = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
  const after = await t.pending({ filledOn: A_NEXT, shares: 1, price: 320_000n }, false)
  const future = await t.pending({ filledOn: '2026-12-10', shares: 1, price: 320_000n, captureId: 9 }, false)
  await t.f.repos.ibRunRepo.updateStatus(t.runId, 'closed', null, A_DAY)
  const run = (await t.f.repos.ibRunRepo.get(t.runId))!
  const gs = await ibViewGroups(run, t.deps, await t.partsAt(WED))
  const disabled = (id: number) => gs.flatMap((g) => g.lines).find((l) => l.left?.key === `L${id}`)!.left!.disabled
  expect([disabled(onClose), disabled(after), disabled(future)]).toEqual([null, 'run-closed', 'after-today'])
})
