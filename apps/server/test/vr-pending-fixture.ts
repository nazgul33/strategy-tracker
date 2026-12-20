import { DomainError } from '@st/core'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { newVrRun, vrSetup } from './vr-http-fixture'

export const TODAY = '2026-11-10'
export const IMAGE = { mime: 'image/png', bytes: Buffer.from('x'), byteLen: 1 }

export async function setup() {
  const s = await vrSetup()
  const id = await newVrRun(s)
  const run = (await s.f.repos.vrRunRepo.get(id))!
  const deps = { repos: s.f.repos, today: TODAY }
  const seed = async (over: Partial<NewVrPending> = {}, withImage = true) => {
    const row: NewVrPending = { runId: id, captureId: 7, side: 'buy', shares: 10, price: 451_500n, fee: null, filledOn: '2026-11-09', dateRead: true, dupPrice: null, orderPrice: null, ...over }
    const [pid] = await s.f.repos.vrPendingRepo.insertMany([row])
    if (withImage) await s.f.repos.captureImageRepo.insertIgnore({ captureId: row.captureId!, ...IMAGE })
    return pid!
  }
  const status = async (pid: number) => (await s.f.repos.vrPendingRepo.get(id, pid))!.status
  return { s, id, run, deps, seed, status }
}

export const code = async (p: Promise<unknown>) => {
  try { await p } catch (e) { return e instanceof DomainError ? e.kind : e }
  return 'resolved'
}
