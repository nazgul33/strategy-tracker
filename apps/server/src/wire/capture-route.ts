import { DomainError } from '@st/core';
import type { RawFill } from '@st/ingest';

import { ingestMrCapture } from '../domain/mr/booking';
import type { CaptureOutcome } from '../domain/mr/booking';
import type { RepoSurface } from '../domain/repo-types';
import { ingestVrCapture } from '../domain/vr/capture';
import type { VrCaptureOutcome, VrCaptureRepos } from '../domain/vr/capture';
import type { VrRepos } from '../domain/vr/repo-types';
import { ingestIbCapture } from '../domain/ib/capture';
import type { IbCaptureOutcome, IbCaptureRepos } from '../domain/ib/capture';
import type { IbRepos } from '../domain/ib/repo-types';
import type { RunBrokerRepo } from '../domain/broker/repo-types';
import { sha256 } from '../domain/hash';
import type { IntakeCall } from '../domain/capture-reads';
import type { CallRecordRepos, NewVisionCall } from '../domain/vision-records-types';
import type { CaptureInflight } from './capture-inflight';
import { checkedImage } from './capture-mask';
import { extractWithin } from './capture-route-extract';
import { otherTickerReads, readCall } from './capture-route-record';
import { accountRunEvent, activeCandidates, candidateId, candidateTicker, pinnedCandidate, unreachable } from './capture-route-candidates';
import type { Candidate } from './capture-route-candidates';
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

export type CaptureRouteRepos = RepoSurface & VrCaptureRepos & Pick<VrRepos, 'vrRunRepo'> & IbCaptureRepos & Pick<IbRepos, 'ibRunRepo'> & CallRecordRepos & { runBrokerRepo?: Pick<RunBrokerRepo, 'accountRuns'> };

export interface CaptureRouteDeps {
  repos: CaptureRouteRepos;
  /** the vision URL, model, key and time limit, asked for once at the start of each screenshot's read (`LiveSettings.vision` in production) */
  getVision(): Promise<VisionNow>;
  today(): string;
  fetchImpl?: typeof fetch;
  /** the screenshot reads running now: each routed screenshot is counted from its start to its end, so the VR morning job can wait for it */
  inflight?: CaptureInflight;
  /** Writes the record of one vision call and answers its id; the repository's `visionCallRepo.insert` when absent. */
  recordCall?(c: NewVisionCall): Promise<number>;
  /** Screenshots are masked before they are stored: the top 18% is blacked out when the read says an account is shown, and a read with no privacy answer or an image that cannot be decoded is refused (`not-checked`). Every caller says it: production says true (`captureRouteDepsOf`); only tests of other things say false. */
  maskScreenshots: boolean;
}

export type CaptureEvent =
  | { type: 'unknown-run'; id: number }
  | { type: 'run-closed'; runId: number; ticker: string }
  | { type: 'account-run'; runId: number; ticker: string; platform: string }
  | { type: 'vision-not-configured' }
  | BadExtractEvent
  | { type: 'not-checked' }
  | { type: 'pin-nomatch'; runId: number; ticker: string }
  | { type: 'pin-skipped'; runId: number; tickers: string[] }
  | { type: 'no-run'; ticker: string; strategy: CaptureStrategy }
  | { type: 'ambiguous'; ticker: string; strategy: CaptureStrategy }
  | { type: 'outcome'; runId: number; ticker: string; outcome: CaptureOutcome }
  | { type: 'vr-outcome'; runId: number; ticker: string; outcome: VrCaptureOutcome }
  | { type: 'ib-outcome'; runId: number; ticker: string; outcome: IbCaptureOutcome };

export type CaptureEventSink = (event: CaptureEvent) => Promise<void>;

export type CaptureStrategy = 'mr' | 'vr' | 'ib';

// A screenshot names a run (pinned) or a strategy (match each ticker against that strategy's active runs alone).
export type RouteCaptureRequest = {
  image: { base64: string; mime: string };
  /** the day the screenshot arrived, when that is not today; used wherever `deps.today()` is used */
  receivedOn?: string;
  /** called once with the vision time limit this read starts with, after `getVision` has answered; the queue records it on the read it counts */
  onVision?: (limitMs: number) => void;
  /** where the screenshot came from, for its call record; the Telegram bot when absent */
  source?: 'telegram' | 'web';
  /** Set for a photo that was masked when it arrived (the Telegram queue): it is stored as it is and the read's answer is not applied again; the value says whether the top band was applied then. Left out: the read masks it. */
  arrivedMasked?: boolean;
  /** The SHA-256 of the screenshot as it arrived (before any masking): the hash the read call and the capture carry, so a screenshot sent again is found whatever the model's answer was. Left out: the core hashes `image`. */
  imageHash?: string;
} & ({ pinnedRunId: number; strategy?: undefined } | { pinnedRunId: null; strategy: CaptureStrategy });

export type RouteCapture = (req: RouteCaptureRequest, emit: CaptureEventSink) => Promise<void>;

// An empty read is about the screenshot, not the setup, so it carries no vision config.
function badExtract(reason: 'http' | 'unparseable' | 'incompatible' | 'empty', detail: string, vision: VisionInUse): BadExtractEvent {
  if (reason === 'empty') return { type: 'bad-extract', reason, detail };
  return { type: 'bad-extract', reason, detail, vision };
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
      // An account run gets its fills from its broker: no screenshot is read for it.
      const refused = await accountRunEvent(deps.repos, run);
      if (refused) return emit(refused);
      target = { kind: 'pin', run };
    }

    // The values of this read, taken once: a save made while it runs applies to the next screenshot. The key value goes only into the request; events carry its source.
    const vision = await deps.getVision();
    req.onVision?.(vision.timeoutMs);
    // The record of the call: its strategy and run are the pinned run's, or the scope's strategy (no run).
    const scope = target.kind === 'pin'
      ? { strategy: target.run.kind, runId: candidateId(target.run) }
      : { strategy: target.strategy, runId: null };
    const arrivedHash = req.imageHash ?? await sha256(new TextEncoder().encode(image.base64));
    const record = { source: req.source ?? 'telegram', ...scope, imageHash: arrivedHash };
    const recordCall = deps.recordCall ?? ((c: NewVisionCall) => deps.repos.visionCallRepo.insert(c));
    // A call that read nothing is not worth losing the owner's specific answer for: when its record cannot be written, that is logged.
    const recordQuietly = async (c: NewVisionCall): Promise<void> => {
      try {
        await recordCall(c);
      } catch (e) {
        console.error('[capture] recording the vision call failed:', e instanceof Error ? e.message : String(e));
      }
    };
    if (!visionIsSet(vision)) {
      await recordQuietly(readCall(record, vision.model ?? 'none', null, 0));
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
    const startedAt = Date.now();
    const extract = await extractWithin([image], cfg, deps.fetchImpl, vision.timeoutMs);
    // One record per call, whatever its outcome and before anything is routed; the capture rows and reads of its fills point at it.
    // A failed read is answered whether or not its record could be written; a good one is not taken in without it (nothing could point at it).
    const ms = Date.now() - startedAt;
    if (!extract.ok) {
      await recordQuietly(readCall(record, model, extract, ms));
      await emit(badExtract(extract.reason, extract.detail, inUse));
      return;
    }
    // What may be kept of the screenshot: the masked image, or nothing. A refusal is recorded as an unparseable read, as the mask call records it.
    const kept = await checkedImage(image, extract.accountShown, { on: deps.maskScreenshots, arrivedMasked: req.arrivedMasked });
    const callRow = readCall(record, model, extract, ms);
    const callId = await recordCall(kept.ok ? callRow : { ...callRow, outcome: 'unparseable', detail: kept.detail, fills: 0, invalid: 0 });
    if (!kept.ok) {
      await emit({ type: 'not-checked' });
      return;
    }
    const stored = kept.image;
    // A capture of this image notes that a band was applied to it, in the statement that creates it; when bytes are written for a capture that already exists, its flag follows them (a repeat that keeps the first bytes leaves it).
    const { captureRepo, captureImageRepo } = deps.repos;
    const repos: CaptureRouteRepos = {
      ...deps.repos,
      captureRepo: kept.masked ? { ...captureRepo, insert: (c) => captureRepo.insert({ ...c, masked: true }) } : captureRepo,
      captureImageRepo: {
        ...captureImageRepo,
        insertIgnore: async (row) => {
          const written = await captureImageRepo.insertIgnore(row);
          if (written) await captureRepo.setMasked(row.captureId, kept.masked);
          return written;
        },
      },
    };
    const positions = new Map<RawFill, number>(extract.fills.map((f, i) => [f, i]));
    const positionOf = (f: RawFill): number => {
      const at = positions.get(f);
      if (at === undefined) throw new Error('a fill that is not one the read returned');
      return at;
    };
    // Fills no capture took are recorded as reads of their own.
    const recordOthers = async (fills: readonly RawFill[]): Promise<void> => {
      if (fills.length > 0) await deps.repos.captureReadRepo.insertMany(otherTickerReads(fills, { id: callId, positionOf }));
    };

    // Takes the fills in for one run, by the strategy of the run. `resent` says the screenshot was refused as one this run has already taken in:
    // a resend writes no reads, and the fills no capture took are not written for it either.
    const takeIn = async (c: Candidate, fills: typeof extract.fills): Promise<{ event: CaptureEvent; resent: boolean }> => {
      const runId = candidateId(c);
      const ticker = candidateTicker(c);
      let resent = false;
      const call: IntakeCall = { id: callId, positionOf, markResent: () => { resent = true; } };
      const event = await takeInEvent(c, fills, call, runId, ticker);
      return { event, resent };
    };
    const takeInEvent = async (c: Candidate, fills: typeof extract.fills, call: IntakeCall, runId: number, ticker: string): Promise<CaptureEvent> => {
      switch (c.kind) {
        case 'mr':
          return { type: 'outcome', runId, ticker, outcome: await ingestMrCapture(runId, stored, { ...extract, fills }, { repos, today, call, imageHash: arrivedHash }) };
        case 'vr':
          try {
            return { type: 'vr-outcome', runId, ticker, outcome: await ingestVrCapture(c.run, stored, fills, { repos, today, call, imageHash: arrivedHash }) };
          } catch (e) {
            // Closed during the vision read: the run is a record, nothing was stored.
            if (e instanceof DomainError && e.kind === 'run-closed') return { type: 'run-closed', runId, ticker };
            throw e;
          }
        case 'ib':
          return { type: 'ib-outcome', runId, ticker, outcome: await ingestIbCapture(c.run, stored, fills, { repos, today, call, imageHash: arrivedHash }) };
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
      const others = extract.fills.filter((f: { ticker: string }) => f.ticker !== pinTicker);
      const ignored = [...new Set(others.map((f: { ticker: string }) => f.ticker))];
      if (own.length === 0) {
        await recordOthers(others);
        await emit({ type: 'pin-nomatch', runId: pinId, ticker: pinTicker });
        return;
      }
      if (ignored.length > 0) await emit({ type: 'pin-skipped', runId: pinId, tickers: ignored });
      const taken = await takeIn(pinned, own);
      if (!taken.resent) await recordOthers(others);
      await emit(taken.event);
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
    const active = await activeCandidates(deps.repos, strategy, await deps.repos.runBrokerRepo?.accountRuns());
    // The groups no run took are recorded once the others were taken in, unless every group that was taken in was a resend (a screenshot
    // whose groups have no run at all has no claim to tell: it is recorded again).
    const untaken: RawFill[] = [];
    const takenIn: boolean[] = [];
    for (const [ticker, fills] of groups) {
      const matches = active.filter((c) => candidateTicker(c) === ticker);
      if (matches.length === 0) {
        untaken.push(...fills);
        await emit({ type: 'no-run', ticker, strategy });
        continue;
      }
      if (matches.length > 1) {
        untaken.push(...fills);
        await emit({ type: 'ambiguous', ticker, strategy });
        continue;
      }
      const taken = await takeIn(matches[0]!, fills);
      takenIn.push(taken.resent);
      await emit(taken.event);
    }
    if (!(takenIn.length > 0 && takenIn.every((r) => r))) await recordOthers(untaken);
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
