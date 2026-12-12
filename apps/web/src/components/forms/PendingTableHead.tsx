import { useT } from '../../i18n';
import { Th } from '../ui';

export function PendingTableHead() {
  const t = useT();
  return (
    <thead>
      <tr>
        <Th>{t('pendingColDate')}</Th>
        <Th>{t('pendingColTicker')}</Th>
        <Th>{t('pendingColSide')}</Th>
        <Th className="text-right">{t('pendingColQty')}</Th>
        <Th className="text-right">{t('pendingColPrice')}</Th>
        <Th className="text-right">{t('pendingColFee')}</Th>
        <Th>{t('pendingColBucket')}</Th>
        <Th>
          <span className="sr-only">{t('pendingColScreenshot')}</span>
        </Th>
        <Th>{t('pendingColDetected')}</Th>
        <Th className="sticky right-0 bg-card pl-3">{t('pendingColActions')}</Th>
      </tr>
    </thead>
  );
}
