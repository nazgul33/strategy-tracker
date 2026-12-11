import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import { goOffline } from '../testing/offline';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SystemNotices } = await import('./SystemNotices');
const { LangProvider } = await import('../i18n');
const { getToken, setToken } = await import('../api');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PAGE1 = {
  nextBefore: 9,
  entries: [
    { id: 12, runId: 3, ticker: 'NVDA', text: 'Growth  NVDA\nTrade date: 2026-11-20\nBuy 2 @ $170.00', sentAt: '2026-11-20T12:30:00.000Z', chatIds: ['42', '43'] },
    { id: 10, runId: null, ticker: null, text: 'Calendar conflict — local and remote calendars disagree.\nNo orders today, please check manually', sentAt: '2026-11-20T12:30:00.000Z', chatIds: ['web', '42'] },
    { id: 9, runId: 8, ticker: null, text: '\n  orphan  \nsecond line', sentAt: '2026-11-19T12:30:00.000Z', chatIds: ['42'] },
  ],
};
const PAGE2 = {
  nextBefore: null,
  entries: [
    { id: 4, runId: null, ticker: null, text: '16:05 fill capture reminder', sentAt: '2026-11-18T21:05:00.000Z', chatIds: ['42'] },
  ],
};
// The cursor route comes first: the stub matches by substring in declaration order.
const older = { url: '/api/notifications?before=9', status: 200, json: PAGE2 as unknown };
const first = { url: '/api/notifications', status: 200, json: PAGE1 as unknown };

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

const cells = (n: number) => [...container.querySelectorAll(`tbody tr td:nth-child(${n})`)].map((el) => el.textContent ?? '');
const previews = () =>
  [...container.querySelectorAll('tbody tr td:nth-child(3) > a, tbody tr td:nth-child(3) > button')].map((el) => el.textContent ?? '');
const buttonByText = (text: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === text) as HTMLButtonElement | undefined;

beforeEach(() => {
  older.status = 200;
  older.json = PAGE2;
  first.status = 200;
  first.json = PAGE1;
  installFetchStub([older, first]);
  container = document.createElement('div');
  document.body.appendChild(container);
  localStorage.removeItem('st-lang');
});

afterEach(() => {
  if (root) act(() => root.unmount());
  container.remove();
  restoreFetch();
  localStorage.removeItem('st-lang');
});

afterAll(() => {
  GlobalRegistrator.unregister();
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

async function render() {
  root = createRoot(container);
  await act(async () => root.render(d(LangProvider, null, d(SystemNotices))));
  await flush();
}

async function click(el: Element | undefined | null) {
  await act(async () => {
    (el as HTMLElement).click();
  });
  await flush();
}

describe('SystemNotices', () => {
  it('lists run and system rows with a first-line preview', async () => {
    await render();
    expect(container.textContent).toContain('System notices');
    expect(cells(2)).toEqual(['#3 NVDA', 'System', '#8']);
    expect(previews()).toEqual([
      'Growth  NVDA',
      'Calendar conflict — local and remote calendars disagree.',
      'orphan',
    ]);
    expect(container.textContent).not.toContain('Buy 2 @');
  });

  it("a run row links to the run's Notifications tab with the notice id", async () => {
    await render();
    expect(container.querySelector('a[href="#/mr/3?tab=notifications&notice=12"]')!.textContent).toBe('Growth  NVDA');
    expect(container.querySelector('a[href^="#/mr/8"]')).toBeNull();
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
    expect(container.querySelector('a[href="#/vr/5"]')!.textContent).toBe('TQQQ lump sum');
    expect(container.querySelector('a[href^="#/mr/5"]')).toBeNull();
    expect(container.querySelector('a[href="#/mr/3?tab=notifications&notice=19"]')).not.toBeNull();
    expect(container.querySelector('tbody tr:nth-child(3) button')!.textContent).toBe('gone VR run');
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
    expect(container.querySelector('a[href="#/ib/7"]')!.textContent).toBe('SOXL orders');
    expect(container.querySelector('a[href^="#/mr/7"]')).toBeNull();
    expect(container.querySelector('a[href="#/vr/5"]')).not.toBeNull();
    expect(container.querySelector('a[href="#/mr/3?tab=notifications&notice=22"]')).not.toBeNull();
    expect(container.querySelector('tbody tr:nth-child(4) button')!.textContent).toBe('gone IB run');
    expect(cells(2)).toEqual(['#7 SOXL', '#5 TQQQ', '#3 NVDA', '#9']);
  });

  it('a notice whose run is gone expands in place and keeps its run number', async () => {
    await render();
    const button = () => container.querySelector('tbody tr:nth-child(3) button') as HTMLButtonElement;
    const cell = () => container.querySelector('tbody tr:nth-child(3) td:nth-child(3)')!.textContent ?? '';
    expect(button().textContent).toBe('orphan');
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(cell()).not.toContain('second line');
    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(cell()).toContain('second line');
    expect(cell()).toContain('Chat: 42');
    expect(cells(2)[2]).toBe('#8');
    // the neighbours are untouched: the global row stays collapsed, the live run keeps its link
    expect(container.querySelector('tbody tr:nth-child(2) button')!.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('a[href="#/mr/3?tab=notifications&notice=12"]')).not.toBeNull();
    await click(button());
    expect(cell()).not.toContain('second line');
  });

  it('a system row expands in place to its full text and chats, and collapses again', async () => {
    await render();
    const button = () => container.querySelector('tbody tr:nth-child(2) button') as HTMLButtonElement;
    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('true');
    expect(container.textContent).toContain('No orders today, please check manually');
    expect(container.textContent).toContain('Chat: web only, 42');
    expect(container.querySelectorAll('tbody tr').length).toBe(3);
    await click(button());
    expect(button().getAttribute('aria-expanded')).toBe('false');
    expect(container.textContent).not.toContain('No orders today, please check manually');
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
    const button = () => container.querySelector('tbody tr:nth-child(1) td:nth-child(3) > button') as HTMLButtonElement;
    expect(button().textContent).toBe(`Original error: ${long}`);
    expect(button().textContent).not.toContain('\n');
    expect(button().title).toBe(`Original error: ${long}`);
    expect(button().className).toContain('truncate');
    await click(button());
    expect(container.querySelector('tbody tr:nth-child(1) td:nth-child(3)')!.textContent).toContain('Advice line.');
  });

  it('Show older appends the next page and then hides', async () => {
    await render();
    await click(buttonByText('Show older'));
    const items = previews();
    expect(items.length).toBe(4);
    expect(items[0]).toBe('Growth  NVDA');
    expect(items[3]).toBe('16:05 fill capture reminder');
    expect(buttonByText('Show older')).toBeUndefined();
  });

  it('no Show older button when the first page is the last', async () => {
    first.json = { ...PAGE1, nextBefore: null };
    await render();
    expect(buttonByText('Show older')).toBeUndefined();
  });

  it('an empty feed shows the empty note', async () => {
    first.json = { entries: [], nextBefore: null };
    await render();
    expect(container.textContent).toContain('No notifications.');
    expect(container.querySelector('tbody')).toBeNull();
  });

  it('a failed first load shows the error and Retry reloads it', async () => {
    first.status = 500;
    await render();
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(
      'The server had a problem (http-500). Try again; if it keeps failing, check the server log.',
    );
    expect(container.querySelector('tbody')).toBeNull();
    first.status = 200;
    await click(buttonByText('Retry'));
    expect(previews().length).toBe(3);
  });

  it('a failed Show older keeps the loaded rows and can be retried', async () => {
    await render();
    older.status = 500;
    await click(buttonByText('Show older'));
    expect(container.querySelector('[role="alert"]')!.textContent).toBe(
      'The server had a problem (http-500). Try again; if it keeps failing, check the server log.',
    );
    expect(previews().length).toBe(3);
    expect(buttonByText('Show older')).toBeDefined();
    older.status = 200;
    await click(buttonByText('Show older'));
    expect(previews().length).toBe(4);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('Show older with the server unreachable is worded, in the page language', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render();
    goOffline('GET', '?before=9');
    await click(buttonByText('이전 알림 더 보기'));
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('서버에 연결할 수 없습니다. 연결을 확인하고 다시 시도하세요.');
    expect(previews().length).toBe(3);
  });

  it('Show older on an expired session clears the token and goes to the login page', async () => {
    setToken('stale-token');
    window.location.hash = '#/mr';
    try {
      await render();
      older.status = 401;
      await click(buttonByText('Show older'));
      expect(getToken()).toBeNull();
      expect(window.location.hash).toBe('#/login');
    } finally {
      setToken(null);
      window.location.hash = '';
    }
  });

  it('keeps the chat order the server sent', async () => {
    first.json = {
      nextBefore: null,
      entries: [{ id: 11, runId: null, ticker: null, text: 'Reminder', sentAt: '2026-11-20T12:30:00.000Z', chatIds: ['43', '42'] }],
    };
    await render();
    await click(container.querySelector('tbody tr button'));
    expect(container.textContent).toContain('Chat: 43, 42');
  });

  it('renders its chrome in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render();
    expect(container.textContent).toContain('시스템 알림');
    expect(container.textContent).toContain('이전 알림 더 보기');
    expect(cells(2)[1]).toBe('시스템');
  });
});
