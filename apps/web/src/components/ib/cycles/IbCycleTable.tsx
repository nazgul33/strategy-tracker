// The cycles of a simulation or of a run, in the order given. A click opens a cycle: its line and its days, a page at a time
// (`IbCycleDayTable`). What was read stays while the table lives, so closing and opening again asks for nothing.
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';

import { centsUsd, signedCentsUsd } from '../../../format';
import { useT } from '../../../i18n';
import { toneFor } from '../../../viewmodels';
import { Button, ErrorNote, Spinner, TableWrap, Td, Th } from '../../ui';
import { DAY_PAGE, IbCycleDayTable, type IbCycleDayLine, type IbCycleDayTableProps } from './IbCycleDayTable';
import { percentText, TONE_CLASS } from './cycleText';

export interface IbCycleLine {
  seq: number;
  startDate: string;
  endDate: string | null;
  days: number;
  poolCents: number;
  highestT: string | null;
  reverseDays: number;
  feesCents: number;
  resultCents: number | null;
  ended: boolean;
}

export interface IbCycleTableProps<C extends IbCycleLine, D extends IbCycleDayLine> {
  /** The test ids are `<idPrefix>Cycle-<seq>`, `<idPrefix>CycleDays-<seq>`, `<idPrefix>CycleLine-<seq>` and `<idPrefix>CycleRetry-<seq>`. */
  idPrefix: string;
  /** In the order shown. */
  cycles: readonly C[];
  /** Opened on mount, their first page read. */
  initiallyOpen?: readonly number[];
  loadDays: (seq: number, offset: number, limit: number) => Promise<{ days: D[]; total: number }>;
  failureText: (err: unknown) => string;
  /** After the cycle number; null for none. */
  badge: (c: C) => ReactNode;
  /** After the result. */
  resultNote?: (c: C) => string | null;
  /** The line above an opened cycle's days. */
  cycleLine: (c: C) => ReactNode;
  day: Pick<IbCycleDayTableProps<D>, 'filledText' | 'sentText' | 'renderDetail'>;
}

interface Loaded<D> {
  days: D[];
  /** Null until the first page is read. */
  total: number | null;
  busy: boolean;
  error: string | null;
}

const EMPTY: Loaded<never> = { days: [], total: null, busy: false, error: null };
const NUM = 'text-right tabular-nums';

export function IbCycleTable<C extends IbCycleLine, D extends IbCycleDayLine>({
  idPrefix,
  cycles,
  initiallyOpen,
  loadDays,
  failureText,
  badge,
  resultNote,
  cycleLine,
  day,
}: IbCycleTableProps<C, D>) {
  const t = useT();
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set(initiallyOpen));
  const [loaded, setLoaded] = useState<Readonly<Record<number, Loaded<D>>>>({});
  const reading = useRef(new Set<number>());

  const patch = (seq: number, change: (cur: Loaded<D>) => Loaded<D>) => setLoaded((all) => ({ ...all, [seq]: change(all[seq] ?? EMPTY) }));

  const load = async (seq: number, offset: number) => {
    if (reading.current.has(seq)) return;
    reading.current.add(seq);
    patch(seq, (cur) => ({ ...cur, busy: true, error: null }));
    try {
      const page = await loadDays(seq, offset, DAY_PAGE);
      // A day that arrived meanwhile shifts the offsets, so a page may repeat a day already shown.
      patch(seq, (cur) => {
        const shown = new Set(cur.days.map((x) => x.date));
        return { days: [...cur.days, ...page.days.filter((x) => !shown.has(x.date))], total: page.total, busy: false, error: null };
      });
    } catch (err) {
      patch(seq, (cur) => ({ ...cur, busy: false, error: failureText(err) }));
    } finally {
      reading.current.delete(seq);
    }
  };

  useEffect(() => {
    for (const seq of initiallyOpen ?? []) void load(seq, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
          const tone = TONE_CLASS[toneFor(c.resultCents)];
          const state: Loaded<D> = loaded[c.seq] ?? EMPTY;
          const note = resultNote?.(c) ?? null;
          const badgeNode = badge(c);
          return (
            <Fragment key={c.seq}>
              <tr data-testid={`${idPrefix}Cycle-${c.seq}`} className="cursor-pointer hover:bg-muted/50" onClick={() => toggle(c.seq)}>
                <Td className="tabular-nums">
                  <button type="button" className="text-left" aria-expanded={open.has(c.seq)}>
                    {c.seq}
                  </button>
                  {badgeNode !== null && badgeNode !== undefined && (
                    <>
                      {' '}
                      {badgeNode}
                    </>
                  )}
                </Td>
                <Td className="whitespace-nowrap tabular-nums">{c.startDate}</Td>
                <Td className="whitespace-nowrap tabular-nums">{c.endDate ?? '—'}</Td>
                <Td className={NUM}>{c.days}</Td>
                <Td className={NUM}>{centsUsd(c.poolCents)}</Td>
                <Td className={NUM}>{c.highestT ?? '—'}</Td>
                <Td className={NUM}>{c.reverseDays === 0 ? '–' : c.reverseDays}</Td>
                <Td className={NUM}>{centsUsd(c.feesCents)}</Td>
                <Td className={`${NUM} ${tone}`}>
                  {signedCentsUsd(c.resultCents)}
                  {note !== null && <span className="ml-1 text-muted-foreground">{note}</span>}
                </Td>
                <Td className={`${NUM} ${tone}`}>{c.resultCents === null ? '—' : percentText(c.resultCents, c.poolCents)}</Td>
              </tr>
              {open.has(c.seq) && (
                <tr data-testid={`${idPrefix}CycleDays-${c.seq}`}>
                  <Td colSpan={10}>
                    <div className="space-y-2 p-2">
                      <p data-testid={`${idPrefix}CycleLine-${c.seq}`} className="text-sm text-muted-foreground">
                        {cycleLine(c)}
                      </p>
                      {state.total === null ? (
                        state.error !== null ? (
                          <div className="flex items-center gap-3">
                            <ErrorNote message={state.error} />
                            <Button data-testid={`${idPrefix}CycleRetry-${c.seq}`} onClick={() => void load(c.seq, 0)}>
                              {t('retry')}
                            </Button>
                          </div>
                        ) : (
                          <Spinner />
                        )
                      ) : (
                        <IbCycleDayTable
                          idPrefix={idPrefix}
                          days={state.days}
                          total={state.total}
                          paging={{ key: c.seq, pageSize: DAY_PAGE, busy: state.busy, error: state.error, onMore: () => void load(c.seq, state.days.length) }}
                          {...day}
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
