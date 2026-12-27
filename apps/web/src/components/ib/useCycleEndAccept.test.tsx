// useCycleEndAccept: the warning of a 409 `ib-cycle-ends`, the token Accept sends, a second 409 after it and a page that goes away.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ApiError } = await import('../../api');
const { useCycleEndAccept } = await import('./useCycleEndAccept');

const TOKEN = CYCLE_ENDS_BODY.token;
const SECOND = 'fedcba987654';
const NEWER = { ...CYCLE_ENDS_BODY, token: SECOND, book: [] };
const d = React.createElement;
const h = vrDialogHelpers(act);

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('useCycleEndAccept', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let run: () => Promise<unknown>;
  let result: { value: unknown } | { error: unknown } | null;
  // The type of `result` as the closures leave it (the compiler narrows a `let` assigned in the test body).
  const outcome = (): { value: unknown } | { error: unknown } | null => result;
  let flags: (string | undefined)[];
  let next: (accept: string | undefined) => Promise<string>;

  function Probe() {
    const { withAccept, dialog } = useCycleEndAccept();
    run = () =>
      withAccept((accept) => {
        flags.push(accept);
        return next(accept);
      }).then(
        (value) => (result = { value }),
        (error) => (result = { error }),
      );
    return d('div', null, dialog);
  }

  const start = async () => {
    await act(async () => void run());
    await h.flush();
  };
  // One 409 per body, in the order of the calls, then the write books; a call waits for its gate (by its place) before it answers.
  const refusing = (bodies: Record<string, unknown>[], gates: (Promise<void> | undefined)[] = []) => async () => {
    const at = flags.length - 1;
    await gates[at];
    const body = bodies[at];
    if (body !== undefined) throw new ApiError(409, 'ib-cycle-ends', body);
    return 'booked';
  };
  const dialogText = () => document.querySelector('[role="dialog"]')?.textContent;
  const changed = () => document.querySelector('[data-testid="ibCycleEndChanged"]');

  beforeEach(async () => {
    flags = [];
    result = null;
    next = refusing([CYCLE_ENDS_BODY]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(Probe)));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('a 409 ib-cycle-ends opens the dialog with the days; Accept repeats the same call with the token of the 409', async () => {
    await start();
    expect(flags).toEqual([undefined]);
    expect(dialogText()).toContain(CYCLE_END_TEXT.title);
    expect(dialogText()).toContain(CYCLE_END_TEXT.days[0]!);
    expect(outcome()).toBeNull();
    await h.click('Accept');
    expect(flags).toEqual([undefined, TOKEN]);
    expect(outcome()).toEqual({ value: 'booked' });
    expect(dialogText()).toBeUndefined();
  });

  it('Cancel resolves null with one call made', async () => {
    await start();
    await h.click('Cancel');
    expect(flags).toEqual([undefined]);
    expect(outcome()).toEqual({ value: null });
    expect(dialogText()).toBeUndefined();
  });

  it('a write that needs no warning resolves at once, with no dialog', async () => {
    next = () => Promise.resolve('done');
    await start();
    expect(flags).toEqual([undefined]);
    expect(outcome()).toEqual({ value: 'done' });
    expect(dialogText()).toBeUndefined();
  });

  it('any other error rejects without a dialog', async () => {
    for (const err of [new ApiError(422, 'ib-cycle-end-blocked'), new ApiError(409, 'ib-early-sale-lost'), new ApiError(422, 'ib-cycle-closed'), new Error('x')]) {
      result = null;
      flags = [];
      next = () => Promise.reject(err);
      await start();
      expect(flags).toEqual([undefined]);
      expect(outcome()).toEqual({ error: err });
      expect(dialogText()).toBeUndefined();
    }
  });

  it('an error of the accepted call rejects, and the dialog is gone', async () => {
    const failure = new ApiError(422, 'ib-cycle-end-blocked');
    next = (accept) => Promise.reject(accept !== undefined ? failure : new ApiError(409, 'ib-cycle-ends', CYCLE_ENDS_BODY));
    await start();
    await h.click('Accept');
    expect(flags).toEqual([undefined, TOKEN]);
    expect(outcome()).toEqual({ error: failure });
    expect(dialogText()).toBeUndefined();
  });

  it('keeps the dialog, busy, while the accepted call runs', async () => {
    let release: (v: string) => void = () => {};
    next = (accept) =>
      accept !== undefined ? new Promise<string>((resolve) => (release = resolve)) : Promise.reject(new ApiError(409, 'ib-cycle-ends', CYCLE_ENDS_BODY));
    await start();
    await h.click('Accept');
    expect(dialogText()).toContain(CYCLE_END_TEXT.title);
    expect(h.findButton('Cancel')!.disabled).toBe(true);
    await h.click('Accept').catch(() => {});
    expect(flags).toEqual([undefined, TOKEN]);
    await act(async () => release('booked'));
    await h.flush();
    expect(outcome()).toEqual({ value: 'booked' });
    expect(dialogText()).toBeUndefined();
  });

  it('a second 409 after Accept re-opens the warning with the changed line; Accept again sends the new token', async () => {
    next = refusing([CYCLE_ENDS_BODY, NEWER]);
    await start();
    await h.click('Accept');
    expect(flags).toEqual([undefined, TOKEN]);
    expect(outcome()).toBeNull();
    expect(changed()!.textContent).toBe(lookup('en', 'ib.cycleEnd.changed'));
    expect(document.querySelector('[data-testid="ibCycleEnd"]')).not.toBeNull();
    expect(h.findButton('Cancel')!.disabled).toBe(false);
    await h.click('Accept');
    expect(flags).toEqual([undefined, TOKEN, SECOND]);
    expect(outcome()).toEqual({ value: 'booked' });
    expect(dialogText()).toBeUndefined();
  });

  it('m4: unmounting with the warning open resolves the write as null; nothing is called again', async () => {
    await start();
    expect(document.querySelector('[data-testid="ibCycleEnd"]')).not.toBeNull();
    await act(async () => root.unmount());
    await h.flush();
    expect(outcome()).toEqual({ value: null });
    expect(flags).toEqual([undefined]);
    root = createRoot(container);
  });

  it('m4: unmounting while the accepted call runs, whose answer is another 409, resolves null and opens nothing', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    next = refusing([CYCLE_ENDS_BODY, NEWER], [undefined, gate]);
    await start();
    await h.click('Accept');
    await act(async () => root.unmount());
    release();
    await h.flush();
    expect(outcome()).toEqual({ value: null });
    expect(flags).toEqual([undefined, TOKEN]);
    root = createRoot(container);
  });
});
