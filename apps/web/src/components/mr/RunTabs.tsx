import { useT } from '../../i18n';
import type { MrRunTab } from '../../routes';

const TABS: { id: MrRunTab; labelKey: string }[] = [
  { id: 'orders', labelKey: 'tabOrders' },
  { id: 'pending', labelKey: 'tabPending' },
  { id: 'fills', labelKey: 'tabFills' },
  { id: 'history', labelKey: 'tabHistory' },
  { id: 'notifications', labelKey: 'tabNotifications' },
];

export function MrRunTabBar({ tab, onSelect }: { tab: MrRunTab; onSelect: (next: MrRunTab) => void }) {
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
