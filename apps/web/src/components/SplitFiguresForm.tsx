// "Edit figures" of the split hold of an MR or VR run: the ratio as After : Before, the shares after and the cash in lieu. A ratio field that
// loses focus with both parts valid re-fills the two figures from it (the figures stay editable). The ratio is required on save.
// A run with no shares before the split has no figures: only the ratio is asked for.
import { splitFigures, splitFiguresAtNewPrice, type SplitFigures } from '@st/core';
import { useState } from 'react';

import type { SplitHoldDto, SplitPrefillDto } from '../api.runsplits.types';
import { centsToUsdText, usdTextToCents } from '../format';
import { useT } from '../i18n';
import { limitDecimals } from '../usd';
import { SplitRatioFields, splitRatioPart } from './SplitRatioFields';
import { Button, Field, Input } from './ui';

export interface SplitFiguresBody {
  numerator: number;
  denominator: number;
  sharesAfter: number;
  cashInLieuCents: number;
}

const textOf = (n: number | null): string => (n === null ? '' : String(n));

/** The figures of `after : before` from the stored close, by its terms: the choice the server's `splitPrefill` makes. */
function figuresOf(prefill: SplitPrefillDto, after: number, before: number): SplitFigures {
  const base = { sharesBefore: prefill.sharesBefore, after, before };
  const close = prefill.close === null ? null : BigInt(prefill.close.price);
  return prefill.close?.terms === 'new' ? splitFiguresAtNewPrice({ ...base, priceNew: close }) : splitFigures({ ...base, closeOld: close });
}

export function SplitFiguresForm({ hold, prefill, busy, blocked = false, onSave, onInvalid, onCancel }: {
  hold: SplitHoldDto;
  prefill: SplitPrefillDto;
  busy: boolean;
  /** Nothing can be saved (fills dated on or after the split); Cancel still closes the form. */
  blocked?: boolean;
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
    const a = splitRatioPart(after);
    const b = splitRatioPart(before);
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
    const numerator = splitRatioPart(after);
    const denominator = splitRatioPart(before);
    if (numerator === null || denominator === null) return onInvalid(t('splitErr.split-ratio-needed'));
    if (prefill.sharesBefore === 0) return onSave({ numerator, denominator, sharesAfter: 0, cashInLieuCents: 0 });
    const sharesAfter = shares.trim();
    const cashInLieuCents = usdTextToCents(cash.trim());
    if (!/^\d+$/.test(sharesAfter) || Number(sharesAfter) < 1 || cashInLieuCents === null || cashInLieuCents < 0) return onInvalid(t('splitHold.invalid'));
    onSave({ numerator, denominator, sharesAfter: Number(sharesAfter), cashInLieuCents });
  };

  return (
    <div className="space-y-2">
      <SplitRatioFields
        after={after}
        before={before}
        onAfter={setAfter}
        onBefore={setBefore}
        onBlur={refill}
        testIdAfter="splitHoldEditAfter"
        testIdBefore="splitHoldEditBefore"
      />
      <div className="flex flex-wrap items-end gap-3">
        {prefill.sharesBefore > 0 && (
          <>
            <Field label={t('splitHold.sharesAfter')}>
              <Input data-testid="splitHoldEditShares" inputMode="numeric" value={shares} onChange={(e) => setShares(e.target.value)} />
            </Field>
            <Field label={t('splitHold.cashInLieu')}>
              <Input data-testid="splitHoldEditCash" inputMode="decimal" value={cash} onChange={(e) => setCash(limitDecimals(e.target.value, cash))} />
            </Field>
          </>
        )}
        <Button variant="primary" data-testid="splitHoldEditSave" disabled={busy || blocked} onClick={save}>
          {t('splitHold.save')}
        </Button>
        <Button disabled={busy} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </div>
  );
}
