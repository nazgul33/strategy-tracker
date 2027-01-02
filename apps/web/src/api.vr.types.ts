// Wire shapes of the VR routes (apps/server/src/domain/vr/view.ts). Cents are integers, prices are myriadth strings.
import type { OpenSplitDto, RunPauseCauseDto } from './api.splitpause.types';
import type { RunStatus } from './api.types';

export type VrFormula = 'basic' | 'skill';
export type VrCashKind = 'open' | 'deposit' | 'withdraw' | 'adjust';
export type VrSide = 'buy' | 'sell';

export interface VrSettingsDto {
  g: number;
  formula: VrFormula;
  bandPpm: number;
  spendLimitPpm: number;
  cycleDepositCents: number;
}

export interface VrRunDto {
  id: number;
  name: string;
  ticker: string;
  status: RunStatus;
  costPpm: number;
  createdAt: string;
  initialVCents: number;
  settings: VrSettingsDto;
  pauseCause?: RunPauseCauseDto;
}

export type VrRunSummaryDto = VrRunDto & {
  shares: number;
  poolCents: number;
  vCents: number | null;
  valueCents: number | null;
  pendingCount: number;
  /** the run's open split, or null */
  splitHold?: OpenSplitDto | null;
};

export interface VrCycleDto {
  id: number;
  seq: number;
  scheduledStart: string;
  startDate: string;
  endDate: string;
  nextStart: string;
  vCents: number;
  bandMinCents: number;
  bandMaxCents: number;
  openShares: number;
  openPoolCents: number;
  buyBudgetCents: number;
  buyLot: number;
  sellLot: number;
  prevClose: string | null;
  evalCents: number | null;
  poolBeforeCents: number | null;
  g: number;
  formula: VrFormula;
  depositCents: number;
  vKept: boolean;
}

export interface VrRungDto {
  shares: number;
  price: string;
}

export interface VrBooksDto {
  shares: number;
  poolCents: number;
  netInvestedCents: number;
  avgCost: string | null;
  evalCents: number | null;
  valueCents: number | null;
  profitCents: number | null;
}

export interface VrLadderDto {
  buy: VrRungDto[];
  sell: VrRungDto[];
  buyTotal: number;
  sellTotal: number;
}

export interface VrRunDetailDto {
  run: VrRunDto;
  today: string;
  lastClose: { date: string; close: string } | null;
  books: VrBooksDto;
  cycle: VrCycleDto | null;
  budgetLeftCents: number | null;
  buyInstruction: { shares: number; targetCents: number } | null;
  ladder: VrLadderDto;
  /** The shares the book should hold against the shares the cycle opened with; null when they agree. */
  cycleDrift: { expectedShares: number; openShares: number } | null;
  pendingCount: number;
  /** the run's open split, or null */
  splitHold?: OpenSplitDto | null;
}

export interface VrFillDto {
  id: number;
  side: VrSide;
  shares: number;
  price: string;
  /** The order's limit price, read from the screenshot or typed with the fill; null when none was given (and for a view without one). */
  orderPrice: string | null;
  fee: number;
  filledOn: string;
  source: 'manual' | 'capture' | 'broker';
  createdAt: string;
  beforeCycle: boolean;
  /** Dated in the current cycle but booked before it opened: part of the cycle's opening count, not of its ladder. */
  inOpen: boolean;
}

export interface VrCashDto {
  id: number;
  kind: VrCashKind;
  amountCents: number;
  movedOn: string;
  note: string | null;
  cycleId: number | null;
  createdAt: string;
  beforeCycle: boolean;
}

export interface VrCreateInput {
  name: string;
  ticker: string;
  cashCents: number;
  initialStockCents?: number;
  g?: number;
  formula?: VrFormula;
  bandPpm?: number;
  spendLimitPpm?: number;
  cycleDepositCents?: number;
  costPpm?: number;
  /** The stored broker account the run trades on; left out for mPOP (screenshots). */
  brokerAccountId?: number;
}

/** Prices and fees are USD strings ("45.15"); a blank or missing fee is left to the server (cost percent). */
export interface VrFillInput {
  side: VrSide;
  shares: number;
  price: string;
  fee?: string;
  filledOn: string;
  /** A USD string; absent keeps the stored order price on an edit, "0" or "" clears it. */
  orderPrice?: string;
}

/** A fill read from a screenshot, waiting on the run's Pending tab. Prices are myriadth strings, fee is cents. */
/** What a possible-duplicate mark cites: a booked, waiting or rejected entry, another row of the screenshot (twin), an entry of another day (near-day) or the row's own price beyond its order price (impossible). Prices are myriadth strings. */
export interface VrDupOfDto {
  price: string;
  kind: 'booked' | 'waiting' | 'rejected' | 'twin' | 'near-day' | 'impossible' | null;
  on: string | null;
  shares: number | null;
  orderPrice: string | null;
}

/** Not an API shape: no server answer has it any more. It stays for the test fixtures and the component picks. */
export interface VrPendingDto {
  id: number;
  captureId: number;
  side: VrSide;
  shares: number;
  price: string;
  /** The order price read from the screenshot (ten-thousandths); null when the view has none or showed 0. */
  orderPrice: string | null;
  /** null = computed from the run's cost when it is confirmed. */
  fee: number | null;
  filledOn: string;
  /** false = the screenshot showed no date and the reading day was used. */
  dateRead: boolean;
  /** Price of the booked, waiting or rejected entry, or another row of the same screenshot, this may duplicate. */
  dupPrice: string | null;
  /** What the mark cites; null without a mark. A row stored before kinds were kept has a null kind, day, shares and order price (the old text is shown). */
  dupOf: VrDupOfDto | null;
  hasImage: boolean;
  /** The screenshot is kept for review: a kept screenshot stays kept whatever a decision answers, so nothing is asked. */
  imageKept: boolean;
  /** The owner changed side, shares, price, date, fee or order price from what the screenshot read (false for a row with no read). */
  edited: boolean;
  /** The booked fill this row updates (more of the same order executed); the view pairs them as an `update` line. null when it updates none. */
  updatesFill: { id: number; shares: number } | null;
  createdAt: string;
}

/** A rejected row of the Pending tab's Rejected list (the current cycle's, or the last 50): no mark and no screenshot. Prices are myriadth strings, fee is cents. */
export interface VrRejectedDto {
  id: number;
  side: VrSide;
  shares: number;
  price: string;
  orderPrice: string | null;
  fee: number | null;
  filledOn: string;
  dateRead: boolean;
  createdAt: string;
}

/** What a set-aside read was taken as the same as: the kind of entry, its day, shares, price and order price (myriadth strings; null where unknown). */
export interface VrSetAsideMatchDto {
  kind: 'booked' | 'waiting' | 'rejected' | 'twin' | 'near-day' | 'impossible';
  day: string | null;
  shares: number | null;
  price: string | null;
  orderPrice: string | null;
}

/** A fill of a screenshot that was taken as the same as an entry the run has and not added: listed until `setAsideUntil`, and can be brought back as a waiting row. */
export interface VrSetAsideDto {
  readId: number;
  captureId: number;
  side: VrSide;
  shares: number;
  price: string;
  fee: number | null;
  /** null: the screenshot showed no date (a row brought back takes the reading day). */
  filledOn: string | null;
  orderPrice: string | null;
  setAsideUntil: string;
  hasImage: boolean;
  matched: VrSetAsideMatchDto | null;
}

/** USD strings, as VrFillInput; a blank or missing fee leaves it to the server at confirm. */
export interface VrPendingInput {
  side: VrSide;
  shares: number;
  price: string;
  fee?: string;
  filledOn: string;
  /** A USD string; absent keeps the stored order price, "0" or "" clears it. */
  orderPrice?: string;
}

export interface VrCashInput {
  kind: 'deposit' | 'withdraw' | 'adjust';
  amountCents: number;
  movedOn: string;
  note?: string;
}

export interface VrCashEdit {
  amountCents: number;
  movedOn: string;
  note?: string;
}
