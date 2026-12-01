import type { Translate } from './errortext';

/** A calendar ratio as the server sends it: two numbers, or both null when the text could not be read, with the text as given. */
export interface SplitRatio {
  numerator: number | null;
  denominator: number | null;
  ratioText: string;
}

/** A ratio in words, `2-for-1` (`2대 1 분할`); one that could not be read is its text as given, in quotes. */
export function ratioWords(t: Translate, ratio: SplitRatio): string {
  return ratio.numerator !== null && ratio.denominator !== null
    ? t('settings.splits.ratio', { n: ratio.numerator, d: ratio.denominator })
    : t('settings.splits.ratioRaw', { text: ratio.ratioText });
}
