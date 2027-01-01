// The question of the settings dialog when the save changes the mode: now, from the next trading day (only when the check says that defers the
// flip), or cancel. With today's close orders fixed there is no day to choose: one line says from when, another that the mode asked about is a
// forecast, and the save is confirmed or cancelled.
import type { IbSettingsCheckDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { Button } from '../ui';
import type { IbSettingsBody } from './ibSettingsBody';
import { reverseInputText } from './reverseText';

type Wording = 'ib.reverseChoice.enters' | 'ib.reverseChoice.leaves' | 'ib.reverseChoice.entersSettings' | 'ib.reverseChoice.leavesSettings';

/**
 * The threshold is named only when it alone caused the flip: the check says that dating the change the next trading day avoids it
 * (`deferrable`) and the save does not carry the price-trigger box. Otherwise the new settings as a whole did.
 */
export function reverseChoiceWording(check: IbSettingsCheckDto, body: Partial<IbSettingsBody>): Wording {
  const byThreshold = check.deferrable === true && !('reverseOnPrice' in body);
  if (check.flip === 'enters') return byThreshold ? 'ib.reverseChoice.enters' : 'ib.reverseChoice.entersSettings';
  return byThreshold ? 'ib.reverseChoice.leaves' : 'ib.reverseChoice.leavesSettings';
}

export function IbReverseChoice({
  check,
  body,
  busy,
  onNow,
  onNext,
  onSave,
  onCancel,
}: {
  check: IbSettingsCheckDto;
  /** The save's body, which says whether the price-trigger box is part of it. */
  body: Partial<IbSettingsBody>;
  busy: boolean;
  onNow: () => void;
  onNext: () => void;
  /** The save offered when the check says `closeFixed`: sent as "now", so that the answer says what became of today's orders. */
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const enters = check.flip === 'enters';
  return (
    <div className="space-y-3" data-testid="ibReverseChoice">
      <p className="text-sm">
        {t(reverseChoiceWording(check, body), {
          value: reverseInputText(check.aboveTenths),
          date: check.date,
          t: check.t,
        })}
      </p>
      {check.closeFixed && (
        <>
          <p className="text-sm">{t('ib.reverseFixedDay', { date: check.date })}</p>
          <p className="text-sm text-muted-foreground">{t('ib.reverseFixedDayForecast')}</p>
        </>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button disabled={busy} data-testid="ibReverseCancel" onClick={onCancel}>
          {t('cancel')}
        </Button>
        {check.deferrable === true && (
          <Button disabled={busy} data-testid="ibReverseNext" onClick={onNext}>
            {t('ib.reverseChoice.next')}
          </Button>
        )}
        {check.closeFixed ? (
          <Button variant="primary" disabled={busy} data-testid="ibReverseSave" onClick={onSave}>
            {t('save')}
          </Button>
        ) : (
          <Button variant="primary" disabled={busy} data-testid="ibReverseNow" onClick={onNow}>
            {t(enters ? 'ib.reverseChoice.nowEnter' : 'ib.reverseChoice.nowLeave')}
          </Button>
        )}
      </div>
    </div>
  );
}
