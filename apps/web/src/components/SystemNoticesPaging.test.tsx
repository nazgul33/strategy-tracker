import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import { goOffline } from '../testing/offline';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted
// import binds to the real DOM and events silently break.
const { getToken, setToken } = await import('../api');
const { systemNoticesHarness, PAGE1 } = await import('../testing/systemNotices');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
});

const h = await systemNoticesHarness();
h.hooks();
const { first, older, cells, previews, buttonByText, render, click } = h;

describe('SystemNotices', () => {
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
    expect(h.container.textContent).toContain('No notifications.');
    expect(h.container.querySelector('tbody')).toBeNull();
  });

  it('a failed first load shows the error and Retry reloads it', async () => {
    first.status = 500;
    await render();
    expect(h.container.querySelector('[role="alert"]')!.textContent).toBe(
      'The server had a problem (http-500). Try again; if it keeps failing, check the server log.',
    );
    expect(h.container.querySelector('tbody')).toBeNull();
    first.status = 200;
    await click(buttonByText('Retry'));
    expect(previews().length).toBe(3);
  });

  it('a failed Show older keeps the loaded rows and can be retried', async () => {
    await render();
    older.status = 500;
    await click(buttonByText('Show older'));
    expect(h.container.querySelector('[role="alert"]')!.textContent).toBe(
      'The server had a problem (http-500). Try again; if it keeps failing, check the server log.',
    );
    expect(previews().length).toBe(3);
    expect(buttonByText('Show older')).toBeDefined();
    older.status = 200;
    await click(buttonByText('Show older'));
    expect(previews().length).toBe(4);
    expect(h.container.querySelector('[role="alert"]')).toBeNull();
  });

  it('Show older with the server unreachable is worded, in the page language', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render();
    goOffline('GET', '?before=9');
    await click(buttonByText('이전 알림 더 보기'));
    expect(h.container.querySelector('[role="alert"]')!.textContent).toBe('서버에 연결할 수 없습니다. 연결을 확인하고 다시 시도하세요.');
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
    await click(h.container.querySelector('tbody tr button'));
    expect(h.container.textContent).toContain('Chat: 43, 42');
  });

  it('renders its chrome in Korean', async () => {
    localStorage.setItem('st-lang', 'ko');
    await render();
    expect(h.container.textContent).toContain('시스템 알림');
    expect(h.container.textContent).toContain('이전 알림 더 보기');
    expect(cells(2)[1]).toBe('시스템');
  });
});
