// useCycleEndAccept sends the warning's token on Accept, asks again (headed by the changed line) when the accepted call meets another 409, and
// lets go of an open warning when the page unmounts.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { lookup } from '../../i18n/catalog';
import { CYCLE_ENDS_BODY } from '../../testing/ibCycleEnd';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ApiError } = await import('../../api');
const { useCycleEndAccept } = await import('./useCycleEndAccept');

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

const FIRST = CYCLE_ENDS_BODY.token;
const SECOND = 'fedcba987654';
const NEWER = { ...CYCLE_ENDS_BODY, token: SECOND, book: [] };

describe('useCycleEndAccept token', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let run: () => Promise<unknown>;
  let result: { value: unknown } | { error: unknown } | null;
  const outcome = (): { value: unknown } | { error: unknown } | null => result;
  let sent: (string | undefined)[];
  // The bodies of the 409s the write answers, one per call; after them it books.
  let refusals: Record<string, unknown>[];
  // A call waits for its gate (by its place) before it answers.
  let gates: (Promise<void> | undefined)[];

  function Probe() {
    const { withAccept, dialog } = useCycleEndAccept();
    run = () =>
      withAccept(async (token) => {
        sent.push(token);
        await gates[sent.length - 1];
        const body = refusals[sent.length - 1];
        if (body !== undefined) throw new ApiError(409, 'ib-cycle-ends', body);
        return 'booked';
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
  const changed = () => document.querySelector('[data-testid="ibCycleEndChanged"]');

  beforeEach(async () => {
    sent = [];
    result = null;
    refusals = [CYCLE_ENDS_BODY];
    gates = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(d(Probe)));
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("Accept calls again with the 409's token", async () => {
    await start();
    expect(changed()).toBeNull();
    await h.click('Accept');
    expect(sent).toEqual([undefined, FIRST]);
    expect(outcome()).toEqual({ value: 'booked' });
  });

  it('a second 409 after Accept re-opens the warning with the changed line; Accept again sends the new token', async () => {
    refusals = [CYCLE_ENDS_BODY, NEWER];
    await start();
    await h.click('Accept');
    expect(sent).toEqual([undefined, FIRST]);
    expect(outcome()).toBeNull();
    expect(changed()!.textContent).toBe(lookup('en', 'ib.cycleEnd.changed'));
    expect(document.querySelector('[data-testid="ibCycleEnd"]')).not.toBeNull();
    expect(h.findButton('Cancel')!.disabled).toBe(false);
    await h.click('Accept');
    expect(sent).toEqual([undefined, FIRST, SECOND]);
    expect(outcome()).toEqual({ value: 'booked' });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('Cancel at the changed warning resolves null with nothing more called', async () => {
    refusals = [CYCLE_ENDS_BODY, NEWER];
    await start();
    await h.click('Accept');
    await h.click('Cancel');
    expect(sent).toEqual([undefined, FIRST]);
    expect(outcome()).toEqual({ value: null });
  });

  it('m4: unmounting with the warning open resolves the write as null; nothing is called again', async () => {
    await start();
    expect(document.querySelector('[data-testid="ibCycleEnd"]')).not.toBeNull();
    await act(async () => root.unmount());
    await h.flush();
    expect(outcome()).toEqual({ value: null });
    expect(sent).toEqual([undefined]);
    root = createRoot(container);
  });

  it('m4: unmounting while the accepted call runs, whose answer is another 409, resolves null and opens nothing', async () => {
    refusals = [CYCLE_ENDS_BODY, NEWER];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    gates = [undefined, gate];
    await start();
    await h.click('Accept');
    await act(async () => root.unmount());
    release();
    await h.flush();
    expect(outcome()).toEqual({ value: null });
    expect(sent).toEqual([undefined, FIRST]);
    root = createRoot(container);
  });
});
