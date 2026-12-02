// An assumed day's orders with what is assumed for each; a run of ladder rows that are not filled is one line. Shared by the Pending tab
// and a simulated day.
import type { IbAssumedDayDto } from '../../api.ib.types';
import { useT } from '../../i18n';
import { TableWrap, Td, Th } from '../ui';
import { assumedOutcomeText, countText, foldAssumedRows } from './ibAssumedText';
import { IbOrderCells, IbOrderHeads } from './IbOrderTable';

export function IbAssumedDayTable({ day }: { day: IbAssumedDayDto }) {
  const t = useT();
  return (
    <TableWrap>
      <thead>
        <tr>
          <IbOrderHeads />
          <Th>{t('orderColStatus')}</Th>
        </tr>
      </thead>
      <tbody>
        {foldAssumedRows(day.rows).map((line, i) =>
          'folded' in line ? (
            <tr key={i} data-testid="ibAssumedFold">
              <Td colSpan={6} className="text-muted-foreground">
                {countText(t, 'ib.assumed.ladderNotFilled', line.folded)}
              </Td>
            </tr>
          ) : (
            <tr key={i} data-testid="ibAssumedRow">
              <IbOrderCells order={line.row} />
              <Td>{assumedOutcomeText(t, line.row)}</Td>
            </tr>
          ),
        )}
      </tbody>
    </TableWrap>
  );
}
