// MR Pending page: the waiting screenshot fills and open corrections of every mean-reversion run in one pending review, a head per run.
// `MrPendingReview` reads the view and runs its actions on its own.
import { useState } from 'react';
import { MrPendingReview } from '../components/forms/MrPendingReview';
import { UploadDialog } from '../components/forms/UploadDialog';
import { useMounted } from '../components/hooks';
import { Button, Card } from '../components/ui';
import { useT } from '../i18n';

export function PendingPage() {
  const t = useT();
  const [uploadOpen, setUploadOpen] = useState(false);
  const mounted = useMounted(); // only a counter is bumped here, so the guard saves nothing; kept like the other hosts
  // Bumped after an upload: the view is read again in place.
  const [refresh, setRefresh] = useState(0);
  // A press of "Confirm checked" runs: an upload would read the view again under it, so the button waits.
  const [pressing, setPressing] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{t('pendingPageTitle')}</h1>
        <Button data-testid="uploadScreenshot" variant="secondary" disabled={pressing} onClick={() => setUploadOpen(true)}>
          {t('upload.title')}
        </Button>
      </div>
      <Card>
        <MrPendingReview refreshKey={refresh} onBusyChange={setPressing} />
      </Card>
      {uploadOpen && (
        <UploadDialog
          target={{ strategy: 'mr' }}
          onClose={({ uploaded, goToPending }) => {
            if (!mounted.current) return;
            setUploadOpen(false);
            // "Go to pending" lands on this same page, so it refreshes like a plain close.
            if (uploaded || goToPending) setRefresh((r) => r + 1);
          }}
        />
      )}
    </div>
  );
}
