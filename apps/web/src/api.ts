// Typed client for the Hono JSON API (apps/server/src/http). Bigint fields
// arrive as decimal *strings* (jsonBig), cents/fees as numbers. Prices and
// fees the client *sends* are USD strings ("12.34"), parsed via ./usd (which wraps @st/core).
import { ApiError, call, LOGIN_URL, type Http } from './api.call';
import { getToken } from './api.session';
import type { CaptureEventDto, UploadTarget } from './api.captures.types';
import type { NoticePageDto } from './api.notices';
import type { PendingEditInput } from './api.mr.pending.types';
import type { MrViewAnswerWire, PressBodyWire, PressResultWire } from './api.pendingview.types';
import { simConfigBody } from './api.mr.sim';
import type {
  CreateRunInput,
  FillDto,
  ManualFillInput,
  MoveFillsInput,
  MoveFillsResult,
  NotificationDto,
  OrderDto,
  PriceHistoryDto,
  RunDetailDto,
  RunDto,
  RunStatus,
  SettingsDto,
  VisionModelsDto,
  VisionTestDto,
  VisionTestInput,
  SimDetailDto,
  SimInput,
  SimRunDto,
  SimUpdateInput,
  VisionReviewEntryDto,
  VisionSampleReadsDto,
  MaskRectDto,
  VisionPeriod,
  VisionSummaryDto,
  VisionStrategy,
} from './api.types';
import type { FailedRunDto, NoOrdersRunDto, RefusedRunDto, TodayAnswerDto } from './api.splitpause.types';

export type * from './api.types';
export type * from './api.notices';
export type * from './api.captures.types';
export { ApiError, NetworkError, type ApiErrorCode, type Http } from './api.call';
export { getToken, setToken } from './api.session';
export { usdOrNull, usdFeeOrNull, ungroupUsd, usdToCents } from './usd';

// --------------------------------------------------------------------- api
/** PUT body for editing a booked fill (buy-only server-side). The route requires
 * `feeCents` on the wire: an integer >= 0, or null = recompute the fee from the
 * run's cost ppm; the client normalizes an omitted value to null (auto-fee).
 * `filledOn` is an optional new trade date (ISO YYYY-MM-DD). */
export interface FillUpdatePayload {
  qty: number;
  priceCents: number;
  feeCents?: number | null;
  filledOn?: string;
}

export interface Api {
  login(password: string): Promise<string>;
  listRuns(): Promise<RunDto[]>;
  createRun(input: CreateRunInput): Promise<{ id: number; poolCents: number }>;
  getRun(id: number): Promise<RunDetailDto>;
  /** A Resume answers what became of today's orders; a 409 `split-unanswered` (its body carries `split`) refuses it. */
  setRunStatus(id: number, status: RunStatus): Promise<TodayAnswerDto | undefined>;
  /** `refused`: the runs a bulk Resume left paused, their split not being answered; `failed`: those it could not resume. */
  bulkSetRunStatus(ids: number[], status: RunStatus): Promise<{ updated: number; refused: RefusedRunDto[]; failed: FailedRunDto[]; noOrders: NoOrdersRunDto[] }>;
  /** Sets the pool to `amountCents` if it still is `fromPoolCents`; a pool changed meanwhile is a 409 `pool-changed` (its body carries `poolCents`). */
  setPool(id: number, amountCents: number, fromPoolCents: number): Promise<void>;
  setGaps(id: number, input: { buyGapPpm: number; sellGapPpm: number; cutLossPpm: number }): Promise<void>;
  priceHistory(id: number, start?: string, to?: string): Promise<PriceHistoryDto>;
  listOrders(id: number, date?: string): Promise<OrderDto[]>;
  cancelOrder(runId: number, orderId: number, reason: string): Promise<void>;
  listFills(id: number): Promise<FillDto[]>;
  listNotifications(id: number): Promise<NotificationDto[]>;
  /** The global notice feed, newest first; `before` is the previous page's `nextBefore`. */
  listNotices(before?: number): Promise<NoticePageDto>;
  addManualFill(runId: number, fill: ManualFillInput): Promise<void>;
  updateFill(runId: number, fillId: number, body: FillUpdatePayload): Promise<{ ok: true; deltaCents: number }>;
  deleteFill(runId: number, fillId: number): Promise<{ ok: true; deletedFillId: number; deltaCents: number }>;
  /** Re-point the ticked fills of one bucket to another (books only): 200 `{ok,moved,deltaCents}`, 422 refusal code. */
  moveFills(runId: number, body: MoveFillsInput): Promise<MoveFillsResult>;
  /** Recompute run state from booked fills: 200 `{ok:true,deltaCents,fillCount}`,
   * 404 `no-run`, 422 domain error kind. */
  recalcRun(runId: number): Promise<{ ok: true; deltaCents: number; fillCount: number }>;
  triggerMorning(): Promise<string>;
  rejectPending(id: number, keepImage?: boolean): Promise<void>;
  /** The pending review of every MR run with a waiting row or an open correction, group by group; `runId` keeps one run. */
  pendingView(runId?: number): Promise<MrViewAnswerWire>;
  /** The press of "Confirm checked" for one MR run: 404 `not found`, 422 `invalid-body`, 409 `run-closed`; a refused or stale day is inside the 200. */
  confirmChecked(runId: number, body: PressBodyWire): Promise<PressResultWire>;
  /** Stores an edit of a waiting row (204): 404 `not-found`, 409 `not-pending` | `run-closed`, 422 `invalid-*`. */
  updatePending(id: number, input: PendingEditInput): Promise<void>;
  /** The strategy's kept screenshots with the fills decided from them, newest first (one route for mr, ib and vr). */
  listVisionReviews(strategy: VisionStrategy): Promise<VisionReviewEntryDto[]>;
  /** The accuracy summary of a strategy's reads made in the last 7, 30 or 90 days or ever (the server counts back from its own clock). */
  visionSummary(strategy: VisionStrategy, period: VisionPeriod): Promise<VisionSummaryDto>;
  /** Deletes a kept screenshot's image only (the reads and decisions stay); 404 `not-found` when not kept, 409 `sample-marked` while it is a test sample, 409 `rows-waiting` while a fill of it still waits. */
  deleteVisionReview(captureId: number): Promise<void>;
  /** The reads of the call behind a screenshot, with their decisions, for the test-sample popup; 404 `not-found` without an image. */
  visionSampleReads(captureId: number): Promise<VisionSampleReadsDto>;
  /** Marks a screenshot as a test sample with the chosen reads as its expected fills (and keeps its image); 400 `invalid-reads`. */
  markVisionSample(captureId: number, reads: number[]): Promise<void>;
  /** Removes the sample mark (the image stays); 404 `not-found` when it is not marked. */
  unmarkVisionSample(captureId: number): Promise<void>;
  /** Blacks out rectangles (in image pixels) and replaces the stored image; 400 `invalid-rects`, 422 `undecodable`. */
  maskVisionImage(captureId: number, rects: MaskRectDto[]): Promise<void>;
  /** `<img src>` for a stored screenshot. Raw bytes, so it never goes through `call()`. */
  captureImageUrl(captureId: number): string;
  dismissCorrection(id: number): Promise<void>;
  getSettings(): Promise<SettingsDto>;
  /**
   * 400 `invalid visionTimeoutSec` when the limit is not a whole number from `MIN_VISION_TIMEOUT_SEC` to `MAX_VISION_TIMEOUT_SEC` (`@st/core`), 400 `invalid barTickers` when the text is
   * not a list of up to 20 tickers; nothing is saved then. `barTickers` is the text typed, which the server parses.
   */
  saveSettings(values: Partial<Pick<SettingsDto, 'visionBaseUrl' | 'visionModel' | 'digestLang' | 'visionTimeoutSec'>> & {
    /** '' keeps the stored key, null removes it. */
    visionApiKey?: string | null;
    barTickers?: string;
  }): Promise<void>;
  /** Tests the vision API with the typed values (saved or not); nothing is saved. A failure of the API is a 200 with `ok: false`. */
  testVision(values: VisionTestInput): Promise<VisionTestDto>;
  /** The vision server's model names, asked with the typed URL and key (saved or not); nothing is saved. A failure of the API is a 200 with `ok: false`. */
  listVisionModels(values: Pick<VisionTestInput, 'visionBaseUrl' | 'visionApiKey'>): Promise<VisionModelsDto>;
  runSim(input: SimInput): Promise<{ id: number; dayCount: number }>;
  /** Apply: recompute a draft in place. 409 `sim-finalized` once saved, 404 when unknown. */
  updateSimRun(id: number, input: SimUpdateInput): Promise<{ id: number; dayCount: number }>;
  /** Save: put a draft into the append-only history (204). 409 `sim-finalized` if already saved. */
  saveSimRun(id: number): Promise<void>;
  /** Discard: delete a draft (204). 409 `sim-finalized` for a saved sim. */
  deleteSimRun(id: number): Promise<void>;
  listSimRuns(): Promise<SimRunDto[]>;
  getSimRun(id: number): Promise<SimDetailDto>;
  /** Multipart upload of one screenshot; `target` names one run, or every active run of one strategy. */
  uploadCapture(file: File, target: UploadTarget): Promise<CaptureEventDto[]>;
}

export function createApi(http: Http, opts: { getToken: () => string | null } = { getToken }): Api {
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

  return {
    login: (password) =>
      send<{ token: string }>('POST', LOGIN_URL, { password }).then((r) => r.token),
    listRuns: () => get<RunDto[]>('/api/mr/runs'),
    createRun: (input) => {
      const body: Record<string, unknown> = {
        name: input.name.trim(),
        ticker: input.ticker.trim().toUpperCase(),
        costPpm: input.costPpm,
        poolCents: input.poolCents,
      };
      if (input.buyGapPpm !== undefined) body.buyGapPpm = input.buyGapPpm;
      if (input.sellGapPpm !== undefined) body.sellGapPpm = input.sellGapPpm;
      if (input.cutLossPpm !== undefined) body.cutLossPpm = input.cutLossPpm;
      if (input.bucketCount !== undefined) body.params = { bucketCount: input.bucketCount };
      if (input.seed !== undefined) body.seed = input.seed;
      if (input.brokerAccountId !== undefined) body.brokerAccountId = input.brokerAccountId;
      return send<{ id: number; poolCents: number }>('POST', '/api/mr/runs', body);
    },
    getRun: (id) => get<RunDetailDto>(`/api/mr/runs/${id}`),
    setRunStatus: (id, status) => send<{ today?: TodayAnswerDto }>('PATCH', `/api/mr/runs/${id}`, { status }).then((r) => r.today),
    bulkSetRunStatus: (ids, status) =>
      send<{ updated: number; refused?: RefusedRunDto[]; failed?: FailedRunDto[]; noOrders?: NoOrdersRunDto[] }>('POST', '/api/mr/runs/bulk-status', { ids, status })
        .then((r) => ({ updated: r.updated, refused: r.refused ?? [], failed: r.failed ?? [], noOrders: r.noOrders ?? [] })),
    setPool: (id, amountCents, fromPoolCents) => send<{ ok: true }>('POST', `/api/mr/runs/${id}/pool`, { amountCents, fromPoolCents }).then(() => undefined),
    setGaps: (id, input) => send<{ ok: true }>('POST', `/api/mr/runs/${id}/gaps`, input).then(() => undefined),
    priceHistory: (id, start, to) => {
      const q = new URLSearchParams();
      if (start) q.set('start', start);
      if (to) q.set('to', to);
      return get<PriceHistoryDto>(`/api/mr/runs/${id}/price-history${q.size > 0 ? `?${q}` : ''}`);
    },
    listOrders: (id, date) => get<OrderDto[]>(`/api/mr/runs/${id}/orders${date ? `?date=${date}` : ''}`),
    cancelOrder: (runId, orderId, reason) =>
      send<{ ok: true }>('POST', `/api/mr/runs/${runId}/orders/${orderId}/cancel`, { reason }).then(() => undefined),
    listFills: (id) => get<FillDto[]>(`/api/mr/runs/${id}/fills`),
    listNotifications: (id) => get<NotificationDto[]>(`/api/runs/${id}/notifications`),
    listNotices: (before) =>
      get<NoticePageDto>(`/api/notifications${before === undefined ? '' : `?before=${before}`}`),
    addManualFill: (runId, fill) => {
      const body: Record<string, unknown> = {
        side: fill.side,
        shares: fill.shares,
        price: fill.price,
        filledOn: fill.filledOn,
      };
      if (fill.fee !== undefined && fill.fee !== '') body.fee = fill.fee;
      if (fill.bucketIdx !== undefined) body.bucketIdx = fill.bucketIdx;
      if (fill.bucketIntent !== undefined) body.bucketIntent = fill.bucketIntent;
      return send<{ ok: true }>('POST', `/api/mr/runs/${runId}/fills`, body).then(() => undefined);
    },
    updateFill: (runId, fillId, body) =>
      send<{ ok: true; deltaCents: number }>(
        'PUT',
        `/api/mr/runs/${runId}/fills/${fillId}`,
        { ...body, feeCents: body.feeCents ?? null },
      ),
    deleteFill: (runId, fillId) =>
      send<{ ok: true; deletedFillId: number; deltaCents: number }>('DELETE', `/api/mr/runs/${runId}/fills/${fillId}`),
    moveFills: (runId, body) => send<MoveFillsResult>('POST', `/api/mr/runs/${runId}/fills/move`, body),
    recalcRun: (runId) => send<{ ok: true; deltaCents: number; fillCount: number }>('POST', `/api/mr/runs/${runId}/recalc`),
    triggerMorning: () => send<{ result: string }>('POST', '/api/trigger/morning').then((r) => r.result),
    rejectPending: (id, keepImage) =>
      send<{ ok: true }>('POST', `/api/mr/pending/${id}/reject`, keepImage ? { keepImage: true } : {}).then(() => undefined),
    pendingView: (runId) => get<MrViewAnswerWire>(runId === undefined ? '/api/mr/pending/view' : `/api/mr/pending/view?runId=${runId}`),
    confirmChecked: (runId, body) => send<PressResultWire>('POST', `/api/mr/runs/${runId}/pending/confirm-checked`, body),
    updatePending: (id, input) => send<unknown>('PUT', `/api/mr/pending/${id}`, input).then(() => undefined),
    listVisionReviews: (strategy) =>
      get<{ entries: VisionReviewEntryDto[] }>(`/api/vision-reviews?strategy=${strategy}`).then((r) => r.entries),
    visionSummary: (strategy, period) => get<VisionSummaryDto>(`/api/vision-reviews/summary?strategy=${strategy}&days=${period}`),
    deleteVisionReview: (captureId) =>
      send<{ ok: true }>('DELETE', `/api/vision-reviews/${captureId}`).then(() => undefined),
    visionSampleReads: (captureId) => get<VisionSampleReadsDto>(`/api/vision-reviews/${captureId}/sample-reads`),
    markVisionSample: (captureId, reads) =>
      send<{ ok: true }>('POST', `/api/vision-reviews/${captureId}/sample`, { reads }).then(() => undefined),
    unmarkVisionSample: (captureId) =>
      send<{ ok: true }>('DELETE', `/api/vision-reviews/${captureId}/sample`).then(() => undefined),
    maskVisionImage: (captureId, rects) =>
      send<{ ok: true }>('POST', `/api/vision-reviews/${captureId}/mask`, { rects }).then(() => undefined),
    captureImageUrl: (captureId) => `/api/captures/${captureId}/image`,
    dismissCorrection: (id) => send<{ ok: true }>('POST', `/api/mr/corrections/${id}/dismiss`).then(() => undefined),
    getSettings: () => get<SettingsDto>('/api/settings'),
    saveSettings: (values) => {
      const body: Record<string, string | number | null> = {};
      for (const key of ['visionBaseUrl', 'visionModel', 'digestLang', 'visionApiKey', 'visionTimeoutSec', 'barTickers'] as const) {
        const v = values[key];
        if (v !== undefined) body[key] = v;
      }
      return send<{ ok: true }>('PUT', '/api/settings', body).then(() => undefined);
    },
    testVision: (values) => send<VisionTestDto>('POST', '/api/settings/vision-test', values),
    listVisionModels: (values) => send<VisionModelsDto>('POST', '/api/settings/vision-models', values),
    runSim: (input) =>
      send<{ id: number; dayCount: number }>('POST', '/api/mr/sim', {
        ticker: input.ticker.trim().toUpperCase(),
        ...simConfigBody(input),
      }),
    updateSimRun: (id, input) => send<{ id: number; dayCount: number }>('PUT', `/api/mr/sim/${id}`, simConfigBody(input)),
    saveSimRun: (id) => send<unknown>('POST', `/api/mr/sim/${id}/save`).then(() => undefined),
    deleteSimRun: (id) => send<unknown>('DELETE', `/api/mr/sim/${id}`).then(() => undefined),
    listSimRuns: () => get<SimRunDto[]>('/api/mr/sim'),
    getSimRun: (id) => get<SimDetailDto>(`/api/mr/sim/${id}`),
    uploadCapture: (file, target) => {
      const form = new FormData();
      form.append('image', file);
      if ('runId' in target) form.append('runId', String(target.runId));
      else form.append('strategy', target.strategy);
      return call<{ events?: unknown }>(http, '/api/captures', { method: 'POST', headers: headers(), body: form }).then((r) => {
        // A proxy or SPA fallback can answer 200 with something else; call() has the status no more.
        if (!Array.isArray(r.events)) throw new ApiError(200, 'http-200');
        return r.events as CaptureEventDto[];
      });
    },
  };
}

/** Shared client for the app (pages/hooks). Tests build their own via createApi. */
export const api = createApi((url, init) => fetch(url, init));
