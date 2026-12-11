// The ratio of a split as two fields, After then Before ("Edit figures" of MR and VR, "Fix shares and price" of IB). The owner's form re-fills
// its figures when a field loses focus.
import { useT } from '../i18n';
import { Field, Input } from './ui';

/** The largest part of a ratio the server takes (`MAX_SPLIT_PART` of `@st/market-data`). */
const MAX_PART = 1_000_000;

/** A ratio part as a number: a whole number from 1 to the bound, else null. */
export const splitRatioPart = (text: string): number | null => {
  const s = text.trim();
  const n = Number(s);
  return /^\d+$/.test(s) && n >= 1 && n <= MAX_PART ? n : null;
};

export function SplitRatioFields({ after, before, onAfter, onBefore, onBlur, testIdAfter, testIdBefore }: {
  after: string;
  before: string;
  onAfter: (text: string) => void;
  onBefore: (text: string) => void;
  onBlur: () => void;
  testIdAfter: string;
  testIdBefore: string;
}) {
  const t = useT();
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field label={t('splitHold.after')} hint={t('splitHold.ratioHint')}>
        <Input data-testid={testIdAfter} inputMode="numeric" value={after} onChange={(e) => onAfter(e.target.value)} onBlur={onBlur} />
      </Field>
      <Field label={t('splitHold.before')}>
        <Input data-testid={testIdBefore} inputMode="numeric" value={before} onChange={(e) => onBefore(e.target.value)} onBlur={onBlur} />
      </Field>
    </div>
  );
}
