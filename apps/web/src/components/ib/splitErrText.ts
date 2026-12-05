// The runs a refused split change names (`runs`, the ids in the body of the refusal), worded with the refusal's own text.
import { ApiError } from '../../api';
import type { Translate } from '../../errortext';

/** For an ApiError whose body has `runs` (an array of ids): t(`ibErr.${code}`, { runs: '#7, #9' }); null otherwise. */
export function splitRunsText(err: unknown, t: Translate): string | null {
  if (!(err instanceof ApiError)) return null;
  const runs = err.body.runs;
  if (!Array.isArray(runs) || runs.length === 0) return null;
  const ids = runs.filter((id): id is number => typeof id === 'number');
  if (ids.length === 0) return null;
  return t(`ibErr.${err.code}`, { runs: ids.map((id) => `#${id}`).join(', ') });
}

const RUN_CODES = ['ib-split-breaks-run', 'ib-split-in-use', 'ib-split-ends-other-run', 'ib-split-merge-conflict'];

/** The text of a refusal that names runs; a refusal of that kind whose body names none still words without a literal `{runs}` (a dash stands). Null for any other error. */
export function splitErrText(err: unknown, t: Translate): string | null {
  const named = splitRunsText(err, t);
  if (named !== null) return named;
  return err instanceof ApiError && RUN_CODES.includes(err.code) ? t(`ibErr.${err.code}`, { runs: '—' }) : null;
}
