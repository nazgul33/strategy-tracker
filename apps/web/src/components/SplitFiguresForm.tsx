// "Edit figures" of the split hold of an MR or VR run: the ratio as After : Before, the shares after and the cash in lieu. A ratio field that
// loses focus with both parts valid re-fills the two figures from it (the figures stay editable). The ratio is required on save.
import { splitFigures, splitFiguresAtNewPrice, type SplitFigures } from '@st/core';
import { useState } from 'react';

import type { SplitHoldDto, SplitPrefillDto } from '../api.runsplits.types';
import { centsToUsdText, usdTextToCents } from '../format';
import { useT } from '../i18n';
import { Button, Field, Input } from './ui';

/** The largest part of a ratio the server takes (`MAX_SPLIT_PART` of `@st/market-data`). */
const MAX_PART = 1_000_000;

export interface SplitFiguresBody {
  numerator: number;
  denominator: number;
  sharesAfter: number;
  cashInLieuCents: number;
}

/** A ratio part as a number: a whole number from 1 to the bound, else null. */
const partOf = (text: string): number | null => {
  const s = text.trim();
  const n = Number(s);
  return /^\d+$/.test(s) && n >= 1 && n <= MAX_PART ? n : null;
};

const textOf = (n: number | null): string => (n === null ? '' : String(n));

/** The figures of `after : before` from the stored close, by its terms: the choice the server's `splitPrefill` makes. */
function figuresOf(prefill: SplitPrefillDto, after: number, before: number): SplitFigures {
  const base = { sharesBefore: prefill.sharesBefore, after, before };
  const close = prefill.close === null ? null : BigInt(prefill.close.price);
  return prefill.close?.terms === 'new' ? splitFiguresAtNewPrice({ ...base, priceNew: close }) : splitFigures({ ...base, closeOld: close });
}

export function SplitFiguresForm({ hold, prefill, busy, onSave, onInvalid, onCancel }: {
  hold: SplitHoldDto;
  prefill: SplitPrefillDto;
  busy: boolean;
  onSave: (body: SplitFiguresBody) => void;
  onInvalid: (text: string) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [after, setAfter] = useState(textOf(hold.numerator));
  const [before, setBefore] = useState(textOf(hold.denominator));
  const [shares, setShares] = useState(textOf(prefill.sharesAfter));
  const [cash, setCash] = useState(prefill.cashInLieuCents === null ? '' : centsToUsdText(prefill.cashInLieuCents));

  // The ratio the figures on screen were computed from (the hold's, or none); a blur that leaves it as it is keeps what the owner typed.
  const [basis, setBasis] = useState<{ after: number; before: number } | null>(
    hold.numerator !== null && hold.denominator !== null ? { after: hold.numerator, before: hold.denominator } : null,
  );

  const refill = () => {
    const a = partOf(after);
    const b = partOf(before);
    if (a === null || b === null) return;
    if (basis !== null && a * basis.before === basis.after * b) return;
    setBasis({ after: a, before: b });
    // The hold's own ratio gets the server's pre-fill figures, so Confirm and Edit figures agree.
    const detected = hold.numerator !== null && hold.denominator !== null && a * hold.denominator === hold.numerator * b;
    if (detected && prefill.sharesAfter !== null && prefill.cashInLieuCents !== null) {
      setShares(String(prefill.sharesAfter));
      setCash(centsToUsdText(prefill.cashInLieuCents));
      return;
    }
    const figures = figuresOf(prefill, a, b);
    setShares(String(figures.sharesAfter));
    setCash(centsToUsdText(figures.cashInLieuCents));
  };

  const save = () => {
    const numerator = partOf(after);
    const denominator = partOf(before);
    if (numerator === null || denominator === null) return onInvalid(t('splitErr.split-ratio-needed'));
    const sharesAfter = shares.trim();
    const cashInLieuCents = usdTextToCents(cash.trim());
    if (!/^\d+$/.test(sharesAfter) || Number(sharesAfter) < 1 || cashInLieuCents === null || cashInLieuCents < 0) return onInvalid(t('splitHold.invalid'));
    onSave({ numerator, denominator, sharesAfter: Number(sharesAfter), cashInLieuCents });
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('splitHold.after')} hint={t('splitHold.ratioHint')}>
          <Input data-testid="splitHoldEditAfter" inputMode="numeric" value={after} onChange={(e) => setAfter(e.target.value)} onBlur={refill} />
        </Field>
        <Field label={t('splitHold.before')}>
          <Input data-testid="splitHoldEditBefore" inputMode="numeric" value={before} onChange={(e) => setBefore(e.target.value)} onBlur={refill} />
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t('splitHold.sharesAfter')}>
          <Input data-testid="splitHoldEditShares" inputMode="numeric" value={shares} onChange={(e) => setShares(e.target.value)} />
        </Field>
        <Field label={t('splitHold.cashInLieu')}>
          <Input data-testid="splitHoldEditCash" inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
        </Field>
        <Button variant="primary" data-testid="splitHoldEditSave" disabled={busy} onClick={save}>
          {t('splitHold.save')}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </div>
  );
}
