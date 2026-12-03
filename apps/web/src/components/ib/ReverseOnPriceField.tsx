// The price-trigger box of reverse mode the create form, the simulator's form and the settings dialog share.
import { useT } from '../../i18n';

export function ReverseOnPriceField({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const t = useT();
  return (
    <div>
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          data-testid="ibReverseOnPrice"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          className="mt-0.5 h-3.5 w-3.5 accent-primary"
        />
        {t('ib.reverseOnPriceLabel')}
      </label>
    </div>
  );
}
