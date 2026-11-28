// Daily log tab of an IB run: what was written each morning (and by every resend), newest first, paged by the server's
// id cursor. Opening a row shows the entry and lets it be checked against the books as they are now.
import { useId, useState } from 'react';
import type { ReactNode } from 'react';

import { ibApi } from '../../api.ib';
import { isoDate, isoDateTime } from '../../format';
import { useT } from '../../i18n';
import { PAGE_SIZES } from '../../paging';
import type { PageSize } from '../../paging';
import { useAsync } from '../hooks';
import { Button, EmptyNote, Select, Spinner, TableWrap, Td, Th } from '../ui';
import { VrPanelState } from '../vr/VrPanelState';
import { IbLogEntry } from './IbLogEntry';
import { logKindText } from './ibEntryText';
import { modeText } from './ibText';

export interface IbLogPanelProps {
  runId: number;
  costPpm: number;
  today: string;
  onChanged: () => void;
}

const COLUMNS = 6;

/** Size select and previous / next buttons of a cursor-paged list; the total is not known, so only the page number shows. */
function LogPager({
  page,
  hasNext,
  busy,
  size,
  onPage,
  onSize,
}: {
  page: number;
  hasNext: boolean;
  busy: boolean;
  size: PageSize;
  onPage: (delta: -1 | 1) => void;
  onSize: (size: PageSize) => void;
}) {
  const t = useT();
  const sizeId = useId();
  return (
    <nav aria-label={t('pager.label')} className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2">
        <label htmlFor={sizeId} className="text-muted-foreground">
          {t('pager.perPage')}
        </label>
        <Select
          id={sizeId}
          value={size}
          onChange={(e) => onSize(PAGE_SIZES.find((s) => s === Number(e.target.value)) ?? size)}
          className="py-1 text-xs"
        >
          {PAGE_SIZES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-center gap-2">
        <Button disabled={busy || page <= 0} onClick={() => onPage(-1)} className="px-2 py-1 text-xs">
          {t('pager.prev')}
        </Button>
        <span data-testid="ibLogPageStatus" aria-live="polite" className="tabular-nums text-muted-foreground">
          {t('ib.logPage', { page: page + 1 })}
        </span>
        <Button disabled={busy || !hasNext} onClick={() => onPage(1)} className="px-2 py-1 text-xs">
          {t('pager.next')}
        </Button>
      </div>
    </nav>
  );
}

export function IbLogPanel({ runId }: IbLogPanelProps) {
  const t = useT();
  const [size, setSize] = useState<PageSize>(PAGE_SIZES[0]);
  // The `before` cursor of every page shown so far; the first page has none, so "previous" is a pop.
  const [cursors, setCursors] = useState<(number | undefined)[]>([undefined]);
  const [openId, setOpenId] = useState<number | null>(null);
  const page = cursors.length - 1;
  const before = cursors[page];
  const { data, error, loading, reload } = useAsync(() => ibApi.listLog(runId, before, size), [runId, before, size]);

  const root = (content: ReactNode) => (
    <div data-testid="ibLogPanel" data-run-id={runId}>
      {content}
    </div>
  );
  if (!data || error) {
    return root(error ? <VrPanelState error={error} onRetry={() => void reload()} /> : <Spinner />);
  }
  const next = data.nextBefore;

  const move = (delta: -1 | 1) => {
    setOpenId(null);
    if (delta === 1 && next !== null) setCursors((c) => [...c, next]);
    if (delta === -1) setCursors((c) => c.slice(0, -1));
  };
  const resize = (nextSize: PageSize) => {
    setOpenId(null);
    setCursors([undefined]);
    setSize(nextSize);
  };

  return root(
    <>
      {data.entries.length === 0 ? (
        <EmptyNote>{t('ib.logEmpty')}</EmptyNote>
      ) : (
        <TableWrap>
          <thead>
            <tr>
              <Th>{t('ib.colTradeDate')}</Th>
              <Th>{t('ib.colLogKind')}</Th>
              <Th>{t('ib.colWritten')}</Th>
              <Th>{t('ib.colMode')}</Th>
              <Th>{t('ib.colT')}</Th>
              <Th className="text-right">{t('fillColActions')}</Th>
            </tr>
          </thead>
          <tbody>
            {data.entries.flatMap((e) => {
              const open = openId === e.id;
              const row = (
                <tr key={e.id} data-testid={`ibLogRow-${e.id}`}>
                  <Td className="whitespace-nowrap tabular-nums">{isoDate(e.tradeDate)}</Td>
                  <Td>{logKindText(t, e.kind)}</Td>
                  <Td className="whitespace-nowrap tabular-nums">{isoDateTime(e.createdAt)}</Td>
                  <Td>{modeText(t, e.state.kind, e.state.reverseDay)}</Td>
                  <Td className="tabular-nums">{e.state.t}</Td>
                  <Td className="text-right">
                    <Button data-testid={`ibLogOpen-${e.id}`} onClick={() => setOpenId(open ? null : e.id)}>
                      {t(open ? 'ib.logClose' : 'ib.logOpen')}
                    </Button>
                  </Td>
                </tr>
              );
              return open
                ? [
                    row,
                    <tr key={`${e.id}-entry`}>
                      <Td colSpan={COLUMNS}>
                        <IbLogEntry runId={runId} entry={e} />
                      </Td>
                    </tr>,
                  ]
                : [row];
            })}
          </tbody>
        </TableWrap>
      )}
      {(page > 0 || next !== null || size !== PAGE_SIZES[0]) && (
        <LogPager page={page} hasNext={next !== null} busy={loading} size={size} onPage={move} onSize={resize} />
      )}
    </>,
  );
}
