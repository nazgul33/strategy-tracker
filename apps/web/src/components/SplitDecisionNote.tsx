import { useT } from '../i18n';
import { ErrorNote } from './ui';

/** What the last decision of either list said: it was decided already (409), or why it failed. One place for both lists. */
export function SplitDecisionNote({ decided, error }: { decided: boolean; error: string | null }) {
  const t = useT();
  return (
    <>
      {decided && <p data-decisions-note role="status" className="mb-2 text-sm text-warning">{t('settings.decisions.decided')}</p>}
      {error !== null && <ErrorNote message={error} />}
    </>
  );
}
