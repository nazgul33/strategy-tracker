import type { VrRunRow } from '../domain/vr/repo-types';
import type { IbRunRow } from '../domain/ib/repo-types';
import type { CaptureEvent, CaptureRouteRepos, CaptureStrategy } from './capture-route';

// A run a screenshot can be taken in for, whatever its strategy.
export type Candidate = { kind: 'mr'; id: number; ticker: string; closed: boolean } | { kind: 'vr'; run: VrRunRow } | { kind: 'ib'; run: IbRunRow };

export function unreachable(x: never): never {
  throw new Error(`unhandled capture target ${JSON.stringify(x)}`);
}

export function candidateId(c: Candidate): number {
  switch (c.kind) {
    case 'mr': return c.id;
    case 'vr':
    case 'ib': return c.run.id;
    default: return unreachable(c);
  }
}

export function candidateTicker(c: Candidate): string {
  switch (c.kind) {
    case 'mr': return c.ticker;
    case 'vr':
    case 'ib': return c.run.ticker;
    default: return unreachable(c);
  }
}

// The active runs of one strategy, and of no other; the account runs in `accountRuns` (run id to platform) are left out.
export async function activeCandidates(repos: CaptureRouteRepos, strategy: CaptureStrategy, accountRuns?: ReadonlyMap<number, string>): Promise<Candidate[]> {
  const mpop = (r: { id: number }): boolean => !accountRuns?.has(r.id);
  switch (strategy) {
    case 'mr':
      return (await repos.runRepo.list()).filter((r) => r.status === 'active' && mpop(r)).map((r) => ({ kind: 'mr', id: r.id, ticker: r.ticker, closed: false }));
    case 'vr':
      return (await repos.vrRunRepo.list()).filter((r) => r.status === 'active' && mpop(r)).map((run) => ({ kind: 'vr', run }));
    case 'ib':
      return (await repos.ibRunRepo.list()).filter((r) => r.status === 'active' && mpop(r)).map((run) => ({ kind: 'ib', run }));
    default:
      return unreachable(strategy);
  }
}

// The refusal for a pinned run that gets its fills from a broker account (none when the repository is absent or the run is mPOP).
export async function accountRunEvent(repos: CaptureRouteRepos, run: Candidate): Promise<Extract<CaptureEvent, { type: 'account-run' }> | null> {
  const platform = (await repos.runBrokerRepo?.accountRuns())?.get(candidateId(run));
  return platform === undefined ? null : { type: 'account-run', runId: candidateId(run), ticker: candidateTicker(run), platform };
}

// The run behind a pinned id, whatever its status: mean reversion first, then VR, then IB.
export async function pinnedCandidate(repos: CaptureRouteRepos, id: number): Promise<Candidate | null> {
  const mr = await repos.runRepo.get(id);
  if (mr) return { kind: 'mr', id: mr.id, ticker: mr.ticker, closed: mr.status === 'closed' };
  const vr = await repos.vrRunRepo.get(id);
  if (vr) return { kind: 'vr', run: vr };
  const ib = await repos.ibRunRepo.get(id);
  return ib ? { kind: 'ib', run: ib } : null;
}
