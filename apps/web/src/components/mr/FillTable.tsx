import { useState, type ReactNode } from 'react';

import type { FillDto } from '../../api';
import { fillSourceTone } from '../../viewmodels';
import { centsUsd, priceUsd } from '../../format';
import { useT } from '../../i18n';
import { RowMenu, type RowMenuItem } from '../RowMenu';
import { Badge, EmptyNote, TableWrap, Td, Th } from '../ui';
import { MrDayHeaderRow } from './DayGroups';
import { fillValueCents, type FillDay, type FillLine } from './fillDays';

type T = ReturnType<typeof useT>;

interface FillActions {
  /** Opens the edit dialog for one fill; omit it to leave Edit out of the menu. */
  onEdit?: (fill: FillDto) => void;
  /** Opens the Move fills dialog on this fill's bucket with it ticked; omit it to leave Move… out of the menu. */
  onMove?: (fill: FillDto) => void;
  /** Requests deletion of one fill; omit it to leave Delete out of the menu. */
  onDelete?: (fill: FillDto) => void;
  /** Ids whose Delete item is on. */
  deletableIds?: Set<number>;
}

export const fillLineKey = (date: string, l: Pick<FillLine, 'bucketIdx' | 'side'>): string => `${date}:${l.bucketIdx}:${l.side}`;

/** Which lines of several fills show their pieces, by `fillLineKey`. They start folded, but a plain row that gains a piece opens, so that its row stays. */
export function useLineFold(days: readonly FillDay[]) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const lines = days.flatMap((day) => day.lines.map((line) => ({ key: fillLineKey(day.date, line), plain: line.fills.length === 1 })));
  const plain = lines.filter((l) => l.plain).map((l) => l.key).join(' ');
  const [seen, setSeen] = useState(plain);
  // Set while rendering, not in an effect: a row that leaves the DOM in between loses its focus and its menu.
  if (seen !== plain) {
    const before = new Set(seen.split(' '));
    setOpen(new Set([...open, ...lines.filter((l) => !l.plain && before.has(l.key)).map((l) => l.key)]));
    setSeen(plain);
  }
  return {
    isLineOpen: (key: string) => open.has(key),
    toggleLine: (key: string) =>
      setOpen((now) => {
        const next = new Set(now);
        if (!next.delete(key)) next.add(key);
        return next;
      }),
  };
}

export function MrFillTable({
  days,
  isOpen,
  onToggle,
  isLineOpen,
  onToggleLine,
  ...actions
}: {
  days: readonly FillDay[];
  isOpen: (date: string) => boolean;
  onToggle: (date: string) => void;
  isLineOpen: (key: string) => boolean;
  onToggleLine: (key: string) => void;
} & FillActions) {
  const t = useT();
  if (days.length === 0) return <EmptyNote>{t('fillEmpty')}</EmptyNote>;
  const hasActions = Boolean(actions.onEdit || actions.onMove || actions.onDelete);

  const fillRow = (f: FillDto, piece = false) => (
    <Row
      key={f.id}
      {...f}
      price={priceUsd(f.price)}
      valueCents={fillValueCents(f)}
      feeCents={f.fee}
      indent={piece}
      actions={hasActions ? <RowMenu id={`fillMenu-${f.id}`} label={t('mrFills.menu')} items={menuItems(f, actions, t)} /> : undefined}
    />
  );

  return (
    <TableWrap>
      <thead>
        <tr>
          <Th className="text-right">{t('fillColBucket')}</Th>
          <Th>{t('fillColSide')}</Th>
          <Th className="text-right">{t('fillColQty')}</Th>
          <Th className="text-right">{t('fillColPrice')}</Th>
          <Th className="text-right">{t('fillColValue')}</Th>
          <Th className="text-right">{t('fillColFee')}</Th>
          <Th>{t('fillColSource')}</Th>
          {hasActions && <Th className="text-right">{t('fillColActions')}</Th>}
        </tr>
      </thead>
      {days.map((day) => (
        <tbody key={day.date}>
          <MrDayHeaderRow
            date={day.date}
            open={isOpen(day.date)}
            onToggle={() => onToggle(day.date)}
            colSpan={hasActions ? 8 : 7}
            summary={summaryText(day, t)}
          />
          {/* One flat keyed list, so a fill's row stays the same element when its line gains or loses a piece. */}
          {isOpen(day.date) &&
            day.lines.flatMap((line) => {
              if (line.fills.length === 1) return [fillRow(line.fills[0]!)];
              const key = fillLineKey(day.date, line);
              const open = isLineOpen(key);
              const toggle = (
                <button
                  type="button"
                  data-testid={`fillLine-${key}`}
                  aria-expanded={open}
                  onClick={() => onToggleLine(key)}
                  className="-my-1 ml-2 whitespace-nowrap py-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <span aria-hidden="true" className="mr-1">
                    {open ? '▾' : '▸'}
                  </span>
                  {t('mrFills.count', { n: line.fills.length })}
                </button>
              );
              const summary = (
                <Row
                  key={key}
                  {...line}
                  price={t('mrFills.avg', { price: priceUsd(line.avgPrice) })}
                  // A closed run has no actions cell: the line still has to open.
                  inSource={hasActions ? undefined : toggle}
                  actions={hasActions ? toggle : undefined}
                />
              );
              return open ? [summary, ...line.fills.map((f) => fillRow(f, true))] : [summary];
            })}
        </tbody>
      ))}
    </TableWrap>
  );
}

/** One row of the table: a fill, or the sum of several. */
function Row({
  bucketIdx,
  side,
  shares,
  price,
  valueCents,
  feeCents,
  source,
  indent = false,
  inSource,
  actions,
}: {
  bucketIdx: number;
  side: FillDto['side'];
  shares: number;
  price: string;
  valueCents: number;
  feeCents: number;
  source: FillLine['source'];
  indent?: boolean;
  inSource?: ReactNode;
  actions?: ReactNode;
}) {
  const t = useT();
  return (
    <tr>
      <Td className="text-right tabular-nums">{bucketIdx + 1}</Td>
      <Td className={indent ? 'pl-4' : ''}>
        <Badge tone={side === 'buy' ? 'info' : 'primary'}>{t(side === 'buy' ? 'orderSideBuy' : 'orderSideSell')}</Badge>
      </Td>
      <Td className="text-right tabular-nums">{shares}</Td>
      <Td className="whitespace-nowrap text-right tabular-nums">{price}</Td>
      <Td className="text-right tabular-nums">{centsUsd(valueCents)}</Td>
      <Td className="text-right tabular-nums">{centsUsd(feeCents)}</Td>
      <Td>
        <Badge tone={source === 'mixed' ? 'neutral' : fillSourceTone(source)}>{t(enumSourceKey(source))}</Badge>
        {inSource}
      </Td>
      {actions !== undefined && <Td className="text-right">{actions}</Td>}
    </tr>
  );
}

function menuItems(f: FillDto, { onEdit, onMove, onDelete, deletableIds }: FillActions, t: T): RowMenuItem[] {
  const items: RowMenuItem[] = [];
  if (onEdit) items.push({ id: `fillEdit-${f.id}`, label: t('fillEdit'), onSelect: () => onEdit(f) });
  if (onMove) items.push({ id: `fillMove-${f.id}`, label: t('move.row'), onSelect: () => onMove(f) });
  if (onDelete) {
    items.push({
      id: `fillDelete-${f.id}`,
      label: t('dialog.delete'),
      onSelect: () => onDelete(f),
      disabled: !deletableIds?.has(f.id),
      hint: t('fillErr.not-last'),
    });
  }
  return items;
}

function summaryText(day: FillDay, t: T): string {
  const parts = [day.fillCount === 1 ? t('mrFills.countOne') : t('mrFills.count', { n: day.fillCount })];
  if (day.boughtShares > 0) parts.push(t('mrFills.bought', { shares: day.boughtShares, value: centsUsd(day.boughtCents) }));
  if (day.soldShares > 0) parts.push(t('mrFills.sold', { shares: day.soldShares, value: centsUsd(day.soldCents) }));
  if (day.feeCents > 0) parts.push(t('mrFills.fees', { fee: centsUsd(day.feeCents) }));
  return parts.join(' · ');
}

function enumSourceKey(source: FillLine['source']): string {
  return 'fillSource' + source[0].toUpperCase() + source.slice(1);
}
