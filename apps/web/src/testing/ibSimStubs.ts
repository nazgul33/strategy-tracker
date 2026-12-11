import type { IbSimBody, IbSimDto, IbSimListItemDto } from '../api.ib.sim.types';
import type { BarReadyDto } from '../api.pricebars';
import { ApiError } from '../api.call';
import { IB_SETTINGS } from './ib';

export const DONE: BarReadyDto = { bars30m: 'done', bars1h: 'done', held: false };
export const NEEDED: BarReadyDto = { bars30m: 'needed', bars1h: 'done', held: false };
export const ITEM = (id: number, over: Partial<IbSimListItemDto> = {}): IbSimListItemDto => ({
  id, ticker: 'LABU', from: '2025-01-02', to: '2025-12-31', poolCents: 1_000_000, resultCents: 125_050, createdAt: '2026-12-01T10:00:00Z', ...over,
});
export const SIM_12 = {
  id: 12, createdAt: '2026-12-01T10:00:00Z', ticker: 'SOXL', from: '2025-03-03', to: '2025-09-30', firstDay: '2025-03-03', lastDay: '2025-09-30',
  settings: { ...IB_SETTINGS, splits: 30, poolCents: 2_500_050, volatilityPpm: 186_700, takeProfitType: 'loc', compounding: true },
  costPpm: 1_050,
} as unknown as IbSimDto;

interface Pending<T> { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void }
export function pending<T>(): Pending<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  promise.catch(() => undefined);
  return { promise, resolve, reject };
}

export function stubs() {
  const log: string[] = [];
  const bodies: IbSimBody[] = [];
  let lists: IbSimListItemDto[][] = [[]];
  let listCalls = 0;
  let ready: BarReadyDto | Error = DONE;
  const daily = { next: undefined as Pending<{ ok: true; count: number }> | undefined };
  const run = { next: undefined as Pending<{ id: number }> | undefined };
  return {
    log,
    bodies,
    setLists: (...l: IbSimListItemDto[][]) => (lists = l),
    setReady: (r: BarReadyDto | Error) => (ready = r),
    listCalls: () => listCalls,
    daily,
    run,
    bars: {
      ready: async (ticker: string) => {
        log.push(`ready ${ticker}`);
        if (ready instanceof Error) throw ready;
        return ready;
      },
      collect: async (ticker: string, size: '30m' | '1h') => {
        log.push(`collect ${ticker} ${size}`);
        return { ok: true as const, count: 3 };
      },
    },
    sims: {
      list: async () => {
        listCalls += 1;
        return lists[Math.min(listCalls - 1, lists.length - 1)]!;
      },
      get: async (id: number) => {
        log.push(`get ${id}`);
        if (id !== 12) throw new ApiError(404, 'not-found');
        return SIM_12;
      },
      dailyPrices: (b: { ticker: string; from: string; to: string }) => {
        log.push(`daily ${b.ticker} ${b.from} ${b.to}`);
        daily.next = pending();
        return daily.next.promise;
      },
      run: (b: IbSimBody) => {
        log.push(`run ${b.ticker}`);
        bodies.push(b);
        run.next = pending();
        return run.next.promise;
      },
      remove: async (id: number) => {
        log.push(`remove ${id}`);
      },
    },
  };
}
