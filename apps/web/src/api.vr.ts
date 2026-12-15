// Typed client for the VR routes under /api/vr (apps/server/src/http/routes/vr*.ts). Same wire rules as api.ts.
import { getToken } from './api';
import { call, type Http } from './api.call';
import type { PressBodyWire, PressResultWire, ViewAnswerWire } from './api.pendingview.types';
import type { RunStatus } from './api.types';
import type {
  VrCashDto,
  VrCashEdit,
  VrCashInput,
  VrCreateInput,
  VrCycleDto,
  VrFillDto,
  VrFillInput,
  VrPendingDto,
  VrRejectedDto,
  VrSetAsideDto,
  VrPendingInput,
  VrRunDetailDto,
  VrRunSummaryDto,
  VrSettingsDto,
} from './api.vr.types';

export type * from './api.vr.types';

export interface VrApi {
  listRuns(): Promise<VrRunSummaryDto[]>;
  createRun(input: VrCreateInput): Promise<{ id: number }>;
  getRun(id: number): Promise<VrRunDetailDto>;
  setStatus(id: number, status: RunStatus): Promise<void>;
  /** Only the fields given are changed; the server keeps the others. */
  saveSettings(id: number, s: Partial<VrSettingsDto>): Promise<void>;
  listCycles(id: number): Promise<VrCycleDto[]>;
  listFills(id: number): Promise<VrFillDto[]>;
  addFill(id: number, f: VrFillInput, opts?: { idempotencyKey?: string }): Promise<{ id: number }>;
  updateFill(id: number, fillId: number, f: VrFillInput): Promise<void>;
  deleteFill(id: number, fillId: number): Promise<void>;
  listCash(id: number): Promise<VrCashDto[]>;
  addCash(id: number, c: VrCashInput, opts?: { idempotencyKey?: string }): Promise<{ id: number }>;
  updateCash(id: number, cashId: number, c: VrCashEdit): Promise<void>;
  deleteCash(id: number, cashId: number): Promise<void>;
  listPending(id: number): Promise<VrPendingDto[]>;
  updatePending(id: number, pendingId: number, input: VrPendingInput): Promise<void>;
  /** `keepImage` asks the server to keep the screenshot for review; it is sent only when true. */
  confirmPending(id: number, pendingId: number, seen?: { marked: boolean }, keepImage?: boolean): Promise<{ fillId: number }>;
  /** `keepImage` asks the server to keep the screenshot for review; it is sent only when true. */
  rejectPending(id: number, pendingId: number, keepImage?: boolean): Promise<void>;
  listRejected(id: number): Promise<VrRejectedDto[]>;
  restorePending(id: number, pendingId: number): Promise<void>;
  /** The fills of screenshots that were taken as the same as an entry of the run and not added, listed until their cycle's last day. */
  listSetAside(id: number): Promise<VrSetAsideDto[]>;
  /** A waiting row made from the set-aside read `readId`; answers the new row's id. */
  bringBackSetAside(id: number, readId: number): Promise<{ pendingId: number }>;
  /** The run's waiting rows against its booked fills, group by group (the pending review). */
  pendingView(id: number): Promise<ViewAnswerWire>;
  /** "Confirm checked": the ticks of the run's groups; answers what each day did. */
  confirmChecked(id: number, body: PressBodyWire): Promise<PressResultWire>;
}

const CREATE_KEYS = ['initialStockCents', 'g', 'formula', 'bandPpm', 'spendLimitPpm', 'cycleDepositCents', 'costPpm'] as const;

function createBody(input: VrCreateInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: input.name.trim(),
    ticker: input.ticker.trim().toUpperCase(),
    cashCents: input.cashCents,
  };
  for (const key of CREATE_KEYS) if (input[key] !== undefined) body[key] = input[key];
  return body;
}

function fillBody(f: VrFillInput): Record<string, unknown> {
  const body: Record<string, unknown> = { side: f.side, shares: f.shares, price: f.price, filledOn: f.filledOn };
  if (f.fee !== undefined && f.fee !== '') body.fee = f.fee;
  if (f.orderPrice !== undefined) body.orderPrice = f.orderPrice;
  return body;
}

function pendingBody(f: VrPendingInput): Record<string, unknown> {
  return fillBody(f);
}

function cashBody(c: VrCashEdit & { kind?: VrCashInput['kind'] }): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  if (c.kind !== undefined) body.kind = c.kind;
  body.amountCents = c.amountCents;
  body.movedOn = c.movedOn;
  if (c.note !== undefined) body.note = c.note;
  return body;
}

export function createVrApi(http: Http, opts: { getToken: () => string | null } = { getToken }): VrApi {
  const headers = (extra: Record<string, string> = {}): Record<string, string> => {
    const out: Record<string, string> = { ...extra };
    const token = opts.getToken();
    if (token) out.Authorization = `Bearer ${token}`;
    return out;
  };
  const get = <T>(url: string): Promise<T> => call<T>(http, url, { headers: headers() });
  const send = <T>(method: string, url: string, body?: unknown, idempotencyKey?: string): Promise<T> =>
    call<T>(http, url, {
      method,
      headers: headers({ 'content-type': 'application/json', ...(idempotencyKey === undefined ? {} : { 'Idempotency-Key': idempotencyKey }) }),
      body: JSON.stringify(body ?? {}),
    });
  const base = (id: number) => `/api/vr/runs/${id}`;

  return {
    listRuns: () => get<VrRunSummaryDto[]>('/api/vr/runs'),
    createRun: (input) => send<{ id: number }>('POST', '/api/vr/runs', createBody(input)),
    getRun: (id) => get<VrRunDetailDto>(base(id)),
    setStatus: (id, status) => send<unknown>('PATCH', base(id), { status }).then(() => undefined),
    saveSettings: (id, s) =>
      send<unknown>('POST', `${base(id)}/settings`, {
        ...(s.g !== undefined ? { g: s.g } : {}),
        ...(s.formula !== undefined ? { formula: s.formula } : {}),
        ...(s.bandPpm !== undefined ? { bandPpm: s.bandPpm } : {}),
        ...(s.spendLimitPpm !== undefined ? { spendLimitPpm: s.spendLimitPpm } : {}),
        ...(s.cycleDepositCents !== undefined ? { cycleDepositCents: s.cycleDepositCents } : {}),
      }).then(() => undefined),
    listCycles: (id) => get<VrCycleDto[]>(`${base(id)}/cycles`),
    listFills: (id) => get<VrFillDto[]>(`${base(id)}/fills`),
    addFill: (id, f, opts) => send<{ id: number }>('POST', `${base(id)}/fills`, fillBody(f), opts?.idempotencyKey),
    updateFill: (id, fillId, f) => send<unknown>('PUT', `${base(id)}/fills/${fillId}`, fillBody(f)).then(() => undefined),
    deleteFill: (id, fillId) => send<unknown>('DELETE', `${base(id)}/fills/${fillId}`).then(() => undefined),
    listCash: (id) => get<VrCashDto[]>(`${base(id)}/cash`),
    addCash: (id, c, opts) => send<{ id: number }>('POST', `${base(id)}/cash`, cashBody(c), opts?.idempotencyKey),
    updateCash: (id, cashId, c) => send<unknown>('PUT', `${base(id)}/cash/${cashId}`, cashBody(c)).then(() => undefined),
    deleteCash: (id, cashId) => send<unknown>('DELETE', `${base(id)}/cash/${cashId}`).then(() => undefined),
    listPending: (id) => get<VrPendingDto[]>(`${base(id)}/pending`),
    updatePending: (id, pendingId, input) =>
      send<unknown>('PUT', `${base(id)}/pending/${pendingId}`, pendingBody(input)).then(() => undefined),
    confirmPending: (id, pendingId, seen, keepImage) =>
      send<{ fillId: number }>('POST', `${base(id)}/pending/${pendingId}/confirm`, {
        ...(seen === undefined ? {} : { seen: { marked: seen.marked } }),
        ...(keepImage === true ? { keepImage: true } : {}),
      }),
    rejectPending: (id, pendingId, keepImage) =>
      send<unknown>('POST', `${base(id)}/pending/${pendingId}/reject`, keepImage === true ? { keepImage: true } : undefined).then(() => undefined),
    listRejected: (id) => get<VrRejectedDto[]>(`${base(id)}/pending/rejected`),
    restorePending: (id, pendingId) => send<unknown>('POST', `${base(id)}/pending/${pendingId}/restore`).then(() => undefined),
    listSetAside: (id) => get<VrSetAsideDto[]>(`${base(id)}/pending/set-aside`),
    bringBackSetAside: (id, readId) => send<{ pendingId: number }>('POST', `${base(id)}/pending/set-aside/${readId}/bring-back`),
    pendingView: (id) => get<ViewAnswerWire>(`${base(id)}/pending/view`),
    confirmChecked: (id, body) => send<PressResultWire>('POST', `${base(id)}/pending/confirm-checked`, body),
  };
}

export const vrApi = createVrApi((url, init) => fetch(url, init));
