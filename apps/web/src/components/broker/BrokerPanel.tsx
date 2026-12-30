// The Broker card of an account run's page (MR, VR and IB alike): the account, the automation level and the live connection as text, the
// routing asks, then the orders at the broker and the reservations. The level is not chosen here, and no order is placed or cancelled here.
import type { ReactNode } from 'react';

import type { RunBrokerDto } from '../../api.runBroker.types';
import { useT } from '../../i18n';
import { Badge, Card, SectionTitle } from '../ui';
import { BrokerAskList } from './BrokerAskList';
import { BrokerOrderList, BrokerReservationList } from './BrokerOrderList';
import { brokerAccountText, liveTone } from './brokerPanelText';

function Fact({ testId, label, children }: { testId: string; label: string; children: ReactNode }) {
  return (
    <div data-testid={testId}>
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="flex min-h-5 items-center text-sm font-medium">{children}</dd>
    </div>
  );
}

/** `onChanged`: an ask was answered or refused, so the page reads the broker, the run and what waits in Pending again. */
export function BrokerPanel({ runId, broker, onChanged }: { runId: number; broker: RunBrokerDto; onChanged: () => void | Promise<unknown> }) {
  const t = useT();
  return (
    <Card>
      <div data-testid="brokerPanel" className="space-y-4">
        <div>
          <SectionTitle>{t('broker.panel.title')}</SectionTitle>
          <dl className="flex flex-wrap gap-x-8 gap-y-2">
            <Fact testId="brokerPanelAccount" label={t('broker.panel.account')}>
              {brokerAccountText(broker.account, t)}
            </Fact>
            <Fact testId="brokerPanelLevel" label={t('broker.panel.level')}>
              {t(`broker.level.${broker.level}`)}
            </Fact>
            <Fact testId="brokerPanelLive" label={t('broker.panel.live')}>
              <Badge tone={liveTone(broker.live)}>{t(`broker.live.${broker.live}`)}</Badge>
            </Fact>
          </dl>
        </div>
        <BrokerAskList runId={runId} asks={broker.asks} onChanged={onChanged} />
        <div className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          <BrokerOrderList orders={broker.orders} day={broker.day} />
          <BrokerReservationList reservations={broker.reservations} />
        </div>
      </div>
    </Card>
  );
}
