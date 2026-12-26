import { DomainError, formatUsd } from '@st/core';
import { bucketNo, langOf, t } from '@st/telegram/i18n';
import type { Lang, LangSource, MsgKey } from '@st/telegram/i18n';

import { confirmMrPendingFill, rejectMrPendingFill } from '../domain/mr/booking';
import { parseId } from '../http/params';
import { makeBookingNotifier } from './mr-booking-notifier';
import type { CaptureDeps } from './capture-types';

const CONFIRM_ERROR_KEYS: Record<string, MsgKey> = {
  'ticker-mismatch': 'confirm-err-ticker-mismatch',
  'pending-not-pending': 'confirm-err-already-handled',
  'pending-not-found-or-not-pending': 'confirm-err-already-handled',
  'no-empty-bucket': 'confirm-err-no-empty-bucket',
  'no-bucket-for-sell': 'confirm-err-no-bucket-for-sell',
  'too-many-shares': 'confirm-err-too-many-shares',
  'invalid-shares': 'confirm-err-invalid-shares',
  'fill-date-in-future': 'confirm-err-fill-date-in-future',
  'choose-bucket': 'confirm-err-choose-bucket',
  'split-held': 'confirm-err-split-held',
  'split-answered': 'confirm-err-split-answered',
  'run-closed': 'confirm-err-run-closed',
};

export function makeConfirmHandler(deps: CaptureDeps, langSource: LangSource) {
  // confirmMrPendingFill throws plain Errors (code in message) and DomainErrors (code in kind, message empty).
  function confirmErrorText(e: unknown, lang: Lang): string {
    const code = e instanceof DomainError ? e.kind : e instanceof Error ? e.message : String(e);
    if (Object.hasOwn(CONFIRM_ERROR_KEYS, code)) return t(CONFIRM_ERROR_KEYS[code], lang);
    return t('confirm-err-unknown', lang, { code: code || 'error' });
  }

  async function onConfirm(chatId: string, cbData: string, approved: boolean): Promise<void> {
    const lang = langOf(langSource);
    const m = /^(yes|no):(.*)$/s.exec(cbData);
    const id = m ? parseId(m[2]!) : null;
    // the bot derives `approved` from the same data; a disagreement is malformed
    if (!m || id === null || (m[1] === 'yes') !== approved) return;
    if (approved) {
      try {
        await confirmMrPendingFill(id, null, {
          repos: deps.repos,
          today: deps.today(),
          notify: makeBookingNotifier({ repos: deps.repos, allowedChatIds: deps.allowedChatIds, send: deps.send, lang: langSource }),
        });
      } catch (e) {
        await deps.send(chatId, confirmErrorText(e, lang));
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
      // still writes its decision and drops the image when it was the last fill.
      let rejected;
      try {
        rejected = await rejectMrPendingFill(id, { repos: deps.repos, today: deps.today() }, { keepImage: false });
      } catch (e) {
        await deps.send(chatId, confirmErrorText(e, lang));
        return;
      }
      if (!rejected) {
        await deps.send(chatId, t('confirm-err-already-handled', lang));
        return;
      }
      await deps.send(chatId, t('rejected-line', lang));
    }
  }

  return onConfirm;
}
