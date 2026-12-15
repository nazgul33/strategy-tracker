// The buttons of one waiting row, with the notes that belong to them: Edit, Confirm and Reject; the hint of a row dated after today
// (it describes the disabled Confirm); the row's refusal. Each button is named by its row, so a screen reader hears which fill it acts on.
// In a line of the pending review (`links`) Edit and Reject are drawn as the row's small links.
import type { ButtonHTMLAttributes, ReactNode } from 'react';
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
  /** True draws Edit and Reject as the small links of a pending review line (spec D28); they are larger on a phone. */
  links?: boolean;
  error?: string;
  onEdit: () => void;
  onConfirm: () => void;
  onReject: () => void;
  /** Notes of the strategy, between the buttons and the hint. */
  children?: ReactNode;
}

const LINK = 'rounded px-1.5 py-px text-[11px] hover:enabled:bg-foreground/10 disabled:cursor-default disabled:opacity-40 max-md:px-2.5 max-md:py-1.5';

function RowLink({ className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`${LINK} ${className}`} {...rest} />;
}

export function PendingRowActions({ testIdPrefix, row, fill, futureHint, busy, busyRow, canConfirm = true, canEdit = true, links = false, error, onEdit, onConfirm, onReject, children }: PendingRowActionsProps) {
  const t = useT();
  const named = (action: string) => t('pendingRowAction', { action, fill });
  const hintId = `${testIdPrefix}FutureHint-${row.id}`;
  const Act = links ? RowLink : Button;
  return (
    <>
      <div className={links ? 'flex items-center justify-end gap-0.5' : 'flex justify-end gap-2'}>
        {canEdit && (
          <Act data-testid={`${testIdPrefix}Edit-${row.id}`} aria-label={named(t('fillEdit'))} disabled={busy} className={links ? 'text-info' : undefined} onClick={onEdit}>
            {t('fillEdit')}
          </Act>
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
        <Act data-testid={`${testIdPrefix}Reject-${row.id}`} aria-label={named(t('pendingReject'))} disabled={busy} className={links ? 'text-muted-foreground hover:enabled:text-destructive' : undefined} onClick={onReject}>
          {t('pendingReject')}
        </Act>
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
