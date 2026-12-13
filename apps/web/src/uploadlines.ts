import { ApiError, NetworkError } from './api';
import type { CaptureConflictDto, CaptureEventDto, CaptureStrategyDto, CaptureOutcomeDto, CapturePendingRowDto, UploadTarget, VisionInUseDto, VrDroppedFillDto } from './api';
import type { IbPendingLabel } from './api.ib.pending.types';
import { errorText, type Translate } from './errortext';

export const VISION_TIMEOUT_DETAIL = 'vision timed out'; // mirrors apps/server/src/wire/capture-route.ts

export type UploadLineTone = 'ok' | 'info' | 'warn' | 'error';
export interface UploadLine { tone: UploadLineTone; depth: 0 | 1 | 2; text: string; href?: string }
export type UploadState = 'waiting' | 'reading' | 'done' | 'failed' | 'unsent';
export interface UploadItem { key: number; file: File; state: UploadState; events?: CaptureEventDto[]; error?: unknown }

type Outcome = Exclude<CaptureOutcomeDto, string>;

const line = (tone: UploadLineTone, depth: 0 | 1 | 2, text: string, href?: string): UploadLine =>
  href === undefined ? { tone, depth, text } : { tone, depth, text, href };

const STRATEGY_NAV_KEYS = { mr: 'navMr', vr: 'navVr', ib: 'navIb' } as const satisfies Record<CaptureStrategyDto, string>;

const strategyLabel = (strategy: CaptureStrategyDto, t: Translate) => t(STRATEGY_NAV_KEYS[strategy]);

const sideText = (side: 'buy' | 'sell', t: Translate) => t(side === 'buy' ? 'orderSideBuy' : 'orderSideSell');

const SOURCE_KEYS = { settings: 'upload.visionSourceSettings', env: 'upload.visionSourceEnv', none: 'upload.visionSourceNone' } as const;

function visionInUseLine(v: VisionInUseDto, t: Translate): UploadLine {
  const source = (s: keyof typeof SOURCE_KEYS) => t(SOURCE_KEYS[s]);
  const params = { model: v.model, modelSource: source(v.modelSource), baseUrl: v.baseUrl, baseUrlSource: source(v.baseUrlSource), keySource: source(v.keySource) };
  return line('info', 1, t('upload.visionInUse', params));
}

function originalErrorLine(detail: string, t: Translate): UploadLine {
  return line('info', 1, t('upload.visionOriginalError', { detail }));
}

const SETUP_KIND_KEYS = {
  http: { main: 'upload.badExtractHttp', advice: 'upload.visionSetupAdvice' },
  incompatible: { main: 'upload.badExtractIncompatible', advice: 'upload.visionIncompatibleAdvice' },
} as const;

function badExtractLines(event: Extract<CaptureEventDto, { type: 'bad-extract' }>, t: Translate): UploadLine[] {
  if (event.reason === 'empty') return [line('error', 0, t('upload.badExtractEmpty'))];
  if (event.reason === 'unparseable') {
    return [line('error', 0, t('upload.badExtractUnparseable', { detail: event.detail })), visionInUseLine(event.vision, t)];
  }
  if (event.reason === 'http' && event.detail === VISION_TIMEOUT_DETAIL) return [line('error', 0, t('upload.visionTimeout'))];
  const keys = SETUP_KIND_KEYS[event.reason];
  return [
    line('error', 0, t(keys.main)),
    visionInUseLine(event.vision, t),
    line('info', 1, t(keys.advice), '#/settings'),
    originalErrorLine(event.detail, t),
  ];
}

function conflictLine(c: CaptureConflictDto, t: Translate): UploadLine {
  const common = { side: sideText(c.side, t), shares: c.shares, ticker: c.ticker, date: c.filledOn, extracted: c.extractedPrice };
  const from = c.grewFrom ?? c.shares;
  if (c.matchedKind === 'pending') {
    const key = c.grewFrom === undefined ? 'upload.conflictPending' : 'upload.conflictGrew';
    return line('warn', 0, t(key, { ...common, id: c.pendingId, dupPrice: c.pendingPrice, from }));
  }
  const params = { ...common, id: c.bookedId, dupPrice: c.bookedPrice, from };
  if (c.correction?.status === 'fill-gone') return line('warn', 0, t('upload.conflictGone', params));
  if (c.several) return line('warn', 0, t('upload.conflictSeveral', { ...params, count: c.several.count, from: c.several.shares }));
  if (c.correction?.status === 'dismissed') {
    return line('info', 0, t(c.grewFrom === undefined ? 'upload.conflictDismissed' : 'upload.conflictGrewDismissed', params));
  }
  return line('warn', 0, t(c.grewFrom === undefined ? 'upload.conflict' : 'upload.conflictGrewBooked', params));
}

function rowLines(r: CapturePendingRowDto, t: Translate): UploadLine[] {
  const lines = [line('ok', 1, t('upload.fillLine', { side: sideText(r.side, t), shares: r.shares, price: r.price, date: r.filledOn }))];
  if (r.detectedFilledOn === null) lines.push(line('warn', 2, t('upload.dateSubstituted', { date: r.filledOn })));
  if (r.dateAfterToday) lines.push(line('warn', 2, t('upload.dateAfterToday', { date: r.filledOn })));
  if (r.needsBucket) lines.push(line('warn', 2, t('upload.needsBucket')));
  if (r.mergeHint) lines.push(line('warn', 2, t('upload.buysSeveral')));
  return lines;
}

// Same order as the bot's capture reply: conflicts, booked-earlier warning, then the pending rows.
function outcomeLines(runId: number, ticker: string, o: Outcome, t: Translate): UploadLine[] {
  const pending = o.pending ?? [];
  const conflicts = o.conflicts ?? [];
  const lines: UploadLine[] = [];
  if (pending.length > 0 && conflicts.length > 0) lines.push(line('warn', 0, t('upload.conflictsHead')));
  for (const c of conflicts) lines.push(conflictLine(c, t));
  if (o.bookedEarlier && pending.length > 0) lines.push(line('warn', 0, t('upload.bookedEarlier')));
  if (pending.length > 0) {
    lines.push(line('ok', 0, t('upload.pendingHead', { ticker, id: runId, count: pending.length }), `#/mr/${runId}?tab=pending`));
    for (const r of pending) lines.push(...rowLines(r, t));
  }
  return lines;
}

/** The most dropped fills the upload result names; the rest are a count. */
const VR_DROPPED_LISTED = 5;

const droppedFillText = (f: VrDroppedFillDto, t: Translate) =>
  t('upload.vrDroppedFill', {
    side: sideText(f.side, t),
    shares: f.shares,
    price: f.price,
    date: f.date,
    order: f.orderPrice === null ? '' : t('upload.vrOrderPart', { price: f.orderPrice }),
    entry: t(`upload.vrEntry${f.kind === 'booked' ? 'Booked' : f.kind === 'waiting' ? 'Waiting' : 'Rejected'}`),
  });

// The VR take-in reports counts, and names the fills its heuristic passes dropped; its rows are on the run's Pending tab.
function vrOutcomeLines(e: Extract<CaptureEventDto, { type: 'vr-outcome' }>, t: Translate): UploadLine[] {
  const params = { ticker: e.ticker, id: e.runId };
  const pendingTab = `#/vr/${e.runId}?tab=pending`;
  if (e.outcome === 'duplicate') return [line('info', 0, t('upload.vrDuplicate', params), pendingTab)];
  const { waiting, dropped, possibleDuplicates, droppedFills = [], setAside = 0 } = e.outcome;
  const lines =
    waiting > 0
      ? [line('ok', 0, t('upload.vrHead', { ...params, count: waiting }), pendingTab)]
      : [line('info', 0, t('upload.vrNothingWaiting', params))];
  if (dropped > 0) {
    lines.push(line('info', 1, t('upload.vrDropped', { count: dropped })));
    for (const f of droppedFills.slice(0, VR_DROPPED_LISTED)) lines.push(line('info', 2, droppedFillText(f, t)));
    if (droppedFills.length > VR_DROPPED_LISTED) lines.push(line('info', 2, t('upload.vrDroppedMore', { count: droppedFills.length - VR_DROPPED_LISTED })));
  }
  if (setAside > 0) lines.push(line('info', 1, t('upload.vrSetAside', { count: setAside }), pendingTab));
  if (possibleDuplicates > 0) lines.push(line('warn', 1, t('upload.vrPossibleDuplicates', { count: possibleDuplicates })));
  return lines;
}

const LABEL_ORDER: IbPendingLabel[] = ['as-expected', 'differs', 'already-booked', 'not-expected', 'no-orders', 'not-checked'];

// The IB take-in is the VR one plus a line saying how the waiting rows stand against the day's orders.
function ibOutcomeLines(e: Extract<CaptureEventDto, { type: 'ib-outcome' }>, t: Translate): UploadLine[] {
  const params = { ticker: e.ticker, id: e.runId };
  const pendingTab = `#/ib/${e.runId}?tab=pending`;
  if (e.outcome === 'duplicate') return [line('info', 0, t('upload.ibDuplicate', params), pendingTab)];
  const { waiting, dropped, possibleDuplicates, labels } = e.outcome;
  const lines =
    waiting > 0
      ? [line('ok', 0, t('upload.ibHead', { ...params, count: waiting }), pendingTab)]
      : [line('info', 0, t('upload.ibNothingWaiting', params))];
  const listed = LABEL_ORDER.filter((label) => labels[label] > 0).map((label) => t(`ib.pendingLabelCount.${label}`, { n: labels[label] }));
  if (listed.length > 0) lines.push(line('info', 1, t('upload.ibLabels', { list: listed.join(', ') })));
  if (dropped > 0) lines.push(line('info', 1, t('upload.ibDropped', { count: dropped })));
  if (possibleDuplicates > 0) lines.push(line('warn', 1, t('upload.ibPossibleDuplicates', { count: possibleDuplicates })));
  return lines;
}

export function captureEventLines(event: CaptureEventDto, t: Translate): UploadLine[] {
  switch (event.type) {
    case 'outcome':
      if (event.outcome === 'duplicate') return [line('info', 0, t('upload.duplicate'))];
      if (event.outcome === 'rejected') return [line('error', 0, t('upload.badExtractEmpty'))];
      return outcomeLines(event.runId, event.ticker, event.outcome, t);
    case 'vr-outcome':
      return vrOutcomeLines(event, t);
    case 'ib-outcome':
      return ibOutcomeLines(event, t);
    case 'bad-extract':
      return badExtractLines(event, t);
    case 'no-run':
      return [line('info', 0, t('upload.noRun', { ticker: event.ticker, strategy: strategyLabel(event.strategy, t) }))];
    case 'ambiguous':
      return [line('info', 0, t('upload.ambiguous', { ticker: event.ticker, strategy: strategyLabel(event.strategy, t) }))];
    case 'run-closed':
      return [line('error', 0, t('upload.runClosed', { id: event.runId, ticker: event.ticker }))];
    case 'not-checked':
      return [line('error', 0, t('upload.notChecked'))];
    case 'pin-nomatch':
      return [line('info', 0, t('upload.pinNomatch', { ticker: event.ticker, id: event.runId }))];
    case 'pin-skipped':
      return [line('info', 0, t('upload.pinSkipped', { tickers: event.tickers.join(', '), id: event.runId }))];
    default: {
      const unhandled: never = event;
      void unhandled;
      return [line('info', 0, t('upload.unknownEvent'))];
    }
  }
}

export function uploadErrorLines(err: unknown, t: Translate): UploadLine[] {
  if (err instanceof NetworkError) return [line('error', 0, t('upload.networkLost'))];
  if (err instanceof ApiError && err.code === 'vision-not-configured') return [line('error', 0, errorText(err, t, 'captureErr'), '#/settings')];
  return [line('error', 0, errorText(err, t, 'captureErr'))];
}

type Result = Pick<UploadItem, 'events' | 'error'> & Partial<Pick<UploadItem, 'state'>>;

/**
 * A file whose answer may differ on a second try: the connection dropped, the server failed or answered
 * something unreadable, the vision call timed out, or the read gave no privacy answer. A refusal the service gave as a reply (4xx) and a
 * missing vision setup would answer the same again.
 */
export function uploadRetryable(item: Result): boolean {
  const err = item.error;
  if (err instanceof NetworkError) return true;
  if (err instanceof ApiError) return err.code !== 'vision-not-configured' && (err.status >= 500 || err.status === 200);
  return (item.events ?? []).some((e) => e.type === 'not-checked' || (e.type === 'bad-extract' && e.reason === 'http' && e.detail === VISION_TIMEOUT_DETAIL));
}

export function uploadItemLines(item: Result, t: Translate): UploadLine[] {
  if (item.state === 'unsent') return [line('info', 0, t('upload.notSent'))];
  if (item.error !== undefined) return uploadErrorLines(item.error, t);
  return (item.events ?? []).flatMap((e) => captureEventLines(e, t));
}

/**
 * "Go to pending" is the primary action when Pending now holds something this upload put there.
 * Fills waiting on a VR or an IB run count only for an upload to that strategy or to that run: the
 * mean-reversion Pending page does not list them.
 */
export function wantsPending(items: Pick<UploadItem, 'events'>[], target: UploadTarget): boolean {
  return items.some((item) =>
    (item.events ?? []).some((e) => {
      if (e.type === 'vr-outcome' || e.type === 'ib-outcome') {
        const strategy = e.type === 'vr-outcome' ? 'vr' : 'ib';
        const forThisTarget = 'runId' in target ? e.runId === target.runId : target.strategy === strategy;
        return forThisTarget && typeof e.outcome !== 'string' && e.outcome.waiting > 0;
      }
      if (e.type !== 'outcome' || typeof e.outcome === 'string') return false;
      if ((e.outcome.pending ?? []).length > 0) return true;
      return (e.outcome.conflicts ?? []).some((c) => c.matchedKind === 'booked' && c.correction?.status === 'open');
    }),
  );
}
