/**
 * The reverse-threshold story, second part: taking back a pending change, the lock of an ended cycle and the refusal on
 * a closed run. Each part is called by `e2e-ib-reverse.ts` at its own point of the story (day 5), through the routes and with no direct write.
 */
import { t } from '../packages/telegram/src/i18n'
import type { IbKit } from './e2e-ib-kit'
import { jsonOf } from './e2e-ctx'
import { booksChanged, partsText } from './e2e-ib-day-kit'
import { changes, mark, R, save, takeBack } from './e2e-ib-reverse-kit'

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const TOKEN = /^[0-9a-f]{12}$/

/** Day 5, right after the save of 180 with `reverseFrom: 'next'` wrote (day 6, 180): the pending change is shown, taken back and written again. */
export async function takeBackOnDay5(k: IbKit): Promise<void> {
  const { c } = k
  const pending = (await k.detail()).reverse
  c.ok(same(pending, { aboveTenths: 190, isDefault: true, onPrice: false, pending: { from: R(6), aboveTenths: 180, isDefault: false, onPrice: false } }),
    `the run detail's reverse: 190 (default) today and 180 pending from day 6: ${JSON.stringify(pending)}`)

  const since = await mark(k)
  const gone = await takeBack(k, R(6))
  const sent = await since()
  c.ok(gone.status === 204 && sent.msgs.length === 0 && sent.rows === 0, `DELETE /reverse-changes/${R(6)} -> 204: no message and no log row`)
  c.ok(same(await changes(k), [[R(3), 174], [R(5), null]]), 'ib_reverse_changes has (day 3, 174) and (day 5, null) again')
  const after = await k.detail()
  c.ok(after.run.settings.reverseAboveTenths === undefined, "the run's settings have no reverseAboveTenths: the raw value of the order day is the default")
  c.ok(after.reverse.pending === null && after.reverse.aboveTenths === 190 && after.reverse.isDefault === true, `the detail's reverse has no pending change: ${JSON.stringify(after.reverse)}`)
  c.ok((await takeBack(k, R(6))).status === 404, 'a second DELETE of day 6 -> 404: nothing is dated then')
  const applies = await takeBack(k, R(5))
  c.ok(applies.status === 409 && (await jsonOf(applies)).error === 'ib-reverse-change-applies' && same(await changes(k), [[R(3), 174], [R(5), null]]),
    'DELETE of day 5 -> 409 ib-reverse-change-applies: a change that applies already stays')

  const again = await save(k, 180, 'next')
  c.ok(again.status === 200 && (await jsonOf(again)).orders === null && same(await changes(k), [[R(3), 174], [R(5), null], [R(6), 180]]), 'the save of 180 with reverseFrom next writes (day 6, 180) again and answers { orders: null }')
}

/**
 * Day 5, after the day is settled: a sale of every share dated day 4 ends cycle 1, which the owner has to accept, and opens cycle 2, where a change
 * from day 6 is written. Cycle 1 is locked then: its sale cannot be deleted or edited. The change is taken back in cycle 2.
 */
export async function lockedCycle(k: IbKit): Promise<void> {
  const { c } = k
  const runs = `/ib/runs/${k.state.id}`
  const held = (await k.detail()).books.shares
  const sale = { side: 'sell', shares: held, price: '10.00', filledOn: R(4) }
  const fillsBefore = ((await k.get(`${runs}/fills`)) as any[]).length
  const parts = await partsText(k, R(5))
  const before = await mark(k)
  const { res: sold } = await k.acceptEnd('POST', `${runs}/fills`, sale, async (asked) => {
    c.ok(asked.status === 409 && TOKEN.test(asked.body.token) && same(asked.body, { error: 'ib-cycle-ends', endsOn: R(5), seq: 1, book: [], token: asked.body.token, leaves: [R(5)] })
      && ((await k.get(`${runs}/fills`)) as any[]).length === fillsBefore && (await k.detail()).cycle.seq === 1,
    `POST /fills sell ${held} sh (all of them) @ 10.00 dated ${R(4)} -> 409 ib-cycle-ends: nothing written, the run is still in cycle 1`)
  })
  const fillId = ((await jsonOf(sold)) as { id: number }).id
  c.ok(sold.status === 201 && (await k.detail()).cycle.seq === 2, 'the same sale with acceptCycleEnd -> 201: cycle 1 ended and the run is in cycle 2')
  const notice = await before()
  c.ok(same(notice.msgs, [`${booksChanged(k, R(5))}\n${t('ib-books-changed-ended', 'en')}`]) && (await partsText(k, R(5))) === parts && (await k.detail()).sent === 'differs',
    `one message, the plain notice with the finished-cycle line; the stored parts of day 5 are unchanged: ${JSON.stringify(notice.msgs)}`)

  const quiet = await mark(k)
  const next = await save(k, 180, 'next')
  const body = await jsonOf(next)
  c.ok(next.status === 200 && same(await changes(k, 2), [[R(6), 180]]), 'in cycle 2 a save of 180 with reverseFrom next writes (cycle 2, day 6, 180)')
  c.ok(body.orders === 'differ' && (await quiet()).msgs.length === 0, `the save answers { orders: 'differ' } and sends nothing: the day was told: ${JSON.stringify(body)}`)

  const removed = await k.send('DELETE', `${runs}/fills/${fillId}`)
  const edited = await k.send('PUT', `${runs}/fills/${fillId}`, { ...sale, shares: held - 1 })
  c.ok(removed.status === 422 && (await jsonOf(removed)).error === 'ib-cycle-closed' && edited.status === 422 && (await jsonOf(edited)).error === 'ib-cycle-closed'
    && ((await k.get(`${runs}/fills`)) as any[]).length === fillsBefore + 1 && (await k.detail()).cycle.seq === 2 && same(await changes(k, 2), [[R(6), 180]]),
  'DELETE and PUT of the sale -> 422 ib-cycle-closed: cycle 1 stays ended, the run stays in cycle 2 and its change row stays')

  const taken = await mark(k)
  const back = await takeBack(k, R(6))
  const answer = await back.text()
  const gone = await taken()
  const after = await k.detail()
  c.ok(back.status === 204 && answer === '' && same(await changes(k, 2), []) && same(await changes(k, 1), [[R(3), 174], [R(5), 185]]) && after.run.settings.reverseAboveTenths === 185 && after.reverse.pending === null,
    "the change is taken back in cycle 2 (204): cycle 1's rows are as they were and the run's value reads 185")
  c.ok(gone.msgs.length === 0 && gone.rows === 0 && (await partsText(k, R(5))) === parts,
    `with day 5's orders out, that take-back sends nothing, writes no log row and leaves the stored parts unchanged: ${JSON.stringify(gone.msgs)}`)
}

/** After the close: a closed run's settings cannot be changed, a take-back included. */
export async function closedRefusal(k: IbKit): Promise<void> {
  const res = await takeBack(k, R(6))
  k.c.ok(res.status === 409 && (await jsonOf(res)).error === 'ib-run-closed', 'DELETE /reverse-changes on the closed run -> 409 ib-run-closed')
}
