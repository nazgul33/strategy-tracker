/**
 * The reverse-threshold story, second part: taking back a pending change, the carry-over of change rows when a cycle is reopened and the refusal on
 * a closed run. Each part is called by `e2e-ib-reverse.ts` at its own point of the story (day 4), through the routes and with no direct write.
 */
import type { IbKit } from './e2e-ib-kit'
import { jsonOf } from './e2e-ctx'
import { changes, mark, R, save, takeBack } from './e2e-ib-reverse-kit'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Day 4, right after the save of 180 with `reverseFrom: 'next'` wrote (day 5, 180): the pending change is shown, taken back and written again. */
export async function takeBackOnDay4(k: IbKit): Promise<void> {
  const { c } = k
  const pending = (await k.detail()).reverse
  c.ok(same(pending, { aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: R(5), aboveTenths: 180, isDefault: false, onPrice: false } }),
    `the run detail's reverse: 190 (default) today and 180 pending from day 5: ${JSON.stringify(pending)}`)

  const since = await mark(k)
  const gone = await takeBack(k, R(5))
  const sent = await since()
  c.ok(gone.status === 204 && sent.msgs.length === 0 && sent.rows === 0, `DELETE /reverse-changes/${R(5)} -> 204: no message and no log row`)
  c.ok(same(await changes(k), [[R(2), 174], [R(4), null]]), 'ib_reverse_changes has (day 2, 174) and (day 4, null) again')
  const after = await k.detail()
  c.ok(after.run.settings.reverseAboveTenths === undefined, "the run's settings have no reverseAboveTenths: the raw value of the order day is the default")
  c.ok(after.reverse.pending === null && after.reverse.aboveTenths === 190 && after.reverse.isDefault === true, `the detail's reverse has no pending change: ${JSON.stringify(after.reverse)}`)
  c.ok((await takeBack(k, R(5))).status === 404, 'a second DELETE of day 5 -> 404: nothing is dated then')
  const applies = await takeBack(k, R(4))
  c.ok(applies.status === 409 && (await jsonOf(applies)).error === 'ib-reverse-change-applies' && same(await changes(k), [[R(2), 174], [R(4), null]]),
    'DELETE of day 4 -> 409 ib-reverse-change-applies: a change that applies already stays')

  const again = await save(k, 180, 'next')
  c.ok(again.status === 204 && same(await changes(k), [[R(2), 174], [R(4), null], [R(5), 180]]), 'the save of 180 with reverseFrom next writes (day 5, 180) again')
}

/**
 * Day 4, after the day is settled: a sale of every share dated day 3 ends cycle 1 and opens cycle 2, where a change from day 5 is written. Deleting
 * the sale reopens cycle 1, which takes the change over, and the change is taken back there.
 */
export async function carryOver(k: IbKit): Promise<void> {
  const { c } = k
  const held = (await k.detail()).books.shares
  const sold = await k.send('POST', `/ib/runs/${k.state.id}/fills`, { side: 'sell', shares: held, price: '10.00', filledOn: R(3) })
  const fillId = ((await jsonOf(sold)) as { id: number }).id
  c.ok(sold.status === 201, `POST /fills sell ${held} sh (all of them) @ 10.00 dated ${R(3)} -> 201`)
  c.ok((await k.detail()).cycle.seq === 2, 'the sale ended cycle 1: the run is in cycle 2')

  const next = await save(k, 180, 'next')
  c.ok(next.status === 204 && same(await changes(k, 2), [[R(5), 180]]), 'in cycle 2 a save of 180 with reverseFrom next writes (cycle 2, day 5, 180)')

  const removed = await k.send('DELETE', `/ib/runs/${k.state.id}/fills/${fillId}`)
  c.ok(removed.status === 204, 'DELETE /fills of the sale -> 204')
  const detail = await k.detail()
  c.ok(detail.cycle.seq === 1, 'cycle 1 is reopened: the run is in cycle 1 again')
  c.ok(same(await changes(k, 1), [[R(2), 174], [R(4), 185], [R(5), 180]]) && same(detail.reverse.pending, { from: R(5), aboveTenths: 180, isDefault: false, onPrice: false }),
    `cycle 1 holds the moved change: (day 2, 174), (day 4, 185), (day 5, 180), and the detail shows it pending: ${JSON.stringify(detail.reverse)}`)

  const back = await takeBack(k, R(5))
  c.ok(back.status === 204 && (await k.detail()).run.settings.reverseAboveTenths === 185, "the change is taken back in cycle 1 and the run's value reads 185")
}

/** After the close: a closed run's settings cannot be changed, a take-back included. */
export async function closedRefusal(k: IbKit): Promise<void> {
  const res = await takeBack(k, R(5))
  k.c.ok(res.status === 409 && (await jsonOf(res)).error === 'ib-run-closed', 'DELETE /reverse-changes on the closed run -> 409 ib-run-closed')
}
