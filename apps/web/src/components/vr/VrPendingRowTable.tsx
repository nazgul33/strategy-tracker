// The waiting screenshot fills of a VR run, one row each: the figures read, the notes, and Edit, Confirm and Reject.
import type { VrPendingDto } from '../../api.vr.types';
import { centsUsd, isoDate } from '../../format';
import { useT } from '../../i18n';
import { PendingRowActions } from '../pending/PendingRowActions';
import { pendingFillText, readPriceUsd } from '../pending/pendingText';
import { ScreenshotLink } from '../ScreenshotLink';
import { Badge, TableWrap, Td, Th } from '../ui';

const NUM = 'text-right tabular-nums';

export interface VrPendingRowTableProps {
  rows: VrPendingDto[];
  /** True while any action runs or the list is being read; `busyRow` is the row whose action it is. */
  busy: boolean;
  busyRow: number | null;
  rowErrors: Record<number, string>;
  /** A closed run takes no writes: Edit and Confirm are hidden, Reject stays. */
  closed?: boolean;
  onEdit: (row: VrPendingDto) => void;
  onDecide: (row: VrPendingDto, action: 'confirm' | 'reject') => void;
}

export function VrPendingRowTable({ rows, busy, busyRow, rowErrors, closed = false, onEdit, onDecide }: VrPendingRowTableProps) {
  const t = useT();
  return (
    <TableWrap>
      <thead>
        <tr>
          <Th>{t('vr.colDate')}</Th>
          <Th>{t('fillColSide')}</Th>
          <Th className="text-right">{t('vr.colShares')}</Th>
          <Th className="text-right">{t('fillColPrice')}</Th>
          <Th className="text-right">{t('vr.colOrderPrice')}</Th>
          <Th className="text-right">{t('fillColFee')}</Th>
          <Th>{t('pendingColScreenshot')}</Th>
          <Th>{t('fillColNote')}</Th>
          <Th className="text-right">{t('fillColActions')}</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <Td className="whitespace-nowrap tabular-nums">{isoDate(r.filledOn)}</Td>
            <Td>
              <Badge tone={r.side === 'buy' ? 'info' : 'primary'}>{t(r.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Badge>
            </Td>
            <Td className={NUM}>{r.shares}</Td>
            <Td className={NUM}>{readPriceUsd(r.price)}</Td>
            <Td className={NUM}>{r.orderPrice === null ? '' : readPriceUsd(r.orderPrice)}</Td>
            <Td className={NUM}>{r.fee === null ? t('pendingFeeAuto') : centsUsd(r.fee)}</Td>
            <Td>{r.hasImage ? <ScreenshotLink captureId={r.captureId} imgClassName="h-10 w-auto rounded border border-border" /> : '—'}</Td>
            <Td>
              <div className="flex flex-wrap gap-1">
                {!r.dateRead && (
                  <span data-testid={`vrPendingNoDate-${r.id}`}>
                    <Badge tone="warning">{t('vr.pendingNoDate')}</Badge>
                  </span>
                )}
                {r.dateAfterToday && (
                  <span data-testid={`vrPendingFuture-${r.id}`}>
                    <Badge tone="danger">{t('vr.pendingAfterToday')}</Badge>
                  </span>
                )}
                {r.updatesFill !== null && (
                  <span data-testid={`vrPendingUpdates-${r.id}`}>
                    <Badge tone="warning">{t('vr.pendingUpdatesFill', { shares: r.updatesFill.shares })}</Badge>
                  </span>
                )}
                {r.dupPrice !== null && r.updatesFill === null && (
                  <span data-testid={`vrPendingDup-${r.id}`}>
                    <Badge tone="warning">{t('vr.pendingPossibleDuplicate', { price: readPriceUsd(r.dupPrice) })}</Badge>
                  </span>
                )}
              </div>
            </Td>
            <Td className="text-right">
              <PendingRowActions
                testIdPrefix="vrPending"
                row={r}
                fill={pendingFillText(t, r, 'vr.pendingFillLine')}
                futureHint={t('vr.pendingEditDateHint')}
                busy={busy}
                busyRow={busyRow}
                canEdit={!closed}
                canConfirm={!closed}
                error={rowErrors[r.id]}
                onEdit={() => onEdit(r)}
                onConfirm={() => void onDecide(r, 'confirm')}
                onReject={() => void onDecide(r, 'reject')}
              >
                {closed && (
                  <p data-testid={`vrPendingRunClosed-${r.id}`} className="mt-1 text-right text-xs text-muted-foreground">
                    {t('pendingRunClosed')}
                  </p>
                )}
              </PendingRowActions>
            </Td>
          </tr>
        ))}
      </tbody>
    </TableWrap>
  );
}
