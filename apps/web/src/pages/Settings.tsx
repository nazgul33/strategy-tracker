import { useEffect, useState } from 'react';
import { splitCalendarApi } from '../api.splitcalendar';
import { AccountsSection } from '../components/broker/AccountsSection';
import { useAsync, useRefreshOnFocus } from '../components/hooks';
import { MarketSection } from '../components/settings/MarketSection';
import { SettingsMenu } from '../components/settings/SettingsMenu';
import { WaitingBanner, waitingCount } from '../components/settings/WaitingBanner';
import { TelegramSection } from '../components/settings/TelegramSection';
import { useSettingsForm } from '../components/settings/useSettingsForm';
import { VisionSection } from '../components/settings/VisionSection';
import { useSplitDecision } from '../components/useSplitDecision';
import { ErrorNote, SectionTitle, Spinner } from '../components/ui';
import { useT } from '../i18n';
import type { SettingsSection } from '../routes';
import type { SettingsGroup } from '../settingsdraft';

const SECTION_OF: Record<SettingsGroup, SettingsSection> = { vision: 'vision', telegram: 'telegram', tickers: 'market' };
const GROUPS = Object.keys(SECTION_OF) as SettingsGroup[];

/**
 * The frame of the four sections. It stays mounted when the address moves between them (no `key`), so typed values, a decision in
 * flight and the board's reads live here, not in a section.
 */
export function SettingsPage({ section }: { section: SettingsSection }) {
  const t = useT();
  // One counter for what the candle job and the split calendar show: a decision, a restart or a save reads both again.
  const [refresh, setRefresh] = useState(0);
  const onDecided = () => setRefresh((n) => n + 1);
  const form = useSettingsForm(onDecided);
  const board = useAsync(() => splitCalendarApi.board(), [refresh]);
  // a page left open while the candle job or the calendar read ran shows it when the window is looked at again
  useRefreshOnFocus(onDecided);
  // one request at a time for both lists, and one place for what it said
  const decision = useSplitDecision(onDecided);

  // a "saved" line belongs to the visit it was said in
  useEffect(() => form.clearNotices(), [section]);

  const unsaved = GROUPS.filter((g) => form.dirty(g)).map((g) => SECTION_OF[g]);
  const waiting = board.error || !board.data ? 0 : waitingCount(board.data);
  const needsSettings = section !== 'accounts';
  return (
    <div>
      <SectionTitle>{t('settingsTitle')}</SectionTitle>
      <div className="md:grid md:grid-cols-[11rem_minmax(0,1fr)] md:gap-8">
        <SettingsMenu current={section} unsaved={unsaved} waiting={waiting} />
        <div className="min-w-0">
          {section !== 'market' && <WaitingBanner count={waiting} />}
          {needsSettings && form.loading && !form.data ? <Spinner />
            : needsSettings && form.error ? <ErrorNote message={form.error} />
              : section === 'vision' ? <VisionSection form={form} />
                : section === 'telegram' ? <TelegramSection form={form} />
                  : section === 'market' ? <MarketSection form={form} board={board} decision={decision} refresh={refresh} onDecided={onDecided} />
                    : <AccountsSection />}
        </div>
      </div>
    </div>
  );
}
