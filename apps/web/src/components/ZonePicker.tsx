import { useState } from 'react';

import { useDisplayZone } from '../displayZone';
import { useT } from '../i18n';
import { searchZones, zoneNames } from '../zone';
import { Modal } from './Modal';
import { Field, Input } from './ui';

/** Every IANA zone of the browser behind a search field: a click, or Enter on the first match, makes it the display zone. */
export function ZonePicker({ onClose, names }: { onClose: () => void; names?: string[] }) {
  const t = useT();
  const { timeZone, setZone } = useDisplayZone();
  const [all] = useState(() => names ?? zoneNames());
  const [query, setQuery] = useState('');
  const found = searchZones(all, query);
  const choose = (name: string) => {
    setZone(name);
    onClose();
  };
  return (
    <Modal title={t('zone.pickTitle')} onClose={onClose}>
      <Field label={t('zone.search')}>
        <Input
          data-testid="zoneSearch"
          data-autofocus
          autoFocus
          type="search"
          autoComplete="off"
          className="w-full"
          placeholder={t('zone.search')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && found[0] !== undefined) {
              e.preventDefault();
              choose(found[0]);
            }
          }}
        />
      </Field>
      <div className="mt-2 max-h-[50vh] overflow-y-auto">
        {found.length === 0 ? (
          <p className="px-2 py-1 text-sm text-muted-foreground">{t('zone.none')}</p>
        ) : (
          found.map((name) => (
            <button
              key={name}
              type="button"
              data-zone={name}
              aria-current={name === timeZone ? 'true' : undefined}
              className={`block w-full rounded px-2 py-1 text-left text-sm hover:bg-muted ${name === timeZone ? 'bg-muted font-medium' : ''}`}
              onClick={() => choose(name)}
            >
              {name}
            </button>
          ))
        )}
      </div>
    </Modal>
  );
}
