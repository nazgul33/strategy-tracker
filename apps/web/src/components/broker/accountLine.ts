import type { BrokerAccountDto, BrokerCheckDto } from '../../api.broker.types';
import type { Translate } from '../../errortext';
import { priceUsd } from '../../format';

/** `Main US · Meritz · ****5678`: the nickname, the platform and the account number's last 4 digits. */
export function accountLabel(a: BrokerAccountDto, t: Translate): string {
  return t('settings.accounts.label', { nickname: a.nickname, platform: t(`platform.${a.platform}`), last4: a.accountLast4 });
}

/** A check in words: one line when it passed; when it failed, the reason, then the broker's code and detail when it gave a detail. */
export function checkLines(check: BrokerCheckDto, t: Translate): string[] {
  if (check.ok) {
    return [t('settings.accounts.check.ok', {
      account: t(`settings.accounts.check.account.${check.accountNumber}`),
      usd: priceUsd(check.usdOrderable),
      holdings: check.holdings,
      prices: t(`settings.accounts.check.prices.${check.prices}`),
    })];
  }
  const reason = t(`settings.accounts.check.fail.${check.reason}`);
  return check.detail === '' ? [reason] : [reason, t('settings.accounts.check.detail', { code: check.code, detail: check.detail })];
}
