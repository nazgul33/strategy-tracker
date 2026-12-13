// The Pending tab's collapsible "Set aside" list: the fills of screenshots that were taken as the same as an entry the run already has and so not added,
// listed until their cycle's last day, each with what it was taken as the same as and "Bring back". It reads when opened and again whenever
// `refreshKey` changes (the waiting list was read again). A closed run lists the fills without the button: the server refuses a bring back there.
import { useState } from 'react';
import { vrApi } from '../../api.vr';
import type { VrSetAsideDto } from '../../api.vr.types';
import type { Translate } from '../../errortext';
import { centsUsd, isoDate } from '../../format';
import { useT } from '../../i18n';
import { usePendingList } from '../pending/usePendingList';
import { pendingFillText, readPriceUsd } from '../pending/pendingText';
import { ScreenshotLink } from '../ScreenshotLink';
import { Badge, Button, EmptyNote, ErrorNote, Spinner, TableWrap, Td, Th } from '../ui';

const NUM = 'text-right tabular-nums';

export interface VrSetAsideListProps {
  runId: number;
  /** Changes whenever the waiting list was read again. */
  refreshKey: number;
  closed: boolean;
  /** True while any action of the panel runs or its list is read again; `busyRead` is the read whose bring back it is. */
  busy: boolean;
  busyRead: number | null;
  onBringBack: (row: VrSetAsideDto) => void;
}

const ENTRY = { booked: 'Booked', waiting: 'Waiting', rejected: 'Rejected' } as const;

/** What the fill was taken as the same as: the kind of entry, then its shares, price, day and order price. */
function matchedText(t: Translate, m: NonNullable<VrSetAsideDto['matched']>): string {
  const entry = t(`vr.setAsideEntry${ENTRY[m.kind as keyof typeof ENTRY] ?? 'Booked'}`);
  return t('vr.setAsideMatched', {
    entry,
    shares: m.shares ?? '',
    price: m.price === null ? '' : readPriceUsd(m.price),
    date: m.day === null ? '' : isoDate(m.day),
    order: m.orderPrice === null ? '' : t('vr.setAsideOrderPart', { price: readPriceUsd(m.orderPrice) }),
  });
}

function SetAsideBody({ runId, refreshKey, closed, busy, busyRead, onBringBack }: VrSetAsideListProps) {
  const t = useT();
  const { data, error, loading, reading, read } = usePendingList(() => vrApi.listSetAside(runId), [runId], refreshKey);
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
    <div data-testid="vrSetAsideBody">
      <p className="mb-2 text-xs text-muted-foreground">{t('vr.setAsideHint')}</p>
      {closed && (
        <p data-testid="vrSetAsideClosed" className="mb-2 text-xs text-muted-foreground">
          {t('vr.setAsideClosed')}
        </p>
      )}
      {rows.length === 0 ? (
        <EmptyNote>{t('vr.setAsideEmpty')}</EmptyNote>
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
              <Th>{t('vr.setAsideColMatched')}</Th>
              <Th>{t('vr.setAsideColUntil')}</Th>
              <Th>{t('pendingColScreenshot')}</Th>
              {!closed && <Th className="text-right">{t('fillColActions')}</Th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.readId}>
                <Td className="whitespace-nowrap tabular-nums">{r.filledOn === null ? <Badge tone="warning">{t('vr.pendingNoDate')}</Badge> : isoDate(r.filledOn)}</Td>
                <Td>
                  <Badge tone={r.side === 'buy' ? 'info' : 'primary'}>{t(r.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Badge>
                </Td>
                <Td className={NUM}>{r.shares}</Td>
                <Td className={NUM}>{readPriceUsd(r.price)}</Td>
                <Td className={NUM}>{r.orderPrice === null ? '' : readPriceUsd(r.orderPrice)}</Td>
                <Td className={NUM}>{r.fee === null ? t('pendingFeeAuto') : centsUsd(r.fee)}</Td>
                <Td>{r.matched === null ? '' : matchedText(t, r.matched)}</Td>
                <Td className="whitespace-nowrap tabular-nums">{isoDate(r.setAsideUntil)}</Td>
                <Td>{r.hasImage ? <ScreenshotLink captureId={r.captureId} imgClassName="h-10 w-auto rounded border border-border" /> : '—'}</Td>
                {!closed && (
                  <Td className="text-right">
                    <Button
                      data-testid={`vrBringBack-${r.readId}`}
                      aria-label={t('pendingRowAction', { action: t('vr.setAsideBring'), fill: pendingFillText(t, { ...r, filledOn: r.filledOn ?? '' }, 'vr.pendingFillLine') })}
                      busy={busyRead === r.readId}
                      disabled={busy || reading}
                      onClick={() => onBringBack(r)}
                    >
                      {t('vr.setAsideBring')}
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

export function VrSetAsideList(props: VrSetAsideListProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-4" data-testid="vrSetAsideList">
      <Button data-testid="vrSetAsideToggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {open ? '▾ ' : '▸ '}
        {t('vr.setAsideTitle')}
      </Button>
      {open && (
        <div className="mt-2">
          <SetAsideBody {...props} />
        </div>
      )}
    </div>
  );
}
