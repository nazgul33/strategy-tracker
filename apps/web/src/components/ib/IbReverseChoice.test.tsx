// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';
import type { IbSettingsCheckDto } from '../../api.ib.types';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { IbReverseChoice, reverseChoiceWording } = await import('./IbReverseChoice');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

const CHECK: IbSettingsCheckDto = { flip: 'enters', deferrable: true, date: '2026-12-09', t: '17.500', reverseDay: 0, aboveTenths: 174 };

describe('IbReverseChoice', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let log: string[];

  const mount = (check: IbSettingsCheckDto, busy = false, body: object = {}) =>
    act(async () =>
      root.render(
        d(IbReverseChoice, {
          check,
          body,
          busy,
          onNow: () => log.push('now'),
          onNext: () => log.push('next'),
          onCancel: () => log.push('cancel'),
        }),
      ),
    );
  const buttons = () => [...document.querySelectorAll('button')];
  const byText = (text: string) => buttons().find((b) => b.textContent === text)!;

  beforeEach(() => {
    log = [];
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('words the entering question with the three buttons', async () => {
    await mount(CHECK);
    expect(container.textContent).toContain('With 17.4, the plan for 2026-12-09 enters reverse mode (T is 17.500).');
    expect(buttons().map((b) => b.textContent)).toEqual(['Cancel', 'Start from the next trading day', 'Enter reverse mode now and resend orders']);
  });

  it('words the leaving question and its button', async () => {
    await mount({ ...CHECK, flip: 'leaves', aboveTenths: 190 });
    expect(container.textContent).toContain('With 19.0, the plan for 2026-12-09 leaves reverse mode (T is 17.500).');
    expect(byText('Leave reverse mode now and resend orders')).toBeDefined();
  });

  it('without the next-day button when deferring would not avoid the flip (deferrable false or missing)', async () => {
    await mount({ ...CHECK, deferrable: false });
    expect(buttons().map((b) => b.textContent)).toEqual(['Cancel', 'Enter reverse mode now and resend orders']);
    const { deferrable: _gone, ...old } = CHECK;
    await mount(old as IbSettingsCheckDto);
    expect(buttons().map((b) => b.textContent)).toEqual(['Cancel', 'Enter reverse mode now and resend orders']);
  });

  it('each button calls its own handler', async () => {
    await mount(CHECK);
    await act(async () => byText('Enter reverse mode now and resend orders').click());
    await act(async () => byText('Start from the next trading day').click());
    await act(async () => byText('Cancel').click());
    expect(log).toEqual(['now', 'next', 'cancel']);
  });

  it('every button is off while busy', async () => {
    await mount(CHECK, true);
    expect(buttons().map((b) => b.disabled)).toEqual([true, true, true]);
  });

  it('deferrable false, entering: "With the new settings, the plan for 2026-12-09 enters reverse mode (T is 17.500)."', async () => {
    await mount({ ...CHECK, deferrable: false });
    expect(container.querySelector('p')!.textContent).toBe('With the new settings, the plan for 2026-12-09 enters reverse mode (T is 17.500).');
  });

  it('deferrable false, leaving: "With the new settings, the plan for 2026-12-09 leaves reverse mode (T is 17.500)."', async () => {
    await mount({ ...CHECK, flip: 'leaves', aboveTenths: 190, deferrable: false });
    expect(container.querySelector('p')!.textContent).toBe('With the new settings, the plan for 2026-12-09 leaves reverse mode (T is 17.500).');
  });

  it('deferrable missing (an older server): the settings wording', async () => {
    const { deferrable: _gone, ...old } = CHECK;
    await mount(old as IbSettingsCheckDto);
    expect(container.querySelector('p')!.textContent).toBe('With the new settings, the plan for 2026-12-09 enters reverse mode (T is 17.500).');
  });

  it('deferrable true keeps the threshold wording for entering and leaving', async () => {
    await mount(CHECK);
    expect(container.querySelector('p')!.textContent).toBe('With 17.4, the plan for 2026-12-09 enters reverse mode (T is 17.500).');
    await mount({ ...CHECK, flip: 'leaves', aboveTenths: 190 });
    expect(container.querySelector('p')!.textContent).toBe('With 19.0, the plan for 2026-12-09 leaves reverse mode (T is 17.500).');
  });

  it('reverseChoiceWording: threshold wording only with deferrable true and no reverseOnPrice in the body', () => {
    expect(reverseChoiceWording(CHECK, {})).toBe('ib.reverseChoice.enters');
    expect(reverseChoiceWording(CHECK, { reverseAboveTenths: 174 })).toBe('ib.reverseChoice.enters');
    expect(reverseChoiceWording({ ...CHECK, flip: 'leaves' }, {})).toBe('ib.reverseChoice.leaves');
    expect(reverseChoiceWording(CHECK, { reverseOnPrice: true })).toBe('ib.reverseChoice.entersSettings');
    expect(reverseChoiceWording(CHECK, { reverseOnPrice: false })).toBe('ib.reverseChoice.entersSettings');
    expect(reverseChoiceWording({ ...CHECK, flip: 'leaves' }, { reverseOnPrice: false })).toBe('ib.reverseChoice.leavesSettings');
    expect(reverseChoiceWording({ ...CHECK, deferrable: false }, {})).toBe('ib.reverseChoice.entersSettings');
    expect(reverseChoiceWording({ ...CHECK, flip: 'leaves', deferrable: false }, {})).toBe('ib.reverseChoice.leavesSettings');
  });

  it('a body with the box asks with the settings wording and still offers the next-day button when deferrable', async () => {
    await mount({ ...CHECK, aboveTenths: 190 }, false, { reverseOnPrice: true });
    expect(container.querySelector('p')!.textContent).toBe('With the new settings, the plan for 2026-12-09 enters reverse mode (T is 17.500).');
    expect(buttons().map((b) => b.textContent)).toEqual(['Cancel', 'Start from the next trading day', 'Enter reverse mode now and resend orders']);
  });
});
