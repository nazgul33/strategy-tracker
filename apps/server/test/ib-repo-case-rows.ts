import { defaultIbSettings } from '@st/strategies/infinite-buying'
import type { NewIbCycle, NewIbRun } from '../src/domain/ib/repo-types'

let seq = 0
const uniq = () => `${Date.now()}${seq++}`

export const newRun = (over: Partial<NewIbRun> = {}): NewIbRun => {
  const u = uniq()
  return { ...defaultIbSettings('TQQQ', 2_000_000), ticker: 'R' + u.slice(-10), name: 'rev-' + u, costPpm: 25, startDate: '2027-01-04', ...over }
}
export const newCycle = (runId: number, seq: number, over: Partial<NewIbCycle> = {}): NewIbCycle => ({
  runId, seq, startDate: '2027-02-01', poolCents: 1_500_000, surplusCents: 4_000, splits: 20, volatilityPpm: 100_000, costPpm: 7, openFillId: 0, ...over,
})
