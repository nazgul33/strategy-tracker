// A table of simulated days, in the order given: the day, its mode, T, the reference price and the close, what filled and the books at
// the end of the day. A click opens a day (`renderDetail`). `paging` is the "Show N more days" under the table, shown while fewer than
// `total` days are in `days`. Stage 3 hands it a real run's days, newest first.
import { Fragment, useState, type ReactNode } from 'react';

import type { IbSimDayDto } from '../../../api.ib.sim.types';
import { centsUsd, priceUsd } from '../../../format';
import { useT } from '../../../i18n';
import { Button, ErrorNote, TableWrap, Td, Th } from '../../ui';
import { modeText } from '../ibText';
import { simFilledText } from './ibSimText';

/** The days a page of a cycle holds. */
export const SIM_DAY_PAGE = 10;

export interface IbSimDayPaging {
  /** The suffix of the test ids `ibSimDayMore-<key>` and `ibSimDayCount-<key>`. */
  key: string | number;
  /** The days a page adds: the label of the button; the caller asks for the same number. */
  pageSize: number;
  busy: boolean;
  error: string | null;
  onMore: () => void;
}

export interface IbSimDayTableProps {
  days: readonly IbSimDayDto[];
  total: number;
  paging: IbSimDayPaging;
  renderDetail: (day: IbSimDayDto) => ReactNode;
}

const NUM = 'text-right tabular-nums';

export function IbSimDayTable({ days, total, paging, renderDetail }: IbSimDayTableProps) {
  const t = useT();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (date: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(date)) next.add(date);
      return next;
    });
  const left = total - days.length;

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
            <Th>{t('ib.sim.col.filled')}</Th>
            <Th className="text-right">{t('ib.colShares')}</Th>
            <Th className="text-right">{t('ib.statAvg')}</Th>
            <Th className="text-right">{t('ib.colCash')}</Th>
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <Fragment key={day.date}>
              <tr data-testid={`ibSimDay-${day.date}`} className="cursor-pointer hover:bg-muted/50" onClick={() => toggle(day.date)}>
                <Td className="whitespace-nowrap tabular-nums">
                  <button type="button" className="text-left" aria-expanded={open.has(day.date)}>
                    {day.date}
                  </button>
                </Td>
                <Td>{modeText(t, day.kind, day.reverseDay)}</Td>
                <Td className={NUM}>{day.t}</Td>
                <Td className={NUM}>{priceUsd(day.refPrice)}</Td>
                <Td className={NUM}>{priceUsd(day.close)}</Td>
                <Td>{simFilledText(t, day)}</Td>
                <Td className={NUM}>{day.shares}</Td>
                <Td className={NUM}>{priceUsd(day.avg)}</Td>
                <Td className={NUM}>{centsUsd(day.cashCents)}</Td>
              </tr>
              {open.has(day.date) && (
                <tr data-testid={`ibSimDayDetail-${day.date}`}>
                  <Td colSpan={9}>{renderDetail(day)}</Td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </TableWrap>
      {paging.error !== null && <ErrorNote message={paging.error} />}
      {left > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <Button data-testid={`ibSimDayMore-${paging.key}`} busy={paging.busy} disabled={paging.busy} onClick={paging.onMore}>
            {t('ib.sim.moreDays', { n: Math.min(paging.pageSize, left) })}
          </Button>
          <span data-testid={`ibSimDayCount-${paging.key}`} className="text-xs text-muted-foreground">
            {t('ib.sim.daysShown', { shown: days.length, total })}
          </span>
        </div>
      )}
    </div>
  );
}
