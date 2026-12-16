// The links of one waiting row in a line of the pending review (spec D28): Edit and Reject, each named by its row, so a screen reader hears
// which fill it acts on. A row is booked by its tick and "Confirm checked"; it has no button of its own for that. The view rests the links
// while it is busy (they sit in its disabled fieldset).
import type { ButtonHTMLAttributes } from 'react';
import { useT } from '../../i18n';
import { NARROW_LINK } from './useNarrow';

export interface PendingRowActionsProps {
  /** `vrPending` or `ibPending`: the ids are `{prefix}Edit-{id}` and `{prefix}Reject-{id}`. */
  testIdPrefix: string;
  row: { id: number };
  /** The row as a sentence ("Buy 3 @ $44.39 on 2026-12-08"): what names the links. */
  fill: string;
  /** False hides Edit (a closed run). */
  canEdit?: boolean;
  /** Edit cannot open now: the id of the element that says why. Edit is drawn disabled and described by it. */
  editOff?: string;
  onEdit: () => void;
  onReject: () => void;
}

const LINK = `rounded px-1.5 py-px text-[11px] hover:enabled:bg-foreground/10 disabled:cursor-default disabled:opacity-40 ${NARROW_LINK}`;

function RowLink({ className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`${LINK} ${className}`} {...rest} />;
}

export function PendingRowActions({ testIdPrefix, row, fill, canEdit = true, editOff, onEdit, onReject }: PendingRowActionsProps) {
  const t = useT();
  const named = (action: string) => t('pendingRowAction', { action, fill });
  return (
    <div className="flex items-center justify-end gap-0.5">
      {canEdit && (
        <RowLink
          data-testid={`${testIdPrefix}Edit-${row.id}`}
          aria-label={named(t('fillEdit'))}
          aria-describedby={editOff}
          disabled={editOff !== undefined}
          className="text-info"
          onClick={onEdit}
        >
          {t('fillEdit')}
        </RowLink>
      )}
      <RowLink data-testid={`${testIdPrefix}Reject-${row.id}`} aria-label={named(t('pendingReject'))} className="text-muted-foreground hover:enabled:text-destructive" onClick={onReject}>
        {t('pendingReject')}
      </RowLink>
    </div>
  );
}
