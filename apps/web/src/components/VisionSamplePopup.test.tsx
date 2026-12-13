import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { VisionSampleReadDto, VisionSampleReadsDto } from '../api.types';
import { installFetchStub, restoreFetch } from '../testing/fetchStub';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() — a hoisted import binds to the real DOM and events silently break.
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { VisionSamplePopup } = await import('./VisionSamplePopup');
const { LangProvider } = await import('../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const read = (id: number, over: Partial<VisionSampleReadDto>): VisionSampleReadDto => ({
  id, disposition: 'row', outcome: null, sampleExpected: false, side: 'buy', ticker: 'SOXL', shares: 88, price: '560600', filledOn: '2026-11-10', fee: null,
  orderType: '매수/LOC', orderPrice: '561900', orderedShares: 88, orderTime: '21:44:34', final: null, ...over,
});
const BOOKED = { side: 'sell' as const, shares: 44, price: '650000', filledOn: '2026-11-11', fee: 7 };
const READS: VisionSampleReadsDto = {
  marked: false,
  reads: [
    read(1, { outcome: 'confirmed', final: BOOKED }),
    read(2, { disposition: 'duplicate' }),
    read(3, { outcome: 'rejected', shares: 7 }),
    read(4, { disposition: 'other-ticker', ticker: 'TQQQ' }),
    read(5, { disposition: 'conflict', shares: 5 }),
    read(6, { disposition: 'set-aside', shares: 6 }),
    read(7, { shares: 9 }),
  ],
};

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

describe('VisionSamplePopup', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: ReturnType<typeof installFetchStub>;
  let closed: number;
  let changed: number;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    closed = 0;
    changed = 0;
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });
  afterAll(() => {
    GlobalRegistrator.unregister();
    delete globalThis.IS_REACT_ACT_ENVIRONMENT;
  });

  async function open(data: VisionSampleReadsDto = READS, lang?: 'ko') {
    if (lang) localStorage.setItem('st-lang', lang);
    calls = installFetchStub([
      { url: '/api/vision-reviews/3/sample-reads', json: data },
      { method: 'POST', url: '/api/vision-reviews/3/sample', json: { ok: true } },
      { method: 'DELETE', url: '/api/vision-reviews/3/sample', json: { ok: true } },
      { method: 'POST', url: '/api/vision-reviews/3/mask', json: { ok: true } },
    ]);
    await act(async () => {
      root.render(d(LangProvider, null, d(VisionSamplePopup, { captureId: 3, onClose: () => (closed += 1), onChanged: () => (changed += 1) })));
    });
    await flush();
  }

  const button = (text: string) => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent === text);
    if (!b) throw new Error(`button ${text} not found`);
    return b as HTMLButtonElement;
  };
  const box = (id: number) => document.querySelector(`input[type=checkbox][data-read="${id}"]`) as HTMLInputElement;
  const click = async (el: Element) => {
    await act(async () => {
      el.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    });
    await flush();
  };

  it('the popup warns, shows the image, pre-ticks per the rules, marks', async () => {
    await open();
    const dialog = document.querySelector('[role=dialog]')!;
    expect(dialog.textContent).toContain('go into the code repository and stay in its history');
    expect(dialog.textContent).toContain('account number, name, balances');
    expect((dialog.querySelector('img') as HTMLImageElement).getAttribute('src')).toBe('/api/captures/3/image');

    // confirmed, duplicate, conflict and set-aside are ticked; rejected, other ticker and undecided are not
    expect(READS.reads.map((r) => box(r.id).checked)).toEqual([true, true, false, false, true, true, false]);
    expect(dialog.textContent).toContain('Booked: Sell 44 at $65.00, 2026-11-11');
    expect(dialog.textContent).toContain('Already known');
    expect(dialog.textContent).toContain('Other ticker');

    await click(box(3));
    await click(box(1));
    await click(button('Mark as sample'));
    expect(calls.filter((c) => c.url.endsWith('/sample'))).toEqual([{ method: 'POST', url: '/api/vision-reviews/3/sample', body: { reads: [2, 3, 5, 6] } }]);
    expect([changed, closed]).toEqual([1, 1]);
  });

  it('with nothing ticked, Mark is off and says why', async () => {
    await open({ marked: false, reads: [read(1, {}), read(2, { outcome: 'rejected' })] });
    expect(button('Mark as sample').disabled).toBe(true);
    expect(document.body.textContent).toContain('Tick at least one fill.');
    await click(box(2));
    expect(button('Mark as sample').disabled).toBe(false);
  });

  it('a screenshot marked before shows what was chosen then and can be unmarked', async () => {
    await open({ marked: true, reads: [read(1, { outcome: 'confirmed', sampleExpected: false }), read(2, { outcome: 'rejected', sampleExpected: true })] });
    expect([box(1).checked, box(2).checked]).toEqual([false, true]);
    await click(button('Remove sample mark'));
    expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', '/api/vision-reviews/3/sample']]);
    expect([changed, closed]).toEqual([1, 1]);
  });

  it('a failed mark shows the error and stays open', async () => {
    await open();
    calls = installFetchStub([
      { url: '/api/vision-reviews/3/sample-reads', json: READS },
      { method: 'POST', url: '/api/vision-reviews/3/sample', status: 400, json: { error: 'invalid-reads' } },
    ]);
    await click(button('Mark as sample'));
    expect(document.querySelector('[role=alert]')!.textContent).toContain('invalid-reads');
    expect([changed, closed]).toEqual([0, 0]);
  });

  it('its texts are in Korean when the language is Korean', async () => {
    await open(READS, 'ko');
    expect(document.querySelector('[role=dialog]')!.textContent).toContain('코드 저장소');
    expect(button('샘플로 표시')).toBeTruthy();
  });

  describe('drawing black boxes', () => {
    // The overlay is shown at (10, 20), 200 x 100, over an image of 1000 x 500 pixels: 5 image pixels per displayed pixel.
    async function ready() {
      await open();
      await click(button('Draw black boxes'));
      const overlay = document.querySelector('[data-testid="mask-overlay"]') as HTMLElement;
      overlay.getBoundingClientRect = () => ({ left: 10, top: 20, width: 200, height: 100, right: 210, bottom: 120, x: 10, y: 20, toJSON: () => ({}) }) as DOMRect;
      const img = document.querySelector('[role=dialog] img') as HTMLImageElement;
      Object.defineProperty(img, 'naturalWidth', { value: 1000, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { value: 500, configurable: true });
      return overlay;
    }
    const pointer = async (el: Element, type: string, x: number, y: number, pointerType = 'mouse') => {
      await act(async () => {
        const ev = new window.MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
        Object.defineProperty(ev, 'pointerType', { value: pointerType });
        Object.defineProperty(ev, 'pointerId', { value: 1 });
        el.dispatchEvent(ev);
      });
    };
    const drag = async (overlay: Element, from: [number, number], to: [number, number], pointerType = 'mouse') => {
      await pointer(overlay, 'pointerdown', from[0], from[1], pointerType);
      await pointer(overlay, 'pointermove', to[0], to[1], pointerType);
      await pointer(overlay, 'pointerup', to[0], to[1], pointerType);
    };

    it('a drag with the mouse or a finger makes a box in image pixels; Apply sends the boxes and shows the new picture', async () => {
      const overlay = await ready();
      expect(overlay.style.touchAction).toBe('none');
      await drag(overlay, [60, 40], [110, 70]);
      await drag(overlay, [210, 120], [10, 20], 'touch');
      expect(document.querySelectorAll('[data-testid="mask-rect"]').length).toBe(2);
      expect(button('Mark as sample').disabled).toBe(true);
      expect(document.body.textContent).toContain('Apply or undo the black boxes before marking.');

      await click(button('Apply black boxes'));
      expect(calls.filter((c) => c.url.endsWith('/mask'))).toEqual([{ method: 'POST', url: '/api/vision-reviews/3/mask', body: { rects: [[250, 100, 250, 150], [0, 0, 1000, 500]] } }]);
      expect(document.querySelectorAll('[data-testid="mask-rect"]').length).toBe(0);
      expect((document.querySelector('[role=dialog] img') as HTMLImageElement).getAttribute('src')).toBe('/api/captures/3/image?v=1');
      expect(document.body.textContent).toContain('Black boxes applied.');
      expect(changed).toBe(1);
      expect(closed).toBe(0);
      expect(button('Mark as sample').disabled).toBe(false);
    });

    it('Undo takes the last box back; a tap draws nothing; a cancelled drag is dropped', async () => {
      const overlay = await ready();
      await drag(overlay, [60, 40], [110, 70]);
      await drag(overlay, [20, 30], [90, 100]);
      await drag(overlay, [50, 50], [50, 50]);
      await pointer(overlay, 'pointerdown', 20, 30);
      await pointer(overlay, 'pointermove', 90, 100);
      await pointer(overlay, 'pointercancel', 90, 100);
      expect(document.querySelectorAll('[data-testid="mask-rect"]').length).toBe(2);
      await click(button('Undo last box'));
      expect(document.querySelectorAll('[data-testid="mask-rect"]').length).toBe(1);
      await click(button('Undo last box'));
      expect(document.querySelectorAll('[data-testid="mask-rect"]').length).toBe(0);
      expect(button('Undo last box').disabled).toBe(true);
    });

    it('Stop drawing gives the picture back to scrolling and keeps the boxes', async () => {
      const overlay = await ready();
      await drag(overlay, [60, 40], [110, 70]);
      await click(button('Stop drawing'));
      expect((document.querySelector('[data-testid="mask-overlay"]') as HTMLElement).style.touchAction).toBe('auto');
      expect(document.querySelectorAll('[data-testid="mask-rect"]').length).toBe(1);
    });

    it('a refused mask shows its error and keeps the boxes', async () => {
      const overlay = await ready();
      await drag(overlay, [60, 40], [110, 70]);
      calls = installFetchStub([
        { url: '/api/vision-reviews/3/sample-reads', json: READS },
        { method: 'POST', url: '/api/vision-reviews/3/mask', status: 422, json: { error: 'undecodable' } },
      ]);
      await click(button('Apply black boxes'));
      expect(document.querySelector('[role=alert]')!.textContent).toBe('This picture type cannot be masked here.');
      expect(document.querySelectorAll('[data-testid="mask-rect"]').length).toBe(1);
      expect(changed).toBe(0);
    });
  });
});
