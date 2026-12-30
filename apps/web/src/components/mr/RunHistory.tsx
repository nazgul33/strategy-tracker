// Closed buckets ("history"): P&L derived from the booked fill numbers only
// (myriadths bigint math, never floats) — display of what the server booked.
import { useState } from 'react';

import type { ClosedBucketDto } from '../../api';
import { daysBetween, toneFor, pnlBadgeTone } from '../../viewmodels';
import { isoDate, priceUsd, signedCentsUsd } from '../../format';
import { useT } from '../../i18n';
import { Badge, Button, EmptyNote, TableWrap, Td, Th } from '../ui';

export const HISTORY_PER_PAGE = 20;

const TEXT_TONE = { positive: 'text-positive', negative: 'text-destructive', neutral: '' } as const;

/** (sold − buy) × shares − fees, on myriadths strings → integer cents. */
export function closedPnlCents(c: ClosedBucketDto): number {
  const pnlMyriadths =
    (BigInt(c.soldPrice) - BigInt(c.buyPrice)) * BigInt(c.shares) - BigInt(c.buyFeeCents + c.sellFeeCents) * 100n;
  const rounded = pnlMyriadths >= 0n ? (pnlMyriadths + 50n) / 100n : (pnlMyriadths - 50n) / 100n;
  return Number(rounded);
}

/** Newest close first, the later stored row first among equal dates. The key names a row by its content, so it survives a re-read and a re-sort. */
function historyRows(closed: ClosedBucketDto[]): { key: string; row: ClosedBucketDto }[] {
  const seen = new Map<string, number>();
  const keyed = closed.map((row) => {
    const content = Object.values(row).join('|');
    const nth = seen.get(content) ?? 0;
    seen.set(content, nth + 1);
    return { key: `${content}|${nth}`, row };
  });
  return keyed.reverse().sort((a, b) => b.row.closedOn.localeCompare(a.row.closedOn));
}

export function MrRunHistory({ closed, onRecalc }: { closed: ClosedBucketDto[]; onRecalc?: () => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const [shown, setShown] = useState(HISTORY_PER_PAGE);
  if (closed.length === 0) return <EmptyNote>{t('historyEmpty')}</EmptyNote>;
  const rows = historyRows(closed);
  const handle = async (key: string) => {
    if (!onRecalc) return;
    setBusy(key);
    try {
      await onRecalc();
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-3">
      <TableWrap>
        <thead>
          <tr>
            <Th className="text-right">{t('historyColBucket')}</Th>
            <Th>{t('historyColOpen')}</Th>
            <Th>{t('historyColClose')}</Th>
            <Th className="text-right">{t('historyColShares')}</Th>
            <Th className="text-right">{t('historyColBuy')}</Th>
            <Th className="text-right">{t('historyColSell')}</Th>
            <Th className="text-right">{t('historyColPnl')}</Th>
            <Th className="text-right">{t('historyColDays')}</Th>
            {onRecalc && <Th className="text-right">{t('historyColActions')}</Th>}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, shown).map(({ key, row: c }) => {
            const pnl = closedPnlCents(c);
            const tone = toneFor(pnl);
            return (
              <tr key={key}>
                <Td className="text-right tabular-nums">{c.index + 1}</Td>
                <Td className="whitespace-nowrap tabular-nums">{isoDate(c.openedOn)}</Td>
                <Td className="whitespace-nowrap tabular-nums">{isoDate(c.closedOn)}</Td>
                <Td className="text-right tabular-nums">{c.shares}</Td>
                <Td className="text-right tabular-nums">{priceUsd(c.buyPrice)}</Td>
                <Td className="text-right tabular-nums">{priceUsd(c.soldPrice)}</Td>
                <Td className="text-right">
                  <Badge tone={pnlBadgeTone(tone)}>
                    <span className={TEXT_TONE[tone]}>{signedCentsUsd(pnl)}</span>
                  </Badge>
                </Td>
                <Td className="text-right tabular-nums">{daysBetween(c.openedOn, c.closedOn)}</Td>
                {onRecalc && (
                  <Td className="text-right">
                    <Button busy={busy === key} disabled={busy !== null} onClick={() => void handle(key)}>
                      {t('updateButton')}
                    </Button>
                  </Td>
                )}
              </tr>
            );
          })}
        </tbody>
      </TableWrap>
      {shown < rows.length && (
        <div className="flex items-center gap-3">
          <Button data-testid="historyMore" onClick={() => setShown((n) => n + HISTORY_PER_PAGE)}>
            {t('mrHistory.more', { n: HISTORY_PER_PAGE })}
          </Button>
          <span className="text-xs text-muted-foreground">{t('mrHistory.shown', { shown, all: rows.length })}</span>
        </div>
      )}
    </div>
  );
}
