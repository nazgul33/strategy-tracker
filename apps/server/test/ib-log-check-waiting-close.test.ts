import { describe, expect, test } from 'bun:test'
import { checkLog } from '../src/domain/ib/log-check'
import { loadIbParts } from '../src/domain/ib/load'
import { runIbMorning } from '../src/pipeline/ib-day'
import { assumedKit, order } from './ib-assumed-fixture'
import { IB_PREV, IB_TODAY, ibDaySetup, ibFill, seedCloses, silence } from './ib-day-fixture'

describe('checkLog of a row that waited only for a close', () => {
  test('the plan of now carries the close it waits for, as the row does', async () => {
    const restore = silence()
    try {
      const s = await ibDaySetup({}, { close: 'throw' })
      s.f.ib.cycles[0]!.startDate = '2026-12-02'
      await ibFill(s.f, s.runId, 'buy', 10, 1_000_000n, '2026-12-02')
      await assumedKit(s.f, s.runId).sent(IB_PREV, [order('buy', 'loc', 'main', 950_000n, 2), order('sell', 'limit', 'take-profit', 1_050_000n, 10)])
      await s.f.repos.ibFillRepo.insert({ runId: s.runId, side: 'sell', shares: 10, price: 1_050_000n, fee: 0, filledOn: IB_PREV, source: 'manual', orderKind: 'take-profit', orderPrice: null })
      await seedCloses(s.f, 'TQQQ', [['2026-12-04', 1_000_000n]])
      expect(await runIbMorning(s.deps, { kind: 'early' })).toMatchObject({ skipped: 1 })
      const row = s.f.ib.logs.find((l) => l.kind === 'skipped')!
      expect(JSON.parse(row.stateJson)).toMatchObject({ blocked: 'unsettled', waitingClose: IB_PREV })

      const run = (await s.f.repos.ibRunRepo.get(s.runId))!
      const res = checkLog(row, await loadIbParts(run, s.f.repos, IB_TODAY))
      expect(res.now).toMatchObject({ blocked: 'unsettled', waitingClose: IB_PREV })
    } finally {
      restore()
    }
  })
})
