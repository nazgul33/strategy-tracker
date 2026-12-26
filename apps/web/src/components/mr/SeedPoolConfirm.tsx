// Confirms the pool a seeded run is created with: its cash plus its holdings at cost.
import { seededPoolCents } from '@st/core';

import { centsUsd } from '../../format';
import { useT } from '../../i18n';
import { Modal } from '../Modal';
import { Button } from '../ui';

export interface SeedPoolFigures {
  poolCents: number;
  cashCents: number;
  costCents: number;
  enteredCents: number;
}

/** The figures of a seeded create, or null when the entered pool already equals the seeded pool. */
export function seedPoolFigures(
  seed: { cashCents: number; buckets: ReadonlyArray<{ shares: number; buyPrice: string }> },
  enteredCents: number,
): SeedPoolFigures | null {
  const { poolCents, costCents } = seededPoolCents(seed);
  return poolCents === enteredCents ? null : { poolCents, cashCents: seed.cashCents, costCents, enteredCents };
}

export function MrSeedPoolConfirm({
  figures,
  busy,
  onCreate,
  onCancel,
}: {
  figures: SeedPoolFigures;
  busy: boolean;
  onCreate: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  return (
    <Modal title={t('seedPoolTitle')} onClose={onCancel} dismissible={!busy}>
      <div className="space-y-4">
        <p className="text-sm">
          {t('seedPoolConfirm', {
            pool: centsUsd(figures.poolCents),
            cash: centsUsd(figures.cashCents),
            cost: centsUsd(figures.costCents),
            entered: centsUsd(figures.enteredCents),
          })}
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={onCancel} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button variant="primary" busy={busy} onClick={onCreate}>
            {t('create')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
