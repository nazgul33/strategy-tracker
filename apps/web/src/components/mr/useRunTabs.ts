// The run page's tabs: which one is shown, what a change of it starts over, and when the page scrolls to the tab bar.
import { useEffect, useRef, useState } from 'react';

import { mrRunHash, type MrRunTab } from '../../routes';
import { replaceHash } from '../hooks';

const topbarHeight = () => parseFloat(document.documentElement.style.getPropertyValue('--topbar-h')) || 0;

/** The bar's top is at the top bar's bottom edge, or above it at the very end of the page; 1px for fractional heights. */
const isStuck = (bar: HTMLElement) => bar.getBoundingClientRect().top <= topbarHeight() + 1;

export function useMrRunTabs({
  id,
  addressTab,
  highlightNoticeId,
  shown,
  reload,
  onAddressChange,
}: {
  id: number;
  addressTab: MrRunTab | undefined;
  highlightNoticeId: number | undefined;
  /** The run is on screen, so the tab bar is too. */
  shown: boolean;
  reload: () => Promise<void>;
  /** Called during the render that sees a new tab or notice. */
  onAddressChange: () => void;
}) {
  const tab = addressTab ?? 'orders';
  const [panelKey, setPanelKey] = useState(0);
  const [tabKey, setTabKey] = useState(0);
  const barRef = useRef<HTMLDivElement>(null);
  // An empty element just before the bar. A stuck bar is not at its natural place; this one always is.
  const markRef = useRef<HTMLDivElement>(null);

  const rereadPanels = () => setPanelKey((k) => k + 1); // remount the self-fetching panels so they re-read
  const startPanelsOver = () => {
    rereadPanels();
    setTabKey((k) => k + 1);
  };

  // The address picks the tab and the notice. A change starts the panels over during this render, not in an effect, so that a
  // newly shown panel mounts (and reads) once; the run is read again after it.
  const address = `${tab}:${highlightNoticeId ?? ''}`;
  const [drawnAddress, setDrawnAddress] = useState(address);
  if (drawnAddress !== address) {
    setDrawnAddress(address);
    startPanelsOver();
    onAddressChange();
  }
  const readAddress = useRef(address);
  useEffect(() => {
    if (readAddress.current === address) return;
    readAddress.current = address;
    void reload();
  }, [address, reload]);

  const scrollToBar = () => markRef.current?.scrollIntoView({ block: 'start' });

  // The tab the scroll rules have dealt with. null: a scroll is owed if the address names a tab (before the run is first shown, and after `goToTab`).
  const settledTab = useRef<MrRunTab | null>(null);
  // Bumped by `goToTab`, which may leave the tab as it is.
  const [sent, setSent] = useState(0);
  // Not a layout effect: a dialog the same change closes hands focus back in its cleanup, which scrolls to its button.
  useEffect(() => {
    if (!shown) return;
    const scroll = settledTab.current === null ? addressTab !== undefined : settledTab.current !== tab;
    settledTab.current = tab;
    if (scroll) scrollToBar();
  }, [shown, tab, sent]);

  const selectTab = (next: MrRunTab) => {
    // A click is decided here, on where the bar is now; the address it writes is then no change from outside.
    settledTab.current = next;
    if (barRef.current && isStuck(barRef.current)) scrollToBar();
    // A click that leaves tab and notice as they are changes no prop, so it starts over here.
    if (next === tab && highlightNoticeId === undefined) {
      startPanelsOver();
      void reload();
    }
    replaceHash(mrRunHash(id, next));
  };

  /** A move to a tab from outside the tab bar: it scrolls to the bar as a change of the address does, stuck or not. */
  const goToTab = (next: MrRunTab) => {
    settledTab.current = null;
    setSent((n) => n + 1);
    if (next !== tab) replaceHash(mrRunHash(id, next));
  };

  return { tab, panelKey, tabKey, rereadPanels, selectTab, goToTab, barRef, markRef };
}
