// A cash adjustment of an IB run: a signed amount from a date on (dividends, interest, a fee, a deposit or a withdrawal).
// Posts a `cash` correction; corrections are append-only, so a wrong one is fixed by adding another.
import { useState, type FormEvent } from 'react';

import { ibApi } from '../../api.ib';
import { errorText } from '../../errortext';
import { usdTextToCents } from '../../format';
import { useT } from '../../i18n';
import { ungroupUsd } from '../../usd';
import { Button, Field, Input, Modal } from '../ui';

const MAX_CENTS = 2_147_483_647;
const MAX_NOTE = 255;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The typed amount as signed cents: one leading + or -, grouping commas allowed; null when it is not an amount. */
function cashCents(text: string): number | null {
  const typed = text.trim();
  const sign = typed.startsWith('-') ? -1 : 1;
  const rest = ungroupUsd(/^[+-]/.test(typed) ? typed.slice(1) : typed);
  if (/^[+-]/.test(rest)) return null;
  const cents = usdTextToCents(rest);
  return cents === null ? null : sign * cents || 0;
}

export interface IbCashDialogProps {
  runId: number;
  /** The server's New York date, the default for the date the adjustment counts from. */
  today: string;
  onClose: () => void;
  onSaved: () => void;
}

export function IbCashDialog({ runId, today, onClose, onSaved }: IbCashDialogProps) {
  const t = useT();
  const [amount, setAmount] = useState('');
  const [effectiveOn, setEffectiveOn] = useState(today);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const amountCents = cashCents(amount);
    if (amountCents === null) return setError(t('ib.invalidCashFormat'));
    if (amountCents === 0) return setError(t('ib.invalidCashAmount'));
    if (Math.abs(amountCents) > MAX_CENTS) return setError(t('ib.cashAmountTooLarge'));
    if (!ISO_DATE.test(effectiveOn)) return setError(t('manualInvalidDate'));
    const text = note.trim();
    if (text.length > MAX_NOTE) return setError(t('ibErr.invalid-note'));
    setBusy(true);
    try {
      await ibApi.addCorrection(runId, { kind: 'cash', effectiveOn, amountCents, ...(text === '' ? {} : { note: text }) });
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(err, t, 'ibErr'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('ib.corrCash')} onClose={onClose} closeOnEscape={false} dismissible={!busy}>
      <form onSubmit={(e) => void submit(e)} className="space-y-3">
        <Field label={t('ib.cash.amount')} hint={t('ib.cash.hint')}>
          <Input
            data-testid="ibCashAmountInput"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="text"
            placeholder="-12.34"
            autoFocus
            data-autofocus
            required
          />
        </Field>
        <Field label={t('ib.cash.date')}>
          <Input type="date" data-testid="ibCashDateInput" value={effectiveOn} onChange={(e) => setEffectiveOn(e.target.value)} required />
        </Field>
        <Field label={`${t('manualNote')} (${t('optional')})`}>
          <Input data-testid="ibCashNoteInput" value={note} onChange={(e) => setNote(e.target.value)} maxLength={MAX_NOTE} />
        </Field>
        {error !== null && (
          <p data-testid="error" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button type="submit" variant="primary" busy={busy}>
            {t('save')}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
