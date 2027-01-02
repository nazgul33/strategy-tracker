// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { ReactNode } from 'react';
import type { OutOrderDto } from '../api.splitpause.types';
import { byId } from '../testing/dom';
import { BUY_LOC, CANCEL_LINES, CANCEL_LIST, CANCEL_UNREADABLE, openSplit } from '../testing/splitPause';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { bannerOwnsResume, CancelOrders, OrderLines, SplitResume, splitOrderText } = await import('./SplitPauseParts');
const { LangProvider, lookup } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const FILLED = 'If one of them has filled already, book that fill first.';
const orders = (n: number): OutOrderDto[] => Array.from({ length: n }, (_, i) => ({ side: 'buy', type: 'limit', shares: 2, price: String(300_000 - i * 1_000), then: null }));

describe('splitOrderText', () => {
  const en = (key: string) => lookup('en', key);

  it('writes an order as the messages do, without a price for a market order', () => {
    expect(splitOrderText(en, BUY_LOC)).toBe('BUY LOC 14 @ 61.20');
    expect(splitOrderText(en, { side: 'sell', type: 'market', shares: 3, price: null })).toBe('SELL market 3');
    expect(splitOrderText((key) => lookup('ko', key), { side: 'buy', type: 'limit', shares: 28, price: '306000' })).toBe('매수 지정가 28 @ 30.60');
  });
});

describe('the parts of a split pause', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const mount = (node: ReactNode) => act(async () => root.render(d(LangProvider, null, node)));
  const lines = () => [...container.querySelectorAll('li')].map((li) => li.textContent);

  beforeEach(() => {
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('OrderLines: one order a line, in the order given, selectable', async () => {
    await mount(d(OrderLines, { orders: CANCEL_LIST.orders }));
    expect(lines()).toEqual(CANCEL_LINES);
    expect(container.querySelector('ul')!.className).toContain('select-text');
  });

  it('OrderLines: above 6 orders two to a line, each whole, so that one is left where two do not fit', async () => {
    const paired = () => container.querySelector('ul')!.className.includes('flex-wrap');
    await mount(d(OrderLines, { orders: orders(6) }));
    expect(paired()).toBe(false);
    await mount(d(OrderLines, { orders: orders(7) }));
    expect(paired()).toBe(true);
    expect(lines()).toHaveLength(7);
    expect(container.querySelector('li')!.className).toBe('grow basis-1/2 whitespace-nowrap pr-3');
  });

  it('CancelOrders: the lead, the orders and the filled line', async () => {
    await mount(d(CancelOrders, { list: CANCEL_LIST }));
    const box = byId('cancelOrders')!;
    expect([...box.children].map((c) => c.tagName)).toEqual(['P', 'UL', 'P']);
    expect(box.firstElementChild!.textContent).toBe('Cancel at your broker, if they are still there:');
    expect(lines()).toEqual(CANCEL_LINES);
    expect(box.lastElementChild!.textContent).toBe(FILLED);
  });

  it('CancelOrders: parts that cannot be read back are said in place of the lines', async () => {
    await mount(d(CancelOrders, { list: CANCEL_UNREADABLE }));
    expect([...byId('cancelOrdersUnreadable')!.children].map((c) => c.textContent)).toEqual([
      'The orders cannot be read back; cancel every open order of this run sent today.', FILLED,
    ]);
    expect(byId('cancelOrders')).toBeNull();
    expect(lines()).toEqual([]);
  });

  it.each([['null', null], ['an absent list', undefined], ['no order', { orders: [], unreadable: false }]])(
    'CancelOrders renders nothing for %s',
    async (_name, list) => {
      await mount(d(CancelOrders, { list }));
      expect(container.innerHTML).toBe('');
    },
  );

  it('SplitResume: the sentence and the one primary button, busy while the resume runs', async () => {
    let done!: () => void;
    let pressed = 0;
    const onResume = () => {
      pressed += 1;
      return new Promise<void>((resolve) => { done = resolve; });
    };
    await mount(d(SplitResume, { onResume, testId: 'splitHoldResume', children: (busy: boolean) => d('button', { 'data-testid': 'beside', disabled: busy }, 'Take back') }));
    expect(byId('splitUntilResume')!.textContent).toBe('The run stays paused until you resume it.');
    const button = () => byId('splitHoldResume') as HTMLButtonElement;
    expect(button().textContent).toBe('Resume');
    expect(button().className).toContain('bg-primary');
    expect(byId('beside')!.parentElement).toBe(button().parentElement);
    await act(async () => button().click());
    expect(button().disabled).toBe(true);
    expect(button().textContent).toBe('…');
    expect((byId('beside') as HTMLButtonElement).disabled).toBe(true);
    expect(pressed).toBe(1);
    await act(async () => done());
    expect(button().disabled).toBe(false);
    expect((byId('beside') as HTMLButtonElement).disabled).toBe(false);
  });

  it('SplitResume: off while something else of its banner runs', async () => {
    await mount(d(SplitResume, { onResume: async () => {}, testId: 'ibHoldResume', disabled: true }));
    expect((byId('ibHoldResume') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('bannerOwnsResume', () => {
  it.each([
    ['paused by a split, nothing open', { status: 'paused', pauseCause: 'split' }, null, true],
    ['paused by a split, an open split', { status: 'paused', pauseCause: 'split' }, openSplit(), true],
    ['paused by him, an open split', { status: 'paused', pauseCause: null }, openSplit(), true],
    ['paused by him, nothing open', { status: 'paused', pauseCause: null }, null, false],
    ['paused, an old row without either field', { status: 'paused' }, undefined, false],
    ['active with an open split', { status: 'active', pauseCause: null }, openSplit(), false],
    ['closed', { status: 'closed', pauseCause: 'split' }, null, false],
  ] as const)('%s', (_name, run, splitHold, owns) => {
    expect(bannerOwnsResume(run, splitHold)).toBe(owns);
  });
});
