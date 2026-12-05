// "Fix shares and price" with the cash the broker paid for a fraction of a share, and how the Corrections tab words it.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbCorrectionDto } from '../../api.ib.types';
import { lookup } from '../../i18n/catalog';
import { installFetchStub, restoreFetch } from '../../testing/fetchStub';
import type { FetchCalls } from '../../testing/fetchStub';
import { vrDialogHelpers } from '../../testing/vrDialog';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbManualDialog } = await import('./IbManualDialog');
const { IbCorrectionsPanel } = await import('./IbCorrectionsPanel');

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

const DAY = '2026-12-08';
const CORRECTIONS = '/api/ib/runs/5/corrections';
const MANUAL: IbCorrectionDto = {
  id: 3, kind: 'manual', effectiveOn: DAY, ratioNum: null, ratioDen: null, shares: 0, avgPrice: '0', amountCents: 1234, note: null,
  createdAt: '2026-12-08T10:00:00Z', cycleSeq: 1, answersSplit: false, ratioMismatch: false, recordedRatio: null,
};

describe('IbManualDialog: the cash of a fraction', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let calls: FetchCalls;
  let done = 0;
  let corrections: IbCorrectionDto[] = [];

  const mount = async (node: ReturnType<typeof d>) => {
    await act(async () => root.render(node));
    await h.flush();
  };
  const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? null;
  const mountDialog = () => mount(d(IbManualDialog, { runId: 5, hold: null, today: DAY, fixedDate: DAY, onClose: () => {}, onDone: () => void (done += 1) }));
  const fill = async (shares: string, avg: string, cash: string) => {
    await h.type('ibManualShares', shares);
    await h.type('ibManualAvg', avg);
    await h.type('ibManualCash', cash);
    await h.click('Save');
  };

  beforeEach(() => {
    done = 0;
    corrections = [];
    calls = installFetchStub([
      { method: 'POST', url: CORRECTIONS, status: 201, json: { id: 9 } },
      { url: '/corrections', get json() { return corrections; } },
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

  it('posts amountCents with the shares and price; 0 shares only with cash; an invalid amount stays in the dialog', async () => {
    await mountDialog();
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain('Cash received for the fraction (USD, optional)');
    expect(document.querySelector('[role="dialog"]')!.textContent).toContain(lookup('en', 'ib.manual.cashHint'));

    // Without cash nothing changes: no amountCents, and at least one share.
    await fill('16', '30.43', '');
    expect(calls[0]!.body).toEqual({ kind: 'manual', effectiveOn: DAY, shares: 16, avgPrice: '30.43' });
    expect(done).toBe(1);
    calls.reset();

    await fill('0', '', '');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe('Enter at least 1 share.');

    // Cash given: it is posted in cents beside the shares and the price.
    await fill('16', '30.43', '12.34');
    expect(calls[0]!.body).toEqual({ kind: 'manual', effectiveOn: DAY, shares: 16, avgPrice: '30.43', amountCents: 1234 });
    calls.reset();

    // With cash, the shares may be 0 and the price may be left empty.
    await fill('0', '', '1,234.56');
    expect(calls[0]!.body).toEqual({ kind: 'manual', effectiveOn: DAY, shares: 0, avgPrice: '0', amountCents: 123456 });
    expect(done).toBe(3);
    calls.reset();

    // Shares still need a price.
    await fill('2', '', '5');
    expect(calls).toHaveLength(0);
    expect(alertText()).toBe('Enter a price like 226.81.');

    for (const bad of ['abc', '-5', '0', '0.001', '5.', '30000000']) {
      await fill('0', '', bad);
      expect(calls).toHaveLength(0);
      expect(alertText()).toBe(bad === '30000000' ? lookup('en', 'ib.cashAmountTooLarge') : lookup('en', 'vr.invalidCash'));
      expect(h.dialogOpen()).toBe(true);
    }
    expect(done).toBe(3);
  });

  it('the cash field is in the Korean catalog too', () => {
    expect(lookup('ko', 'ib.manual.cash')).toBe('단주 대금으로 받은 현금 (USD, 선택)');
    expect(lookup('ko', 'ib.manual.cashHint')).toBe(
      '증권사가 단주를 현금으로 지급했다면 입력하세요: 이 날짜에 런의 현금에 더해집니다. 현금을 입력하면 수량은 0이어도 됩니다.',
    );
  });

  it('the Corrections tab reads ib.corrManualCash for a manual with cash', async () => {
    corrections = [MANUAL, { ...MANUAL, id: 2, shares: 16, avgPrice: '304300', amountCents: null }, { ...MANUAL, id: 1, shares: 20, avgPrice: '300000', amountCents: 50 }];
    await mount(d(IbCorrectionsPanel, { runId: 5, costPpm: 700, today: DAY, cashAdjustable: false, cycleStart: '2026-12-01', onChanged: () => {} }));
    const cells = [...container.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td')[2]!.textContent);
    expect(cells).toEqual(['0 shares at $0.00, cash $12.34', '16 shares at $30.43', '20 shares at $30.00, cash $0.50']);
    expect(lookup('ko', 'ib.corrManualCash', { shares: 16, price: '$30.43', cash: '$12.34' })).toBe('16주, 평단가 $30.43, 현금 $12.34');
  });
});
