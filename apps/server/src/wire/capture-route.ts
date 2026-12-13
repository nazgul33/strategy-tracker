import { DomainError } from '@st/core';
import { extractFills } from '@st/ingest';

import { ingestCapture } from '../domain/booking';
import type { CaptureOutcome, RepoSurface } from '../domain/booking';
import { ingestVrCapture } from '../domain/vr/capture';
import type { VrCaptureOutcome, VrCaptureRepos } from '../domain/vr/capture';
import type { VrRepos, VrRunRow } from '../domain/vr/repo-types';
import { ingestIbCapture } from '../domain/ib/capture';
import type { IbCaptureOutcome, IbCaptureRepos } from '../domain/ib/capture';
import type { IbRepos, IbRunRow } from '../domain/ib/repo-types';
import type { CaptureInflight } from './capture-inflight';
import type { VisionNow } from './live-settings';

/** Whether the vision URL and model both have a value (the key is optional). */
export function visionIsSet(v: VisionNow): v is VisionNow & { baseUrl: string; model: string; baseUrlSource: VisionSource; modelSource: VisionSource } {
  return v.baseUrl !== null && v.model !== null && v.baseUrlSource !== 'none' && v.modelSource !== 'none';
}

export type VisionSource = 'settings' | 'env';

export interface VisionInUse {
  model: string;
  modelSource: VisionSource;
  baseUrl: string;
  baseUrlSource: VisionSource;
  keySource: VisionSource | 'none';
}

export type BadExtractEvent =
  | { type: 'bad-extract'; reason: 'http' | 'unparseable' | 'incompatible'; detail: string; vision: VisionInUse }
  | { type: 'bad-extract'; reason: 'empty'; detail: string };

export type CaptureRouteRepos = RepoSurface & VrCaptureRepos & Pick<VrRepos, 'vrRunRepo'> & IbCaptureRepos & Pick<IbRepos, 'ibRunRepo'>;

export interface CaptureRouteDeps {
  repos: CaptureRouteRepos;
  /** the vision URL, model, key and time limit, asked for once at the start of each screenshot's read (`LiveSettings.vision` in production) */
  getVision(): Promise<VisionNow>;
  today(): string;
  fetchImpl?: typeof fetch;
  /** the screenshot reads running now: each routed screenshot is counted from its start to its end, so the VR morning job can wait for it */
  inflight?: CaptureInflight;
}

export type CaptureEvent =
  | { type: 'unknown-run'; id: number }
  | { type: 'run-closed'; runId: number; ticker: string }
  | { type: 'vision-not-configured' }
  | BadExtractEvent
  | { type: 'pin-nomatch'; runId: number; ticker: string }
  | { type: 'pin-skipped'; runId: number; tickers: string[] }
  | { type: 'no-run'; ticker: string; strategy: CaptureStrategy }
  | { type: 'ambiguous'; ticker: string; strategy: CaptureStrategy }
  | { type: 'outcome'; runId: number; ticker: string; outcome: CaptureOutcome }
  | { type: 'vr-outcome'; runId: number; ticker: string; outcome: VrCaptureOutcome }
  | { type: 'ib-outcome'; runId: number; ticker: string; outcome: IbCaptureOutcome };

export type CaptureEventSink = (event: CaptureEvent) => Promise<void>;

export const VISION_TIMEOUT_DETAIL = 'vision timed out';

export type CaptureStrategy = 'mr' | 'vr' | 'ib';

// A screenshot names a run (pinned) or a strategy (match each ticker against that strategy's active runs alone).
export type RouteCaptureRequest = {
  image: { base64: string; mime: string };
  /** the day the screenshot arrived, when that is not today; used wherever `deps.today()` is used */
  receivedOn?: string;
  /** called once with the vision time limit this read starts with, after `getVision` has answered; the queue records it on the read it counts */
  onVision?: (limitMs: number) => void;
} & ({ pinnedRunId: number; strategy?: undefined } | { pinnedRunId: null; strategy: CaptureStrategy });

export type RouteCapture = (req: RouteCaptureRequest, emit: CaptureEventSink) => Promise<void>;

type ExtractArgs = Parameters<typeof extractFills>;

// The timer settles the race first and then aborts the in-flight request.
async function extractWithin(
  images: ExtractArgs[0],
  cfg: ExtractArgs[1],
  fetchImpl: typeof fetch | undefined,
  timeoutMs: number,
): Promise<Awaited<ReturnType<typeof extractFills>>> {
  const controller = new AbortController();
  const inner = fetchImpl ?? globalThis.fetch;
  const signalled = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    inner(input, { ...init, signal: controller.signal })) as typeof fetch;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ ok: false; reason: 'http'; detail: string }>((resolve) => {
    timer = setTimeout(() => {
      resolve({ ok: false, reason: 'http', detail: VISION_TIMEOUT_DETAIL });
      controller.abort();
    }, timeoutMs);
  });
  try {
    return await Promise.race([extractFills(images, cfg, signalled), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// An empty read is about the screenshot, not the setup, so it carries no vision config.
function badExtract(reason: 'http' | 'unparseable' | 'incompatible' | 'empty', detail: string, vision: VisionInUse): BadExtractEvent {
  if (reason === 'empty') return { type: 'bad-extract', reason, detail };
  return { type: 'bad-extract', reason, detail, vision };
}

// A run a screenshot can be taken in for, whatever its strategy.
type Candidate = { kind: 'mr'; id: number; ticker: string; closed: boolean } | { kind: 'vr'; run: VrRunRow } | { kind: 'ib'; run: IbRunRow };

function unreachable(x: never): never {
  throw new Error(`unhandled capture target ${JSON.stringify(x)}`);
}

function candidateId(c: Candidate): number {
  switch (c.kind) {
    case 'mr': return c.id;
    case 'vr':
    case 'ib': return c.run.id;
    default: return unreachable(c);
  }
}

function candidateTicker(c: Candidate): string {
  switch (c.kind) {
    case 'mr': return c.ticker;
    case 'vr':
    case 'ib': return c.run.ticker;
    default: return unreachable(c);
  }
}

// The active runs of one strategy, and of no other.
async function activeCandidates(repos: CaptureRouteRepos, strategy: CaptureStrategy): Promise<Candidate[]> {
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
async function pinnedCandidate(repos: CaptureRouteRepos, id: number): Promise<Candidate | null> {
  const mr = await repos.runRepo.get(id);
  if (mr) return { kind: 'mr', id: mr.id, ticker: mr.ticker, closed: mr.status === 'closed' };
  const vr = await repos.vrRunRepo.get(id);
  if (vr) return { kind: 'vr', run: vr };
  const ib = await repos.ibRunRepo.get(id);
  return ib ? { kind: 'ib', run: ib } : null;
}

// The pin and strategy rules for one screenshot, reported as events in the order
// they happen. A throw (e.g. from a repo) propagates after the earlier events were emitted.
export function makeCaptureRouting(deps: CaptureRouteDeps): RouteCapture {
  const routeCapture: RouteCapture = async (req, emit) => {
    const { image, receivedOn } = req;
    const today = receivedOn ?? deps.today();
    let target: { kind: 'pin'; run: Candidate } | { kind: 'scope'; strategy: CaptureStrategy };
    if (req.pinnedRunId === null) {
      target = { kind: 'scope', strategy: req.strategy };
    } else {
      const run = await pinnedCandidate(deps.repos, req.pinnedRunId);
      if (!run) {
        await emit({ type: 'unknown-run', id: req.pinnedRunId });
        return;
      }
      // A closed mean-reversion or VR run is a record: nothing is read or stored for it. IB pins are unchanged.
      if ((run.kind === 'mr' && run.closed) || (run.kind === 'vr' && run.run.status === 'closed')) {
        await emit({ type: 'run-closed', runId: candidateId(run), ticker: candidateTicker(run) });
        return;
      }
      target = { kind: 'pin', run };
    }

    // The values of this read, taken once: a save made while it runs applies to the next screenshot. The key value goes only into the request; events carry its source.
    const vision = await deps.getVision();
    req.onVision?.(vision.timeoutMs);
    if (!visionIsSet(vision)) {
      await emit({ type: 'vision-not-configured' });
      return;
    }
    const { baseUrl, model } = vision;
    const inUse: VisionInUse = { model, modelSource: vision.modelSource, baseUrl, baseUrlSource: vision.baseUrlSource, keySource: vision.apiKeySource };
    const cfg = {
      baseUrl,
      apiKey: vision.apiKey ?? '',
      model,
      maxTokens: 4096,
      today,
    };
    const extract = await extractWithin([image], cfg, deps.fetchImpl, vision.timeoutMs);
    if (!extract.ok) {
      await emit(badExtract(extract.reason, extract.detail, inUse));
      return;
    }

    // Takes the fills in for one run, by the strategy of the run.
    const takeIn = async (c: Candidate, fills: typeof extract.fills): Promise<CaptureEvent> => {
      const runId = candidateId(c);
      const ticker = candidateTicker(c);
      switch (c.kind) {
        case 'mr':
          return { type: 'outcome', runId, ticker, outcome: await ingestCapture(runId, image, { ...extract, fills }, { repos: deps.repos, today }) };
        case 'vr':
          try {
            return { type: 'vr-outcome', runId, ticker, outcome: await ingestVrCapture(c.run, image, fills, { repos: deps.repos, today }) };
          } catch (e) {
            // Closed during the vision read: the run is a record, nothing was stored.
            if (e instanceof DomainError && e.kind === 'run-closed') return { type: 'run-closed', runId, ticker };
            throw e;
          }
        case 'ib':
          return { type: 'ib-outcome', runId, ticker, outcome: await ingestIbCapture(c.run, image, fills, { repos: deps.repos, today }) };
        default:
          return unreachable(c);
      }
    };

    if (target.kind === 'pin') {
      // pinned mode: book ONLY fills carrying the pinned run's own ticker — one run
      // has exactly one ticker — and tell the user what was ignored.
      const pinned = target.run;
      const pinId = candidateId(pinned);
      const pinTicker = candidateTicker(pinned);
      const own = extract.fills.filter((f: { ticker: string }) => f.ticker === pinTicker);
      const ignored = [...new Set(extract.fills.filter((f: { ticker: string }) => f.ticker !== pinTicker).map((f: { ticker: string }) => f.ticker))];
      if (own.length === 0) {
        await emit({ type: 'pin-nomatch', runId: pinId, ticker: pinTicker });
        return;
      }
      if (ignored.length > 0) {
        await emit({ type: 'pin-skipped', runId: pinId, tickers: ignored });
      }
      await emit(await takeIn(pinned, own));
      return;
    }

    // scoped: each ticker group resolves to exactly one active run of the named strategy;
    // groups without a unique run are skipped with a one-line notice, never abort the rest.
    const groups = new Map<string, typeof extract.fills>();
    for (const fill of extract.fills) {
      const g = groups.get(fill.ticker);
      if (g) g.push(fill);
      else groups.set(fill.ticker, [fill]);
    }
    if (groups.size === 0) {
      await emit(badExtract('empty', 'no fills recognized', inUse));
      return;
    }
    const { strategy } = target;
    const active = await activeCandidates(deps.repos, strategy);
    for (const [ticker, fills] of groups) {
      const matches = active.filter((c) => candidateTicker(c) === ticker);
      if (matches.length === 0) {
        await emit({ type: 'no-run', ticker, strategy });
        continue;
      }
      if (matches.length > 1) {
        await emit({ type: 'ambiguous', ticker, strategy });
        continue;
      }
      await emit(await takeIn(matches[0]!, fills));
    }
  };
  return async (req, emit) => {
    const end = deps.inflight?.begin();
    try {
      await routeCapture(end ? { ...req, onVision: (ms) => { end.setLimit(ms); req.onVision?.(ms) } } : req, emit);
    } finally {
      end?.();
    }
  };
}
