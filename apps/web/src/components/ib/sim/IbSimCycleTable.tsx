// The cycles of a simulation, oldest first: the shared cycle table (`IbCycleTable`) with the simulator's reads, words and test ids
// (`ibSimCycle-<seq>` and the like). An opened cycle shows its days, ten at a time (`IbCycleDayTable`).
import { useRef } from 'react';

import type { IbSimApi } from '../../../api.ib.sim';
import type { IbSimCycleDto, IbSimDayDetailDto, IbSimDayDto } from '../../../api.ib.sim.types';
import { centsUsd, costPercentText } from '../../../format';
import { useT } from '../../../i18n';
import { Badge } from '../../ui';
import { IbCycleTable } from '../cycles/IbCycleTable';
import { ppmPercent } from '../ibText';
import { IbSimDayDetail } from './IbSimDayDetail';
import { ibSimFailure } from './ibSimErrors';
import { simFilledText } from './ibSimText';

export interface IbSimCycleTableProps {
  simId: number;
  cycles: readonly IbSimCycleDto[];
  sims: Pick<IbSimApi, 'days' | 'day'>;
}

export function IbSimCycleTable({ simId, cycles, sims }: IbSimCycleTableProps) {
  const t = useT();
  const dayReads = useRef(new Map<string, Promise<IbSimDayDetailDto>>());

  const readDay = (date: string): Promise<IbSimDayDetailDto> => {
    let read = dayReads.current.get(date);
    if (read === undefined) {
      read = sims.day(simId, date);
      read.catch(() => dayReads.current.delete(date));
      dayReads.current.set(date, read);
    }
    return read;
  };

  return (
    <IbCycleTable<IbSimCycleDto, IbSimDayDto>
      idPrefix="ibSim"
      cycles={cycles}
      loadDays={(seq, offset, limit) => sims.days(simId, seq, offset, limit)}
      failureText={(err) => ibSimFailure(t, err).text}
      badge={(c) => (c.ended ? null : <Badge tone="neutral">{t('ib.sim.openAtEnd')}</Badge>)}
      resultNote={(c) => (c.ended ? null : t('ib.sim.atLastClose'))}
      cycleLine={(c) =>
        t('ib.sim.cycleLine', {
          surplus: centsUsd(c.surplusCents),
          splits: c.splits,
          volatility: ppmPercent(c.volatilityPpm),
          fee: costPercentText(c.costPpm),
        })
      }
      day={{ filledText: (day) => simFilledText(t, day), renderDetail: (day) => <IbSimDayDetail day={day} read={readDay} /> }}
    />
  );
}
