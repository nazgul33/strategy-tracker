import { ApiError, NetworkError } from './api';
import { isoDate } from './format';

export type Translate = (key: string, params?: Record<string, string | number>) => string;

const SPLIT_CODES: readonly string[] = ['split-held', 'split-answered', 'split-fills-after', 'split-stale', 'split-answer-used', 'split-not-held'];

/** A refusal for a run's split hold (409): the run's data is as it was. The same words on every screen (`splitErr.<code>`). */
export const isSplitRefusal = (err: unknown): boolean => err instanceof ApiError && SPLIT_CODES.includes(err.code);

/** A refusal (422, or a split hold's 409) leaves the server's data as it was; any other failure leaves it in doubt. */
export const isRefusal = (err: unknown): boolean => (err instanceof ApiError && err.status === 422) || isSplitRefusal(err);

/** Words a caught request failure. `keyPrefix` names the screen's own codes, e.g. 'fillErr' for `fillErr.not-last`. */
export function errorText(err: unknown, t: Translate, keyPrefix?: string): string {
  if (err instanceof NetworkError) return t('errNetwork');
  if (err instanceof ApiError) {
    if (keyPrefix) {
      const key = `${keyPrefix}.${err.code}`;
      // A refusal that names the day a run closed (`closedOn`) words it as `{date}`.
      const own = t(key, typeof err.body.closedOn === 'string' ? { code: err.code, date: isoDate(err.body.closedOn) } : { code: err.code });
      if (own !== key) return own;
    }
    if (isSplitRefusal(err)) return t(`splitErr.${err.code}`);
    // A closed mean-reversion run refuses every owner write on its books: the same words on every screen.
    if (err.code === 'run-closed') return t('fillErr.run-closed');
    const server = err.status >= 500 || /^http-5\d\d$/.test(err.code);
    return t(server ? 'errServer' : 'errRequest', { code: err.code });
  }
  return err instanceof Error ? err.message : String(err);
}

/** Words a failed move of fills: the move's own refusals (`moveErr.<code>`), else the fill dialog's words for a replay's code. */
export function moveErrorText(err: unknown, t: Translate): string {
  if (err instanceof ApiError) {
    const key = `moveErr.${err.code}`;
    const own = t(key);
    if (own !== key) return own;
  }
  return errorText(err, t, 'fillErr');
}
