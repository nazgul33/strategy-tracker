// The waiting screenshot fills of one day of an IB run, one row each: the figures read, how the fill stands against the orders
// sent that day (label, the order it matches, what was assumed for it), the notes, and Edit, Confirm and Reject.
import type { IbPendingDto } from '../../api.ib.pending.types';
import { centsUsd } from '../../format';
import { useT } from '../../i18n';
import { ScreenshotLink } from '../ScreenshotLink';
import { readPriceUsd } from '../vr/vrText';
import { Badge, Button, TableWrap, Td, Th } from '../ui';
import { warnDayOf, type IbWarnDay } from './ibFillWarning';
import { LABEL_TONE, labelHint, labelText, leftByConfirmAllWhy, orderLineText, pendingOutcomeText } from './ibPendingRowText';
import { rowKindText } from './ibText';

const NUM = 'text-right tabular-nums';

// The note under a row that Confirm all as expected leaves (a row dated in an ended cycle has its own note).
const LEFT_KEY = {
  'settled-by-hand': 'ib.pendingRows.settledByHand',
  kind: 'ib.pendingRows.notInConfirmAllKind',
  other: 'ib.pendingRows.notInConfirmAll',
} as const;
const LEFT_TESTID = {
  'settled-by-hand': (id: number) => `ibPendingSettledByHand-${id}`,
  kind: (id: number) => `ibPendingNotInConfirmAllKind-${id}`,
  other: (id: number) => `ibPendingNotInConfirmAll-${id}`,
} as const;

export interface IbPendingRowTableProps {
  rows: IbPendingDto[];
  /** True while any action runs; `busyRow` is the row whose action it is. */
  busy: boolean;
  busyRow: number | null;
  rowErrors: Record<number, string>;
  /** The days a fill that books with no order kind would settle (`detail.warnDays`). */
  warnDays?: IbWarnDay[];
  onEdit: (row: IbPendingDto) => void;
  onDecide: (row: IbPendingDto, action: 'confirm' | 'reject') => void;
}

export function IbPendingRowTable({ rows, busy, busyRow, rowErrors, warnDays = [], onEdit, onDecide }: IbPendingRowTableProps) {
  const t = useT();
  return (
    <TableWrap>
      <thead>
        <tr>
          <Th>{t('fillColSide')}</Th>
          <Th className="text-right">{t('ib.colQty')}</Th>
          <Th className="text-right">{t('fillColPrice')}</Th>
          <Th className="text-right">{t('vr.colOrderPrice')}</Th>
          <Th className="text-right">{t('fillColFee')}</Th>
          <Th>{t('pendingColScreenshot')}</Th>
          <Th>{t('ib.pendingRows.colLabel')}</Th>
          <Th>{t('fillColNote')}</Th>
          <Th className="text-right">{t('fillColActions')}</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => {
          const hint = labelHint(t, r.label);
          const why = leftByConfirmAllWhy(r);
          // A fill with no order kind settles its day: the same decision as the fill dialog's warning for a typed fill of that date.
          // A row of an ended cycle cannot be confirmed, so it settles nothing.
          const settles = r.bookKind === null && !r.cycleClosed ? warnDayOf(warnDays, r.filledOn) : null;
          return (
            <tr key={r.id} data-testid={`ibPendingRow-${r.id}`}>
              <Td>
                <Badge tone={r.side === 'buy' ? 'info' : 'primary'}>{t(r.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Badge>
              </Td>
              <Td className={NUM}>{r.shares}</Td>
              <Td className={NUM}>{readPriceUsd(r.price)}</Td>
              <Td className={NUM}>{r.orderPrice === null ? '' : readPriceUsd(r.orderPrice)}</Td>
              <Td className={NUM}>{r.fee === null ? t('pendingFeeAuto') : centsUsd(r.fee)}</Td>
              <Td>
                {r.hasImage ? <ScreenshotLink captureId={r.captureId} imgClassName="h-10 w-auto rounded border border-border" /> : '—'}
              </Td>
              <Td className="text-xs">
                <span data-testid={`ibPendingLabel-${r.id}`} aria-describedby={hint === null ? undefined : `ibPendingLabelHint-${r.id}`}>
                  <Badge tone={LABEL_TONE[r.label]}>{labelText(t, r.label)}</Badge>
                </span>
                {hint !== null && (
                  <p id={`ibPendingLabelHint-${r.id}`} data-testid={`ibPendingLabelHint-${r.id}`} className="mt-1 text-muted-foreground">
                    {hint}
                  </p>
                )}
                {r.order !== null && (
                  <>
                    <p data-testid={`ibPendingOrder-${r.id}`} className="mt-1">
                      {t('ib.pendingRows.order', { order: orderLineText(t, r.order) })}
                    </p>
                    {r.order.outcome !== null && (
                      <p data-testid={`ibPendingAssumed-${r.id}`} className="text-muted-foreground">
                        {t('ib.pendingRows.assumed', { outcome: pendingOutcomeText(t, { ...r.order, outcome: r.order.outcome }) })}
                      </p>
                    )}
                    {r.order.outcome === 'not-placed' && (
                      <p data-testid={`ibPendingNotPlaced-${r.id}`} className="mt-1">
                        <Badge tone="warning">{t('ib.pendingRows.notPlaced')}</Badge>
                      </p>
                    )}
                  </>
                )}
                <p data-testid={`ibPendingBooks-${r.id}`} className={`mt-1 ${settles === null ? 'text-muted-foreground' : 'text-warning'}`}>
                  {r.bookKind !== null
                    ? t('ib.pendingRows.booksAs', { kind: rowKindText(t, r.bookKind) })
                    : settles === null
                      ? t('ib.pendingRows.booksNoKind')
                      : t('ib.pendingRows.booksNoKindSettles', { date: settles.date })}
                </p>
              </Td>
              <Td>
                <div className="flex flex-wrap gap-1">
                  {!r.dateRead && (
                    <span data-testid={`ibPendingNoDate-${r.id}`}>
                      <Badge tone="warning">{t('ib.pendingRows.noDate')}</Badge>
                    </span>
                  )}
                  {r.dateAfterToday && (
                    <span data-testid={`ibPendingFuture-${r.id}`}>
                      <Badge tone="danger">{t('ib.pendingRows.afterToday')}</Badge>
                    </span>
                  )}
                  {r.dupPrice !== null && (
                    <span data-testid={`ibPendingDup-${r.id}`}>
                      <Badge tone="warning">{t('ib.pendingRows.possibleDuplicate', { price: readPriceUsd(r.dupPrice) })}</Badge>
                    </span>
                  )}
                </div>
              </Td>
              <Td className="text-right">
                <div className="flex justify-end gap-2">
                  <Button data-testid={`ibPendingEdit-${r.id}`} disabled={busy} onClick={() => onEdit(r)}>
                    {t('fillEdit')}
                  </Button>
                  {!r.cycleClosed && (
                    <Button
                      variant="primary"
                      data-testid={`ibPendingConfirm-${r.id}`}
                      busy={busyRow === r.id}
                      disabled={r.dateAfterToday || busy}
                      onClick={() => onDecide(r, 'confirm')}
                    >
                      {t('pendingConfirm')}
                    </Button>
                  )}
                  <Button data-testid={`ibPendingReject-${r.id}`} disabled={busy} onClick={() => onDecide(r, 'reject')}>
                    {t('pendingReject')}
                  </Button>
                </div>
                {r.cycleClosed && (
                  <p data-testid={`ibPendingCycleClosed-${r.id}`} className="text-xs text-warning">
                    {t('ib.pendingRows.cycleClosed')}
                  </p>
                )}
                {why !== null && why !== 'closed-cycle' && (
                  <p data-testid={LEFT_TESTID[why](r.id)} className="text-xs text-muted-foreground">
                    {t(LEFT_KEY[why])}
                  </p>
                )}
                {r.dateAfterToday && (
                  <p data-testid={`ibPendingFutureHint-${r.id}`} className="text-xs text-warning">
                    {t('ib.pendingRows.editDateHint')}
                  </p>
                )}
                {rowErrors[r.id] && (
                  <p role="alert" data-testid={`ibPendingError-${r.id}`} className="whitespace-pre-line text-xs text-destructive">
                    {rowErrors[r.id]}
                  </p>
                )}
              </Td>
            </tr>
          );
        })}
      </tbody>
    </TableWrap>
  );
}
