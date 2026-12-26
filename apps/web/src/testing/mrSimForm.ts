import type { act as ReactAct } from 'react';
import { inputByTestId, setInputValue } from './dom';
import type { FetchCalls } from './fetchStub';

interface FetchCall {
  url: string;
  body: Record<string, unknown>;
}

/** The MrSimPage form helpers. `act` comes from the test's dynamic react import; the tests keep the stub and its recorded calls in `st`. */
export function simFormKit(act: typeof ReactAct) {
  const st = { stub: undefined as unknown as FetchCalls, calls: [] as FetchCall[] };

  function inputByLabel(label: string): HTMLInputElement {
    const labelEl = Array.from(document.querySelectorAll('label')).find(
      (l) => (l.querySelector('span')?.textContent ?? '').includes(label),
    );
    if (!labelEl) throw new Error(`label containing [${label}] not found`);
    const el = labelEl.querySelector('input');
    if (!el || !(el instanceof HTMLInputElement)) throw new Error(`input for label [${label}] not found`);
    return el;
  }

  function runButton(): HTMLButtonElement {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Run simulation');
    if (!btn) throw new Error('run simulation button not found');
    return btn as HTMLButtonElement;
  }

  async function type(testid: string, value: string) {
    await act(async () => {
      setInputValue(inputByTestId(testid), value);
    });
  }

  async function fillBaseFields() {
    await act(async () => {
      setInputValue(inputByLabel('Ticker'), 'QQQ');
      setInputValue(inputByLabel('Pool'), '100000');
      setInputValue(inputByLabel('Start'), '2026-01-02');
      setInputValue(inputByLabel('End'), '2026-01-09');
    });
  }

  async function submitForm() {
    await act(async () => {
      runButton().click();
    });
    // Flush the async submit handler (fetch stub resolves immediately).
    await act(async () => {
      await Promise.resolve();
    });
    // Mirror the helper's recorded non-GET calls into the local shape.
    st.calls = st.stub.map((c) => ({ url: c.url, body: c.body as Record<string, unknown> }));
  }

  return { st, inputByLabel, runButton, type, fillBaseFields, submitForm };
}
