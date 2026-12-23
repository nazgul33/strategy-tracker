import type { SettingsSection } from '../../routes';
import { useT } from '../../i18n';
import { Badge } from '../ui';
import { useWaitingText } from './WaitingBanner';

const ITEMS = [
  { section: 'vision', key: 'settings.menu.vision' },
  { section: 'telegram', key: 'settings.menu.telegram' },
  { section: 'market', key: 'settings.menu.market' },
  { section: 'accounts', key: 'settings.menu.accounts' },
] as const;

export function SettingsMenu({ current, unsaved, waiting }: { current: SettingsSection; unsaved: readonly SettingsSection[]; waiting: number }) {
  const t = useT();
  const waitingText = useWaitingText(waiting);
  return (
    <nav data-testid="settings-menu" aria-label={t('settings.menu.label')} className="mb-4 flex flex-wrap items-center gap-1 text-sm md:mb-0 md:flex-col md:items-stretch">
      {ITEMS.map((item) => (
        <a
          key={item.section}
          href={`#/settings/${item.section}`}
          aria-current={current === item.section ? 'page' : undefined}
          className={`flex items-center gap-2 rounded px-2 py-1 ${
            current === item.section ? 'font-medium text-foreground underline underline-offset-4' : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {t(item.key)}
          {unsaved.includes(item.section) && (
            <span data-testid={`settings-unsaved-${item.section}`}>
              <span aria-hidden className="inline-block h-2 w-2 rounded-full bg-warning" />
              <span className="sr-only">{t('settings.unsaved')}</span>
            </span>
          )}
          {item.section === 'market' && waiting > 0 && (
            <>
              <span data-testid="settings-waiting" aria-hidden><Badge tone="warning">{waiting}</Badge></span>
              <span className="sr-only">{waitingText}</span>
            </>
          )}
        </a>
      ))}
    </nav>
  );
}
