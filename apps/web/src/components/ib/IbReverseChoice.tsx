// The question of the settings dialog when the new reverse threshold changes today's mode: now (and resend), from the next trading day, or cancel.
import type { IbSettingsCheckDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { Button } from '../ui';
import { reverseInputText } from './reverseText';

export function IbReverseChoice({
  check,
  busy,
  onNow,
  onNext,
  onCancel,
}: {
  check: IbSettingsCheckDto;
  busy: boolean;
  onNow: () => void;
  onNext: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const enters = check.flip === 'enters';
  return (
    <div className="space-y-3" data-testid="ibReverseChoice">
      <p className="text-sm">
        {t(enters ? 'ib.reverseChoice.enters' : 'ib.reverseChoice.leaves', {
          value: reverseInputText(check.aboveTenths),
          date: check.date,
          t: check.t,
        })}
      </p>
      <div className="flex flex-wrap justify-end gap-2">
        <Button disabled={busy} data-testid="ibReverseCancel" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button disabled={busy} data-testid="ibReverseNext" onClick={onNext}>
          {t('ib.reverseChoice.next')}
        </Button>
        <Button variant="primary" disabled={busy} data-testid="ibReverseNow" onClick={onNow}>
          {t(enters ? 'ib.reverseChoice.nowEnter' : 'ib.reverseChoice.nowLeave')}
        </Button>
      </div>
    </div>
  );
}
