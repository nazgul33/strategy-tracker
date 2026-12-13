import type { VrRunRow } from '../domain/vr/repo-types';
import type { IbRunRow } from '../domain/ib/repo-types';
import type { CaptureRouteRepos, CaptureStrategy } from './capture-route';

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

// The active runs of one strategy, and of no other.
export async function activeCandidates(repos: CaptureRouteRepos, strategy: CaptureStrategy): Promise<Candidate[]> {
  switch (strategy) {
    case 'mr':
      return (await repos.runRepo.list()).filter((r) => r.status === 'active').map((r) => ({ kind: 'mr', id: r.id, ticker: r.ticker, closed: false }));
    case 'vr':
      return (await repos.vrRunRepo.list()).filter((r) => r.status === 'active').map((run) => ({ kind: 'vr', run }));
    case 'ib':
      return (await repos.ibRunRepo.list()).filter((r) => r.status === 'active').map((run) => ({ kind: 'ib', run }));
    default:
      return unreachable(strategy);
  }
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
