import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const { systemNoticesHarness } = await import('../testing/systemNotices');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
});

const h = await systemNoticesHarness();
h.hooks();
const { first, cells, previews, render, click } = h;

describe('SystemNotices', () => {
  it('lists run and system rows with a first-line preview', async () => {
    await render();
    expect(h.container.textContent).toContain('System notices');
    expect(cells(2)).toEqual(['#3 NVDA', 'System', '#8']);
    expect(previews()).toEqual([
      'Growth  NVDA',
      'Calendar conflict — local and remote calendars disagree.',
      'orphan',
    ]);
    expect(h.container.textContent).not.toContain('Buy 2 @');
  });

  it("a run row links to the run's Notifications tab with the notice id", async () => {
    await render();
    expect(h.container.querySelector('a[href="#/mr/3?tab=notifications&notice=12"]')!.textContent).toBe('Growth  NVDA');
    expect(h.container.querySelector('a[href^="#/mr/8"]')).toBeNull();
  });

  it('a VR run row links to the VR run page; MR rows keep their tab link; a gone VR run expands in place', async () => {
    first.json = {
      nextBefore: null,
      entries: [
        { id: 20, runId: 5, ticker: 'TQQQ', strategyKey: 'value-rebalancing', text: 'TQQQ lump sum\nCycle 3', sentAt: '2026-12-07T12:30:00.000Z', chatIds: ['42'] },
        { id: 19, runId: 3, ticker: 'NVDA', strategyKey: 'mean-reversion', text: 'Growth  NVDA', sentAt: '2026-12-07T12:30:00.000Z', chatIds: ['42'] },
        { id: 18, runId: 6, ticker: null, strategyKey: null, text: 'gone VR run', sentAt: '2026-12-06T12:30:00.000Z', chatIds: ['42'] },
      ],
    };
    await render();
    expect(h.container.querySelector('a[href="#/vr/5"]')!.textContent).toBe('TQQQ lump sum');
    expect(h.container.querySelector('a[href^="#/mr/5"]')).toBeNull();
    expect(h.container.querySelector('a[href="#/mr/3?tab=notifications&notice=19"]')).not.toBeNull();
    expect(h.container.querySelector('tbody tr:nth-child(3) button')!.textContent).toBe('gone VR run');
    expect(cells(2)).toEqual(['#5 TQQQ', '#3 NVDA', '#6']);
  });

  it('an IB run row links to the IB run page; the MR and VR rows keep their links; a gone IB run expands in place', async () => {
    first.json = {
      nextBefore: null,
      entries: [
        { id: 24, runId: 7, ticker: 'SOXL', strategyKey: 'infinite-buying', text: 'SOXL orders\nBuy 3 @ $71.80', sentAt: '2026-12-08T12:30:00.000Z', chatIds: ['42'] },
        { id: 23, runId: 5, ticker: 'TQQQ', strategyKey: 'value-rebalancing', text: 'TQQQ lump sum', sentAt: '2026-12-08T12:30:00.000Z', chatIds: ['42'] },
        { id: 22, runId: 3, ticker: 'NVDA', strategyKey: 'mean-reversion', text: 'Growth  NVDA', sentAt: '2026-12-08T12:30:00.000Z', chatIds: ['42'] },
        { id: 21, runId: 9, ticker: null, strategyKey: null, text: 'gone IB run', sentAt: '2026-12-07T12:30:00.000Z', chatIds: ['42'] },
      ],
    };
    await render();
    expect(h.container.querySelector('a[href="#/ib/7"]')!.textContent).toBe('SOXL orders');
    expect(h.container.querySelector('a[href^="#/mr/7"]')).toBeNull();
    expect(h.container.querySelector('a[href="#/vr/5"]')).not.toBeNull();
    expect(h.container.querySelector('a[href="#/mr/3?tab=notifications&notice=22"]')).not.toBeNull();
    expect(h.container.querySelector('tbody tr:nth-child(4) button')!.textContent).toBe('gone IB run');
    expect(cells(2)).toEqual(['#7 SOXL', '#5 TQQQ', '#3 NVDA', '#9']);
  });

  it('a notice whose run is gone expands in place and keeps its run number', async () => {
    await render();
    const button = () => h.container.querySelector('tbody tr:nth-child(3) button') as HTMLButtonElement;
    const cell = () => h.container.querySelector('tbody tr:nth-child(3) td:nth-child(3)')!.textContent ?? '';
    expect(button().textContent).toBe('orphan');
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(cell()).not.toContain('second line');
    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(cell()).toContain('second line');
    expect(cell()).toContain('Chat: 42');
    expect(cells(2)[2]).toBe('#8');
    // the neighbours are untouched: the global row stays collapsed, the live run keeps its link
    expect(h.container.querySelector('tbody tr:nth-child(2) button')!.getAttribute('aria-expanded')).toBe('false');
    expect(h.container.querySelector('a[href="#/mr/3?tab=notifications&notice=12"]')).not.toBeNull();
    await click(button());
    expect(cell()).not.toContain('second line');
  });

  it('a system row expands in place to its full text and chats, and collapses again', async () => {
    await render();
    const button = () => h.container.querySelector('tbody tr:nth-child(2) button') as HTMLButtonElement;
    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(h.container.textContent).toContain('No orders today, please check manually');
    expect(h.container.textContent).toContain('Chat: web only, 42');
    expect(h.container.querySelectorAll('tbody tr').length).toBe(3);
    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(h.container.textContent).not.toContain('No orders today, please check manually');
  });

  const refused = (label: string, detail: string) =>
    ['The vision service did not accept the request.', 'In use: model m (Settings).', 'Advice line.', `${label}${detail}`].join('\n');

  it('a refused-capture system notice shows its Original error line, a run notice keeps its first line', async () => {
    first.json = {
      nextBefore: null,
      entries: [
        { id: 33, runId: null, ticker: null, text: refused('Original error: ', 'http 404: model not loaded'), sentAt: '2026-12-08T12:30:00.000Z', chatIds: ['42'] },
        { id: 32, runId: null, ticker: null, text: refused('원본 오류: ', 'http 429: 한도 초과'), sentAt: '2026-12-08T12:20:00.000Z', chatIds: ['42'] },
        { id: 31, runId: null, ticker: null, text: 'The vision service did not accept the request.\nOld single line', sentAt: '2026-12-08T12:10:00.000Z', chatIds: ['42'] },
        { id: 30, runId: 3, ticker: 'NVDA', strategyKey: 'mean-reversion', text: refused('Original error: ', 'http 500'), sentAt: '2026-12-08T12:00:00.000Z', chatIds: ['42'] },
      ],
    };
    await render();
    expect(previews()).toEqual([
      'Original error: http 404: model not loaded',
      '원본 오류: http 429: 한도 초과',
      'The vision service did not accept the request.',
      'The vision service did not accept the request.',
    ]);
  });

  it('an Original error line with a long message stays one row, its text in the title, and expands to the whole notice', async () => {
    const long = `http 400: ${'very long message '.repeat(40)}`.trim();
    first.json = {
      nextBefore: null,
      entries: [{ id: 34, runId: null, ticker: null, text: refused('Original error: ', long), sentAt: '2026-12-08T12:30:00.000Z', chatIds: ['42'] }],
    };
    await render();
    const button = () => h.container.querySelector('tbody tr:nth-child(1) td:nth-child(3) > button') as HTMLButtonElement;
    expect(button().textContent).toBe(`Original error: ${long}`);
    expect(button().textContent).not.toContain('\n');
    expect(button().title).toBe(`Original error: ${long}`);
    expect(button().className).toContain('truncate');
    await click(button());
    expect(h.container.querySelector('tbody tr:nth-child(1) td:nth-child(3)')!.textContent).toContain('Advice line.');
  });
});
