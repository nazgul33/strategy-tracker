// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { RefusalDto } from '../api.splitcalendar';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';
import type { FetchCalls, Route } from '../testing/fetchStub';
import { flush } from '../testing/flush';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { SplitCalendarRefusal } = await import('./SplitCalendarRefusal');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

/** 2026-12-10T01:00Z is 9 December 20:00 in New York and already 10 December in UTC and Seoul: the date shown is New York's. */
const SINCE = '2026-12-10T01:00:00.000Z';
const refusal = (over: Partial<RefusalDto> = {}): RefusalDto => ({
  token: 'a1b2c3d4e5f6', since: SINCE, listed: 12, missing: 9,
  examples: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map((ticker, i) => ({ ticker, effectiveOn: `2026-12-1${i}` })),
  answer: null, answeredAt: null, ...over,
});

describe('SplitCalendarRefusal', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let answer: Route;
  let calls: FetchCalls;
  let changed = 0;

  beforeEach(() => {
    answer = { method: 'POST', url: '/api/split-calendar/refusal', json: { result: 'accepted' } };
    calls = installFetchStub([answer]);
    changed = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  const render = async (r: RefusalDto) => {
    await act(async () => root.render(d(LangProvider, null, d(SplitCalendarRefusal, { refusal: r, onChanged: () => { changed += 1; } }))));
    await flush();
  };
  const text = (sel: string) => container.querySelector(sel)?.textContent;
  const buttons = () => [...container.querySelectorAll('button')];
  const labels = () => buttons().map((b) => b.textContent);
  const press = async (label: string) => {
    await act(async () => buttons().find((b) => b.textContent === label)!.click());
    await flush();
  };

  it('the question with five examples and both buttons', async () => {
    await render(refusal());
    expect(text('[data-refusal-text]')).toBe(
      'The newest list lacks 9 of the 12 upcoming splits it listed before (since 2026-12-09), for example AAA 2026-12-10, BBB 2026-12-11, CCC 2026-12-12, DDD 2026-12-13, EEE 2026-12-14. The list is refused and nothing from it is stored until the splits are listed again or you accept it.',
    );
    expect(labels()).toEqual(['Accept the new list', 'Keep refusing']);
    expect(container.querySelector('[data-refusal-kept]')).toBeNull();
  });

  it('after keep: the kept line and only Accept', async () => {
    await render(refusal({ answer: 'keep', answeredAt: SINCE }));
    expect(text('[data-refusal-kept]')).toBe('You chose to keep refusing on 2026-12-09.');
    expect(labels()).toEqual(['Accept the new list']);
  });

  it('a stored answer of accept shows the accepted-later line after a reload', async () => {
    await render(refusal({ answer: 'accept', answeredAt: SINCE }));
    expect(text('[data-refusal-later]')).toBe('Accepted; the list is applied at the next read.');
  });

  it('pressing a button sends the action and the token, then reads the board again', async () => {
    await render(refusal());
    await press('Keep refusing');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'POST', body: { action: 'keep', token: 'a1b2c3d4e5f6' } });
    expect(changed).toBe(1);
    expect(container.querySelector('[data-refusal-stale]')).toBeNull();
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });

  it('buttons are off while a request runs', async () => {
    let release: (r: Response) => void = () => {};
    const original = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      String(input).includes('/refusal') ? new Promise<Response>((resolve) => { release = resolve; }) : original(input, init)) as typeof fetch;
    try {
      await render(refusal());
      await press('Accept the new list');
      expect(buttons().every((b) => b.disabled)).toBe(true);
      await press('Keep refusing');
      expect(changed).toBe(0);
      await act(async () => release(new Response(JSON.stringify({ result: 'accepted' }), { status: 200, headers: { 'content-type': 'application/json' } })));
      await flush();
      expect(buttons().every((b) => !b.disabled)).toBe(true);
      expect(changed).toBe(1);
    } finally {
      globalThis.fetch = original;
    }
  });

  it.each([
    ['stale shows the stale line and reloads the board', 409, { error: 'stale' }, '[data-refusal-stale]', 'This question is no longer current.'],
    ['accepted-later shows its line', 200, { result: 'accepted-later' }, '[data-refusal-later]', 'Accepted; the list is applied at the next read.'],
  ])('%s', async (_name, status, json, selector, line) => {
    answer.status = status;
    answer.json = json;
    await render(refusal());
    await press('Accept the new list');
    expect(text(selector)).toBe(line);
    expect(changed).toBe(1);
  });

  it('a failed request shows its note, leaves the buttons on and reads nothing again', async () => {
    answer.status = 503;
    answer.json = { error: 'off' };
    await render(refusal());
    await press('Accept the new list');
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(buttons().every((b) => !b.disabled)).toBe(true);
    expect(changed).toBe(0);
  });
});
