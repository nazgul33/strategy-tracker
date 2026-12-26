import { useT } from '../../i18n';

export type RunTab = 'orders' | 'pending' | 'fills' | 'history' | 'notifications';

const TABS: { id: RunTab; labelKey: string }[] = [
  { id: 'orders', labelKey: 'tabOrders' },
  { id: 'pending', labelKey: 'tabPending' },
  { id: 'fills', labelKey: 'tabFills' },
  { id: 'history', labelKey: 'tabHistory' },
  { id: 'notifications', labelKey: 'tabNotifications' },
];

export function MrRunTabBar({ tab, onSelect }: { tab: RunTab; onSelect: (next: RunTab) => void }) {
  const t = useT();
  return (
    <div className="flex flex-wrap gap-1">
      {TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelect(item.id)}
          className={`rounded px-3 py-1.5 text-sm font-medium ${
            tab === item.id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
          }`}
        >
          {t(item.labelKey)}
        </button>
      ))}
    </div>
  );
}
