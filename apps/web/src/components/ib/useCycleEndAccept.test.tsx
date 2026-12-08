// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { CYCLE_END_TEXT, CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ApiError } = await import('../../api');
const { useCycleEndAccept } = await import('./useCycleEndAccept');

const TOKEN = CYCLE_ENDS_BODY.token;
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
  const refuse = (accept: string | undefined) =>
    accept !== undefined ? Promise.resolve('booked') : Promise.reject(new ApiError(409, 'ib-cycle-ends', CYCLE_ENDS_BODY));
  const dialogText = () => document.querySelector('[role="dialog"]')?.textContent;

  beforeEach(async () => {
    flags = [];
    result = null;
    next = refuse;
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
    next = (accept) => (accept !== undefined ? Promise.reject(failure) : refuse(undefined));
    await start();
    await h.click('Accept');
    expect(flags).toEqual([undefined, TOKEN]);
    expect(outcome()).toEqual({ error: failure });
    expect(dialogText()).toBeUndefined();
  });

  it('keeps the dialog, busy, while the accepted call runs', async () => {
    let release: (v: string) => void = () => {};
    next = (accept) => (accept !== undefined ? new Promise<string>((resolve) => (release = resolve)) : refuse(undefined));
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
});
