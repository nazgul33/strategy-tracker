// What the run lists, the run pages and the Dashboard say about a run's open split, and how the run pages' banners word the way it was found.
import type { RunStatus } from '../api';
import type { OpenSplitDto, RunPauseCauseDto } from '../api.splitpause.types';
import type { Translate } from '../errortext';
import { ET, isoDate, nyClock, priceUsd } from '../format';
import { useT } from '../i18n';

/** A paused run's cause; undefined for a run that is not paused, which has no "stays paused" to say. */
export const causeOf = (run: { status: RunStatus; pauseCause?: RunPauseCauseDto }): RunPauseCauseDto | undefined =>
  run.status === 'paused' ? run.pauseCause : undefined;

function ratioText(t: Translate, numerator: number | null, denominator: number | null): string {
  return numerator === null || denominator === null ? t('splitHold.ratioUnknown') : t('splitPause.ratio', { num: numerator, den: denominator });
}

export function foundText(t: Translate, split: OpenSplitDto, ticker: string): string {
  const day = isoDate(split.effectiveOn);
  const ratio = ratioText(t, split.numerator, split.denominator);
  const { found, seen } = split;
  if (found !== 'jump') return t(`splitPause.found.${found}`, { ticker, ratio, day });
  if (seen === null) return t('splitPause.found.missing', { ticker });
  return t('splitPause.found.jump', {
    ticker,
    before: priceUsd(seen.before),
    beforeOn: isoDate(seen.beforeOn),
    after: priceUsd(seen.after),
    // a price of today carries its New York minute
    afterOn: seen.afterAt === null ? isoDate(seen.afterOn) : `${isoDate(seen.afterOn)}, ${nyClock(new Date(seen.afterAt * 1000).toISOString()).replace(` ${ET}`, '')}`,
    ratio: ratioText(t, seen.ratioNum, seen.ratioDen),
  });
}

function lineText(t: Translate, split: OpenSplitDto | null): string {
  if (split === null) return t('splitPause.line.resume');
  const kind = split.question ? 'ask' : 'check';
  return split.numerator === null || split.denominator === null
    ? t(`splitPause.line.${kind}NoRatio`)
    : t(`splitPause.line.${kind}`, { num: split.numerator, den: split.denominator });
}

/**
 * `split` null: a run its split paused with none open any more. `pauseCause` null: the owner paused the run himself, so no answer
 * resumes it; a run that is not paused passes none.
 */
export function SplitPauseLine({ split, pauseCause }: { split: OpenSplitDto | null; pauseCause?: RunPauseCauseDto }) {
  const t = useT();
  return (
    <>
      <span data-testid="splitPauseLine" className="block">
        {lineText(t, split)}
      </span>
      {pauseCause === null && (
        <span data-testid="splitPauseStays" className="block">
          {t('splitPause.stays')}
        </span>
      )}
    </>
  );
}
