import { useDisplayZone } from '../displayZone';
import { useT } from '../i18n';
import { localZone, zoneLabel } from '../zone';

const PICK = 'pick';
const FIXED = ['utc', 'local', 'ny'];

/** The top bar's display zone control: UTC, the browser's zone, New York, the chosen IANA zone, and "Choose a zone…",
 * which asks for the picker through `onChoose` and never becomes the value. */
export function ZoneSelect({ onChoose, local = localZone(), at = new Date() }: { onChoose: () => void; local?: string; at?: Date }) {
  const t = useT();
  const { zone, setZone } = useDisplayZone();
  const label = (value: string) => zoneLabel(value, t, local, at);
  return (
    <select
      data-testid="zoneSelect"
      aria-label={t('zone.label')}
      title={t('zone.hint')}
      value={zone}
      className="max-w-[10rem] truncate rounded border border-border bg-background px-2 py-1 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
      onChange={(e) => {
        if (e.target.value === PICK) onChoose();
        else setZone(e.target.value);
      }}
    >
      {[...FIXED, ...(FIXED.includes(zone) ? [] : [zone])].map((value) => (
        <option key={value} value={value}>
          {label(value)}
        </option>
      ))}
      <option value={PICK}>{t('zone.choose')}</option>
    </select>
  );
}
