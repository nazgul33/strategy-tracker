import { describe } from 'bun:test'
import { dayPlanRepoCases, type CancelWrite, type DayPlanSetup } from './ib-day-plan-repo-cases'
import { makeIbFakes } from './ib-fakes'
import { fakeRunHooks, makeSplitEventFake } from './split-pause-fakes'

/** The repository method each write of a cancel goes through in the fake, which refuses it for the arguments `when` takes. */
function breakWriteOf(repos: DayPlanSetup['repos']): DayPlanSetup['breakWrite'] {
  const writes: Record<CancelWrite, { target: object; method: string; when?: (arg: any) => boolean }> = {
    status: { target: repos.ibRunRepo, method: 'updateStatus' },
    'owner hold': { target: repos.ibHoldRepo, method: 'insert', when: (h) => h.reason === 'owner' },
    mark: { target: repos.ibDayCancelRepo, method: 'put' },
    row: { target: repos.ibDayLogRepo, method: 'insert', when: (r) => r.kind === 'cancelled' },
    'day hold': { target: repos.ibHoldRepo, method: 'insert', when: (h) => h.reason === 'no-data' },
  }
  return async (write) => {
    const { target, method, when = () => true } = writes[write]
    const methods = target as Record<string, (...a: any[]) => Promise<unknown>>
    const real = methods[method]!
    methods[method] = async (...a) => {
      if (when(a[0])) throw new Error(`refused: ${write}`)
      return real.apply(target, a)
    }
    return async () => { methods[method] = real }
  }
}

describe('ib day plan (fake repos)', () => {
  dayPlanRepoCases(async () => {
    const fakes = makeIbFakes({ splitEvents: () => events })
    const events = makeSplitEventFake({ ...fakeRunHooks(() => fakes.runs), ibHolds: fakes.holds })
    const repos = { ...fakes.repos, splitEventRepo: events.splitEventRepo }
    const voidLive = async (runId: number, day: string) => {
      for (const p of fakes.plans) if (p.runId === runId && p.tradeDate === day && !p.voided) p.voided = 99
    }
    return { repos, runId: 1, breakWrite: breakWriteOf(repos), voidLive }
  })
})
