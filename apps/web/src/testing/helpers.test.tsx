// Pins the shared web test helpers: the waits' kind and count, the static react import, and the DOM queries' answers.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, describe, expect, test } from 'bun:test';
import { alertText, alertTextOrNull, buttonByText, byId, inputByTestId, setInputValue } from './dom';
import { flush, flushTimers } from './flush';

GlobalRegistrator.register();
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const d = React.createElement;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});
afterEach(() => {
  document.body.innerHTML = '';
});

// A chain of zero-ms timers, each starting the next until stop(); depth() is how many have run.
function timerChain() {
  let depth = 0;
  let on = true;
  const step = () => {
    if (!on) return;
    depth += 1;
    setTimeout(step, 0);
  };
  setTimeout(step, 0);
  return { depth: () => depth, stop: () => { on = false; } };
}

describe('the shared waits', () => {
  test('flushTimers(n) lets exactly n chained zero-ms timers run', async () => {
    for (const n of [3, 4, 5]) {
      const chain = timerChain();
      await flushTimers(n);
      expect(chain.depth()).toBe(n);
      chain.stop();
    }
  });

  // Counts the timers flush() sets: whether one set here has run by then depends on the machine's load.
  test('flush() sets no timer of its own; flushTimers(1) sets one', async () => {
    const real = globalThis.setTimeout;
    let zeroMs = 0;
    globalThis.setTimeout = ((fn: () => void, ms?: number) => {
      if (ms === 0) zeroMs += 1;
      return real(fn, ms);
    }) as typeof setTimeout;
    try {
      await flush();
      expect(zeroMs).toBe(0);
      await flushTimers(1);
      expect(zeroMs).toBe(1);
    } finally {
      globalThis.setTimeout = real;
    }
  });

  test('flush() waits through a chain of resolved promises: 20 hops are done when it returns', async () => {
    let done = false;
    void (async () => {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      done = true;
    })();
    await flush();
    expect(done).toBe(true);
  });

  test('imported before happy-dom is registered, flush leaves react-dom working: a typed value reaches onChange', async () => {
    function Echo() {
      const [value, setValue] = React.useState('');
      return d('div', null,
        d('input', { 'data-testid': 'echoIn', value, onChange: (e: { target: { value: string } }) => setValue(e.target.value) }),
        d('p', { 'data-testid': 'echoOut' }, value));
    }
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => root.render(d(Echo)));
    await act(async () => setInputValue(inputByTestId('echoIn'), '12'));
    await flush();
    expect(byId('echoOut')?.textContent).toBe('12');
    await act(async () => root.unmount());
  });
});

describe('the shared DOM queries', () => {
  test('with no alert shown, alertText reads undefined and alertTextOrNull null; with one, both read its text', () => {
    expect(alertText()).toBeUndefined();
    expect(alertTextOrNull()).toBeNull();
    document.body.innerHTML = '<p role="alert">Boom</p>';
    expect(alertText()).toBe('Boom');
    expect(alertTextOrNull()).toBe('Boom');
  });

  test('byId answers null for a missing test id and the element otherwise; buttonByText matches the whole text or throws', () => {
    document.body.innerHTML = '<div data-testid="here">x</div><button>Save run</button>';
    expect(byId('missing')).toBeNull();
    expect(byId('here')?.textContent).toBe('x');
    expect(buttonByText('Save run').textContent).toBe('Save run');
    expect(() => buttonByText('Save')).toThrow('button [Save] not found');
  });
});
