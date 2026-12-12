// The buttons of one waiting row, with the notes that belong to them: Edit, Confirm and Reject; the hint of a row dated after today
// (it describes the disabled Confirm); the row's refusal. Each button is named by its row, so a screen reader hears which fill it acts on.
import type { ReactNode } from 'react';
import { useT } from '../../i18n';
import { Button } from '../ui';

export interface PendingRowActionsProps {
  /** `vrPending` or `ibPending`: the ids are `{prefix}Edit-{id}`, `{prefix}Confirm-{id}`, `{prefix}Reject-{id}`, `{prefix}FutureHint-{id}` and `{prefix}Error-{id}`. */
  testIdPrefix: string;
  row: { id: number; dateAfterToday: boolean };
  /** The row as a sentence ("Buy 3 @ $44.39 on 2026-12-08"): what names the buttons. */
  fill: string;
  /** The strategy's text under the date-after-today row ("Edit the date to confirm: ..."). */
  futureHint: string;
  /** True while any action runs; `busyRow` is the row whose action it is. */
  busy: boolean;
  busyRow: number | null;
  /** False hides Confirm (a row that can never be booked, or a closed run). */
  canConfirm?: boolean;
  /** False hides Edit (a closed run). */
  canEdit?: boolean;
  error?: string;
  onEdit: () => void;
  onConfirm: () => void;
  onReject: () => void;
  /** Notes of the strategy, between the buttons and the hint. */
  children?: ReactNode;
}

export function PendingRowActions({ testIdPrefix, row, fill, futureHint, busy, busyRow, canConfirm = true, canEdit = true, error, onEdit, onConfirm, onReject, children }: PendingRowActionsProps) {
  const t = useT();
  const named = (action: string) => t('pendingRowAction', { action, fill });
  const hintId = `${testIdPrefix}FutureHint-${row.id}`;
  return (
    <>
      <div className="flex justify-end gap-2">
        {canEdit && (
          <Button data-testid={`${testIdPrefix}Edit-${row.id}`} aria-label={named(t('fillEdit'))} disabled={busy} onClick={onEdit}>
            {t('fillEdit')}
          </Button>
        )}
        {canConfirm && (
          <Button
            variant="primary"
            data-testid={`${testIdPrefix}Confirm-${row.id}`}
            aria-label={named(t('pendingConfirm'))}
            aria-describedby={row.dateAfterToday ? hintId : undefined}
            busy={busyRow === row.id}
            disabled={row.dateAfterToday || busy}
            onClick={onConfirm}
          >
            {t('pendingConfirm')}
          </Button>
        )}
        <Button data-testid={`${testIdPrefix}Reject-${row.id}`} aria-label={named(t('pendingReject'))} disabled={busy} onClick={onReject}>
          {t('pendingReject')}
        </Button>
      </div>
      {children}
      {row.dateAfterToday && (
        <p id={hintId} data-testid={hintId} className="text-xs text-warning">
          {futureHint}
        </p>
      )}
      {error && (
        <p role="alert" data-testid={`${testIdPrefix}Error-${row.id}`} className="whitespace-pre-line text-xs text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
