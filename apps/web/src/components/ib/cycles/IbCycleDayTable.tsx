// A table of a cycle's days, in the order given: the day, its mode, T, the reference price and the close, optionally what was sent, what
// filled and the books at the end of the day. A click opens a day (`renderDetail`). `paging` is the "Show N more days" under the table,
// shown while fewer than `total` days are in `days`. The simulator and a real run's cycle view share it.
import { Fragment, useState, type ReactNode } from 'react';

import type { IbDayKind } from '../../../api.ib.types';
import { centsUsd, priceUsd } from '../../../format';
import { useT } from '../../../i18n';
import { Button, ErrorNote, TableWrap, Td, Th } from '../../ui';
import { modeText } from '../ibText';

/** The days a page of a cycle holds. */
export const DAY_PAGE = 10;

export interface IbCycleDayLine {
  date: string;
  kind: IbDayKind | null;
  reverseDay: number | null;
  t: string | null;
  refPrice: string | null;
  close: string | null;
  shares: number;
  avg: string | null;
  cashCents: number;
}

export interface IbCycleDayPaging {
  /** The suffix of the test ids `<idPrefix>DayMore-<key>` and `<idPrefix>DayCount-<key>`. */
  key: string | number;
  /** The days a page adds: the label of the button; the caller asks for the same number. */
  pageSize: number;
  busy: boolean;
  error: string | null;
  onMore: () => void;
}

export interface IbCycleDayTableProps<D extends IbCycleDayLine> {
  /** The test ids are `<idPrefix>Day-<date>`, `<idPrefix>DayDetail-<date>`, `<idPrefix>DayMore-<key>` and `<idPrefix>DayCount-<key>`. */
  idPrefix: string;
  days: readonly D[];
  total: number;
  paging: IbCycleDayPaging;
  filledText: (day: D) => string;
  /** The Sent column, after Close: shown only when given. */
  sentText?: (day: D) => string;
  renderDetail: (day: D) => ReactNode;
}

const NUM = 'text-right tabular-nums';

export function IbCycleDayTable<D extends IbCycleDayLine>({ idPrefix, days, total, paging, filledText, sentText, renderDetail }: IbCycleDayTableProps<D>) {
  const t = useT();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (date: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(date)) next.add(date);
      return next;
    });
  const left = total - days.length;
  const columns = sentText === undefined ? 9 : 10;

  return (
    <div className="space-y-2">
      <TableWrap>
        <thead>
          <tr>
            <Th>{t('ib.sim.col.day')}</Th>
            <Th>{t('ib.colMode')}</Th>
            <Th className="text-right">{t('ib.colT')}</Th>
            <Th className="text-right">{t('ib.sim.col.reference')}</Th>
            <Th className="text-right">{t('ib.sim.col.close')}</Th>
            {sentText !== undefined && <Th>{t('ib.cycles.col.sent')}</Th>}
            <Th>{t('ib.sim.col.filled')}</Th>
            <Th className="text-right">{t('ib.colShares')}</Th>
            <Th className="text-right">{t('ib.statAvg')}</Th>
            <Th className="text-right">{t('ib.colCash')}</Th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <Fragment key={day.date}>
              <tr data-testid={`${idPrefix}Day-${day.date}`} className="cursor-pointer hover:bg-muted/50" onClick={() => toggle(day.date)}>
                <Td className="whitespace-nowrap tabular-nums">
                  <button type="button" className="text-left" aria-expanded={open.has(day.date)}>
                    {day.date}
                  </button>
                </Td>
                <Td>{day.kind === null ? '—' : modeText(t, day.kind, day.reverseDay ?? 0)}</Td>
                <Td className={NUM}>{day.t ?? '—'}</Td>
                <Td className={NUM}>{priceUsd(day.refPrice)}</Td>
                <Td className={NUM}>{priceUsd(day.close)}</Td>
                {sentText !== undefined && <Td>{sentText(day)}</Td>}
                <Td>{filledText(day)}</Td>
                <Td className={NUM}>{day.shares}</Td>
                <Td className={NUM}>{priceUsd(day.avg)}</Td>
                <Td className={NUM}>{centsUsd(day.cashCents)}</Td>
              </tr>
              {open.has(day.date) && (
                <tr data-testid={`${idPrefix}DayDetail-${day.date}`}>
                  <Td colSpan={columns}>{renderDetail(day)}</Td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </TableWrap>
      {paging.error !== null && <ErrorNote message={paging.error} />}
      {left > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button data-testid={`${idPrefix}DayMore-${paging.key}`} busy={paging.busy} disabled={paging.busy} onClick={paging.onMore}>
            {t('ib.sim.moreDays', { n: Math.min(paging.pageSize, left) })}
          </Button>
          <span data-testid={`${idPrefix}DayCount-${paging.key}`} className="text-xs text-muted-foreground">
            {t('ib.sim.daysShown', { shown: days.length, total })}
          </span>
        </div>
      )}
    </div>
  );
}
