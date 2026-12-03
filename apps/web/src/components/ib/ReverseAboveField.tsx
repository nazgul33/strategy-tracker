// The reverse-mode threshold field the create form, the simulator's form and the settings dialog share; empty means splits − 1.
import type { IbSplits } from '../../api.ib.types';
import { useT } from '../../i18n';
import { Field, Input } from '../ui';
import { reverseInputText } from './reverseText';

export function ReverseAboveField({ value, onChange, splits }: { value: string; onChange: (v: string) => void; splits: IbSplits }) {
  const t = useT();
  return (
    <Field label={t('ib.reverseAboveLabel')} hint={t('ib.reverseAboveHint')}>
      <Input
        data-testid="ibReverseAboveInput"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="decimal"
        placeholder={reverseInputText((splits - 1) * 10)}
      />
    </Field>
  );
}
