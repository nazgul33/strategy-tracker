// The popup of a press that did not write everything (spec decision 18): when it opens, what it lists per run and per day, how it closes and
// where focus goes, and that the result and the line alerts stay behind it.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { ApiError, NetworkError } from '../../api';
import en from '../../i18n/en.json';
import { dayResult, pendingReviewPage } from '../../testing/pendingReviewPage';
import { IB_ASSUMED_DAY, IB_FLAGGED_DAY, IB_NOTHING_DAY, MR_CORRECTION_DAY, OWNER_EXAMPLE, withVersion } from '../../testing/pendingView';
import type { IbAskWire, PressAcceptWire, PressResultWire, ViewGroupWire } from './pendingViewTypes';

GlobalRegistrator.register();

const page = await pendingReviewPage();
const { server, stubAdapter, open, settle, byId, query, click, act, describedBy, labelledBy } = page;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const G = OWNER_EXAMPLE;
const M = MR_CORRECTION_DAY;
const [D10, D11, D14] = [IB_FLAGGED_DAY, IB_NOTHING_DAY, IB_ASSUMED_DAY];
const id = (key: string, g: ViewGroupWire) => `${g.key}#${key}`;
const text = (testId: string) => byId(testId).textContent;
const confirm = async () => {
  // A real activation focuses the button; happy-dom's click() does not.
  await act(async () => byId('xReviewConfirm').focus());
  await click(byId('xReviewConfirm'));
  await click(byId('confirmCheckedGo'));
  await settle();
};
const popup = () => query('confirmCheckedAlert');
const escape = () => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });

/** IB's words for the code the owner met; any other code as the stub says it. */
const ibWords = (code: string, r: { on?: string }) =>
  code === 'ib-settle-oldest-first' ? en['ibErr.ib-settle-oldest-first'].replace('{day}', r.on ?? '?') : `refused: ${code}`;
const ib = (over: Parameters<typeof stubAdapter>[0] = {}) => stubAdapter({ strategy: 'ib', press: page.press, errorText: ibWords, ...over });
const OLDEST_FIRST = 'Settle 2026-12-10 first: assumed days are settled oldest first.';
/** The owner's press: the day he ticked is refused because an older assumed day is not settled, and the day after it is not run. */
const oldestFirst = (): PressResultWire => ({
  days: [
    dayResult(D11.day, [D11.key], 'refused', { error: 'ib-settle-oldest-first', refused: [{ key: 'N', error: 'ib-settle-oldest-first', on: D10.day }] }),
    dayResult(D14.day, [D14.key], 'not-run'),
  ],
  ask: null,
});

describe('PendingReview: the popup of a press that did not write everything', () => {
  afterEach(() => page.unmount());

  it('a refused day opens it with the day\'s reason and the line it failed on; OK closes it and the result stays', async () => {
    await open([D11, D14], { adapter: ib() });
    server.answers = [oldestFirst()];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();

    const dialog = byId('confirmCheckedAlert').closest('[role="alertdialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(labelledBy(dialog)).toBe('Not everything was written');
    expect(describedBy(dialog)).toEqual([byId('confirmCheckedAlert').textContent]);
    expect(document.activeElement).toBe(byId('confirmCheckedAlertOk'));
    expect([...dialog.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['OK']);
    // The view was read again before it opened.
    expect(server.reads).toBe(1);
    // It is as wide as a phone lets it be, a long list scrolls inside it, and a long word breaks.
    expect(byId('confirmCheckedAlert').closest('[data-modal-panel]')!.className).toContain('w-full max-w-md');
    expect(byId('confirmCheckedAlert').className).toContain('max-h-[60vh] space-y-3 overflow-y-auto break-words');

    const refused = byId(`confirmCheckedAlertDay-7-${D11.day}`);
    expect(refused.getAttribute('data-status')).toBe('refused');
    expect(refused.querySelector('p')!.textContent).toBe(`2026-12-11: Refused · ${OLDEST_FIRST}`);
    expect(text(`confirmCheckedAlertWhy-7-${D11.day}`)).toBe('Failed on: Nothing filled');
    expect(byId(`confirmCheckedAlertDay-7-${D14.day}`).querySelector('p')!.textContent).toBe('2026-12-14: Not run');
    expect(text(`confirmCheckedAlertWhy-7-${D14.day}`)).toBe('An earlier day of this run stopped.');
    // One run with no head: nothing names it.
    expect(query('confirmCheckedAlertRunName-7')).toBeNull();
    expect(query('confirmCheckedAlertDone')).toBeNull();

    // Behind it the result and the line's alert are as they were.
    const inline = `2026-12-11: Refused · ${OLDEST_FIRST}`;
    expect(text(`confirmCheckedDay-7-${D11.day}`)).toBe(inline);
    expect(text(`xReviewError-${id('N', D11)}`)).toBe(OLDEST_FIRST);
    expect(dialog.contains(byId('confirmCheckedResult'))).toBe(false);

    await click(byId('confirmCheckedAlertOk'));
    expect(popup()).toBeNull();
    expect(document.querySelector('[inert]')).toBeNull();
    expect(text(`confirmCheckedDay-7-${D11.day}`)).toBe(inline);
    expect(text(`xReviewError-${id('N', D11)}`)).toBe(OLDEST_FIRST);
    expect(document.activeElement).toBe(byId('xReviewConfirm'));
  });

  it('a stale day opens it and says the page was read again; the days that were written are counted', async () => {
    await open([G], { adapter: stubAdapter({ press: page.press }) });
    server.answers = [{
      days: [
        dayResult('2026-12-07', ['2026-12-07:buy'], 'done', { booked: 2 }),
        dayResult(G.day, [G.key], 'stale'),
        // A refused day with no named line says the day's own code, and names no line.
        dayResult('2026-12-09', ['2026-12-09:buy'], 'refused', { error: 'vr-run-busy' }),
        dayResult('2026-12-10', ['2026-12-10:buy'], 'done'),
      ],
      ask: null,
    }];
    server.groups = [withVersion(G, 'ffffffffffffffff')];
    await confirm();
    expect([...byId('confirmCheckedAlert').querySelectorAll('li')].map((li) => li.getAttribute('data-testid'))).toEqual([
      'confirmCheckedAlertDay-5-2026-12-08',
      'confirmCheckedAlertDay-5-2026-12-09',
    ]);
    const stale = byId('confirmCheckedAlertDay-5-2026-12-08');
    expect(stale.getAttribute('data-status')).toBe('stale');
    expect(stale.querySelector('p')!.textContent).toBe('2026-12-08: Changed: read again');
    expect(text('confirmCheckedAlertWhy-5-2026-12-08')).toBe('The page was out of date and has been read again.');
    expect(byId('confirmCheckedAlertDay-5-2026-12-09').textContent).toBe('2026-12-09: Refused · refused: vr-run-busy');
    expect(text('confirmCheckedAlertDone')).toBe('2 other days were written.');
  });

  it('a refused line is named as its line alert names it when the popup opens, and not when its group reads differently by then', async () => {
    const refused = [{ key: 'L3', error: 'vr-oversell' }, ...['L2', 'R4'].map((key) => ({ key, error: 'pending-day-held', by: 'L3' }))];
    const answer = { days: [dayResult(G.day, [G.key], 'refused', { error: 'vr-oversell', refused })], ask: null };
    await open([G], { adapter: stubAdapter({ press: page.press }) });
    server.answers = [answer];
    server.groups = [{ ...G }];
    await confirm();
    expect(byId(`confirmCheckedAlertDay-5-${G.day}`).querySelector('p')!.textContent).toBe('2026-12-08: Refused · refused: vr-oversell');
    expect(text(`confirmCheckedAlertWhy-5-${G.day}`)).toBe('Failed on: Buy 3 @ $30.10');
    // A read that lands while it is open takes the line's own alert away, and leaves the popup as it opened.
    server.groups = [withVersion(G, 'ffffffffffffffff')];
    await act(() => server.reread());
    expect(query(`xReviewError-${id('L3', G)}`)).toBeNull();
    expect(text(`confirmCheckedAlertWhy-5-${G.day}`)).toBe('Failed on: Buy 3 @ $30.10');
    page.unmount();

    await open([G], { adapter: stubAdapter({ press: page.press }) });
    server.answers = [answer];
    server.groups = [withVersion(G, 'ffffffffffffffff')];
    await confirm();
    expect(byId(`confirmCheckedAlertDay-5-${G.day}`).textContent).toBe('2026-12-08: Refused · refused: vr-oversell');
  });

  it('a run refused as a whole opens it under the run\'s name, on a page of several runs', async () => {
    await open([G, M], { adapter: stubAdapter({ press: page.press }), heads: { 5: null, 9: null } });
    server.answers = [new ApiError(409, 'run-closed'), { days: [dayResult(M.day, [M.key], 'done', { applied: 2 })], ask: null }];
    server.groups = [{ ...G }];
    await confirm();
    expect(text('confirmCheckedAlertRunName-5')).toBe('VR run #5');
    expect(text('confirmCheckedAlertRunError-5')).toBe('refused: run-closed');
    // A run whose days were all written is not listed.
    expect(query('confirmCheckedAlertRun-9')).toBeNull();
    expect(text('confirmCheckedAlertDone')).toBe('1 other day was written.');
    // Behind it the run's head and the result still say it.
    expect(text('xReviewRunError-5')).toBe('refused: run-closed');
    expect(text('confirmCheckedRunError-5')).toBe('VR run #5: refused: run-closed');
  });

  it('a request that failed opens it with Some of it may have been booked.', async () => {
    await open([G], { adapter: stubAdapter({ press: page.press }) });
    server.answers = [new ApiError(500, 'boom' as never)];
    await confirm();
    expect(text('confirmCheckedAlertRunError-5')).toBe(`${en.errServer.replace('{code}', 'boom')} Some of it may have been booked.`);
    expect(text('confirmCheckedAlertRunError-5')).toBe(text('confirmCheckedRunError-5'));
  });

  it('a press whose every day is done opens none', async () => {
    await open([G, M], { adapter: stubAdapter({ press: page.press }), heads: { 5: null, 9: null } });
    server.answers = [
      { days: [dayResult(G.day, [G.key], 'done', { booked: 2, deleted: 1 })], ask: null },
      { days: [dayResult(M.day, [M.key], 'done', { applied: 2 })], ask: null },
    ];
    await confirm();
    expect(server.pressed).toBe(1);
    expect(text(`confirmCheckedDay-5-${G.day}`)).toBe('VR run #5 · 2026-12-08: Done · 2 booked · 1 deleted');
    expect(popup()).toBeNull();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it('a question is asked first; the popup shows the answer of the press that followed it', async () => {
    const ask: IbAskWire = { day: D11.day, kind: 'early-loss', dates: ['2026-12-09'] };
    let answer!: (accept: PressAcceptWire | null) => void;
    await open([D11, D14], { adapter: ib({ askAccept: () => new Promise((resolve) => { answer = resolve; }) }) });
    server.answers = [{ days: [dayResult(D11.day, [D11.key], 'not-run'), dayResult(D14.day, [D14.key], 'not-run')], ask }, oldestFirst()];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    // The question is open: the days are not run, and no popup says so yet.
    expect(text(`confirmCheckedDay-7-${D11.day}`)).toBe('2026-12-11: Not run');
    expect(popup()).toBeNull();
    await act(async () => answer({ day: D11.day, acceptEarlyLoss: true }));
    await settle();
    expect(server.presses).toHaveLength(2);
    expect(byId(`confirmCheckedAlertDay-7-${D11.day}`).querySelector('p')!.textContent).toBe(`2026-12-11: Refused · ${OLDEST_FIRST}`);
    expect(text(`confirmCheckedAlertWhy-7-${D14.day}`)).toBe('An earlier day of this run stopped.');
  });

  /** An IB press that wrote its first day and stopped on a question of the second. */
  const ASK: IbAskWire = { day: D11.day, kind: 'early-loss', dates: ['2026-12-09'] };
  const asking = (): PressResultWire => ({
    days: [dayResult(D10.day, [D10.key], 'done', { settled: 1 }), dayResult(D11.day, [D11.key], 'not-run'), dayResult(D14.day, [D14.key], 'not-run')],
    ask: ASK,
  });
  /** Opens the view with the flagged first day ticked "Nothing filled"; `heads`: a page of several runs. */
  const openAsking = async (over: Parameters<typeof stubAdapter>[0], groups: ViewGroupWire[] = [D10, D11, D14], heads?: Record<number, null>) => {
    await open(groups, { adapter: ib(over), ...(heads === undefined ? {} : { heads }) });
    await click(byId(`xReviewBox-${id('N', D10)}`));
  };

  it('a question the owner cancels opens none: its day and the days not run behind it are his own choice', async () => {
    await openAsking({ askAccept: async () => null });
    server.answers = [asking()];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    expect(server.presses).toHaveLength(1);
    expect(server.pressed).toBe(1);
    // The result still says the days were not run.
    expect(text(`confirmCheckedDay-7-${D11.day}`)).toBe('2026-12-11: Not run');
    expect(text(`confirmCheckedDay-7-${D14.day}`)).toBe('2026-12-14: Not run');
    expect(popup()).toBeNull();
  });

  it('a cancelled question beside another run\'s refusal: the popup opens and lists only the other run', async () => {
    await openAsking({ askAccept: async () => null }, [G, D10, D11, D14], { 5: null, 7: null });
    server.answers = [{ days: [dayResult(G.day, [G.key], 'refused', { error: 'vr-run-busy' })], ask: null }, asking()];
    server.groups = [{ ...G }, { ...D11 }, { ...D14 }];
    await confirm();
    expect(server.presses.map((p) => p.runId)).toEqual([5, 7]);
    expect(text('confirmCheckedAlertRunName-5')).toBe('IB run #5');
    expect(byId(`confirmCheckedAlertDay-5-${G.day}`).textContent).toBe('2026-12-08: Refused · refused: vr-run-busy');
    expect(query('confirmCheckedAlertRun-7')).toBeNull();
    expect([...byId('confirmCheckedAlert').querySelectorAll('li')]).toHaveLength(1);
    expect(text('confirmCheckedAlertDone')).toBe('1 other day was written.');
  });

  it('a question that fails opens it with the failure\'s words on the asking day', async () => {
    await openAsking({ askAccept: async () => { throw new NetworkError('offline'); } });
    server.answers = [asking()];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    expect(server.presses).toHaveLength(1);
    expect(byId(`confirmCheckedAlertDay-7-${D11.day}`).querySelector('p')!.textContent).toBe('2026-12-11: Not run');
    expect(text(`confirmCheckedAlertWhy-7-${D11.day}`)).toBe(`Its question could not be asked: ${en.errNetwork}`);
    expect(text(`confirmCheckedAlertWhy-7-${D14.day}`)).toBe('An earlier day of this run stopped.');
  });

  it('an asking day that reads differently is not asked about: the popup says the page was read again', async () => {
    const asked: IbAskWire[] = [];
    await openAsking({ askAccept: async (a) => (asked.push(a), { day: a.day, acceptEarlyLoss: true }) });
    server.answers = [asking()];
    server.groups = [withVersion(D11, 'ffffffffffffffff'), { ...D14 }];
    await confirm();
    expect(asked).toEqual([]);
    expect(server.presses).toHaveLength(1);
    expect(byId(`confirmCheckedAlertDay-7-${D11.day}`).querySelector('p')!.textContent).toBe('2026-12-11: Not run');
    expect(text(`confirmCheckedAlertWhy-7-${D11.day}`)).toBe('The page was out of date and has been read again.');
    expect(text(`confirmCheckedAlertWhy-7-${D14.day}`)).toBe('An earlier day of this run stopped.');
  });

  it('an accept that comes after another read changed the asking day sends nothing, and the popup says the page was read again', async () => {
    let answer!: (accept: PressAcceptWire | null) => void;
    await openAsking({ askAccept: () => new Promise((resolve) => { answer = resolve; }) });
    server.answers = [asking()];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    server.groups = [withVersion(D11, 'ffffffffffffffff'), { ...D14 }];
    await act(() => server.reread());
    await act(async () => answer({ day: D11.day, acceptEarlyLoss: true }));
    await settle();
    expect(server.presses).toHaveLength(1);
    expect(text(`confirmCheckedAlertWhy-7-${D11.day}`)).toBe('The page was out of date and has been read again.');
  });

  it('Escape closes it and focus returns to Confirm checked; the next press that writes everything opens none', async () => {
    await open([D11, D14], { adapter: ib() });
    server.answers = [oldestFirst()];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    expect(document.activeElement).toBe(byId('confirmCheckedAlertOk'));
    await escape();
    expect(popup()).toBeNull();
    expect(document.activeElement).toBe(byId('xReviewConfirm'));
    expect((byId('xReviewConfirm') as HTMLButtonElement).disabled).toBe(false);

    server.answers = [{ days: [dayResult(D11.day, [D11.key], 'done', { settled: 1 }), dayResult(D14.day, [D14.key], 'done', { booked: 2, settled: 1 })], ask: null }];
    server.groups = [];
    await confirm();
    expect(server.presses).toHaveLength(2);
    expect(popup()).toBeNull();
  });
});
