// The day's other fills a cycle-end warning books with the sale: the owner's rows as typed, and the request body they make.
import type { IbSettleFillInput } from '../../api.ib.assumed.types';
import type { IbSide, IbTakeProfitType } from '../../api.ib.types';
import type { Translate } from '../../errortext';
import { ibFillChecks } from './ibFillChecks';

/** One row of the warning's form, as typed. */
export interface IbAlsoRow {
  /** Names the row for React: stays with the row when another is removed. */
  key: number;
  side: IbSide;
  shares: string;
  price: string;
  fee: string;
  orderKind: string;
  afterClose: boolean;
}

/** What Accept hands the write: the rows (to show again when the warning is asked again) and the fills they make. */
export interface IbAlsoPick {
  rows: IbAlsoRow[];
  fills: IbSettleFillInput[];
}

/**
 * What a caller offers the warning: the day of the write (the rows are dated as it is, so the warning offers them only when that is the day before the
 * cycle's end), the run's take-profit type (only a `normal` run has the after-close box) and the rows to start from.
 */
export interface IbAlsoOffer {
  day: string;
  takeProfitType: IbTakeProfitType;
  initial?: IbAlsoRow[];
}

let nextKey = 0;

export const blankAlsoRow = (): IbAlsoRow => ({ key: (nextKey += 1), side: 'buy', shares: '', price: '', fee: '', orderKind: '', afterClose: false });

/** The box shows for a take-profit of a run whose take-profit is `normal`, as in the fill dialog. */
export const alsoHasBox = (row: Pick<IbAlsoRow, 'orderKind'>, takeProfitType: IbTakeProfitType): boolean => takeProfitType === 'normal' && row.orderKind === 'take-profit';

/** The fills the rows make, with the client checks of a typed fill (`ibFillChecks`; the date is the day's, the server dates them as the sale), or the first failed check's message. */
export function alsoFillsOf(t: Translate, rows: IbAlsoRow[], day: string, takeProfitType: IbTakeProfitType): { value: IbAlsoPick } | { error: string } {
  const fills: IbSettleFillInput[] = [];
  for (const row of rows) {
    const checked = ibFillChecks(t, { ...row, filledOn: day });
    if ('error' in checked) return { error: checked.error };
    const { filledOn: _filledOn, ...fill } = checked.value;
    if (row.orderKind !== '') fill.orderKind = row.orderKind;
    if (alsoHasBox(row, takeProfitType)) fill.afterClose = row.afterClose;
    fills.push(fill);
  }
  return { value: { rows, fills } };
}
