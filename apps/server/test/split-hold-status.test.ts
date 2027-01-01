import { describe, expect, test } from 'bun:test'
import { openSplitStatusLines } from '../src/wire/split-hold-status'
import { TODAY, splitWorld } from './split-open-fixture'
import { runNamed } from './split-tell-fixture'
import { logged } from './split-notice-fixture'

const WAITING = 'Paused: split 2 for 1, not answered'
const line = (id: number, name: string, what = WAITING) => `Run ${id} "${name}" (TQQQ): ${what}`

async function world() {
  const w = splitWorld()
  const pause = async (kind: 'mr' | 'vr' | 'ib') => {
    const run = await runNamed(w, kind)
    if (kind === 'ib') await w.repos.ibRunRepo.updateStatus(run.id, 'paused', null)
    else await (kind === 'mr' ? w.repos.runRepo : w.repos.vrRunRepo).updateStatus(run.id, 'paused')
    return run
  }
  const lines = (lang: 'en' | 'ko' = 'en') => openSplitStatusLines(w.repos, TODAY, lang)
  return { w, pause, lines }
}

describe('openSplitStatusLines', () => {
  test('each paused run with an open split gets a line, MR first, then VR, then IB', async () => {
    const { w, pause, lines } = await world()
    w.due()
    const ib = await pause('ib')
    const vr = await pause('vr')
    const mr = await pause('mr')
    expect(await lines()).toEqual([line(mr.id, mr.name), line(vr.id, vr.name), line(ib.id, ib.name)])
    expect((await lines('ko'))[0]).toBe(`런 ${mr.id} "${mr.name}" (TQQQ): 일시정지: 2대 1 분할, 답하지 않음`)
  })

  test('with nothing to answer it says what is left', async () => {
    const { w, pause, lines } = await world()
    const ib = await pause('ib')
    w.recorded()
    expect(await lines()).toEqual([line(ib.id, ib.name, 'Paused: split 2 for 1, check the count and resume')])
  })

  test('an active run, a closed run and a paused run with no split have none', async () => {
    const { w, pause, lines } = await world()
    await w.run('mr')
    const closed = await pause('vr')
    await pause('ib')
    expect(await lines()).toEqual([])
    w.due()
    await w.repos.vrRunRepo.updateStatus(closed.id, 'closed')
    expect(await lines()).toHaveLength(1)
  })

  test('a run whose split cannot be read is logged and left out; the others are still named', async () => {
    const { w, pause, lines } = await world()
    w.due()
    const first = await pause('mr')
    const second = await pause('mr')
    const real = w.repos.runSplitRepo.listForRun
    w.repos.runSplitRepo.listForRun = async (id) => { if (id === first.id) throw new Error('db-down'); return real(id) }
    const errors = await logged(async () => { expect(await lines()).toEqual([line(second.id, second.name)]) })
    expect(errors).toEqual([['split status failed:', { runId: first.id }, 'Error: db-down']])
  })
})
