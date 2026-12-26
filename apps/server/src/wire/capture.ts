import { buildPendingKeyboard } from '@st/telegram';
import { platformName } from '@st/telegram/broker';
import { langOf, t } from '@st/telegram/i18n';
import type { Lang } from '@st/telegram/i18n';

import type { CaptureConflict, CaptureOutcome } from '../domain/mr/booking';
import { broadcastNotice } from './broadcast';
import { badExtractMessage } from './capture-bad-extract-message';
import { makeConfirmHandler } from './mr-capture-confirm';
import { makeQueueHandlers } from './capture-queue';
import { brief } from './capture-queue-parts';
import { pendingMessage } from './mr-capture-pending-message';
import { sha256 } from '../domain/hash';
import { makePhotoMasker } from './capture-mask-call';
import { makeCaptureRouting, visionIsSet } from './capture-route';
import { readCall } from './capture-route-record';
import type { BadExtractEvent, CaptureEvent, CaptureStrategy } from './capture-route';
import { makeStatusHandlers } from './capture-status';
import type { CaptureDeps } from './capture-types';
import { STRATEGY_LABEL_KEYS } from './strategy-labels';
import { ibCaptureMessage } from './ib-capture-message';
import { vrCaptureMessage } from './vr-capture-message';

export type { CaptureDeps, CaptureRepos } from './capture-types';

export function makeCaptureHandlers(deps: CaptureDeps) {
  // Read on every use, so a language saved on the Settings page applies at once.
  const langSource = deps.lang ?? 'en';
  // the queue counts a read in `deps.inflight` from its claim, so its route must not count it again
  const routeCapture = makeCaptureRouting({ ...deps, inflight: undefined });
  const queue = makeQueueHandlers({
    repos: deps.repos, lang: langSource, chatIds: deps.allowedChatIds, today: deps.today, now: deps.now ?? (() => new Date()), send: deps.send, route: routeCapture, reply,
    visionReady: async () => visionIsSet(await deps.getVision()),
    recordNotConfigured: async (image, pinnedRunId) => {
      const model = (await deps.getVision()).model ?? 'none';
      const imageHash = await sha256(new TextEncoder().encode(image.base64));
      await deps.repos.visionCallRepo.insert(readCall({ source: 'telegram', strategy: null, runId: pinnedRunId, imageHash }, model, null, 0));
    },
    mask: deps.maskScreenshots ? makePhotoMasker({
      getVision: deps.getVision, today: deps.today, fetchImpl: deps.fetchImpl,
      recordCall: deps.recordCall ?? ((c) => deps.repos.visionCallRepo.insert(c)),
    }) : undefined,
    inflight: deps.inflight, lane: deps.lane, chatAction: deps.chatAction, every: deps.every,
  });

  // A failed read, worded by kind: recorded for System notices (no run) and then sent, to the asking chat only,
  // threaded to the photo when its message id is known.
  // broadcastNotice logs a failing insert or send and never throws, so the photo handler resolves.
  async function tellBadExtract(chatId: string, event: BadExtractEvent, extra?: Record<string, unknown>): Promise<void> {
    const text = badExtractMessage(event, langOf(langSource));
    await broadcastNotice(
      { allowedChatIds: [chatId], send: deps.send, notificationRepo: deps.repos.notificationRepo },
      null, extra === undefined ? text : { record: text, send: [text], extra }, { kind: 'capture-bad-extract' },
    );
  }

  // A row with no message id is sent exactly as before, with two arguments.
  const sendTo = (chatId: string, text: string, extra: Record<string, unknown> | undefined): Promise<void> =>
    extra === undefined ? deps.send(chatId, text) : deps.send(chatId, text, extra);

  function strategyLabel(strategy: CaptureStrategy, lang: Lang): string {
    return t(STRATEGY_LABEL_KEYS[strategy], lang);
  }

  async function reply(chatId: string, event: CaptureEvent, extra?: Record<string, unknown>): Promise<void> {
    const lang = langOf(langSource);
    switch (event.type) {
      case 'unknown-run':
        await sendTo(chatId, t('unknown-run', lang, { id: event.id }), extra);
        return;
      case 'run-closed':
        await sendTo(chatId, t('capture-run-closed', lang, { id: event.runId, ticker: event.ticker }), extra);
        return;
      case 'account-run':
        await sendTo(chatId, t('broker-photo-refused', lang, { id: event.runId, platform: platformName(event.platform, lang) }), extra);
        return;
      case 'vision-not-configured':
        await sendTo(chatId, t('vision-not-configured', lang), extra);
        return;
      case 'bad-extract':
        await tellBadExtract(chatId, event, extra);
        return;
      case 'not-checked':
        await sendTo(chatId, t('capture-not-checked', lang), extra);
        return;
      case 'pin-nomatch':
        await sendTo(chatId, t('capture-pin-nomatch', lang, { ticker: event.ticker, id: event.runId }), extra);
        return;
      case 'pin-skipped':
        await sendTo(chatId, t('capture-pin-skipped', lang, { tickers: event.tickers.join(', '), id: event.runId }), extra);
        return;
      case 'no-run':
        await sendTo(chatId, t('capture-no-run', lang, { ticker: event.ticker, strategy: strategyLabel(event.strategy, lang) }), extra);
        return;
      case 'ambiguous':
        await sendTo(chatId, t('capture-ambiguous', lang, { ticker: event.ticker, strategy: strategyLabel(event.strategy, lang) }), extra);
        return;
      case 'outcome':
        await sendOutcome(chatId, event.outcome, extra);
        return;
      case 'vr-outcome':
        await sendTo(chatId, vrCaptureMessage(event, lang), extra);
        return;
      case 'ib-outcome':
        await sendTo(chatId, ibCaptureMessage(event, lang), extra);
        return;
      default: {
        const unhandled: never = event;
        return unhandled;
      }
    }
  }

  async function sendOutcome(chatId: string, outcome: CaptureOutcome, extra?: Record<string, unknown>): Promise<void> {
    const lang = langOf(langSource);
    if (outcome === 'duplicate') {
      await sendTo(chatId, t('duplicate-capture', lang), extra);
      return;
    }
    if (outcome === 'rejected') {
      await tellBadExtract(chatId, { type: 'bad-extract', reason: 'empty', detail: 'no fills recognized' }, extra);
      return;
    }
    const pending = 'pending' in outcome ? outcome.pending : [];
    const conflicts = 'conflicts' in outcome ? outcome.conflicts : [];
    // A message that fails to send never stops the ones after it (each fill message carries its own Yes / No buttons):
    // every send is tried and the failures are thrown once at the end, so the caller words the fallback.
    let failed = 0;
    let first: unknown;
    const attempt = async (text: string, more?: Record<string, unknown>): Promise<void> => {
      try {
        await deps.send(chatId, text, more === undefined && extra === undefined ? undefined : { ...extra, ...more });
      } catch (e) {
        if (failed++ === 0) first = e;
      }
    };
    if (pending.length > 0 && conflicts.length > 0) {
      await attempt(t('capture-conflicts-head', lang));
    }
    for (const c of conflicts) await attempt(conflictLine(c, lang));
    if (pending.length > 0 && 'bookedEarlier' in outcome && outcome.bookedEarlier) {
      await attempt(t('capture-booked-earlier', lang));
    }
    for (const row of pending) {
      const { text, buttons } = pendingMessage(row, lang);
      await attempt(text, buttons ? { reply_markup: buildPendingKeyboard(String(row.id)) } : undefined);
    }
    if (failed > 0) throw new Error(`${failed} of the outcome messages could not be sent; the first: ${brief(first)}`);
  }

  function conflictLine(c: CaptureConflict, lang: Lang): string {
    const base = { ticker: c.ticker, side: c.side, shares: c.shares, date: c.filledOn, extracted: c.extractedPrice };
    if (c.matchedKind === 'pending') {
      const key = c.grewFrom !== undefined ? 'capture-conflict-grew' : 'capture-conflict-pending';
      return t(key, lang, { ...base, id: c.pendingId, dupPrice: c.pendingPrice, from: c.grewFrom ?? c.shares });
    }
    if (c.correction?.status === 'fill-gone') {
      return t('capture-conflict-gone', lang, { ...base, id: c.bookedId });
    }
    const booked = { ...base, id: c.bookedId, dupPrice: c.bookedPrice, from: c.grewFrom ?? c.shares };
    if (c.several) {
      return t('capture-conflict-several', lang, { ...booked, count: c.several.count, from: c.several.shares });
    }
    if (c.correction?.status === 'dismissed') {
      return t(c.grewFrom !== undefined ? 'capture-conflict-grew-dismissed' : 'capture-conflict-dismissed', lang, booked);
    }
    return t(c.grewFrom !== undefined ? 'capture-conflict-grew-booked' : 'capture-conflict', lang, booked);
  }

  const onConfirm = makeConfirmHandler(deps, langSource);
  const { onStatus, onOrders } = makeStatusHandlers(deps, langSource);

  return { onPhoto: queue.onPhoto, onConfirm, onChoice: queue.onChoice, onStatus, onOrders, blocked: queue.blocked, reportExpired: queue.reportExpired, reportRequeued: queue.reportRequeued, remindParked: queue.remindParked, askUnasked: queue.askUnasked, requeueStranded: queue.requeueStranded, takeInPinnedFronts: queue.takeInPinnedFronts, laneIds: queue.laneIds, settled: queue.settled };
}
