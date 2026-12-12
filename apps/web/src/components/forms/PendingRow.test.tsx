import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { PendingFillDto } from '../../api.types';
import type { RowValues } from '../../pendingvalues';
import { PENDING_ROW as ROW } from '../../testing/pendingRow';

GlobalRegistrator.register();

// react-dom/client must load AFTER GlobalRegistrator.register() (see PendingTable.test.tsx).
const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { PendingRow } = await import('./PendingRow');
const { LangProvider } = await import('../../i18n');
const { DisplayZoneProvider } = await import('../../displayZone');
const { lookup } = await import('../../i18n/catalog');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('PendingRow blank fee', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const FEELESS: PendingFillDto = { ...ROW, fee: null, detected: { ...ROW.detected!, fee: null } };
  const VALUES: RowValues = {
    filledOn: '2026-11-10',
    side: 'buy',
    shares: '10',
    price: '12345.00',
    fee: '',
    feeTouched: false,
  };

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function feeInput(row: PendingFillDto, values: Partial<RowValues>) {
    await act(async () => {
      root.render(
        d(
          LangProvider,
          null,
          d(
            'table',
            null,
            d(
              'tbody',
              null,
              d(PendingRow, {
                row,
                values: { ...VALUES, ...values },
                onChange: () => {},
                onOpenSideBySide: () => {},
                onConfirm: () => {},
                bucket: '',
                onBucketChange: () => {},
                bucketRefused: false,
                onReject: () => {},
                busy: false,
              }),
            ),
          ),
        ),
      );
    });
    return container.querySelector('input[aria-label="Fee"]') as HTMLInputElement;
  }

  // 10 sh @ 12,345.00 at 40 ppm derives $4.94
  it('a cleared fee on a feeless row shows the fee the server will book', async () => {
    expect((await feeInput(FEELESS, {})).placeholder).toBe('auto $4.94');
  });

  it('a cleared fee vision did read shows the recomputed fee too', async () => {
    expect((await feeInput(ROW, {})).placeholder).toBe('auto $4.94');
  });

  it('no auto marker while the placeholder shows', async () => {
    const input = await feeInput(FEELESS, {});
    expect(input.placeholder).toBe('auto $4.94');
    expect(container.querySelector('[data-auto-fee]')).toBeNull();
  });

  it('a derived fee marker is hidden from assistive tech; the fee hint carries the meaning', async () => {
    const input = await feeInput(FEELESS, { fee: '4.94' });
    const marker = container.querySelector('[data-auto-fee]')!;
    expect(marker.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector(`#${input.getAttribute('aria-describedby')}`)).toBeTruthy();
  });

  it('a comma-grouped price still derives the placeholder', async () => {
    expect((await feeInput(FEELESS, { price: '12,345.00' })).placeholder).toBe('auto $4.94');
  });

  it('no placeholder while the field holds a fee', async () => {
    expect((await feeInput(FEELESS, { fee: '4.94' })).getAttribute('placeholder')).toBeNull();
  });

  it('no placeholder when qty or price do not parse', async () => {
    expect((await feeInput(FEELESS, { shares: 'x' })).getAttribute('placeholder')).toBeNull();
  });

  // A class-name pin: the test DOM has no layout, so clipping cannot be measured.
  it('the fee field is wide enough for the placeholder', async () => {
    const input = await feeInput(FEELESS, {});
    expect(input.classList.contains('w-28')).toBe(true);
    expect(input.classList.contains('w-20')).toBe(false);
  });

  it('ko copy', () => {
    expect(lookup('ko', 'pendingFeeAutoPlaceholder', { fee: '4.94' })).toBe('자동 $4.94');
  });
});

describe('PendingRow Detected', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.removeItem('st-zone');
  });

  async function renderIn(zone: string) {
    act(() => root.unmount());
    root = createRoot(container);
    localStorage.setItem('st-zone', zone);
    const values: RowValues = { filledOn: '2026-11-10', side: 'buy', shares: '10', price: '12345.00', fee: '1.00', feeTouched: false };
    const props = {
      row: { ...ROW, createdAt: '2026-12-11 23:03:02' },
      values,
      onChange: () => {},
      onOpenSideBySide: () => {},
      onConfirm: () => {},
      bucket: '',
      onBucketChange: () => {},
      bucketRefused: false,
      onReject: () => {},
      busy: false,
    };
    await act(async () => {
      root.render(d(LangProvider, null, d(DisplayZoneProvider, null, d('table', null, d('tbody', null, d(PendingRow, props))))));
    });
    return {
      detected: [...container.querySelectorAll('tbody tr td')].find((td) => /^\d{4}-\d{2}-\d{2}$/.test(td.textContent ?? ''))?.textContent,
      tradeDate: (container.querySelector('input[type="date"]') as HTMLInputElement).value,
    };
  }

  it('Detected follows the display zone and the trade date does not', async () => {
    expect(await renderIn('utc')).toEqual({ detected: '2026-12-11', tradeDate: '2026-11-10' });
    expect(await renderIn('Europe/Paris')).toEqual({ detected: '2026-12-12', tradeDate: '2026-11-10' });
  });
});
