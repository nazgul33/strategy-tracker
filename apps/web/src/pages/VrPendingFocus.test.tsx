// The VR Pending page on a return to the window: a failed re-read of a run's view keeps what is shown of it, and an empty page reads again.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, describe, expect, it } from 'bun:test';
import { dayResult } from '../testing/pendingReviewPage';
import { VR_PENDING } from '../testing/vr';
import { list, press5, run5, run6, run7, view5, view6, view7, vrViewOf } from '../testing/vrPending';
import { vrPendingPage } from '../testing/vrPendingPage';

GlobalRegistrator.register();

const page = await vrPendingPage();
const { act, byId, click, flush, lines, render, settle } = page;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const SERVER_ERROR = 'The server had a problem (http-500). Try again; if it keeps failing, check the server log.';
const EMPTY = 'No screenshot fills are waiting.';

const box = (key: string) => page.container.querySelector<HTMLInputElement>(`[data-testid^="vrReviewBox-"][data-testid$="#${key}"]`)!;
const tick = async (key: string) => {
  await act(async () => box(key).click());
  await flush();
};
const lookAgain = async () => {
  await act(async () => void window.dispatchEvent(new Event('focus')));
  await flush();
};
const alert = () => page.container.querySelector('[role="alert"]');
const retry = async () => {
  await act(async () => [...page.container.querySelectorAll('button')].find((b) => b.textContent === 'Retry')!.click());
  await flush();
};
const fail = (view: typeof view5) => {
  view.status = 500;
  view.body = {};
};

describe('VrPendingPage on a return to the window', () => {
  page.hooks();

  it("the page's first load reads each view once", async () => {
    list.body = [run5, run6, run7];
    await render();
    expect([list.gets, view5.gets, view6.gets, view7.gets]).toEqual([1, 1, 0, 1]);
  });

  it('a failed re-read on return keeps the rows, their ticks and the press result, with the error above them', async () => {
    press5.json = { days: [dayResult('2026-12-08', ['2026-12-08:buy'], 'done', { booked: 1 })], ask: null };
    await render();
    await click('vrReviewConfirm');
    await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="confirmCheckedGo"]')!.click());
    await settle();
    const result = () => byId('confirmCheckedDay-5-2026-12-08')?.textContent;
    const said = result();
    expect(said).toContain('1 booked');
    // L31 opens ticked and L32, a marked row, unticked: both are moved off their default.
    await tick('L31');
    await tick('L32');

    fail(view5);
    await lookAgain();
    expect(lines()).toEqual(['L31', 'L32']);
    expect(box('L31').checked).toBe(false);
    expect(box('L32').checked).toBe(true);
    expect(box('L32').disabled).toBe(true);
    expect(result()).toBe(said);
    expect(byId('vrPendingRunError-5')).toBeNull();
    expect(alert()!.textContent).toBe(SERVER_ERROR);
    expect(alert()!.compareDocumentPosition(byId('vrReview')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    view5.status = 200;
    view5.body = vrViewOf(VR_PENDING.slice(0, 2), 5);
    await retry();
    expect(alert()).toBeNull();
    expect(box('L31').checked).toBe(false);
    expect(box('L32').checked).toBe(true);
    expect(box('L31').disabled).toBe(false);
    expect(result()).toBe(said);
  });

  it("one run's failed re-read leaves another run's rows as they are", async () => {
    list.body = [run5, run6, run7];
    await render();
    // L33, an undated row, opens unticked; L31 opens ticked.
    await tick('L33');
    await tick('L31');
    const before = lines();

    fail(view5);
    await lookAgain();
    expect(view7.gets).toBe(2);
    expect(lines()).toEqual(before);
    expect(box('L33').checked).toBe(true);
    expect(box('L31').checked).toBe(false);
    expect(byId('vrPendingRunError-5')).toBeNull();
    expect(byId('vrPendingRunError-7')).toBeNull();
    // The view rests as a whole under the error, as MR's does: the press and the ticks have no rest of their own per run.
    expect(box('L33').disabled).toBe(true);

    view5.status = 200;
    view5.body = vrViewOf(VR_PENDING.slice(0, 2), 5);
    await retry();
    expect(box('L33').checked).toBe(true);
    expect(box('L31').checked).toBe(false);
    expect(box('L33').disabled).toBe(false);
  });

  it('the empty page re-reads on return and shows a fill that arrived', async () => {
    list.body = [{ ...run5, pendingCount: 0 }, run6];
    await render();
    expect(page.container.textContent).toContain(EMPTY);
    // Beside the note the view draws nothing: the card holds the note alone.
    const card = page.container.querySelector('h1')!.parentElement!.nextElementSibling!;
    expect([...card.children].map((c) => c.textContent)).toEqual([EMPTY]);

    list.body = [run5, run6];
    await lookAgain();
    expect(lines()).toEqual(['L31', 'L32']);
    expect(page.container.textContent).not.toContain(EMPTY);
  });

  it('a failed re-read of the empty page keeps the note, with the error and Retry above it', async () => {
    list.body = [{ ...run5, pendingCount: 0 }, run6];
    await render();
    list.status = 500;
    list.body = {};
    await lookAgain();
    expect(page.container.textContent).toContain(EMPTY);
    expect(alert()!.textContent).toBe(SERVER_ERROR);

    list.status = 200;
    list.body = [run5, run6];
    await retry();
    expect(lines()).toEqual(['L31', 'L32']);
  });
});
