import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { t } from '@st/telegram/i18n'
import { pauseRunOf } from '../src/domain/split-open'
import { runIbMorning } from '../src/pipeline/ib-day'
import { runIbSlot } from '../src/pipeline/ib-startup'
import { pauseLineText } from '../src/wire/split-pause-line'
import { IB_PREV, IB_TODAY, addIbRun, ibDaySetup, seedCloses, silence } from './ib-day-fixture'
import { openHeld } from './ib-held-fixture'
import { insertLogRow } from './ib-plan-fixture'

const NEXT = '2026-12-09'
const at = (hhmm: string, date: string = IB_TODAY) => new Date(`${date}T${hhmm}:00-05:00`)

let restore: () => void
beforeEach(() => { restore = silence() })
afterEach(() => restore())

/** A run a suspected split paused on IB_PREV, its message read then; `line` is the daily line the run gets on a day. */
async function pausedYesterday() {
  const clock = { now: at('04:30') }
  const s = await ibDaySetup({ now: () => clock.now })
  await seedCloses(s.f, 'TQQQ', [['2026-12-04', 100_000n], [IB_PREV, 100_000n]])
  await openHeld(s.f.repos, s.runId, IB_PREV)
  await s.f.repos.splitEventRepo.setTold(s.runId, '2026-12-04', 1)
  const line = async (day: string = IB_TODAY) => (await pauseLineText(s.f.repos, (await pauseRunOf(s.f.repos, s.runId))!, day, 'en'))!
  const slot = (hhmm: string, date: string = IB_TODAY) => {
    s.deps.today = () => date
    clock.now = at(hhmm, date)
    return runIbSlot(s.deps)
  }
  return { ...s, clock, line, slot }
}

describe('the daily line of a split pause in the IB passes', () => {
  test('server down at 07:30: the 08:00 pass sends the line, the 09:00 pass none', async () => {
    const s = await pausedYesterday()
    const line = await s.line()
    expect(line).toBeTruthy()
    await s.slot('08:00')
    expect(s.sent).toEqual([line])
    await s.slot('09:00')
    expect(s.sent).toEqual([line])
  })

  test.each([
    ['sent at once', false],
    ['sent by the next pass after a chat that was down', true],
  ])('a pause message still to be sent counts as the day\'s line (%s): he gets that message alone', async (_name, down) => {
    const s = await pausedYesterday()
    await s.f.repos.splitEventRepo.setTold(s.runId, '2026-12-04', null)
    const line = await s.line()
    const send = s.deps.send
    if (down) s.deps.send = async () => { throw new Error('chat down') }
    await s.slot('08:00')
    s.deps.send = send
    await s.slot('09:00')
    await s.slot('10:00')
    expect(s.sent).toHaveLength(1)
    expect(s.sent[0]).not.toBe(line)
    expect(s.sent[0]).toContain('is paused')
  })

  test('a closed day: only a run whose message this pass sends is held back', async () => {
    const s = await pausedYesterday()
    const { splitEventRepo, runRepo } = s.f.repos
    await splitEventRepo.setTold(s.runId, '2026-12-04', null)
    // A mean reversion run on a ticker with no IB run: no split events run for it in a pass of a closed day.
    const mr = await runRepo.create({ strategyKey: 'mean-reversion', ticker: 'SPY', name: 'Sp', poolCents: 1_000_000, costPpm: 0 })
    await splitEventRepo.open({
      runId: mr, effectiveOn: IB_PREV, found: 'missing', numerator: null, denominator: null, seen: null, was: 'active', hadFills: false, at: 1,
    })
    const ownLine = (await pauseLineText(s.f.repos, (await pauseRunOf(s.f.repos, mr))!, IB_TODAY, 'en'))!
    s.deps.crossCheck = async () => ({ agree: false, remoteOpen: false })
    const send = s.deps.send
    let failed = false
    // The IB run's message does not arrive the first time.
    s.deps.send = async (chat, text, extra) => {
      if (!failed && text.includes('Tq')) { failed = true; throw new Error('chat down') }
      await send(chat, text, extra)
    }
    await s.slot('08:00')
    expect(s.sent.filter((text) => text === ownLine)).toHaveLength(1)
    expect(s.sent.filter((text) => text.includes('Tq'))).toEqual([])
    await s.slot('09:00')
    expect(s.sent.filter((text) => text.includes('Tq'))).toHaveLength(1)
    expect(s.sent.filter((text) => text.includes('Tq'))[0]).not.toBe(await s.line())
    expect(s.sent.filter((text) => text === ownLine)).toHaveLength(1)
  })

  test('a pass that ends early still sent it', async () => {
    const s = await pausedYesterday()
    s.deps.crossCheck = async () => ({ agree: false, remoteOpen: false })
    const line = await s.line()
    expect(await s.slot('08:00')).toBe('market-closed')
    expect(s.sent[0]).toBe(line)
  })

  test('a pass for one run sends none', async () => {
    const s = await pausedYesterday()
    const line = await s.line()
    s.clock.now = at('08:00')
    await runIbMorning(s.deps, { kind: 'retry', only: s.runId })
    expect(s.sent).not.toContain(line)
  })

  test('a run with open assumed days gets the line and ib-paused', async () => {
    const clock = { now: at('08:00') }
    const s = await ibDaySetup({ now: () => clock.now }, { runs: 0 })
    const runId = await addIbRun(s.f, 'TQQQ', 'Tq', '2026-12-02')
    await seedCloses(s.f, 'TQQQ', [['2026-12-03', 100_000n], ['2026-12-04', 100_000n], [IB_PREV, 100_000n]])
    const ordersJson = JSON.stringify([{ side: 'buy', type: 'loc', kind: 'main', price: '111100', shares: 3, remarks: [] }])
    for (const tradeDate of ['2026-12-03', '2026-12-04']) {
      await insertLogRow(s.f.repos, { runId, tradeDate, kind: 'morning', stateJson: '{"cycleSeq":1}', ordersJson, explainJson: '[]', engineVersion: 1 })
    }
    await s.f.repos.ibRunRepo.updateStatus(runId, 'paused', null)
    await s.f.repos.splitEventRepo.open({
      runId, effectiveOn: IB_PREV, found: 'missing', numerator: null, denominator: null, seen: null, was: 'paused', hadFills: false, at: 1,
    })
    await s.f.repos.splitEventRepo.setTold(runId, IB_PREV, 1)
    const line = (await pauseLineText(s.f.repos, (await pauseRunOf(s.f.repos, runId))!, IB_TODAY, 'en'))!
    await runIbSlot(s.deps)
    expect(s.sent).toEqual([line, t('ib-paused-day', 'en', { name: 'Tq', ticker: 'TQQQ', n: 2 })])
  })

  test('after the last pass the day\'s line is lost', async () => {
    const s = await pausedYesterday()
    const [today, next] = [await s.line(), await s.line(NEXT)]
    expect(await s.slot('15:30')).toBe('over')
    expect(s.sent).toEqual([])
    await s.slot('08:00', NEXT)
    expect(s.sent).toEqual([next])
    expect(today).toBeTruthy()
  })
})
