// A table of simulated days, in the order given: the shared day table (`IbCycleDayTable`) with the simulator's words and test ids
// (`ibSimDay-<date>`, `ibSimDayDetail-<date>`, `ibSimDayMore-<key>`, `ibSimDayCount-<key>`).
import type { ReactNode } from 'react';

import type { IbSimDayDto } from '../../../api.ib.sim.types';
import { useT } from '../../../i18n';
import { DAY_PAGE, IbCycleDayTable, type IbCycleDayPaging } from '../cycles/IbCycleDayTable';
import { simFilledText } from './ibSimText';

/** The days a page of a cycle holds. */
export const SIM_DAY_PAGE = DAY_PAGE;

export type IbSimDayPaging = IbCycleDayPaging;

export interface IbSimDayTableProps {
  days: readonly IbSimDayDto[];
  total: number;
  paging: IbSimDayPaging;
  renderDetail: (day: IbSimDayDto) => ReactNode;
}

export function IbSimDayTable({ days, total, paging, renderDetail }: IbSimDayTableProps) {
  const t = useT();
  return <IbCycleDayTable idPrefix="ibSim" days={days} total={total} paging={paging} filledText={(day) => simFilledText(t, day)} renderDetail={renderDetail} />;
}
