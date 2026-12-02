// The reasons a step of getting a ticker ready, or a simulation request, can fail, worded.
import { ApiError } from '../../../api.call';
import { errorText, type Translate } from '../../../errortext';

export type IbSimStep = '30m' | '1h' | 'daily' | 'sim';

const OWN_CODES = new Set(['ticker-held', 'unknown-symbol', 'no-candles', 'bars-not-ready', 'not-enough-bars', 'try-again', 'off']);
const NO_RETRY = new Set(['ticker-held', 'unknown-symbol', 'no-candles']);

/** The reason of a failed step or form request, worded; `retry` is false when asking again cannot help (ticker-held, unknown-symbol, no-candles). */
export function ibSimFailure(t: Translate, err: unknown): { text: string; retry: boolean } {
  if (err instanceof ApiError) {
    if (err.code.startsWith('market-data:')) return { text: t('ib.sim.err.marketData'), retry: true };
    if (OWN_CODES.has(err.code)) return { text: t(`ib.sim.err.${err.code}`), retry: !NO_RETRY.has(err.code) };
  }
  return { text: errorText(err, t), retry: true };
}
