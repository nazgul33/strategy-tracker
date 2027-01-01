// One day of a run's cycle opened: the row that was sent last (or written last) as the daily log shows it, with the day's assumption in
// place of its logged orders while the day is assumed, then the booked fills; the earlier rows of the day behind a link and the rows after the head shown below it.
// Read once per mount.
import { useState } from 'react';

import { ibApi } from '../../api.ib';
import type { IbRunDayDetailDto, IbRunDayFilledDto, IbVoidedListDto } from '../../api.ib.cycles.types';
import type { IbFillDto, IbLogDto } from '../../api.ib.types';
import { errorText } from '../../errortext';
import { centsUsd, nyClock, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { useAsync } from '../hooks';
import { Badge, Button, ErrorNote, Spinner, TableWrap, Td, Th } from '../ui';
import { IbAssumedDayTable } from './IbAssumedDayTable';
import { IbLogEntry } from './IbLogEntry';
import { assumedFlagText } from './ibAssumedText';
import { fillKindText, logKindText } from './ibEntryText';
import { IbOrderTable } from './IbOrderTable';

type Row = IbLogDto & { at: string };

const isSent = (row: Row): boolean => row.kind === 'morning' || row.kind === 'resend';

const ordersText = (row: Row): string => JSON.stringify(row.orders.map((o) => [o.side, o.type, o.kind, o.price, o.shares, o.remarks]));

function Fills({ fills }: { fills: IbFillDto[] }) {
  const t = useT();
  return (
    <section data-testid="ibRunDayFills" className="space-y-1">
      <h4 className="text-sm font-semibold">{t('ib.cycles.detail.fills')}</h4>
      <TableWrap>
        <thead>
          <tr>
            <Th>{t('fillColSide')}</Th>
            <Th className="text-right">{t('ib.colQty')}</Th>
            <Th className="text-right">{t('fillColPrice')}</Th>
            <Th className="text-right">{t('fillColFee')}</Th>
            <Th>{t('ib.colKind')}</Th>
          </tr>
        </thead>
        <tbody>
          {fills.map((f) => (
            <tr key={f.id} data-testid={`ibRunDayFill-${f.id}`}>
              <Td>
                <Badge tone={f.side === 'buy' ? 'info' : 'primary'}>{t(f.side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Badge>
                {f.source !== 'manual' && (
                  <>
                    {' '}
                    <Badge tone={f.source === 'assumed' ? 'warning' : 'success'}>{t(`ib.fillSource.${f.source}`)}</Badge>
                  </>
                )}
              </Td>
              <Td className="text-right tabular-nums">{f.shares}</Td>
              <Td className="text-right tabular-nums">{priceUsd(f.price)}</Td>
              <Td className="text-right tabular-nums">{centsUsd(f.fee)}</Td>
              <Td>{fillKindText(t, f.orderKind)}</Td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </section>
  );
}

/** The order lists of the day that a split or a pause cancelled, newest first. */
function VoidedLists({ lists }: { lists: IbVoidedListDto[] }) {
  const t = useT();
  return [...lists].sort((a, b) => b.fixedAt - a.fixedAt).map((list) => (
    <section key={list.n} data-testid={`ibRunDayVoided-${list.n}`} className="space-y-1">
      <h4 className="text-sm font-semibold">{t('splitPause.voidedList', { time: nyClock(new Date(list.fixedAt * 1000).toISOString()) })}</h4>
      <IbOrderTable orders={list.orders} />
    </section>
  ));
}

function Opened({ runId, day, early, onOpenPending }: { runId: number; day: IbRunDayDetailDto; early: IbRunDayFilledDto['early']; onOpenPending: () => void }) {
  const t = useT();
  const [showEarlier, setShowEarlier] = useState(false);
  const head = day.rows.find((r) => r.id === day.headId) ?? null;
  const earlier = day.rows.filter((r) => head !== null && r.id < head.id);
  const later = day.rows.filter((r) => head !== null && r.id > head.id);

  const titleOf = (row: Row): string => {
    if (head !== null && row.id > head.id) return t('ib.cycles.detail.later', { kind: logKindText(t, row.kind), time: nyClock(row.at) });
    if (!isSent(row)) return logKindText(t, row.kind);
    const before = day.rows.filter((r) => isSent(r) && r.id < row.id).at(-1);
    // "Replaced" only for other orders: a repeated message carries the same ones.
    return before === undefined || ordersText(before) === ordersText(row)
      ? t('ib.cycles.detail.sent', { time: nyClock(row.at) })
      : t('ib.cycles.detail.sentReplaced', { time: nyClock(row.at), earlier: nyClock(before.at) });
  };

  // A cancelled day's head says so; one with no part, or whose head sent nothing, keeps its title and adds the word.
  const headTitle = (row: Row): string => {
    const { fixed } = day;
    if (!fixed?.cancelled) return titleOf(row);
    if (isSent(row) && fixed.parts.length > 0) return t(`ib.cycles.detail.cancelled.${fixed.cancelled.cause}`, { time: nyClock(row.at) });
    return `${titleOf(row)} · ${t('ib.cycles.sent.cancelled')}`;
  };

  const voided = <VoidedLists lists={day.voided ?? []} />;
  if (head === null) {
    return day.fills.length === 0 && (day.voided ?? []).length === 0 ? null : (
      <div className="space-y-3">
        {day.fills.length > 0 && <Fills fills={day.fills} />}
        {voided}
      </div>
    );
  }

  const assumed = day.assumed !== null && day.assumed.flag === null ? day.assumed : null;
  const flag = day.assumed?.flag ?? null;
  const fills = (
    <>
      {day.fills.length > 0 && <Fills fills={day.fills} />}
      {flag !== null && (
        <p data-testid="ibRunDayFlag" className="text-sm text-warning">
          {assumedFlagText(t, flag, early)}
        </p>
      )}
      {day.open && (
        <button type="button" className="text-sm text-muted-foreground underline" onClick={onOpenPending}>
          {t('ib.cycles.detail.settle')}
        </button>
      )}
    </>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h4 data-testid="ibRunDayHead" className="text-sm font-semibold">
          {headTitle(head)}
        </h4>
        {earlier.length > 0 && (
          <Button data-testid="ibRunDayEarlier" onClick={() => setShowEarlier(!showEarlier)}>
            {showEarlier
              ? t('ib.cycles.detail.hideEarlier')
              : earlier.length === 1
                ? t('ib.cycles.detail.showEarlier', { time: nyClock(earlier[0]!.at) })
                : t('ib.cycles.detail.showEarlierMany', { n: earlier.length })}
          </Button>
        )}
      </div>
      <IbLogEntry
        runId={runId}
        entry={head}
        orders={
          assumed === null ? undefined : (
            <section data-testid="ibRunDayOrders" className="space-y-1">
              <h4 className="text-sm font-semibold">{t('ib.sim.ordersTitle')}</h4>
              <IbAssumedDayTable day={assumed} />
            </section>
          )
        }
      >
        {fills}
      </IbLogEntry>
      {[...later, ...(showEarlier ? earlier : [])].map((row) => (
        <div key={row.id} className="space-y-2">
          <h4 data-testid={`ibRunDayRowTitle-${row.id}`} className="text-sm font-semibold">
            {titleOf(row)}
          </h4>
          <IbLogEntry runId={runId} entry={row} />
        </div>
      ))}
      {voided}
    </div>
  );
}

/** `early`: the day's assumed early take-profit as the cycle list has it (`IbRunDayFilledDto.early`), which a `no-close` flag says. */
export function IbRunDayDetail({
  runId, seq, date, early = null, onOpenPending,
}: { runId: number; seq: number; date: string; early?: IbRunDayFilledDto['early']; onOpenPending: () => void }) {
  const t = useT();
  const { data, loading, failure, reload } = useAsync(() => ibApi.cycleDay(runId, seq, date), [runId, seq, date]);
  if (data) return <Opened runId={runId} day={data} early={early} onOpenPending={onOpenPending} />;
  if (loading) return <Spinner />;
  return (
    <div className="flex items-center gap-3">
      <ErrorNote message={errorText(failure, t, 'ibErr')} />
      <Button onClick={() => void reload()}>{t('retry')}</Button>
    </div>
  );
}
