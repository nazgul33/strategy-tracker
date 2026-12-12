import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { MOVE_BUCKETS, MOVE_FILLS } from '../../testing/moveFills';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see FillDialog.test.tsx).
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { MoveFillsDialog } = await import('./MoveFillsDialog');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let stub: FetchCalls;
let failure: { status: number; error: string } | null = null;
let answer = { ok: true, moved: 1, deltaCents: 0 };

const byTestId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
const select = (id: string) => byTestId(id) as HTMLSelectElement;
const tick = (id: number) => byTestId(`moveTick-${id}`) as HTMLInputElement;
const optionTexts = (id: string) => Array.from(select(id).options).map((o) => o.textContent);
const moveButton = () => byTestId('moveSubmit') as HTMLButtonElement;
const rowTexts = () => Array.from(document.querySelectorAll('[data-testid^="moveRow-"]')).map((r) => r.textContent ?? '');

async function choose(id: string, value: string) {
  await act(async () => {
    const el = select(id);
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
    setter.call(el, value);
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

// Escape as the focused control would send it (bubbling up to the window).
async function pressEscape() {
  await act(async () => {
    document.body.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
}

// Makes the next request wait; the returned function lets it through to the stub.
function holdRequest(): () => void {
  let release: () => void = () => {};
  const stubbed = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      release = () => void stubbed(input, init).then(resolve);
    })) as typeof fetch;
  return () => release();
}

async function clickTick(id: number) {
  await act(async () => {
    tick(id).click();
  });
}

describe('MoveFillsDialog', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let closed = 0;
  let moved: unknown[] = [];

  async function render(props: Record<string, unknown> = {}) {
    await act(async () => {
      root.render(
        d(MoveFillsDialog, {
          runId: 4,
          fills: MOVE_FILLS,
          buckets: MOVE_BUCKETS,
          onClose: () => (closed += 1),
          onMoved: (r: unknown) => moved.push(r),
          ...props,
        }),
      );
    });
  }

  async function press() {
    await act(async () => {
      moveButton().click();
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  beforeEach(() => {
    failure = null;
    answer = { ok: true, moved: 1, deltaCents: 0 };
    closed = 0;
    moved = [];
    stub = installFetchStub([
      {
        method: 'POST',
        url: '/api/runs/4/fills/move',
        get status() {
          return failure ? failure.status : 200;
        },
        get json() {
          return failure ? { error: failure.error } : answer;
        },
      },
    ]);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
  });

  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  it('opened from a row: bucket A is preselected, that fill ticked, A fills listed oldest first', async () => {
    await render({ initialBucket: 0, initialFillId: 3 });
    expect(select('moveFrom').value).toBe('0');
    expect(tick(3).checked).toBe(true);
    expect(tick(5).checked).toBe(false);
    const rows = rowTexts();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toContain('2026-11-11');
    expect(rows[0]).toContain('Buy');
    expect(rows[0]).toContain('20');
    expect(rows[0]).toContain('$340.23');
    expect(rows[0]).toContain('$1.02');
    expect(rows[1]).toContain('2026-11-13');
    expect(rows[1]).toContain('Sell');
    expect(rows[1]).toContain('$350.00');
    expect(rows[1]).toContain('$1.05');
  });

  it('opened from the button: no bucket chosen, the source lists only buckets that have fills, picking one lists its fills unticked', async () => {
    await render();
    expect(select('moveFrom').value).toBe('');
    expect(optionTexts('moveFrom')).toEqual(['Choose a bucket', 'Bucket 1 · 10 sh', 'Bucket 2 · 40 sh', 'Bucket 4 · 5 sh · Force sell']);
    expect(rowTexts()).toHaveLength(0);
    expect(select('moveTo').disabled).toBe(true);
    await choose('moveFrom', '1');
    expect(rowTexts()).toHaveLength(1);
    expect(tick(1).checked).toBe(false);
  });

  it('the target lists every bucket but A with its state and shares', async () => {
    await render({ initialBucket: 0, initialFillId: 3 });
    expect(optionTexts('moveTo')).toEqual([
      'Choose a bucket',
      'Bucket 2 · 40 sh',
      'Bucket 3 · empty',
      'Bucket 4 · 5 sh · Force sell',
    ]);
  });

  it('Move stays off until a fill is ticked and a target chosen, then posts the ticked ids and the 0-based target', async () => {
    await render({ initialBucket: 0 });
    expect(moveButton().disabled).toBe(true);
    await choose('moveTo', '2');
    expect(moveButton().disabled).toBe(true);
    await clickTick(5);
    await clickTick(3);
    expect(moveButton().disabled).toBe(false);
    await clickTick(3);
    answer = { ok: true, moved: 1, deltaCents: -80 };
    await press();
    expect(stub).toHaveLength(1);
    expect(stub[0]!.url).toBe('/api/runs/4/fills/move');
    expect(stub[0]!.body).toEqual({ fillIds: [5], toBucket: 2 });
    expect(moved).toHaveLength(1);
    expect(moved[0]).toMatchObject({ ok: true, moved: 1, deltaCents: -80, from: 0, to: 2 });
  });

  it('changing A clears the ticks and a target that became A', async () => {
    await render({ initialBucket: 0, initialFillId: 3 });
    await choose('moveTo', '1');
    await choose('moveFrom', '1');
    expect(select('moveTo').value).toBe('');
    expect(tick(1).checked).toBe(false);
  });

  it('a 422 refusal shows its worded text and keeps the dialog open', async () => {
    failure = { status: 422, error: 'move-planned-since' };
    await render({ initialBucket: 0, initialFillId: 3 });
    await choose('moveTo', '2');
    await press();
    expect(byTestId('error')?.textContent).toBe(
      'Orders were planned for one of these buckets after the fill. Delete the fills and enter them again instead.',
    );
    expect(closed).toBe(0);
    expect(moved).toHaveLength(0);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  });

  it('a replay refusal without its own text falls back to the fill wording', async () => {
    failure = { status: 422, error: 'bucket-not-held' };
    await render({ initialBucket: 0, initialFillId: 3 });
    await choose('moveTo', '2');
    await press();
    expect(byTestId('error')?.textContent).toBe('This bucket is not currently held.');
  });

  it('a split hold is worded by the split text', async () => {
    failure = { status: 409, error: 'split-held' };
    await render({ initialBucket: 0, initialFillId: 3 });
    await choose('moveTo', '2');
    await press();
    expect(byTestId('error')?.textContent).toBe('The run is held for a split. Answer the split first.');
  });

  it('Cancel closes without a request', async () => {
    await render({ initialBucket: 0, initialFillId: 3 });
    await act(async () => {
      (Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Cancel') as HTMLButtonElement).click();
    });
    expect(closed).toBe(1);
    expect(stub).toHaveLength(0);
  });

  it('a second press while the move is in flight sends no second request', async () => {
    const finish = holdRequest();
    await render({ initialBucket: 0, initialFillId: 3 });
    await choose('moveTo', '2');
    await act(async () => {
      moveButton().click();
    });
    expect(moveButton().disabled).toBe(true);
    await act(async () => {
      moveButton().click();
    });
    await act(async () => {
      finish();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(stub).toHaveLength(1);
    expect(moved).toHaveLength(1);
  });

  it('the dialog\'s own guard refuses a second submit while one is in flight, even past the disabled button', async () => {
    const finish = holdRequest();
    let sent = 0;
    const held = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      sent += 1;
      return held(input, init);
    }) as typeof fetch;
    await render({ initialBucket: 0, initialFillId: 3 });
    await choose('moveTo', '2');
    await act(async () => {
      moveButton().click();
    });
    expect(moveButton().disabled).toBe(true);
    // The button's React onClick, called as a keyboard or a double dispatch would, without the disabled attribute in the way.
    const key = Object.keys(moveButton()).find((k) => k.startsWith('__reactProps$'))!;
    const onClick = (moveButton() as unknown as Record<string, { onClick: () => void }>)[key]!.onClick;
    await act(async () => {
      onClick();
      onClick();
    });
    await act(async () => {
      finish();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(sent).toBe(1);
    expect(stub).toHaveLength(1);
    expect(moved).toHaveLength(1);
  });

  it('Escape does not close the dialog, idle or while the move is in flight', async () => {
    const finish = holdRequest();
    await render({ initialBucket: 0, initialFillId: 3 });
    await pressEscape();
    expect(closed).toBe(0);
    await choose('moveTo', '2');
    await act(async () => {
      moveButton().click();
    });
    await pressEscape();
    expect(closed).toBe(0);
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    await act(async () => {
      finish();
      await new Promise((r) => setTimeout(r, 0));
    });
  });
});
