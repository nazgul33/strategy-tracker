import type { act as ReactAct } from 'react';
import type { SimRunDto } from '../api';
import { setInputValue } from './dom';

export const DRAFT: SimRunDto = {
  id: 3,
  ticker: 'QQQ',
  fromDate: '2026-01-02',
  toDate: '2026-06-30',
  poolCents: 10_000_000,
  costPpm: 700,
  buyGapPpm: 5000,
  sellGapPpm: 20_000,
  cutLossPpm: 35_000,
  paramsJson: '{"bucketCount":8,"maxAgeDays":30}',
  draft: true,
  createdAt: '2026-06-30 09:00:00',
};
export const PARAMS = { bucketCount: 8, maxAgeDays: 30 };

export const FIELD_IDS = [
  'simFromInput',
  'simToInput',
  'simPoolInput',
  'costInput',
  'buyGapInput',
  'sellGapInput',
  'cutLossInput',
  'bucketCountInput',
  'maxAgeInput',
];

/** The SimConfigPanel field and button helpers. `act` comes from the test's dynamic react import. */
export function simConfigKit(act: typeof ReactAct) {
  function input(id: string): HTMLInputElement {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el || !(el instanceof HTMLInputElement)) throw new Error(`input [${id}] not found`);
    return el;
  }

  function button(id: string): HTMLButtonElement | null {
    return document.querySelector(`[data-testid="${id}"]`);
  }

  async function type(id: string, value: string) {
    await act(async () => {
      setInputValue(input(id), value);
    });
  }

  async function flush() {
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
    }
  }

  async function click(id: string) {
    const btn = button(id);
    if (!btn) throw new Error(`button [${id}] not found`);
    await act(async () => {
      btn.click();
    });
    await flush();
  }

  return { input, button, type, flush, click };
}
