import { spyOn } from 'bun:test';
import type { RawFill } from '@st/ingest';
import { defaultIbSettings } from '@st/strategies/infinite-buying';
import { DEFAULT_VR_SETTINGS } from '@st/strategies/value-rebalancing';
import type { LangSource } from '@st/telegram/i18n';
import { makeCaptureHandlers } from '../src/wire/capture';
import type { VisionNow } from '../src/wire/live-settings';
import { makeInlineLane } from '../src/wire/capture-lane';
import type { Lane } from '../src/wire/capture-lane';
import { makeCaptureInflight } from '../src/wire/capture-inflight';
import { PNG_B64, activeRun, makeCaptureFakes, staticVision } from './wire-capture-fakes';

export const visionOf = (fills: object[]) =>
  (async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify({ fills, accountShown: false }) } }] }) })) as unknown as typeof fetch;

export const THREE: RawFill[] = [
  { side: 'buy', ticker: 'TQQQ', shares: 3, price: '45.15', fee: '0.05', date: '2026-11-10', orderType: 'LOC', orderPrice: '45.20', orderedShares: 3 },
  { side: 'buy', ticker: 'TQQQ', shares: 3, price: '44.39', date: '2026-11-10' },
  { side: 'sell', ticker: 'TQQQ', shares: 2, price: '47.00', date: '2026-11-10' },
];

export const LABELS_EN = { mr: 'Mean reversion', vr: 'VR', ib: 'IB', cancel: 'Cancel' };
export const QUESTION_EN = 'Which strategy is this screenshot for?';
export const QUEUED_EN = 'Screenshot queued. It will be asked about after the one before it.';
export const MR_FAILED = 'Could not take in this screenshot for Mean reversion. Send the screenshot again.';
export const VR_FAILED = 'Could not take in this screenshot for VR. Send the screenshot again.';
export const IB_FAILED = 'Could not take in this screenshot for IB. Send the screenshot again.';
export const READ_FAILED = 'Could not read the question. Press the button again, or send the screenshot again.';
export const MR_REPLY_FAILED = 'The screenshot was taken in for Mean reversion, but the reply could not be sent. Check the pending fills in the web app.';
export const MR_REPLY_NONE = 'The reply about this Mean reversion screenshot could not be sent. It added no new pending fills.';
export const VR_REPLY_FAILED = 'The screenshot was taken in for VR, but the reply could not be sent. Check the pending fills in the web app.';
export const WAIT3 = { waiting: 3, dropped: 0, possibleDuplicates: 0 };

/** A fetch that never answers; it rejects only when its signal aborts (for the vision time-out). */
export const hangs = (async (_url: unknown, init?: RequestInit) => new Promise((_resolve, reject) => {
  init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
})) as unknown as typeof fetch;

// A vision endpoint that answers each request only when the test lets it: `release()` answers the oldest one waiting.
export function gated() {
  const waiting: (() => void)[] = [];
  const state = { started: 0, running: 0, peak: 0 };
  const fetchImpl = (async () => {
    state.started++;
    state.running++;
    state.peak = Math.max(state.peak, state.running);
    await new Promise<void>((resolve) => waiting.push(resolve));
    state.running--;
    const content = JSON.stringify({ fills: THREE, accountShown: false });
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) } as unknown as Response;
  }) as unknown as typeof fetch;
  return { fetchImpl, state, release: () => waiting.shift()?.() };
}

export const tick = async (until: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !until(); i++) await new Promise((r) => setTimeout(r, 1));
  if (!until()) throw new Error('the awaited state never came');
};

export async function asker(o: { vr?: boolean; fills?: object[]; lang?: LangSource; fetchImpl?: typeof fetch; vrTicker?: string; ib?: boolean; getVision?: () => Promise<VisionNow>; visionTimeoutMs?: number; chats?: string[]; lane?: Lane | null; maskScreenshots?: boolean; image?: { base64: string; mime: string } } = {}) {
  const clock = { now: new Date('2026-11-10T15:00:00Z') };
  let today = '2026-11-10';
  const runs = [activeRun(1, 'TQQQ')];
  const fakes = makeCaptureFakes({ runs, now: () => clock.now });
  if (o.vr !== false) {
    await fakes.repos.vrRunRepo.create({
      ...DEFAULT_VR_SETTINGS, ticker: o.vrTicker ?? 'TQQQ', name: 'Q', costPpm: 0, initialVCents: 500_000, openingCashCents: 1_000_000, openedOn: '2026-11-01',
    });
  }
  if (o.ib) {
    await fakes.repos.ibRunRepo.create({ ...defaultIbSettings('TQQQ', 2_000_000), ticker: 'TQQQ', name: 'I', costPpm: 0, startDate: '2026-11-01' });
  }
  // the vision endpoint behind the handlers; a test may swap `impl`, and `calls` counts the reads
  const vision = { calls: 0, impl: o.fetchImpl ?? visionOf(o.fills ?? THREE) };
  const sent: { chatId: string; text: string; extra?: Record<string, unknown> }[] = [];
  // the next `next` sends throw (Infinity: every send), as when Telegram rejects messages
  // `only`: the send attempts, counted from `calls`, that throw whatever `next` says
  const fail: { next: number; calls: number; only: number[] } = { next: 0, calls: 0, only: [] };
  // the typing signal: what was sent, and the repeating timer (`tick()` fires it once; `stopped` counts the clears)
  const typing = { sent: [] as { chatId: string; action: string }[], ms: [] as number[], stopped: 0, fail: false, fns: [] as (() => void)[] };
  const inflight = makeCaptureInflight();
  const handlers = makeCaptureHandlers({
    lane: o.lane === null ? undefined : o.lane ?? makeInlineLane(),
    inflight,
    chatAction: async (chatId, action) => {
      if (typing.fail) throw new Error('telegram rejected the signal');
      typing.sent.push({ chatId, action });
    },
    every: (fn, ms) => {
      typing.fns.push(fn);
      typing.ms.push(ms);
      return () => { typing.stopped++; typing.fns.splice(typing.fns.indexOf(fn), 1); };
    },
    repos: fakes.repos,
    getVision: o.getVision ?? staticVision({ apiKey: 'k', ...(o.visionTimeoutMs === undefined ? {} : { timeoutMs: o.visionTimeoutMs }) }),
    today: () => today,
    now: () => clock.now,
    lang: o.lang,
    maskScreenshots: o.maskScreenshots ?? false,
    allowedChatIds: o.chats ?? [],
    fetchImpl: ((...args: Parameters<typeof fetch>) => { vision.calls++; return vision.impl(...args); }) as typeof fetch,
    send: async (chatId, text, extra) => {
      fail.calls++;
      if (fail.only.includes(fail.calls)) throw new Error('telegram rejected the message');
      if (fail.next > 0) {
        fail.next--;
        throw new Error('telegram rejected the message');
      }
      sent.push({ chatId, text, extra });
    },
  });
  return {
    ...fakes,
    runs,
    sent,
    fail,
    vision,
    typing,
    inflight,
    handlers,
    photo: async (messageId?: number, chatId = '777', image = o.image ?? { base64: PNG_B64, mime: 'image/png' }) => { await handlers.onPhoto(chatId, image, undefined, messageId); },
    press: async (data: string, chatId = '777') => { await handlers.onChoice(chatId, data); },
    clock,
    setToday: (d: string) => void (today = d),
    hours: (h: number) => void (clock.now = new Date(clock.now.getTime() + h * 3_600_000)),
  };
}

export type Asker = Awaited<ReturnType<typeof asker>>;

export async function asked(o: Parameters<typeof asker>[0] = {}): Promise<Asker> {
  const a = await asker(o);
  await a.photo();
  a.sent.length = 0;
  return a;
}

export const silenced = async <T>(fn: () => Promise<T>): Promise<T> => {
  const err = spyOn(console, 'error').mockImplementation(() => {});
  try {
    return await fn();
  } finally {
    err.mockRestore();
  }
};

// makes one method of the question repo throw; the returned function puts it back
export const flaky = <K extends 'get' | 'answer'>(a: Awaited<ReturnType<typeof asker>>, method: K) => {
  const repo = a.repos.captureChoiceRepo as Record<string, (...args: unknown[]) => Promise<unknown>>;
  const real = repo[method]!;
  repo[method] = async () => { throw new Error(`${method} failed`); };
  return () => { repo[method] = real; };
};

export const strand = (a: Asker) => {
  const repo = a.repos.captureChoiceRepo;
  const real = repo.answer;
  // the claim committed and then the call threw: the owner sees the read-failed reply, and no read was queued
  repo.answer = async (...args: Parameters<typeof real>) => { await real(...args); throw new Error('answer committed then threw'); };
  return () => { repo.answer = real; };
};
