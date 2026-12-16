// A cash adjustment of an IB run: a signed amount that counts from the current cycle's start (the server dates it), allowed only
// before the cycle's first buy. Posts a `cash` correction; corrections are append-only, so a wrong one is fixed by adding another.
import { useState, type FormEvent } from 'react';

import { ibApi } from '../../api.ib';
import { errorText } from '../../errortext';
import { usdTextToCents } from '../../format';
import { useT } from '../../i18n';
import { limitDecimals, ungroupUsd } from '../../usd';
import { Button, Field, Input, Modal } from '../ui';

const MAX_CENTS = 2_147_483_647;
const MAX_NOTE = 255;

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
  /** The start date of the run's current cycle, the day the adjustment counts from. */
  cycleStart: string;
  onClose: () => void;
  onSaved: () => void;
}

export function IbCashDialog({ runId, cycleStart, onClose, onSaved }: IbCashDialogProps) {
  const t = useT();
  const [amount, setAmount] = useState('');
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
    const text = note.trim();
    if (text.length > MAX_NOTE) return setError(t('ibErr.invalid-note'));
    setBusy(true);
    try {
      await ibApi.addCorrection(runId, { kind: 'cash', amountCents, ...(text === '' ? {} : { note: text }) });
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
        <Field label={t('ib.cash.amount')} hint={t('ib.cash.hint', { date: cycleStart })}>
          <Input
            data-testid="ibCashAmountInput"
            value={amount}
            onChange={(e) => setAmount(limitDecimals(e.target.value, amount))}
            inputMode="text"
            placeholder="-12.34"
            autoFocus
            data-autofocus
            required
          />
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
