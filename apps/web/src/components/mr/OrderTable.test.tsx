import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { OrderDto } from '../../api';
import { byId, elementByTestId } from '../../testing/dom';
import { orderDays } from './orderDays';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MrOrderTable } = await import('./OrderTable');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

function order(id: number, tradeDate: string, over: Partial<OrderDto> = {}): OrderDto {
  return { id, runId: 7, tradeDate, kind: 'sell_loc', bucketIdx: 0, limitPrice: '1030000', shares: 10, status: 'open', skipReason: null, cancelReason: null, ...over };
}

// One sell placed three order days running.
const CHAIN = [
  order(1, '2026-12-14', { status: 'stale' }),
  order(2, '2026-12-15', { status: 'stale' }),
  order(3, '2026-12-16'),
];

describe('MrOrderTable', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let toggled: string[];
  let cancelled: number[];

  beforeEach(() => {
    toggled = [];
    cancelled = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** Every day is open unless `open` names the open ones. */
  const render = async (orders: OrderDto[], { open, cancel = true }: { open?: string[]; cancel?: boolean } = {}) => {
    await act(async () =>
      root.render(
        d(MrOrderTable, {
          days: orderDays(orders),
          isOpen: (date: string) => open === undefined || open.includes(date),
          onToggle: (date: string) => toggled.push(date),
          onCancel: cancel ? (id: number) => cancelled.push(id) : undefined,
        }),
      ),
    );
  };

  /** The order rows of a day: its group's rows without the day line. */
  const rows = (date: string) => [...elementByTestId(`mrDay-${date}`).closest('tbody')!.querySelectorAll('tr')].slice(1);
  const cells = (row: Element) => [...row.querySelectorAll('td')].map((td) => td.textContent);
  const headings = () => [...container.querySelectorAll('thead th')].map((th) => th.textContent);
  const note = (date: string) => cells(rows(date)[0]!)[5];

  it("shows a day line with its counts and only the open day's rows", async () => {
    await render(
      [
        order(1, '2026-12-24', { shares: 999, status: 'filled' }),
        order(2, '2026-12-28', { kind: 'buy_loc', bucketIdx: 6, status: 'filled' }),
        order(3, '2026-12-28', { status: 'cancelled', cancelReason: 'broker-filled' }),
      ],
      { open: ['2026-12-28'] },
    );
    expect(headings()).toEqual(['Bucket', 'Order', 'Qty', 'Limit', 'Status', 'Note', 'Actions']);
    expect(elementByTestId('mrDay-2026-12-28').textContent).toContain('2026-12-28 · 2 orders · 1 filled · 1 cancelled');
    expect(rows('2026-12-28').map(cells)).toEqual([
      ['7', 'Buy · limit', '10', '$103.00', 'Filled', '—', ''],
      ['1', 'Sell · limit', '10', '$103.00', 'Cancelled', 'Broker filled', ''],
    ]);
    expect(rows('2026-12-24')).toEqual([]);
    expect(container.textContent).not.toContain('999');
    await act(async () => (elementByTestId('mrDay-2026-12-24') as HTMLButtonElement).click());
    expect(toggled).toEqual(['2026-12-24']);
  });

  it('labels the stop order and shows its trigger price', async () => {
    await render([order(1, '2026-11-12'), order(2, '2026-11-12', { kind: 'stop_sell', limitPrice: '970000' })]);
    expect(rows('2026-11-12')[0]!.textContent).toContain('Sell · limit');
    expect(rows('2026-11-12')[1]!.textContent).toContain('Sell · stop');
    expect(rows('2026-11-12')[1]!.textContent).toContain('$97.00');
  });

  it('a market sell shows a dash, not $0.00', async () => {
    await render([order(1, '2026-12-28', { kind: 'market_sell', limitPrice: '0' })]);
    expect(cells(rows('2026-12-28')[0]!)[3]).toBe('—');
    expect(container.textContent).not.toContain('$0.00');
  });

  it('the last order of a chain says since when', async () => {
    await render(CHAIN);
    expect(note('2026-12-16')).toBe('same order since 2026-12-14, 3 days');
  });

  it('the reason comes before "same order since"', async () => {
    await render([...CHAIN.slice(0, 2), order(3, '2026-12-16', { status: 'cancelled', cancelReason: 'other' })]);
    expect(note('2026-12-16')).toBe('Other · same order since 2026-12-14, 3 days');
  });

  it('an earlier stale order is muted and says when it was placed again', async () => {
    await render(CHAIN);
    expect(note('2026-12-14')).toBe('placed again on 2026-12-15');
    expect(rows('2026-12-14')[0]!.className).toContain('text-muted-foreground');
    expect(rows('2026-12-16')[0]!.className).not.toContain('text-muted-foreground');
    expect(elementByTestId('mrDay-2026-12-14').textContent).toContain('2026-12-14 · 1 order · 1 placed again');
  });

  it('an earlier cancelled order keeps its reason and is not muted', async () => {
    await render([order(1, '2026-12-15', { status: 'cancelled', cancelReason: 'other' }), order(2, '2026-12-16')]);
    expect(note('2026-12-15')).toBe('Other');
    expect(rows('2026-12-15')[0]!.className).not.toContain('text-muted-foreground');
  });

  it('lists the counts that are not zero in one order', async () => {
    const chain = order(4, '2026-12-15', { status: 'stale' });
    await render([
      order(1, '2026-12-15', { bucketIdx: 1, status: 'stale' }),
      chain,
      order(2, '2026-12-15', { bucketIdx: 2, status: 'cancelled' }),
      order(3, '2026-12-15', { bucketIdx: 3, status: 'filled' }),
      order(5, '2026-12-15', { bucketIdx: 4 }),
      { ...chain, id: 6, tradeDate: '2026-12-16', status: 'open' },
    ]);
    expect(elementByTestId('mrDay-2026-12-15').textContent).toContain(
      '2026-12-15 · 5 orders · 1 open · 1 filled · 1 cancelled · 1 not filled · 1 placed again',
    );
  });

  it('Cancel is offered on an open order only, and not at all without onCancel', async () => {
    const orders = [order(1, '2026-12-28'), order(2, '2026-12-28', { bucketIdx: 1, status: 'filled' })];
    await render(orders);
    const buttons = () => [...container.querySelectorAll('button')].filter((b) => b.textContent === 'Cancel');
    expect(buttons().length).toBe(1);
    await act(async () => buttons()[0]!.click());
    expect(cancelled).toEqual([1]);

    await render(orders, { cancel: false });
    expect(buttons().length).toBe(0);
    expect(headings()).not.toContain('Actions');
  });

  it('one order reads "1 order"', async () => {
    await render([order(1, '2026-12-28')]);
    expect(elementByTestId('mrDay-2026-12-28').textContent).toContain('2026-12-28 · 1 order · 1 open');
    expect(container.textContent).not.toContain('1 orders');
  });

  it('no days: the empty note', async () => {
    await render([]);
    expect(container.textContent).toBe('No orders.');
    expect(byId('mrDaysAll')).toBeNull();
    expect(container.querySelector('table')).toBeNull();
  });
});
