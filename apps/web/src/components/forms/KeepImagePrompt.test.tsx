import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { DONT_KEEP } from '../../testing/keepPrompt';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — see
// components/mr/PendingReview.test.tsx: a hoisted import binds to the real DOM and onChange
// silently breaks.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { KeepImagePrompt } = await import('./KeepImagePrompt');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe('KeepImagePrompt', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let decisions: boolean[];
  let dismissals: number;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    decisions = [];
    dismissals = 0;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  async function show(action: 'confirm' | 'reject') {
    await act(async () => {
      root.render(
        d(KeepImagePrompt, {
          action,
          onDecide: (keep: boolean) => decisions.push(keep),
          onDismiss: () => {
            dismissals += 1;
          },
        }),
      );
    });
  }

  const click = async (text: string) => {
    const btn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === text);
    if (!btn) throw new Error(`button ${text} not found`);
    await act(async () => (btn as HTMLButtonElement).click());
  };

  it.each([
    [
      'the confirm variant asks about the edited values',
      'confirm',
      'Values were edited',
      'You changed this fill before confirming, so vision may have misread the screenshot. Keep the screenshot for review? A screenshot that is not kept is deleted once its last fill is decided.',
    ],
    [
      'the reject variant leads with the rejection instead',
      'reject',
      'Rejecting this fill',
      'Vision may have misread the screenshot. Keep the screenshot for review? A screenshot that is not kept is deleted once its last fill is decided.',
    ],
  ] as const)('%s', async (_name, action, title, body) => {
    await show(action);
    expect(container.querySelector('[role=dialog]')).toBeTruthy();
    expect(container.textContent).toContain(title);
    expect(container.textContent).toContain(body);
    expect(container.textContent!.includes('Values were edited')).toBe(action === 'confirm');
  });

  it.each([
    ['Keep for review decides true', 'Keep for review', [true], 0],
    ["Don't keep decides false", DONT_KEEP, [false], 0],
    ['closing the dialog dismisses without deciding', '✕', [], 1],
  ])('%s, and nothing else', async (_name, label, decided, dismissed) => {
    await show('confirm');
    await click(label);
    expect(decisions).toEqual(decided);
    expect(dismissals).toBe(dismissed);
  });
});
