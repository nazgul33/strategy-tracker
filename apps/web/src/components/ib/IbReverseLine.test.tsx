// react-dom/client must stay a dynamic import: it has to load *after*
// GlobalRegistrator.register(), otherwise onChange handlers silently never fire.
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbReverseDto } from '../../api.ib.types';
import { holdNext } from '../../testing/holdFetch';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls, Route } from '../../testing/fetchStub';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbReverseLine } = await import('./IbReverseLine');
const { LangProvider } = await import('../../i18n');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

async function flush() {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const DEFAULT: IbReverseDto = { aboveTenths: 190, isDefault: true, onPrice: false, pending: null };
const SET: IbReverseDto = {
  aboveTenths: 174,
  isDefault: false,
  onPrice: false,
  pending: { from: '2027-03-15', aboveTenths: 180, isDefault: false, onPrice: false },
};
const BACK: IbReverseDto = {
  aboveTenths: 174,
  isDefault: false,
  onPrice: false,
  pending: { from: '2027-03-15', aboveTenths: 190, isDefault: true, onPrice: false },
};

describe('IbReverseLine', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let del: Route;
  let changed = 0;

  const mount = async (reverse: IbReverseDto | undefined, closed = false, lang?: 'ko') => {
    if (lang) localStorage.setItem('st-lang', lang);
    await act(async () =>
      root.render(d(LangProvider, null, d(IbReverseLine, { runId: 5, reverse, closed, onChanged: () => (changed += 1) }))),
    );
    await flush();
  };
  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);
  const takeBack = () => byId('ibReverseTakeBack') as HTMLButtonElement | null;
  const press = async () => {
    await act(async () => takeBack()!.click());
    await flush();
  };

  beforeEach(() => {
    del = { method: 'DELETE', url: '/api/ib/runs/5/reverse-changes/2027-03-15', status: 204, json: undefined };
    calls = installFetchStub([del]);
    changed = 0;
    localStorage.removeItem('st-lang');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    restoreFetch();
    localStorage.removeItem('st-lang');
  });

  it('no reverse: renders nothing', async () => {
    await mount(undefined);
    expect(byId('ibReverseLine')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('a default value: "Reverse mode above T 19.0 (default)"', async () => {
    await mount(DEFAULT);
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 19.0 (default)');
    expect(takeBack()).toBeNull();
  });

  it('a set value with a pending change: "Reverse mode above T 17.4 (from 2027-03-15: 18.0, Take back)"', async () => {
    await mount(SET);
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 17.4 (from 2027-03-15: 18.0, Take back)');
    expect(takeBack()!.textContent).toBe('Take back');
  });

  it('a pending change back to default: "... (from 2027-03-15: 19.0 (default), Take back)"', async () => {
    await mount(BACK);
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 17.4 (from 2027-03-15: 19.0 (default), Take back)');
  });

  it('closed: the pending change without the button', async () => {
    await mount(SET, true);
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 17.4 (from 2027-03-15: 18.0)');
    expect(takeBack()).toBeNull();
  });

  it('closed: a pending price-box change is named without the button', async () => {
    await mount({ ...SET, pending: { ...SET.pending!, onPrice: true } }, true);
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 17.4 (from 2027-03-15: 18.0, price trigger on)');
    expect(takeBack()).toBeNull();
    await mount({ ...SET, onPrice: true, pending: { ...SET.pending!, onPrice: false } }, true);
    expect(byId('ibReverseLine')!.textContent).toBe(
      'Reverse mode above T 17.4 or on a close below average × (1 − accepted volatility range) (from 2027-03-15: 18.0, price trigger off)',
    );
    expect(takeBack()).toBeNull();
  });

  it('is worded in Korean', async () => {
    await mount(SET, false, 'ko');
    expect(byId('ibReverseLine')!.textContent).toBe('리버스 모드 시작: T 17.4 초과 (2027-03-15부터 18.0, 되돌리기)');
  });

  it('Take back sends DELETE /api/ib/runs/5/reverse-changes/2027-03-15 and calls onChanged on a 204; the button is off while it runs', async () => {
    await mount(SET);
    const gate = holdNext('DELETE', '/reverse-changes/');
    await press();
    expect(takeBack()!.disabled).toBe(true);
    expect(changed).toBe(0);
    await act(async () => gate.release());
    await flush();
    expect(calls.map((c) => [c.method, c.url])).toEqual([['DELETE', '/api/ib/runs/5/reverse-changes/2027-03-15']]);
    expect(changed).toBe(1);
    expect(takeBack()!.disabled).toBe(false);
    expect(byId('ibReverseNote')).toBeNull();
  });

  it('a 404 shows "This change is no longer pending." and calls onChanged', async () => {
    del.status = 404;
    del.json = { error: 'not found' };
    await mount(SET);
    await press();
    expect(byId('ibReverseNote')!.textContent).toBe('This change is no longer pending.');
    expect(changed).toBe(1);
  });

  it('a 409 ib-reverse-change-applies is worded by ibErr and calls onChanged', async () => {
    del.status = 409;
    del.json = { error: 'ib-reverse-change-applies' };
    await mount(SET);
    await press();
    expect(byId('ibReverseNote')!.textContent).toBe('This change already applies. To change the value, save another one in the settings.');
    expect(changed).toBe(1);
  });

  it('a 409 ib-run-closed is worded by ibErr and calls onChanged', async () => {
    del.status = 409;
    del.json = { error: 'ib-run-closed' };
    await mount(SET);
    await press();
    expect(byId('ibReverseNote')!.textContent).toBe("This run is closed: its settings, its cash and the owner's splits on it cannot be changed.");
    expect(changed).toBe(1);
  });

  it('a 500 is worded and does not call onChanged', async () => {
    del.status = 500;
    del.json = { error: 'boom' };
    await mount(SET);
    await press();
    expect(byId('ibReverseNote')!.textContent).toContain('(boom)');
    expect(changed).toBe(0);
  });

  it('with the box on: "Reverse mode above T 19.0 (default) or on a close below average × (1 − accepted volatility range)"', async () => {
    await mount({ ...DEFAULT, onPrice: true });
    expect(byId('ibReverseLine')!.textContent).toBe(
      'Reverse mode above T 19.0 (default) or on a close below average × (1 − accepted volatility range)',
    );
  });

  it('a pending change names the box only when it differs: "(from 2027-03-15: 18.0, price trigger on, Take back)"', async () => {
    await mount({ ...SET, pending: { ...SET.pending!, onPrice: true } });
    expect(byId('ibReverseLine')!.textContent).toBe('Reverse mode above T 17.4 (from 2027-03-15: 18.0, price trigger on, Take back)');
    await mount({ ...SET, onPrice: true, pending: { ...SET.pending!, onPrice: false } });
    expect(byId('ibReverseLine')!.textContent).toBe(
      'Reverse mode above T 17.4 or on a close below average × (1 − accepted volatility range) (from 2027-03-15: 18.0, price trigger off, Take back)',
    );
    await mount({ ...SET, onPrice: true, pending: { ...SET.pending!, onPrice: true } });
    expect(byId('ibReverseLine')!.textContent).toBe(
      'Reverse mode above T 17.4 or on a close below average × (1 − accepted volatility range) (from 2027-03-15: 18.0, Take back)',
    );
  });

  it('is worded in Korean with the box', async () => {
    await mount({ ...SET, pending: { ...SET.pending!, onPrice: true } }, false, 'ko');
    expect(byId('ibReverseLine')!.textContent).toBe('리버스 모드 시작: T 17.4 초과 (2027-03-15부터 18.0, 가격 조건 켜짐, 되돌리기)');
  });

  it('Take back is an inline link-style button', async () => {
    await mount(SET);
    expect(takeBack()!.className).toContain('underline');
    expect(takeBack()!.className).not.toContain('px-3');
    expect(takeBack()!.type).toBe('button');
  });
});
