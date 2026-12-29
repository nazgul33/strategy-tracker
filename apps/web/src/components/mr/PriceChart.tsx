// Line chart of the run ticker's settled daily closes, drawn as a hand-built
// SVG polyline (no chart library). The svg stretches its viewBox to the card
// (preserveAspectRatio="none") so the hover dot and tooltip sit under the
// cursor at any width; the dots are HTML over the svg, which keeps them round.
// Dotted horizontal lines mark nice price levels across the closes
// (priceGridLevels), each with its price in a gutter right of the plot.
// Hovering anywhere shows the close of the nearest bar, in a tooltip right below
// a point in the upper half and right above any other; the latest close is
// repeated below as the "last close", and the Edit run dialog's cut-loss check
// reads it too: there is no live quote on the page, so this is the previous
// trading day's close. The window starts one trading day before the first buy
// and ends at the previous trading day — see priceHistory.ts — and the server
// backfills (and caches) those bars.
import { useEffect, useState, type ReactNode } from 'react';

import { api } from '../../api';
import { priceUsd, todayIso } from '../../format';
import { useT } from '../../i18n';
import { computeHistoryWindow } from './priceHistory';
import { indexForViewBoxX, priceGridLevels } from '../../priceGrid';
import { useAsync } from '../hooks';
import { ErrorNote, Spinner } from '../ui';

const W = 640;
const H = 180;
const PAD = 10;
const DOT = 'pointer-events-none absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary';

/** As high as the drawn chart (the h-44 plot, then mt-1 and the close line) in every state, so what is below does not move when it loads. */
function ChartBox({ children }: { children: ReactNode }) {
  return (
    <div data-testid="priceChartBox" className="min-h-[12.25rem]">
      {children}
    </div>
  );
}

/** Myriadths (API decimal string) → dollars as a float, for pixel math only. */
function closeDollars(close: string): number {
  return Number(BigInt(close)) / 10_000;
}

export function MrPriceChart({
  runId,
  today,
  onLatestClose,
}: {
  runId: number;
  /** The server's New York date (the run detail's `today`): the window ends at the trading day before it. The browser's date only stands in when the answer has none. */
  today?: string;
  /**
   * Reports the latest bar's close (myriadths string), or null when there is none.
   * Pass a stable function: a new identity is told the current latest close again.
   */
  onLatestClose?: (close: string | null) => void;
}) {
  const t = useT();
  const [hover, setHover] = useState<number | null>(null);

  const state = useAsync(async () => {
    const fills = await api.listFills(runId);
    const window = computeHistoryWindow(
      fills.filter((f) => f.side === 'buy').map((f) => f.filledOn),
      today || todayIso(),
    );
    return api.priceHistory(runId, window.start ?? undefined, window.to);
  }, [runId, today]);

  const latestClose = state.data?.bars[state.data.bars.length - 1]?.close ?? null;
  useEffect(() => {
    onLatestClose?.(latestClose);
  }, [latestClose, onLatestClose]);

  if (state.loading && !state.data) {
    return (
      <ChartBox>
        <Spinner />
      </ChartBox>
    );
  }
  if (state.error !== undefined) {
    return (
      <ChartBox>
        <ErrorNote message={state.error} />
      </ChartBox>
    );
  }

  const bars = state.data?.bars ?? [];
  if (bars.length === 0) {
    return (
      <ChartBox>
        <p className="text-sm text-muted-foreground" data-testid="priceChartEmpty">
          {t('runDetail.priceHistoryEmpty')}
        </p>
      </ChartBox>
    );
  }

  const closes = bars.map((b) => closeDollars(b.close));
  const min = Math.min(...closes);
  const span = Math.max(...closes) - min || 1;
  const x = (i: number) => (bars.length === 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (bars.length - 1));
  const y = (i: number) => PAD + (1 - (closes[i] - min) / span) * (H - 2 * PAD);
  const points = bars.map((_, i) => `${x(i).toFixed(1)},${y(i).toFixed(1)}`).join(' ');
  const last = bars.length - 1;
  const leftPct = (vx: number) => `${((vx / W) * 100).toFixed(2)}%`;
  const topPct = (vy: number) => `${((vy / H) * 100).toFixed(2)}%`;

  // cqw is 1% of the plot box's width; 3.5rem is its mr-14 gutter.
  const tooltipTransform = (vx: number, vy: number) => {
    const l = ((vx / W) * 100).toFixed(2);
    const dy = vy < H / 2 ? '8px' : 'calc(-100% - 8px)';
    return `translate(clamp(-${l}cqw, -50%, calc(${(100 - Number(l)).toFixed(2)}cqw + 3.5rem - 100%)), ${dy})`;
  };

  // Dotted price-level lines: multiples of a nice step within the closes' range.
  const closeM = bars.map((b) => BigInt(b.close));
  const gridLevels = priceGridLevels(
    closeM.reduce((lo, m) => (m < lo ? m : lo)),
    closeM.reduce((hi, m) => (m > hi ? m : hi)),
  );
  const yLevel = (dollars: number) => PAD + (1 - (dollars - min) / span) * (H - 2 * PAD);

  return (
    <ChartBox>
      {/* The plot box: every left/top percentage is of it, and its right margin is the label gutter. */}
      <div className="relative mr-14 [container-type:inline-size]">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-44 w-full text-primary"
          data-testid="priceChartSvg"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 1;
            // The svg stretches its viewBox to the box (preserveAspectRatio="none"), so the
            // cursor's viewBox x is ratio * W.
            const idx = indexForViewBoxX(ratio * W, { count: bars.length, width: W, pad: PAD });
            setHover(Number.isFinite(idx) ? idx : null);
          }}
          onMouseLeave={() => setHover(null)}
        >
          {gridLevels.length > 0 && (
            <g
              data-testid="priceChartGrid"
              className="text-muted-foreground"
              stroke="currentColor"
              strokeOpacity={0.5}
              strokeWidth={1}
              strokeDasharray="2 4"
            >
              {gridLevels.map((level) => {
                const yy = yLevel(Number(level) / 10_000).toFixed(1);
                return <line key={level.toString()} x1={PAD} x2={W - PAD} y1={yy} y2={yy} vectorEffect="non-scaling-stroke" />;
              })}
            </g>
          )}
          <polyline
            data-testid="priceChartLine"
            points={points}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {bars.length === 1 && (
          <span data-testid="priceChartDot" className={DOT} style={{ left: leftPct(x(0)), top: topPct(y(0)) }} />
        )}
        {hover !== null && (
          <span data-testid="priceChartHoverDot" className={DOT} style={{ left: leftPct(x(hover)), top: topPct(y(hover)) }} />
        )}
        {gridLevels.map((level) => (
          <span
            key={level.toString()}
            data-testid="priceChartGridLabel"
            className="pointer-events-none absolute left-full -translate-y-1/2 pl-1 text-[10px] leading-tight whitespace-nowrap text-muted-foreground"
            style={{ top: topPct(yLevel(Number(level) / 10_000)) }}
          >
            {priceUsd(level.toString())}
          </span>
        ))}
        {hover !== null && (
          <div
            data-testid="priceChartTooltip"
            className="pointer-events-none absolute z-10 rounded border bg-card px-2 py-1 text-xs whitespace-nowrap"
            // Centred on the point, but clamped so it stays between the plot box's left edge (which
            // wins) and the label gutter's end: past either, the card cuts it off on a phone.
            style={{
              left: leftPct(x(hover)),
              top: topPct(y(hover)),
              transform: tooltipTransform(x(hover), y(hover)),
            }}
          >
            {bars[hover].tradeDate}: {priceUsd(bars[hover].close)}
          </div>
        )}
      </div>
      <div className="mt-1 flex items-baseline justify-between text-xs text-muted-foreground">
        <span>{bars[0].tradeDate}</span>
        <span data-testid="priceChartCurrent">
          {t('runDetail.currentPrice', { price: priceUsd(bars[last].close), date: bars[last].tradeDate })}
        </span>
      </div>
    </ChartBox>
  );
}
