// Typed client for the IB routes under /api/ib (apps/server/src/http/routes/ib*.ts). Same wire rules as api.ts.
import { getToken } from './api';
import { call, type Http } from './api.call';
import type { RunStatus, VisionReviewEntryDto } from './api.types';
import type {
  IbAccept,
  IbCorrectionDto,
  IbCorrectionInput,
  IbCreateInput,
  IbFillDto,
  IbFillInput,
  IbLogCheckDto,
  IbReferenceOutcome,
  IbRunDetailDto,
  IbRunSummaryDto,
  IbSettingsCheckDto,
  IbSettingsDto,
  IbSettleFillInput,
  IbSettleByHandDto,
  IbSettleResultDto,
} from './api.ib.types';
import type { IbSplitEntry } from './api.ib.split.types';
import type { IbConfirmAllResult, IbPendingDto, IbPendingInput } from './api.ib.pending.types';
import type { IbRunCycleDto, IbRunDayDetailDto, IbRunDayDto } from './api.ib.cycles.types';

export type * from './api.ib.types';
export type * from './api.ib.pending.types';
export type * from './api.ib.cycles.types';

export interface IbApi {
  listRuns(): Promise<IbRunSummaryDto[]>;
  createRun(input: IbCreateInput): Promise<{ id: number }>;
  getRun(id: number): Promise<IbRunDetailDto>;
  setStatus(id: number, status: RunStatus): Promise<void>;
  /** What the save would do to the order day's mode; `flip` null (or absent) means nothing to ask. */
  checkSettings(id: number, s: Partial<IbSettingsDto> & { costPpm?: number }): Promise<IbSettingsCheckDto>;
  /** `from` says when a changed reverse threshold applies when the check found a flip: 'now' (resolves `{ resent, delivered }`) or 'next'. A 204 resolves undefined. */
  saveSettings(id: number, s: Partial<IbSettingsDto> & { costPpm?: number }, from?: 'now' | 'next'): Promise<{ resent: boolean; delivered: boolean } | undefined>;
  /** Takes back a reverse-threshold change dated after the order day; nothing is sent. */
  takeBackReverseChange(id: number, date: string): Promise<void>;
  /** Newest first. */
  listCycles(id: number): Promise<IbRunCycleDto[]>;
  /** One page of a cycle's days, newest first, `total` being the cycle's number of days. */
  cycleDays(id: number, seq: number, offset: number, limit?: number): Promise<{ days: IbRunDayDto[]; total: number }>;
  /** The rows, the assumed day and the booked fills of one day of a cycle. */
  cycleDay(id: number, seq: number, date: string): Promise<IbRunDayDetailDto>;
  listFills(id: number): Promise<IbFillDto[]>;
  /**
   * A write that would end the cycle is refused with 409 `ib-cycle-ends` unless `accept.acceptCycleEnd` is that 409's token (the same for corrections,
   * splits, the two settles and a confirm); the token and `acceptCycleEndOn` go into the body when they are strings, `acceptEarlyLoss` when true.
   */
  addFill(id: number, f: IbFillInput, accept?: IbAccept): Promise<{ id: number; alsoIds?: number[] }>;
  updateFill(id: number, fillId: number, f: IbFillInput, accept?: IbAccept): Promise<void>;
  deleteFill(id: number, fillId: number, accept?: IbAccept): Promise<void>;
  listCorrections(id: number): Promise<IbCorrectionDto[]>;
  /** `id` is null when no row was stored: a "no split" for a day on which a split is recorded already only releases the held run. */
  addCorrection(id: number, c: IbCorrectionInput, accept?: IbAccept): Promise<{ id: number | null }>;
  /** Takes back the answer to a recorded split. */
  removeCorrection(id: number, correctionId: number): Promise<void>;
  /**
   * Enters a split by hand: records it and answers it for the run. A day the run answered already is refused with 409 `ib-split-answer-exists`
   * (the body's `answer` is what would be replaced); the same entry with `replaceAnswer` set to that answer's id replaces it. `replaced` is the
   * id of the answer that was replaced, or null.
   */
  enterSplit(id: number, s: IbSplitEntry, accept?: IbAccept): Promise<{ id: number; applied: true; replaced: number | null }>;
  /**
   * The owner's decision about the split he entered (`ownerOn`) and the provider's a few days off: the same split (`merge`) or two splits
   * (`apart`). 409 `ib-split-no-pair` when the pair is gone, 409 `ib-split-merge-conflict` and 422 refusals that name `runs`.
   */
  mergeSplit(id: number, ownerOn: string, action: 'merge' | 'apart', accept?: IbAccept): Promise<void>;
  /** Removes a split entered by hand that no run has answered. */
  removeSplit(id: number, effectiveOn: string, accept?: IbAccept): Promise<void>;
  checkLog(id: number, logId: number): Promise<IbLogCheckDto>;
  /** `sent`: the orders were logged; `delivered`: a chat got them. */
  resend(id: number): Promise<{ logId: number; sent: boolean; delivered: boolean }>;
  /** Tries to store the day's pre-market price for provisional orders; `resent` says whether the changed orders were logged, `delivered` whether a chat got them. */
  fetchReference(id: number): Promise<{ outcome: IbReferenceOutcome; resent: boolean; delivered: boolean }>;
  /** "Filled as assumed": books what is assumed for every unflagged assumed day up to `through`. */
  settleAsAssumed(id: number, through: string, accept?: IbAccept): Promise<IbSettleResultDto>;
  /** "Edit and book": books these fills, possibly none, as the fills of the assumed day `date`. */
  settleByHand(id: number, date: string, fills: IbSettleFillInput[], accept?: IbAccept): Promise<IbSettleByHandDto>;
  /** The screenshot fills waiting on the run, oldest day first. */
  listPending(id: number): Promise<IbPendingDto[]>;
  updatePending(id: number, pendingId: number, input: IbPendingInput): Promise<void>;
  /**
   * Books the waiting row. The body says what the page shows of it (`seen`: its label, the kind of the order it matches, whether it is marked as a
   * possible duplicate); the server refuses with `ib-pending-changed` when the row reads otherwise now. `resent` says whether the changed orders were logged, `delivered` whether a chat got them.
   * `keepImage` asks the server to keep the screenshot for review; it is sent only when true.
   */
  confirmPending(
    id: number,
    row: Pick<IbPendingDto, 'id' | 'label' | 'bookKind' | 'dupPrice'>,
    keepImage?: boolean,
    accept?: IbAccept,
  ): Promise<{ fillId: number; resent: boolean; delivered: boolean }>;
  /** `keepImage` asks the server to keep the screenshot for review; it is sent only when true. */
  rejectPending(id: number, pendingId: number, keepImage?: boolean): Promise<void>;
  confirmAllPending(id: number, accept?: IbAccept): Promise<IbConfirmAllResult>;
  /**
   * Takes back the run's newest settle (`lastSettle.id` of the run detail): its fills are deleted and its days run on assumed fills again. `resent` says
   * whether the changed orders were logged, `delivered` whether a chat got them. 404, 409 `ib-settle-not-latest` / `ib-settle-has-later`, 422 `ib-cycle-closed`, `ib-undo-ends-cycle` or a books code.
   */
  undoSettle(id: number, settleId: number): Promise<{ days: string[]; fills: number; resent: boolean; delivered: boolean }>;
  /** The screenshots kept for review, newest first, with what was read against what was booked. */
  listVisionReviews(): Promise<VisionReviewEntryDto[]>;
  /** Deletes a kept screenshot and its record; an unknown capture is 404 `not-found`. */
  deleteVisionReview(captureId: number): Promise<void>;
}

const SETTING_KEYS = [
  'splits',
  'poolCents',
  'volatilityPpm',
  'takeProfitPpm',
  'takeProfitType',
  'acceptancePpm',
  'firstBigPpm',
  'midBigPpm',
  'ladderCoverPpm',
  'ladderMaxRows',
  'compounding',
  'reverseAboveTenths',
  'reverseOnPrice',
  'costPpm',
] as const;

function createBody(input: IbCreateInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: input.name.trim(),
    ticker: input.ticker.trim().toUpperCase(),
    poolCents: input.poolCents,
  };
  for (const key of SETTING_KEYS) if (input[key] !== undefined) body[key] = input[key];
  return body;
}

// `reverseAboveTenths` and `reverseOnPrice` go only when given (null clears the threshold); `reverseFrom` only when the owner chose.
function settingsBody(s: Partial<IbSettingsDto> & { costPpm?: number }, from?: 'now' | 'next'): Record<string, unknown> {
  const body: Record<string, unknown> = Object.fromEntries(SETTING_KEYS.filter((key) => s[key] !== undefined).map((key) => [key, s[key]]));
  if (from !== undefined) body.reverseFrom = from;
  return body;
}

// A fill without its date, which the settle route takes from its address.
function settleFillBody(f: IbSettleFillInput): Record<string, unknown> {
  const body: Record<string, unknown> = { side: f.side, shares: f.shares, price: f.price };
  if (f.fee !== undefined && f.fee !== '') body.fee = f.fee;
  if (f.orderKind !== undefined) body.orderKind = f.orderKind;
  if (f.afterClose !== undefined) body.afterClose = f.afterClose;
  return body;
}

// What a write carries of the owner's acceptances: the token and the day when strings, the early-loss and rebook flags only when true, the day's other fills when given.
function acceptBody(accept?: IbAccept): Record<string, unknown> {
  return {
    ...(typeof accept?.acceptCycleEnd === 'string' ? { acceptCycleEnd: accept.acceptCycleEnd } : {}),
    ...(typeof accept?.acceptCycleEndOn === 'string' ? { acceptCycleEndOn: accept.acceptCycleEndOn } : {}),
    ...(accept?.acceptEarlyLoss === true ? { acceptEarlyLoss: true } : {}),
    ...(accept?.rebookLater === true ? { rebookLater: true } : {}),
    ...(accept?.alsoFills !== undefined && accept.alsoFills.length > 0 ? { alsoFills: accept.alsoFills.map(settleFillBody) } : {}),
  };
}

function fillBody(f: IbFillInput): Record<string, unknown> {
  return { ...settleFillBody(f), filledOn: f.filledOn };
}

// The order kind goes when given (null clears it); a blank fee is left out.
function pendingBody(p: IbPendingInput): Record<string, unknown> {
  const body: Record<string, unknown> = { side: p.side, shares: p.shares, price: p.price, filledOn: p.filledOn };
  if (p.fee !== undefined && p.fee !== '') body.fee = p.fee;
  if (p.orderKind !== undefined) body.orderKind = p.orderKind;
  return body;
}

export function createIbApi(http: Http, opts: { getToken: () => string | null } = { getToken }): IbApi {
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const out: Record<string, string> = { ...extra };
    const token = opts.getToken();
    if (token) out.Authorization = `Bearer ${token}`;
    return out;
  };
  const get = <T>(url: string): Promise<T> => call<T>(http, url, { headers: headers() });
  const send = <T>(method: string, url: string, body?: unknown): Promise<T> =>
    call<T>(http, url, {
      method,
      headers: headers({ 'content-type': 'application/json' }),
      body: JSON.stringify(body ?? {}),
    });
  const base = (id: number) => `/api/ib/runs/${id}`;

  return {
    listRuns: () => get<IbRunSummaryDto[]>('/api/ib/runs'),
    createRun: (input) => send<{ id: number }>('POST', '/api/ib/runs', createBody(input)),
    getRun: (id) => get<IbRunDetailDto>(base(id)),
    setStatus: (id, status) => send<unknown>('PATCH', base(id), { status }).then(() => undefined),
    checkSettings: (id, s) => send<IbSettingsCheckDto>('POST', `${base(id)}/settings/check`, settingsBody(s)),
    saveSettings: (id, s, from) =>
      send<{ resent?: unknown; delivered?: unknown } | undefined>('POST', `${base(id)}/settings`, settingsBody(s, from)).then((res) =>
        typeof res?.resent === 'boolean' ? { resent: res.resent, delivered: res.delivered === true } : undefined,
      ),
    takeBackReverseChange: (id, date) => send<unknown>('DELETE', `${base(id)}/reverse-changes/${date}`).then(() => undefined),
    listCycles: (id) => get<IbRunCycleDto[]>(`${base(id)}/cycles`),
    cycleDays: (id, seq, offset, limit) =>
      get<{ days: IbRunDayDto[]; total: number }>(`${base(id)}/cycles/${seq}/days?offset=${offset}${limit === undefined ? '' : `&limit=${limit}`}`),
    cycleDay: (id, seq, date) => get<IbRunDayDetailDto>(`${base(id)}/cycles/${seq}/days/${encodeURIComponent(date)}`),
    listFills: (id) => get<IbFillDto[]>(`${base(id)}/fills`),
    addFill: (id, f, accept) => send<{ id: number; alsoIds?: number[] }>('POST', `${base(id)}/fills`, { ...fillBody(f), ...acceptBody(accept) }),
    updateFill: (id, fillId, f, accept) =>
      send<unknown>('PUT', `${base(id)}/fills/${fillId}`, { ...fillBody(f), ...acceptBody(accept) }).then(() => undefined),
    deleteFill: (id, fillId, accept) => send<unknown>('DELETE', `${base(id)}/fills/${fillId}`, acceptBody(accept)).then(() => undefined),
    listCorrections: (id) => get<IbCorrectionDto[]>(`${base(id)}/corrections`),
    addCorrection: (id, c, accept) => send<{ id: number | null }>('POST', `${base(id)}/corrections`, { ...c, ...acceptBody(accept) }),
    removeCorrection: (id, correctionId) => send<unknown>('DELETE', `${base(id)}/corrections/${correctionId}`).then(() => undefined),
    enterSplit: (id, s, accept) => send<{ id: number; applied: true; replaced: number | null }>('POST', `${base(id)}/splits`, { ...s, ...acceptBody(accept) }),
    mergeSplit: (id, ownerOn, action, accept) =>
      send<unknown>('POST', `${base(id)}/splits/${ownerOn}/merge`, { action, ...acceptBody(accept) }).then(() => undefined),
    removeSplit: (id, effectiveOn, accept) => send<unknown>('DELETE', `${base(id)}/splits/${effectiveOn}`, acceptBody(accept)).then(() => undefined),
    checkLog: (id, logId) => get<IbLogCheckDto>(`${base(id)}/log/${logId}/check`),
    resend: (id) => send<{ logId: number; sent: boolean; delivered: boolean }>('POST', `${base(id)}/resend`, {}),
    fetchReference: (id) => send<{ outcome: IbReferenceOutcome; resent: boolean; delivered: boolean }>('POST', `${base(id)}/reference`, {}),
    settleAsAssumed: (id, through, accept) => send<IbSettleResultDto>('POST', `${base(id)}/assumed`, { through, ...acceptBody(accept) }),
    settleByHand: (id, date, fills, accept) =>
      send<IbSettleByHandDto>('PUT', `${base(id)}/assumed/${date}`, { fills: fills.map(settleFillBody), ...acceptBody(accept) }),
    listPending: (id) => get<IbPendingDto[]>(`${base(id)}/pending`),
    updatePending: (id, pendingId, input) =>
      send<unknown>('PUT', `${base(id)}/pending/${pendingId}`, pendingBody(input)).then(() => undefined),
    confirmPending: (id, row, keepImage, accept) =>
      send<{ fillId: number; resent: boolean; delivered: boolean }>('POST', `${base(id)}/pending/${row.id}/confirm`, {
        seen: { label: row.label, kind: row.bookKind, marked: row.dupPrice !== null },
        ...(keepImage === true ? { keepImage: true } : {}),
        ...acceptBody(accept),
      }),
    rejectPending: (id, pendingId, keepImage) =>
      send<unknown>('POST', `${base(id)}/pending/${pendingId}/reject`, keepImage === true ? { keepImage: true } : undefined).then(() => undefined),
    confirmAllPending: (id, accept) => send<IbConfirmAllResult>('POST', `${base(id)}/pending/confirm-all`, acceptBody(accept)),
    undoSettle: (id, settleId) => send<{ days: string[]; fills: number; resent: boolean; delivered: boolean }>('DELETE', `${base(id)}/settles/${settleId}`),
    listVisionReviews: () => get<{ entries: VisionReviewEntryDto[] }>('/api/ib/vision-reviews').then((r) => r.entries),
    deleteVisionReview: (captureId) => send<unknown>('DELETE', `/api/ib/vision-reviews/${captureId}`).then(() => undefined),
  };
}

export const ibApi = createIbApi((url, init) => fetch(url, init));
