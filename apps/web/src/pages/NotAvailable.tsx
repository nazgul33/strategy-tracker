import { useT } from '../i18n';

const SECTION_KEY = { pending: 'navPending', visionReview: 'navVisionReview', sim: 'navSim' } as const;
const STRATEGY_KEY = { vr: 'navVr', ib: 'navIb' } as const;

export function NotAvailablePage({
  strategy,
  section,
}: {
  strategy: 'vr' | 'ib';
  section: 'pending' | 'visionReview' | 'sim';
}) {
  const t = useT();
  const screen = t(SECTION_KEY[section]);
  return (
    <div data-testid="notAvailable" className="space-y-2">
      <h1 className="text-xl font-semibold">{screen}</h1>
      <p className="text-sm text-muted-foreground">{t('unavailable.body', { screen, strategy: t(STRATEGY_KEY[strategy]) })}</p>
    </div>
  );
}
