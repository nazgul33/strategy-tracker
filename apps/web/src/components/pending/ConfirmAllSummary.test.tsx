// ConfirmAllSummary: the shared frame of the Confirm all summaries; the strategies word every line.
// react-dom/client must stay a dynamic import: it has to load *after* GlobalRegistrator.register().
import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'bun:test';

GlobalRegistrator.register();

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const { act } = await import('react');
const { ConfirmAllSummary } = await import('./ConfirmAllSummary');

const d = React.createElement;

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

afterAll(() => {
  GlobalRegistrator.unregister();
  delete globalThis.IS_REACT_ACT_ENVIRONMENT;
});

describe('ConfirmAllSummary', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('shows the booked line and the refused list under the prefix, and the children after them', async () => {
    await act(async () =>
      root.render(
        d(
          ConfirmAllSummary,
          { testIdPrefix: 'xConfirmAll', booked: 'Booked: 2.', refusedHead: 'Not booked:', refused: [{ id: 4, text: 'row four' }, { id: 5, text: 'row five' }] },
          d('p', { 'data-testid': 'extra' }, 'left'),
        ),
      ),
    );
    expect(byId('xConfirmAllSummary')!.getAttribute('role')).toBe('status');
    expect(byId('xConfirmAllBooked')!.textContent).toBe('Booked: 2.');
    expect([...byId('xConfirmAllRefused')!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['row four', 'row five']);
    expect(byId('xConfirmAllSummary')!.textContent).toContain('Not booked:');
    expect(byId('xConfirmAllRefused')!.compareDocumentPosition(byId('extra')!) & 4).toBe(4);
  });

  it('shows no refused list when nothing was refused', async () => {
    await act(async () => root.render(d(ConfirmAllSummary, { testIdPrefix: 'xConfirmAll', booked: 'Booked: 0.', refusedHead: 'Not booked:', refused: [] })));
    expect(byId('xConfirmAllRefused')).toBeNull();
    expect(byId('xConfirmAllSummary')!.textContent).toBe('Booked: 0.');
  });
});
