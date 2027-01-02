// Run, bucket, order and fill DTOs of the mean-reversion API.
import type { OpenSplitDto, RunPauseCauseDto } from './api.splitpause.types';

export type RunStatus = 'active' | 'paused' | 'closed';

export interface RunDto {
  id: number;
  strategyKey: string;
  ticker: string;
  name: string;
  poolCents: number;
  costPpm: number;
  buyGapPpm: number; // integer ppm 0–1_000_000; 0 = unset
  sellGapPpm: number; // integer ppm 0–1_000_000; 0 = unset
  cutLossPpm: number; // integer ppm, multiple of 1_000, 0–500_000; 0 = off
  status: RunStatus;
  stateJson: string;
  createdAt: string;
  /** the run's open split, or null */
  splitHold?: OpenSplitDto | null;
  pauseCause?: RunPauseCauseDto;
}

export interface ProgressViewDto {
  heldCount: number;
  cashCents: number;
  exposureCents: number;
  realizedCents: number;
  winRate: number | null;
}

export interface BucketDto {
  index: number;
  state: 'empty' | 'held' | 'force_sell';
  shares: number;
  buyPrice: string | null; // myriadths as string
  buyFeeCents: number;
  filledOn: string | null;
}

export interface ClosedBucketDto {
  index: number;
  shares: number;
  buyPrice: string;
  soldPrice: string;
  buyFeeCents: number;
  sellFeeCents: number;
  openedOn: string;
  closedOn: string;
}

export interface RunStateDto {
  buckets: BucketDto[];
  cashCents: number;
  closed: ClosedBucketDto[];
  ages: Record<string, number>;
}

export interface RunDetailDto extends RunDto {
  progressView: ProgressViewDto;
  state: RunStateDto;
  /** The server's New York date (YYYY-MM-DD). */
  today?: string;
}

export interface OrderDto {
  id: number;
  runId: number;
  tradeDate: string;
  kind: 'buy_loc' | 'sell_loc' | 'market_sell' | 'stop_sell';
  bucketIdx: number;
  limitPrice: string; // myriadths as string
  shares: number;
  status: 'open' | 'filled' | 'stale' | 'cancelled';
  skipReason: string | null;
  cancelReason: string | null;
}

export interface FillDto {
  id: number;
  runId: number;
  bucketIdx: number;
  side: 'buy' | 'sell';
  ticker: string;
  shares: number;
  price: string; // myriadths as string
  fee: number; // cents
  filledOn: string;
  source: 'capture' | 'manual' | 'seed' | 'broker';
  createdAt: string;
}
