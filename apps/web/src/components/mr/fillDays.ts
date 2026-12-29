import type { FillDto } from '../../api';
import { myriadthsToUsdText, notionalCents } from '../../viewmodels';

export interface FillLine {
  id: number; // the oldest (lowest id) fill of the line
  bucketIdx: number;
  side: 'buy' | 'sell';
  fills: FillDto[]; // id ascending; length 1 is a plain row
  shares: number;
  valueCents: number;
  feeCents: number;
  avgPrice: string; // myriadths, rounded half-up to a whole cent
  source: FillDto['source'] | 'mixed';
}
export interface FillDay {
  date: string;
  lines: FillLine[];
  fillCount: number;
  boughtShares: number;
  boughtCents: number;
  soldShares: number;
  soldCents: number;
  feeCents: number;
}

/** Price x shares, half-up to the cent. */
export function fillValueCents(f: Pick<FillDto, 'price' | 'shares'>): number {
  return notionalCents(myriadthsToUsdText(f.price) ?? '', f.shares) ?? 0;
}

const sum = <T>(items: readonly T[], of: (item: T) => number) => items.reduce((total, item) => total + of(item), 0);

function lineOf(fills: FillDto[]): FillLine {
  const [first] = fills;
  const shares = sum(fills, (f) => f.shares);
  const total = fills.reduce((acc, f) => acc + BigInt(f.price) * BigInt(f.shares), 0n);
  const avgCents = (total + 50n * BigInt(shares)) / (100n * BigInt(shares));
  return {
    id: first.id,
    bucketIdx: first.bucketIdx,
    side: first.side,
    fills,
    shares,
    valueCents: sum(fills, fillValueCents),
    feeCents: sum(fills, (f) => f.fee),
    avgPrice: (avgCents * 100n).toString(),
    source: fills.every((f) => f.source === first.source) ? first.source : 'mixed',
  };
}

/** Newest date first; lines by `id` ascending. `date` is `filledOn.slice(0, 10)`. */
export function fillDays(fills: readonly FillDto[]): FillDay[] {
  const byDate = new Map<string, Map<string, FillDto[]>>();
  // In id order, so each line's fills and each day's lines come out by id.
  for (const fill of [...fills].sort((a, b) => a.id - b.id)) {
    const date = fill.filledOn.slice(0, 10);
    const key = `${fill.bucketIdx}|${fill.side}`;
    const day = byDate.get(date) ?? new Map<string, FillDto[]>();
    byDate.set(date, day);
    const line = day.get(key);
    if (line) line.push(fill);
    else day.set(key, [fill]);
  }
  return [...byDate.keys()]
    .sort()
    .reverse()
    .map((date) => {
      const lines = [...byDate.get(date)!.values()].map(lineOf);
      const bought = lines.filter((l) => l.side === 'buy');
      const sold = lines.filter((l) => l.side === 'sell');
      return {
        date,
        lines,
        fillCount: sum(lines, (l) => l.fills.length),
        boughtShares: sum(bought, (l) => l.shares),
        boughtCents: sum(bought, (l) => l.valueCents),
        soldShares: sum(sold, (l) => l.shares),
        soldCents: sum(sold, (l) => l.valueCents),
        feeCents: sum(lines, (l) => l.feeCents),
      };
    });
}
