// The cycles of a simulation, oldest first. A click opens a cycle: its line and its days, ten at a time (`IbSimDayTable`). What was read
// stays while the table lives, so closing and opening again asks for nothing.
import { Fragment, useRef, useState } from 'react';

import type { IbSimApi } from '../../../api.ib.sim';
import type { IbSimCycleDto, IbSimDayDetailDto, IbSimDayDto } from '../../../api.ib.sim.types';
import { centsUsd, costPercentText, signedCentsUsd } from '../../../format';
import { useT } from '../../../i18n';
import { toneFor } from '../../../viewmodels';
import { Badge, Button, ErrorNote, Spinner, TableWrap, Td, Th } from '../../ui';
import { ppmPercent } from '../ibText';
import { IbSimDayDetail } from './IbSimDayDetail';
import { IbSimDayTable, SIM_DAY_PAGE } from './IbSimDayTable';
import { ibSimFailure } from './ibSimErrors';
import { SIM_TONE_CLASS, simPercentText } from './ibSimText';

export interface IbSimCycleTableProps {
  simId: number;
  cycles: readonly IbSimCycleDto[];
  sims: Pick<IbSimApi, 'days' | 'day'>;
}

interface Loaded {
  days: IbSimDayDto[];
  /** Null until the first page is read. */
  total: number | null;
  busy: boolean;
  error: string | null;
}

const EMPTY: Loaded = { days: [], total: null, busy: false, error: null };
const NUM = 'text-right tabular-nums';

export function IbSimCycleTable({ simId, cycles, sims }: IbSimCycleTableProps) {
  const t = useT();
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [loaded, setLoaded] = useState<Readonly<Record<number, Loaded>>>({});
  const reading = useRef(new Set<number>());
  const dayReads = useRef(new Map<string, Promise<IbSimDayDetailDto>>());

  const readDay = (date: string): Promise<IbSimDayDetailDto> => {
    let read = dayReads.current.get(date);
    if (read === undefined) {
      read = sims.day(simId, date);
      read.catch(() => dayReads.current.delete(date));
      dayReads.current.set(date, read);
    }
    return read;
  };

  const patch = (seq: number, change: (cur: Loaded) => Loaded) => setLoaded((all) => ({ ...all, [seq]: change(all[seq] ?? EMPTY) }));

  const load = async (seq: number, offset: number) => {
    if (reading.current.has(seq)) return;
    reading.current.add(seq);
    patch(seq, (cur) => ({ ...cur, busy: true, error: null }));
    try {
      const page = await sims.days(simId, seq, offset, SIM_DAY_PAGE);
      patch(seq, (cur) => ({ days: [...cur.days, ...page.days], total: page.total, busy: false, error: null }));
    } catch (err) {
      patch(seq, (cur) => ({ ...cur, busy: false, error: ibSimFailure(t, err).text }));
    } finally {
      reading.current.delete(seq);
    }
  };

  const toggle = (seq: number) => {
    const next = new Set(open);
    if (next.delete(seq)) return setOpen(next);
    next.add(seq);
    setOpen(next);
    if ((loaded[seq] ?? EMPTY).total === null) void load(seq, 0);
  };

  return (
    <TableWrap>
      <thead>
        <tr>
          <Th>{t('ib.colCycle')}</Th>
          <Th>{t('ib.colStart')}</Th>
          <Th>{t('ib.colEnd')}</Th>
          <Th className="text-right">{t('ib.sim.col.days')}</Th>
          <Th className="text-right">{t('ib.statPool')}</Th>
          <Th className="text-right">{t('ib.sim.col.highestT')}</Th>
          <Th className="text-right">{t('ib.sim.col.reverseDays')}</Th>
          <Th className="text-right">{t('ib.colFees')}</Th>
          <Th className="text-right">{t('ib.sim.col.result')}</Th>
          <Th className="text-right">{t('ib.sim.col.percent')}</Th>
        </tr>
      </thead>
      <tbody>
        {cycles.map((c) => {
          const tone = SIM_TONE_CLASS[toneFor(c.resultCents)];
          const state = loaded[c.seq] ?? EMPTY;
          return (
            <Fragment key={c.seq}>
              <tr data-testid={`ibSimCycle-${c.seq}`} className="cursor-pointer hover:bg-muted/50" onClick={() => toggle(c.seq)}>
                <Td className="tabular-nums">
                  <button type="button" className="text-left" aria-expanded={open.has(c.seq)}>
                    {c.seq}
                  </button>
                  {!c.ended && (
                    <>
                      {' '}
                      <Badge tone="neutral">{t('ib.sim.openAtEnd')}</Badge>
                    </>
                  )}
                </Td>
                <Td className="whitespace-nowrap tabular-nums">{c.startDate}</Td>
                <Td className="whitespace-nowrap tabular-nums">{c.endDate ?? '—'}</Td>
                <Td className={NUM}>{c.days}</Td>
                <Td className={NUM}>{centsUsd(c.poolCents)}</Td>
                <Td className={NUM}>{c.highestT}</Td>
                <Td className={NUM}>{c.reverseDays === 0 ? '–' : c.reverseDays}</Td>
                <Td className={NUM}>{centsUsd(c.feesCents)}</Td>
                <Td className={`${NUM} ${tone}`}>
                  {signedCentsUsd(c.resultCents)}
                  {!c.ended && <span className="ml-1 text-muted-foreground">{t('ib.sim.atLastClose')}</span>}
                </Td>
                <Td className={`${NUM} ${tone}`}>{simPercentText(c.resultCents, c.poolCents)}</Td>
              </tr>
              {open.has(c.seq) && (
                <tr data-testid={`ibSimCycleDays-${c.seq}`}>
                  <Td colSpan={10}>
                    <div className="space-y-2 p-2">
                      <p data-testid={`ibSimCycleLine-${c.seq}`} className="text-sm text-muted-foreground">
                        {t('ib.sim.cycleLine', {
                          surplus: centsUsd(c.surplusCents),
                          splits: c.splits,
                          volatility: ppmPercent(c.volatilityPpm),
                          fee: costPercentText(c.costPpm),
                        })}
                      </p>
                      {state.total === null ? (
                        state.error !== null ? (
                          <div className="flex items-center gap-3">
                            <ErrorNote message={state.error} />
                            <Button data-testid={`ibSimCycleRetry-${c.seq}`} onClick={() => void load(c.seq, 0)}>
                              {t('retry')}
                            </Button>
                          </div>
                        ) : (
                          <Spinner />
                        )
                      ) : (
                        <IbSimDayTable
                          days={state.days}
                          total={state.total}
                          paging={{ key: c.seq, pageSize: SIM_DAY_PAGE, busy: state.busy, error: state.error, onMore: () => void load(c.seq, state.days.length) }}
                          renderDetail={(day) => <IbSimDayDetail day={day} read={readDay} />}
                        />
                      )}
                    </div>
                  </Td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </TableWrap>
  );
}
