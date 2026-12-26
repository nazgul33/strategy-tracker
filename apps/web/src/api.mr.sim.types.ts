// DTOs and inputs of the mean-reversion simulator API.

import type { RunStateDto } from './api.run.types';

export interface SimRunDto {
  id: number;
  ticker: string;
  fromDate: string;
  toDate: string;
  poolCents: number;
  costPpm: number;
  buyGapPpm: number; // integer ppm 0–1_000_000; 0 = unset
  sellGapPpm: number; // integer ppm 0–1_000_000; 0 = unset
  cutLossPpm: number; // integer ppm, multiple of 1_000, 0–500_000; 0 = off
  paramsJson: string;
  /** A draft is editable and re-runnable; saving it makes it read-only history. */
  draft: boolean;
  createdAt: string;
}

export type SimEvent =
  // `kind` is the order kind that filled. Optional on read: sim_days rows stored before the
  // field existed have none, and the replay falls back to grouping by side and day.
  | { type: 'fill'; side: 'buy' | 'sell'; kind?: 'buy_loc' | 'sell_loc' | 'market_sell' | 'stop_sell'; bucketIndex: number; shares: number; price: string; feeCents: number }
  | { type: 'skipped'; bucketIndex: number; reason: string };

export interface SimOrderDto {
  kind: string;
  bucketIndex: number;
  limitPrice: string;
  shares: number;
  ageDays?: number; // stamped on sells by computeOrders; old stored plans lack it
}

export interface SimPlanDto {
  orders: SimOrderDto[];
  skips: SimOrderDto[];
  notices: { code: string; params?: Record<string, string | number> }[];
}

export interface SimDayDto {
  id: number;
  simRunId: number;
  tradeDate: string;
  planJson: SimPlanDto;
  stateJson: RunStateDto;
  eventsJson: SimEvent[];
}

export interface SimDetailDto {
  run: SimRunDto;
  days: SimDayDto[];
}

export interface SimInput {
  ticker: string;
  from: string;
  to: string;
  poolCents: number;
  costPpm: number;
  buyGapPpm?: number; // integer ppm 0–1_000_000; omitted → server default 0 (unset)
  sellGapPpm?: number; // integer ppm 0–1_000_000; omitted → server default 0 (unset)
  cutLossPpm?: number; // integer ppm, multiple of 1_000, 0–500_000; omitted → server default 0 (off)
  params?: { bucketCount?: number; maxAgeDays?: number };
}

/** PUT body for Apply: the draft's ticker is its identity, so it is never sent. */
export type SimUpdateInput = Omit<SimInput, 'ticker'>;
