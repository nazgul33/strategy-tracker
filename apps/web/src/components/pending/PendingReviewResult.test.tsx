// The result of a press that did not write everything: a second press that fails keeps the first press's days, Dismiss forgets the result,
// and focus never falls to <body>.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, it } from 'bun:test';
import { ApiError } from '../../api';
import en from '../../i18n/en.json';
import { dayResult, pendingReviewPage } from '../../testing/pendingReviewPage';
import { IB_ASSUMED_DAY, IB_FLAGGED_DAY, IB_NOTHING_DAY, OWNER_EXAMPLE } from '../../testing/pendingView';
import type { IbAskWire, PressResultWire, ViewGroupWire } from './pendingViewTypes';

GlobalRegistrator.register();

const page = await pendingReviewPage();
const { server, stubAdapter, open, settle, byId, query, click, act } = page;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const G = OWNER_EXAMPLE;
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
/** An IB press that wrote its first day and stopped on a question of the second. */
const ASK: IbAskWire = { day: D11.day, kind: 'early-loss', dates: ['2026-12-09'] };
const asking = (): PressResultWire => ({
  days: [dayResult(D10.day, [D10.key], 'done', { settled: 1 }), dayResult(D11.day, [D11.key], 'not-run'), dayResult(D14.day, [D14.key], 'not-run')],
  ask: ASK,
});

describe('PendingReview: the result of a press', () => {
  afterEach(() => page.unmount());
  const FAILED = `${en.errServer.replace('{code}', 'boom')} Some of it may have been booked.`;

  it("a second press that fails keeps the first press's days and says its failure under them, in the result and in the popup", async () => {
    await open([D10, D11, D14], { adapter: ib({ askAccept: async () => ({ day: D11.day, acceptEarlyLoss: true }) }) });
    await click(byId(`xReviewBox-${id('N', D10)}`));
    server.answers = [asking(), new ApiError(500, 'boom' as never)];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    // The question, the second press and its re-read run after the first press's.
    await settle();
    expect(server.presses).toHaveLength(2);
    expect(byId(`confirmCheckedAlertDay-7-${D11.day}`).querySelector('p')!.textContent).toBe('2026-12-11: Not run');
    expect(text('confirmCheckedAlertRunError-7')).toBe(FAILED);
    expect(text('confirmCheckedAlertDone')).toBe('1 other day was written.');
    await click(byId('confirmCheckedAlertOk'));
    expect(text(`confirmCheckedDay-7-${D10.day}`)).toBe('2026-12-10: Done · day settled');
    expect(text(`confirmCheckedDay-7-${D14.day}`)).toBe('2026-12-14: Not run');
    expect(text('confirmCheckedRunError-7')).toBe(FAILED);
    expect(byId(`confirmCheckedDay-7-${D14.day}`).compareDocumentPosition(byId('confirmCheckedRunError-7')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('the run head shows the failure of a failed second press, and Dismiss takes it away with the result', async () => {
    await open([D10, D11, D14], { adapter: ib({ askAccept: async () => ({ day: D11.day, acceptEarlyLoss: true }) }) });
    await click(byId(`xReviewBox-${id('N', D10)}`));
    server.answers = [asking(), new ApiError(500, 'boom' as never)];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    await settle();
    await click(byId('confirmCheckedAlertOk'));
    expect(text('xReviewRunError-7')).toBe(FAILED);
    expect(byId('xReviewRunError-7').getAttribute('role')).toBe('alert');
    await click(byId('confirmCheckedDismiss'));
    expect(query('confirmCheckedResult')).toBeNull();
    expect(query('xReviewRunError-7')).toBeNull();
  });

  it('Dismiss clears the result, the line alerts stay, and focus goes to Confirm checked', async () => {
    await open([D11, D14], { adapter: ib() });
    server.answers = [oldestFirst()];
    server.groups = [{ ...D11 }, { ...D14 }];
    await confirm();
    await click(byId('confirmCheckedAlertOk'));
    expect(byId('confirmCheckedDismiss').textContent).toBe('Dismiss');
    await click(byId('confirmCheckedDismiss'));
    expect(query('confirmCheckedResult')).toBeNull();
    expect(text(`xReviewError-${id('N', D11)}`)).toBe(OLDEST_FIRST);
    expect(document.activeElement).toBe(byId('xReviewConfirm'));
  });

  it('with Confirm checked gone, the popup hands focus to the result box, and Dismiss hands it to the view', async () => {
    await open([G], { adapter: stubAdapter({ press: page.press }) });
    server.answers = [new ApiError(409, 'run-closed')];
    server.groups = [];
    await confirm();
    await click(byId('confirmCheckedAlertOk'));
    expect(query('xReviewConfirm')).toBeNull();
    expect(document.activeElement).toBe(byId('confirmCheckedResult'));
    await click(byId('confirmCheckedDismiss'));
    expect(query('confirmCheckedResult')).toBeNull();
    expect(document.activeElement).toBe(byId('xReview'));
  });
});
