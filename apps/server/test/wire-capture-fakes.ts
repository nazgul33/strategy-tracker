import { emptyState } from '@st/core';
import type { LangSource } from '@st/telegram/i18n';
import type { FillRow, LedgerRow } from '../src/domain/mr/booking';
import type { NewCapture, NewFill, NewLedgerEntry, NewNotification, NewOrder, NewPending, NewRun, OrderRecord, OrderStatus, PendingDecisionPatch, PendingRow, RunRow, RunStatus } from '../src/domain/repo-types';
import type { CaptureImageInsert } from '../src/db/repos-vision';
import type { DecisionRecord, PendingStrategy } from '../src/domain/vision-records-types';
import { flipWithRecord } from './decision-fakes';
import { makeCaptureHandlers, type CaptureRepos } from '../src/wire/capture';
import { makeInlineLane } from '../src/wire/capture-lane';
import type { VisionNow } from '../src/wire/live-settings';
import type { SettingsRepo } from '../src/db/repos-settings';
import { fakeCorrectionRepo } from './mr-fake-corrections';
import { makeVrFakes } from './vr-fakes';
import { makeIbFakes } from './ib-fakes';
import { makeChoiceFakes } from './capture-choice-fakes';
import { makePriceSplitFake } from './day-fakes';
import { makeRunSplitFake, runWriteOver } from './run-split-fakes';
import { fakeRunHooks, makeSplitEventFake } from './split-pause-fakes';
import { fakeInsertMany } from './intake-reads-fake';
import { makeVisionRecordsFake } from './vision-records-fakes';
import type { Expect, IsNever, ArityMismatches } from './type-assert';
import { fakeBrokerEvidenceRepo } from './broker-evidence-fake'

// ---------- capture handlers ----------

export type FakeRow = Record<string, unknown>;
export interface FakeOpts {
  runs?: RunRow[];
  now?: () => Date;
}

export function makeCaptureFakes(opts: FakeOpts = {}) {
  const runs = opts.runs ?? [];
  const pending: PendingRow[] = [];
  const fills: FillRow[] = [];
  const ledger: LedgerRow[] = [];
  const notifications: NewNotification[] = [];
  const captures: Array<NewCapture & { id: number }> = [];
  let pendingId = 1;
  let fillId = 1;

  const bucketState = new Map<number, ReturnType<typeof emptyState>>();
  const stateFor = (runId: number) => {
    let s = bucketState.get(runId);
    if (!s) {
      s = emptyState(2);
      s.cashCents = 1_000_000;
      bucketState.set(runId, s);
    }
    return s;
  };

  const runRepo = {
    list: async () => runs,
    get: async (id: number) => runs.find((r) => r.id === id) ?? null,
    create: async (_input: NewRun) => 1,
    updateStatus: async (_id: number, _status: RunStatus) => {},
  };
  const bucketRepo = {
    loadState: async (runId: number) => stateFor(runId),
    saveState: async (runId: number, state: ReturnType<typeof emptyState>) => {
      bucketState.set(runId, state);
    },
  };
  const orderRepo = {
    insertMany: async (_orders: NewOrder[]) => {},
    get: async (_id: number) => null as OrderRecord | null,
    listForDate: async (_date: string) => [] as OrderRecord[],
    listOpenForDate: async (_date: string) => [] as OrderRecord[],
    listForRun: async (_runId: number, _date?: string) => [] as OrderRecord[],
    listForRunFrom: async (_runId: number, _fromDate: string) => [] as OrderRecord[],
    markStale: async (_date: string) => 0,
    setStatus: async (_id: number, _status: OrderStatus, _cancelReason?: string | null) => {},
    reopen: async (_ids: number[]) => {},
    listUnreportedStale: async (_runId: number) => [] as OrderRecord[],
    markReported: async (_ids: number[]) => {},
  };
  const fillRepo = {
    insert: async (row: NewFill) => {
      fills.push({ ...row, id: fillId++ });
    },
    listForRun: async (runId: number) => fills.filter((x) => x.runId === runId),
  };
  const records = makeVisionRecordsFake();
  const insertPending = async (row: NewPending) => {
    pending.push({ ...row, id: pendingId, status: 'pending', createdAt: '' });
    return pendingId++;
  };
  const pendingRepo = {
    insert: insertPending,
    insertMany: fakeInsertMany('mr', (p: NewPending): Promise<number> => pendingRepo.insert(p), records), // through the object: a test that replaces insert is seen,
    get: async (id: number) => pending.find((p) => p.id === id) ?? null,
    update: async (_id: number, _patch: unknown): Promise<boolean> => false,
    listPending: async () => pending.filter((p) => p.status === 'pending'),
    hasLiveForCapture: async (captureId: number) => pending.some((p) => p.captureId === captureId && p.status === 'pending'),
    hasConfirmedForCapture: async (captureId: number) => pending.some((p) => p.captureId === captureId && p.status === 'confirmed'),
    decide: async (id: number, status: 'confirmed' | 'rejected', edited?: PendingDecisionPatch, record?: DecisionRecord): Promise<boolean> => {
      const p = pending.find((x) => x.id === id);
      if (!p || p.status !== 'pending') return false;
      await flipWithRecord(p, status, edited, record, records, []);
      return true;
    },
  };
  const captureRepo = {
    findByHash: async (runId: number, imageHash: string) => {
      const c = captures.find((x) => x.runId === runId && x.imageHash === imageHash);
      return c ? { id: c.id, status: c.status } : null;
    },
    setStatus: async (id: number, status: 'parsed' | 'unparseable', visionCallId?: number) => {
      const c = captures.find((x) => x.id === id);
      if (c) {
        c.status = status;
        if (visionCallId !== undefined) c.visionCallId = visionCallId;
      }
    },
    setMasked: async (id: number, masked: boolean) => {
      const c = captures.find((x) => x.id === id);
      if (c) c.masked = masked;
    },
    insert: async (c: NewCapture) => {
      if (captures.some((x) => x.runId === c.runId && x.imageHash === c.imageHash)) return { inserted: false as const };
      captures.push({ ...c, id: captures.length + 1 });
      return { inserted: true as const, id: captures.length };
    },
  };
  const ledgerRepo = {
    insert: async (row: NewLedgerEntry) => {
      ledger.push({ ...row, id: ledger.length + 1, ts: '' });
    },
    listForRun: async (_runId: number) => ledger,
  };
  const notificationRepo = {
    insert: async (row: NewNotification) => {
      notifications.push({ ...row });
    },
  };
  const correctionFake = fakeCorrectionRepo(records);
  // Ingest stores the screenshot and a resolution archives it; these tests do not inspect either.
  const captureImageRepo = { async insertIgnore(_row: CaptureImageInsert) { return true }, async getBytes(_captureId: number) { return null }, async isKept(_captureId: number) { return false }, async setKeep(_captureId: number) {}, async deleteFor(_captureId: number) {}, async isSample(_captureId: number) { return false }, async discard(_captureId: number) { return 'not-found' as const }, async listKept(_strategy: PendingStrategy, _limit: number) { return [] } };
  const ibFakes = makeIbFakes({ otherRuns: () => [...runs, ...vrFakes.runs], records, splitEvents: () => splitEvents });
  const vrFakes = makeVrFakes({ otherRuns: () => [...runs, ...ibFakes.runs], records });
  const choiceFakes = makeChoiceFakes(opts.now);
  const { priceSplitRepo, priceSplitPendingRepo } = makePriceSplitFake([], undefined, ibFakes.closeIn);
  const splitEvents = makeSplitEventFake({ ...fakeRunHooks(() => [...runs, ...vrFakes.runs, ...ibFakes.runs]), orderRepo, ibHolds: ibFakes.holds });
  // No close is stored in these tests; `/status` reads the list with an IB run's parts.
  const priceHistoryRepo = { async listForTicker(_ticker: string, _from?: string) { return [] as { tradeDate: string; close: bigint; high: bigint | null }[] } };
  const repos = { runSplitRepo: makeRunSplitFake(undefined, runWriteOver(bucketRepo, ledgerRepo, ledger), splitEvents).runSplitRepo, splitEventRepo: splitEvents.splitEventRepo, priceSplitPendingRepo, settingsRepo: { async getAll() { return {} as Record<string, string> } }, brokerEvidenceRepo: fakeBrokerEvidenceRepo([]), ...vrFakes.repos, ...ibFakes.repos, priceHistoryRepo, priceSplitRepo, captureChoiceRepo: choiceFakes.captureChoiceRepo, runRepo, bucketRepo, orderRepo, fillRepo, pendingRepo, correctionRepo: correctionFake.repo, captureRepo, captureImageRepo, ledgerRepo, notificationRepo, visionCallRepo: records.visionCallRepo, captureReadRepo: records.captureReadRepo } satisfies CaptureRepos;
  const vr = { runs: vrFakes.runs, cycles: vrFakes.cycles, fills: vrFakes.fills, cash: vrFakes.cash, pending: vrFakes.pending };
  const ib = { runs: ibFakes.runs, cycles: ibFakes.cycles, fills: ibFakes.fills, corrections: ibFakes.corrections, holds: ibFakes.holds, refs: ibFakes.refs, logs: ibFakes.logs, pending: ibFakes.pending };
  return { repos, splitEvents, records, vr, ib, choices: choiceFakes.choices, pending, fills, ledger, notifications, captures, corrections: correctionFake.store, stateFor };
}

/** An in-memory settings table: `rows` is editable by hand and `reads` counts the `getAll()` calls. */
export function fakeSettingsRepo(rows: Record<string, string> = {}) {
  const repo: SettingsRepo & { rows: Record<string, string>; reads: number } = {
    rows,
    reads: 0,
    async getAll() { repo.reads++; return { ...repo.rows }; },
    async set(k, v) { repo.rows[k] = v; },
    async remove(k) { delete repo.rows[k]; },
    async setMany(sets, removes = []) { for (const [k, v] of Object.entries(sets)) repo.rows[k] = v; for (const k of removes) delete repo.rows[k]; },
  };
  return repo;
}

/** A `getVision` that answers the same values on every read; `over` replaces any of them. */
export function staticVision(over: Partial<VisionNow> = {}): () => Promise<VisionNow> {
  const now: VisionNow = {
    baseUrl: 'https://vision.example/v1', baseUrlSource: 'env', model: 'vision-model', modelSource: 'env',
    apiKey: 'test-vision-key', apiKeySource: 'env', timeoutMs: 60_000, ...over,
  };
  return async () => now;
}

export const visionFetch = (async (url: string) => {
  const content = JSON.stringify({ fills: [{ side: 'buy', ticker: 'NVDA', shares: 10, price: '180.50', date: '2026-11-10' }], accountShown: false });
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) } as unknown as Response;
}) as unknown as typeof fetch;

export function activeRun(id: number, ticker: string): RunRow {
  return { id, ticker, status: 'active', poolCents: 10_000_000, costPpm: 10, strategyKey: 'mean-reversion', name: '', buyGapPpm: 0, sellGapPpm: 0, cutLossPpm: 0, stateJson: '', createdAt: '', pauseCause: null };
}

type _wire = Expect<IsNever<ArityMismatches<ReturnType<typeof makeCaptureFakes>['repos'], CaptureRepos>>>;

export function makeCapture(opts: FakeOpts & { today?: string; fetchImpl?: typeof fetch; lang?: LangSource; allowedChatIds?: string[]; getVision?: () => Promise<VisionNow> } = {}) {
  const fakes = makeCaptureFakes(opts);
  const sent: { chatId: string; text: string; extra?: Record<string, unknown> }[] = [];
  const handlers = makeCaptureHandlers({ maskScreenshots: false,
    lane: makeInlineLane(),
    repos: fakes.repos,
    getVision: opts.getVision ?? staticVision(),
    today: () => opts.today ?? '2026-11-10',
    now: opts.now,
    lang: opts.lang,
    allowedChatIds: opts.allowedChatIds ?? [],
    fetchImpl: opts.fetchImpl ?? visionFetch,
    send: async (chatId, text, extra) => {
      sent.push({ chatId, text, extra });
    },
  });
  return { ...fakes, sent, handlers };
}

// one screenshot, two different tickers in it (multi-position brokerage view)
export const multiVisionFetch = (async () => {
  const content = JSON.stringify({
    fills: [
      { side: 'buy', ticker: 'NVDA', shares: 10, price: '180.50', date: '2026-11-10' },
      { side: 'buy', ticker: 'AAPL', shares: 5, price: '210.25', date: '2026-11-10' },
    ],
  });
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) } as unknown as Response;
}) as unknown as typeof fetch;

export const NOTICE_EN = 'ℹ️ Fills from this image were already confirmed earlier — the rows below may be duplicates. Check before confirming.';

export const DATE_NOTICE_EN =
  '⚠️ No usable trade date was read from the screenshot, so the capture date 2026-11-10 was used. Check the date and confirm this fill in the web app\'s Pending view.';

// A vision service that echoes the whole key in its 401 body (the leak the pipeline must stop),
// plus its own masked form, which has fewer than 8 real consecutive key characters.
export const LEAK_KEY = 'sk-LEAKCHECK-7f3a9c2e';

export const keyEchoFetch = (async () => ({
  ok: false,
  status: 401,
  text: async () => JSON.stringify({ error: { message: `Incorrect API key provided: ${LEAK_KEY}; masked sk-LEA*********9c2e` } }),
})) as unknown as typeof fetch;

/** Every 8-character run of LEAK_KEY found in text; [] when nothing of the key leaked. */
export function keyParts(text: string): string[] {
  const parts: string[] = [];
  for (let i = 0; i + 8 <= LEAK_KEY.length; i++) {
    const part = LEAK_KEY.slice(i, i + 8);
    if (text.includes(part)) parts.push(part);
  }
  return parts;
}

export const PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');

type QuestionKeyboard = { inline_keyboard: { callback_data: string }[][] };

/** Sends an un-pinned photo and answers its question; the question message is removed from `h.sent`. */
export async function photoAs(
  h: {
    handlers: Pick<ReturnType<typeof makeCaptureHandlers>, 'onPhoto' | 'onChoice'>;
    sent: { text: string; extra?: Record<string, unknown> }[];
  },
  strategy: 'mr' | 'vr' | 'ib',
  image: { base64: string; mime: string } = { base64: PNG_B64, mime: 'image/png' },
  chatId = '777',
): Promise<void> {
  await h.handlers.onPhoto(chatId, image);
  const at = h.sent.length - 1;
  const markup = h.sent[at]?.extra?.reply_markup as QuestionKeyboard | undefined;
  const id = /^cs:(\d+):m$/.exec(markup?.inline_keyboard[0]?.[0]?.callback_data ?? '')?.[1];
  if (!id) throw new Error('photoAs: the photo was not asked about');
  h.sent.splice(at, 1);
  await h.handlers.onChoice(chatId, `cs:${id}:${{ mr: 'm', vr: 'v', ib: 'i' }[strategy]}`);
}
