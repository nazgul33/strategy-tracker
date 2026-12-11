import { DomainError, formatUsd } from '@st/core';
import { buildPendingKeyboard } from '@st/telegram';
import { ageState } from '@st/strategies';
import { bucketNo, t } from '@st/telegram/i18n';
import type { Lang } from '@st/telegram/i18n';

import { confirmPendingFill, rejectPendingFill } from '../domain/booking';
import type { CaptureConflict, CaptureOutcome, RepoSurface } from '../domain/booking';
import type { CaptureChoiceRepo } from '../domain/capture-choice';
import type { PendingRepo } from '../domain/repo-types';
import type { IbLoadRepos } from '../domain/ib/load';
import { nyNowOf, orderDay } from '../domain/ib/order-day';
import type { IbRepos } from '../domain/ib/repo-types';
import type { VrRepos } from '../domain/vr/repo-types';
import { parseId } from '../http/params';
import { makeBookingNotifier } from './booking-notifier';
import { broadcastNotice } from './broadcast';
import { badExtractMessage } from './capture-bad-extract-message';
import { makeQueueHandlers } from './capture-queue';
import { pendingMessage } from './capture-pending-message';
import { makeCaptureRouting } from './capture-route';
import type { BadExtractEvent, CaptureEvent, CaptureRouteDeps, CaptureStrategy } from './capture-route';
import { sendBlocks } from './send-blocks';
import { splitHoldStatusLines } from './split-hold-status';
import { STRATEGY_LABEL_KEYS } from './strategy-labels';
import { ibOrdersBlocks, ibStatusBlocks } from './ib-status';
import { ibCaptureMessage } from './ib-capture-message';
import { vrCaptureMessage } from './vr-capture-message';
import { vrOrdersBlocks, vrStatusBlocks } from './vr-status';

const CONFIRM_ERROR_KEYS: Record<string, string> = {
  'ticker-mismatch': 'confirm-err-ticker-mismatch',
  'pending-not-pending': 'confirm-err-already-handled',
  'pending-not-found-or-not-pending': 'confirm-err-already-handled',
  'no-empty-bucket': 'confirm-err-no-empty-bucket',
  'no-bucket-for-sell': 'confirm-err-no-bucket-for-sell',
  'too-many-shares': 'confirm-err-too-many-shares',
  'invalid-shares': 'confirm-err-invalid-shares',
  'invalid-side': 'confirm-err-invalid-side',
  'invalid-fee': 'confirm-err-invalid-fee',
  'bucket-not-held': 'confirm-err-bucket-not-held',
  'bucket-not-found': 'confirm-err-bucket-not-found',
  'bucket-not-mergeable': 'confirm-err-bucket-not-mergeable',
  'fill-date-in-future': 'confirm-err-fill-date-in-future',
  'choose-bucket': 'confirm-err-choose-bucket',
  'split-held': 'confirm-err-split-held',
  'split-answered': 'confirm-err-split-answered',
  'run-closed': 'confirm-err-run-closed',
};

export interface CaptureRepos extends RepoSurface, VrRepos, IbRepos {
  pendingRepo: PendingRepo;
  captureChoiceRepo: CaptureChoiceRepo;
  /** `/status` loads an IB run's parts: the stored closes of its ticker and the recorded splits its books count. */
  priceHistoryRepo: IbLoadRepos['priceHistoryRepo'];
  priceSplitRepo: IbLoadRepos['priceSplitRepo'];
  /** Part of what an IB run is read through (`IbLoadRepos`); `/status` only loads its parts and reads no plan. */
  splitCalendarRepo: IbLoadRepos['splitCalendarRepo'];
  priceBarRepo: IbLoadRepos['priceBarRepo'];
}

export interface CaptureDeps extends CaptureRouteDeps {
  repos: CaptureRepos;
  lang?: Lang;
  // the clock a waiting screenshot's 24 hours run on
  now?: () => Date;
  // chats told about booking notices; empty: recorded for the web only
  allowedChatIds: string[];
  send(chatId: string, text: string, extra?: Record<string, unknown>): Promise<void>;
}

export function makeCaptureHandlers(deps: CaptureDeps) {
  const lang: Lang = deps.lang ?? 'en';
  const routeCapture = makeCaptureRouting(deps);
  const queue = makeQueueHandlers({
    repos: deps.repos, lang, today: deps.today, now: deps.now ?? (() => new Date()), send: deps.send, route: routeCapture, reply,
  });

  // A failed read, worded by kind: recorded for System notices (no run) and then sent, to the asking chat only.
  // broadcastNotice logs a failing insert or send and never throws, so the photo handler resolves.
  async function tellBadExtract(chatId: string, event: BadExtractEvent): Promise<void> {
    await broadcastNotice(
      { allowedChatIds: [chatId], send: deps.send, notificationRepo: deps.repos.notificationRepo },
      null, badExtractMessage(event, lang), { kind: 'capture-bad-extract' },
    );
  }

  function strategyLabel(strategy: CaptureStrategy): string {
    return t(STRATEGY_LABEL_KEYS[strategy], lang);
  }

  async function reply(chatId: string, event: CaptureEvent): Promise<void> {
    switch (event.type) {
      case 'unknown-run':
        await deps.send(chatId, t('unknown-run', lang, { id: event.id }));
        return;
      case 'run-closed':
        await deps.send(chatId, t('capture-run-closed', lang, { id: event.runId, ticker: event.ticker }));
        return;
      case 'bad-extract':
        await tellBadExtract(chatId, event);
        return;
      case 'pin-nomatch':
        await deps.send(chatId, t('capture-pin-nomatch', lang, { ticker: event.ticker, id: event.runId }));
        return;
      case 'pin-skipped':
        await deps.send(chatId, t('capture-pin-skipped', lang, { tickers: event.tickers.join(', '), id: event.runId }));
        return;
      case 'no-run':
        await deps.send(chatId, t('capture-no-run', lang, { ticker: event.ticker, strategy: strategyLabel(event.strategy) }));
        return;
      case 'ambiguous':
        await deps.send(chatId, t('capture-ambiguous', lang, { ticker: event.ticker, strategy: strategyLabel(event.strategy) }));
        return;
      case 'outcome':
        await sendOutcome(chatId, event.outcome);
        return;
      case 'vr-outcome':
        await deps.send(chatId, vrCaptureMessage(event, lang));
        return;
      case 'ib-outcome':
        await deps.send(chatId, ibCaptureMessage(event, lang));
        return;
      default: {
        const unhandled: never = event;
        return unhandled;
      }
    }
  }

  async function sendOutcome(chatId: string, outcome: CaptureOutcome): Promise<void> {
    if (outcome === 'duplicate') {
      await deps.send(chatId, t('duplicate-capture', lang));
      return;
    }
    if (outcome === 'rejected') {
      await tellBadExtract(chatId, { type: 'bad-extract', reason: 'empty', detail: 'no fills recognized' });
      return;
    }
    const pending = 'pending' in outcome ? outcome.pending : [];
    const conflicts = 'conflicts' in outcome ? outcome.conflicts : [];
    if (pending.length > 0 && conflicts.length > 0) {
      await deps.send(chatId, t('capture-conflicts-head', lang));
    }
    for (const c of conflicts) await deps.send(chatId, conflictLine(c));
    if (pending.length > 0 && 'bookedEarlier' in outcome && outcome.bookedEarlier) {
      await deps.send(chatId, t('capture-booked-earlier', lang));
    }
    for (const row of pending) {
      const { text, buttons } = pendingMessage(row, lang);
      if (buttons) await deps.send(chatId, text, { reply_markup: buildPendingKeyboard(String(row.id)) });
      else await deps.send(chatId, text);
    }
  }

  function conflictLine(c: CaptureConflict): string {
    const base = { ticker: c.ticker, side: c.side, shares: c.shares, date: c.filledOn, extracted: c.extractedPrice };
    if (c.matchedKind === 'pending') {
      return t('capture-conflict-pending', lang, { ...base, id: c.pendingId, dupPrice: c.pendingPrice });
    }
    if (c.correction?.status === 'fill-gone') {
      return t('capture-conflict-gone', lang, { ...base, id: c.bookedId });
    }
    const key = c.correction?.status === 'dismissed' ? 'capture-conflict-dismissed' : 'capture-conflict';
    return t(key, lang, { ...base, id: c.bookedId, dupPrice: c.bookedPrice });
  }

  // confirmPendingFill throws plain Errors (code in message) and DomainErrors (code in kind, message empty).
  function confirmErrorText(e: unknown): string {
    const code = e instanceof DomainError ? e.kind : e instanceof Error ? e.message : String(e);
    if (Object.hasOwn(CONFIRM_ERROR_KEYS, code)) return t(CONFIRM_ERROR_KEYS[code]!, lang);
    return t('confirm-err-unknown', lang, { code: code || 'error' });
  }

  async function onConfirm(chatId: string, cbData: string, approved: boolean): Promise<void> {
    const m = /^(yes|no):(.*)$/s.exec(cbData);
    const id = m ? parseId(m[2]!) : null;
    // the bot derives `approved` from the same data; a disagreement is malformed
    if (!m || id === null || (m[1] === 'yes') !== approved) return;
    if (approved) {
      try {
        await confirmPendingFill(id, null, {
          repos: deps.repos,
          today: deps.today(),
          notify: makeBookingNotifier({ repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang }),
        });
      } catch (e) {
        await deps.send(chatId, confirmErrorText(e));
        return;
      }
      const row = await deps.repos.pendingRepo.get(id);
      if (!row) return;
      const booked = { ticker: row.ticker, side: row.side, shares: row.shares, price: formatUsd(row.price), date: row.filledOn };
      // A confirmed row carries the bucket the booking chose (decide writes it). Should it
      // ever be missing, say so by leaving the bucket out rather than printing a made-up one.
      await deps.send(
        chatId,
        row.bucketIdx == null ? t('booked-no-bucket', lang, booked) : t('booked', lang, { ...booked, bucket: bucketNo(row.bucketIdx) }),
      );
    } else {
      // No keep prompt over Telegram: the screenshot is not kept, but the reject
      // still freezes its record and sweeps the bytes when it was the last fill.
      let rejected;
      try {
        rejected = await rejectPendingFill(id, { repos: deps.repos }, { keepImage: false });
      } catch (e) {
        await deps.send(chatId, confirmErrorText(e));
        return;
      }
      if (!rejected) {
        await deps.send(chatId, t('confirm-err-already-handled', lang));
        return;
      }
      await deps.send(chatId, t('rejected-line', lang));
    }
  }

  async function onStatus(chatId: string): Promise<void> {
    const runs = (await deps.repos.runRepo.list()).filter((r) => r.status === 'active');
    const today = deps.today();
    const blocks: string[] = await splitHoldStatusLines(deps.repos, today, lang);
    for (const run of runs) {
      const st = ageState(await deps.repos.bucketRepo.loadState(run.id), today);
      const lines = [
        t('status-run-line', lang, { id: run.id, ticker: run.ticker }),
        t('status-cash', lang, { amount: formatUsd(BigInt(st.cashCents) * 100n) }),
      ];
      for (const b of st.buckets) {
        if (b.state === 'empty') {
          lines.push(t('bucket-idle', lang, { index: bucketNo(b.index) }));
        } else if (b.state === 'force_sell') {
          lines.push(t('bucket-force-sell', lang, { index: bucketNo(b.index), shares: b.shares, price: formatUsd(b.buyPrice) }));
        } else {
          lines.push(t('bucket-held', lang, { index: bucketNo(b.index), shares: b.shares, price: formatUsd(b.buyPrice) }));
        }
      }
      blocks.push(lines.join('\n'));
    }
    blocks.push(...(await vrStatusBlocks(deps.repos, lang)));
    blocks.push(...(await ibStatusBlocks(deps.repos, lang, today, orderDay(nyNowOf(deps)))));
    if (blocks.length === 0) {
      await deps.send(chatId, t('no-runs', lang));
      return;
    }
    await sendBlocks(deps.send, chatId, blocks);
  }

  async function onOrders(chatId: string): Promise<void> {
    const date = deps.today();
    const orders = await deps.repos.orderRepo.listOpenForDate(date);
    const blocks: string[] = await splitHoldStatusLines(deps.repos, date, lang);
    if (orders.length > 0) {
      const tickerOf = new Map((await deps.repos.runRepo.list()).map((r) => [r.id, r.ticker]));
      const byRun = new Map<number, string[]>();
      for (const o of orders) {
        const line = t('orders-line', lang, {
          id: o.id,
          kind: o.kind,
          shares: o.shares,
          price: formatUsd(o.limitPrice),
        });
        const group = byRun.get(o.runId);
        if (group) group.push(line);
        else byRun.set(o.runId, [line]);
      }
      for (const runId of [...byRun.keys()].sort((a, b) => a - b)) {
        const ticker = tickerOf.get(runId);
        const header =
          ticker === undefined
            ? t('orders-run-missing', lang, { id: runId })
            : t('status-run-line', lang, { id: runId, ticker });
        blocks.push([header, ...byRun.get(runId)!].join('\n'));
      }
    }
    blocks.push(...(await vrOrdersBlocks(deps.repos, lang)));
    blocks.push(...(await ibOrdersBlocks(deps.repos, lang, date, orderDay(nyNowOf(deps)))));
    if (blocks.length === 0) {
      await deps.send(chatId, t('no-orders', lang, { date }));
      return;
    }
    await sendBlocks(deps.send, chatId, blocks);
  }

  return { onPhoto: queue.onPhoto, onConfirm, onChoice: queue.onChoice, onStatus, onOrders, blocked: queue.blocked, reportExpired: queue.reportExpired };
}
