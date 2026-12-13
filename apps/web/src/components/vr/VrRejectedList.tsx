// The Pending tab's collapsible "Rejected" list: the rejected rows of the current cycle (the last 50 with no cycle yet), each with
// "Back to waiting". It reads when opened and again whenever `refreshKey` changes (the waiting list was read again). A closed run lists
// the rows without the button: the server refuses a restore there.
import { useState } from 'react';
import { vrApi } from '../../api.vr';
import type { VrRejectedDto } from '../../api.vr.types';
import { centsUsd, isoDate } from '../../format';
import { useT } from '../../i18n';
import { usePendingList } from '../pending/usePendingList';
import { pendingFillText, readPriceUsd } from '../pending/pendingText';
import { Badge, Button, EmptyNote, ErrorNote, Spinner, TableWrap, Td, Th } from '../ui';

const NUM = 'text-right tabular-nums';

export interface VrRejectedListProps {
  runId: number;
  /** Changes whenever the waiting list was read again. */
  refreshKey: number;
  closed: boolean;
  /** True while any action of the panel runs or its list is read again; `busyRow` is the row whose action it is. */
  busy: boolean;
  busyRow: number | null;
  onRestore: (row: VrRejectedDto) => void;
}

function RejectedBody({ runId, refreshKey, closed, busy, busyRow, onRestore }: VrRejectedListProps) {
  const t = useT();
  const { data, error, loading, reading, read } = usePendingList(() => vrApi.listRejected(runId), [runId], refreshKey);
  if (loading) return <Spinner />;
  if (error !== undefined) {
    return (
      <div className="flex items-center gap-3">
        <ErrorNote message={error} />
        <Button onClick={() => void read()}>{t('retry')}</Button>
      </div>
    );
  }
  const rows = data ?? [];
  return (
    <div data-testid="vrRejectedBody">
      <p className="mb-2 text-xs text-muted-foreground">{t('vr.rejectedHint')}</p>
      {closed && (
        <p data-testid="vrRejectedClosed" className="mb-2 text-xs text-muted-foreground">
          {t('vr.rejectedClosed')}
        </p>
      )}
      {rows.length === 0 ? (
        <EmptyNote>{t('vr.rejectedEmpty')}</EmptyNote>
      ) : (
        <TableWrap>
          <thead>
            <tr>
              <Th>{t('vr.colDate')}</Th>
              <Th>{t('fillColSide')}</Th>
              <Th className="text-right">{t('vr.colShares')}</Th>
              <Th className="text-right">{t('fillColPrice')}</Th>
              <Th className="text-right">{t('vr.colOrderPrice')}</Th>
              <Th className="text-right">{t('fillColFee')}</Th>
              {!closed && <Th className="text-right">{t('fillColActions')}</Th>}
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
                {!closed && (
                  <Td className="text-right">
                    <Button
                      data-testid={`vrRestore-${r.id}`}
                      aria-label={t('pendingRowAction', { action: t('vr.rejectedRestore'), fill: pendingFillText(t, r, 'vr.pendingFillLine') })}
                      busy={busyRow === r.id}
                      disabled={busy || reading}
                      onClick={() => onRestore(r)}
                    >
                      {t('vr.rejectedRestore')}
                    </Button>
                  </Td>
                )}
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}

export function VrRejectedList(props: VrRejectedListProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4" data-testid="vrRejectedList">
      <Button data-testid="vrRejectedToggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? '▾ ' : '▸ '}
        {t('vr.rejectedTitle')}
      </Button>
      {open && (
        <div className="mt-2">
          <RejectedBody {...props} />
        </div>
      )}
    </div>
  );
}
