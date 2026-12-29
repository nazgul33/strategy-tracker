// Tables grouped by day: which days are open, how many are shown, and the rows and buttons that change both.
import { useState, type ReactNode } from 'react';

import { useT } from '../../i18n';
import { Button } from '../ui';

export const DAYS_PER_PAGE = 10;

export interface DayFold {
  isOpen(date: string): boolean;
  toggle(date: string): void;
  shown: number;
  showMore(): void;
  setAll(dates: readonly string[], open: boolean): void;
}

/**
 * `dates` newest first, `[]` while loading. The newest date is opened when the first dates arrive; later, a date newer than every date
 * seen so far is opened too. Nothing else changes when `dates` change.
 */
export function useDayFold(dates: readonly string[]): DayFold {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [newest, setNewest] = useState('');
  const [shown, setShown] = useState(DAYS_PER_PAGE);
  // Set while rendering, not in an effect, so the first paint of the newest day is already open.
  if (dates.length > 0 && dates[0] > newest) {
    setOpen(new Set([...open, ...(newest === '' ? [dates[0]] : dates.filter((date) => date > newest))]));
    setNewest(dates[0]);
  }
  const setAll = (changed: readonly string[], value: boolean) =>
    setOpen((before) => {
      const next = new Set(before);
      for (const date of changed) {
        if (value) next.add(date);
        else next.delete(date);
      }
      return next;
    });
  return {
    isOpen: (date) => open.has(date),
    toggle: (date) => setAll([date], !open.has(date)),
    shown,
    showMore: () => setShown((n) => n + DAYS_PER_PAGE),
    setAll,
  };
}

export function MrDayHeaderRow({
  date,
  open,
  onToggle,
  colSpan,
  summary,
}: {
  date: string;
  open: boolean;
  onToggle: () => void;
  colSpan: number;
  summary: ReactNode;
}) {
  return (
    <tr>
      <th scope="rowgroup" colSpan={colSpan} className="border-b border-border py-0 pr-3 font-medium">
        <button type="button" data-testid={`mrDay-${date}`} aria-expanded={open} onClick={onToggle} className="w-full py-1.5 text-left">
          <span aria-hidden="true" className="mr-1.5 text-muted-foreground">
            {open ? '▾' : '▸'}
          </span>
          <span className="tabular-nums">{date}</span>
          <span className="font-normal text-muted-foreground"> · {summary}</span>
        </button>
      </th>
    </tr>
  );
}

export function MrDaysAllButton({ fold, shownDates }: { fold: DayFold; shownDates: readonly string[] }) {
  const t = useT();
  const allOpen = shownDates.length > 0 && shownDates.every((date) => fold.isOpen(date));
  return (
    <Button data-testid="mrDaysAll" onClick={() => fold.setAll(shownDates, !allOpen)}>
      {t(allOpen ? 'mrDays.foldAll' : 'mrDays.openAll')}
    </Button>
  );
}

export function MrDaysPager({ fold, all }: { fold: DayFold; all: number }) {
  const t = useT();
  if (fold.shown >= all) return null;
  return (
    <div className="flex items-center gap-3">
      <Button data-testid="mrDaysMore" onClick={() => fold.showMore()}>
        {t('mrDays.more', { n: DAYS_PER_PAGE })}
      </Button>
      <span className="text-xs text-muted-foreground">{t('mrDays.shown', { shown: fold.shown, all })}</span>
    </div>
  );
}
