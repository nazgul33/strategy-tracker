import { ApiError, NetworkError } from './api';
import { isoDate } from './format';

export type Translate = (key: string, params?: Record<string, string | number>) => string;

const SPLIT_CODES: readonly string[] = ['split-held', 'split-answered', 'split-fills-after', 'split-stale', 'split-answer-used', 'split-not-held'];
/** The refusals of a Resume or a "no split", worded with the figures of their body (`splitPause.err.*`). */
const PAUSE_CODES: readonly string[] = ['split-unanswered', 'split-counted'];

/** A refusal for a run's split (409): the run's data is as it was. The same words on every screen. */
export const isSplitRefusal = (err: unknown): boolean => err instanceof ApiError && (SPLIT_CODES.includes(err.code) || PAUSE_CODES.includes(err.code));

/** `ticker` is the run's, which the refusal of an unanswered split names. */
function pauseText(err: ApiError, t: Translate, ticker: string): string {
  if (err.code === 'split-counted') return t('splitPause.err.counted', { shares: Number(err.body.shares) });
  const split = err.body.split as { effectiveOn?: string } | undefined;
  return t('splitPause.err.unanswered', { ticker, day: isoDate(split?.effectiveOn) });
}

/** A refusal (422, or a split hold's 409) leaves the server's data as it was; any other failure leaves it in doubt. */
export const isRefusal = (err: unknown): boolean => (err instanceof ApiError && err.status === 422) || isSplitRefusal(err);

/** The words every screen shares for a code its own catalog does not have: a split hold, a closed run, else the code in a worded fallback. */
function sharedText(t: Translate, code: string, server: boolean): string {
  if (SPLIT_CODES.includes(code)) return t(`splitErr.${code}`);
  // A closed mean-reversion run refuses every owner write on its books: the same words on every screen.
  if (code === 'run-closed') return t('fillErr.run-closed');
  // A Pause, Resume or Close of a run whose status had changed since the page read it.
  if (code === 'invalid transition') return t('errStatusChanged');
  return t(server ? 'errServer' : 'errRequest', { code });
}

/** Words a caught request failure. `keyPrefix` names the screen's own codes, e.g. 'fillErr' for `fillErr.not-last`. */
export function errorText(err: unknown, t: Translate, keyPrefix?: string, ticker = ''): string {
  if (err instanceof NetworkError) return t('errNetwork');
  if (err instanceof ApiError) {
    if (PAUSE_CODES.includes(err.code)) return pauseText(err, t, ticker);
    if (keyPrefix) {
      const key = `${keyPrefix}.${err.code}`;
      // A refusal that names the day a run closed (`closedOn`) words it as `{date}`.
      const own = t(key, typeof err.body.closedOn === 'string' ? { code: err.code, date: isoDate(err.body.closedOn) } : { code: err.code });
      if (own !== key) return own;
    }
    return sharedText(t, err.code, err.status >= 500 || /^http-5\d\d$/.test(err.code));
  }
  return err instanceof Error ? err.message : String(err);
}

/**
 * Words a bare code, as a "Confirm checked" press names a refused line or a run refused as a whole: the first of `prefixes` whose catalog has
 * the code (a space in a code is a hyphen in its key, so `not found` is `pendingErr.not-found`), then the words every screen shares (a split
 * hold, a closed run), then "The request failed ({code})." `params` fill the placeholders of the code's own words.
 */
export function codeText(t: Translate, code: string, prefixes: readonly string[], params: Record<string, string | number> = {}): string {
  const name = code.replace(/ /g, '-');
  for (const prefix of prefixes) {
    const key = `${prefix}.${name}`;
    const own = t(key, { code, ...params });
    if (own !== key) return own;
  }
  return sharedText(t, code, false);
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
