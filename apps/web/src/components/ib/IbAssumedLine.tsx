// One editable fill of the "Edit and book" dialog: side, shares, price, fee, order kind and its remove button.
import type { IbSide } from '../../api.ib.types';
import { autoFeeUsd } from '../../autofee';
import { useT } from '../../i18n';
import { limitDecimals } from '../../usd';
import { Button, Input, Select, Td } from '../ui';
import { IB_ORDER_KINDS } from './ibEntryText';
import type { IbFillField } from './ibFillChecks';
import { rowKindText } from './ibText';

export interface IbAssumedLineState {
  id: number;
  side: IbSide;
  shares: string;
  price: string;
  fee: string;
  /**
   * The owner edited the fee field, an emptied field too: it stays as it is (empty is sent as no
   * fee, and the server books the automatic one); until then the fee follows the shares and the price.
   */
  feeTouched: boolean;
  orderKind: string;
  /** The line is for a limit order: the server counts those before the close fills, and so does the list. */
  limit: boolean;
  /** The "Filled after the close" box: ticked when the line's order was judged to fill after the close. Sent only while the box is shown. */
  afterClose: boolean;
  /** The order of the day's list (its `book`) this line stands for: ticked or filled as likely. */
  bookIndex?: number;
}

/** The fields the owner edits. */
export type IbAssumedLineText = Pick<IbAssumedLineState, 'side' | 'shares' | 'price' | 'fee' | 'orderKind'>;

export interface IbAssumedLineProps {
  line: IbAssumedLineState;
  /** The line's place in the list: the suffix of its test ids. */
  index: number;
  /** The fee rate of the line's cycle: the automatic fee shown as the placeholder of an empty fee. */
  costPpm: number;
  /** The field of the line that failed a client check, which is marked; the line itself is tinted. */
  invalid: IbFillField | null;
  /** The run's take-profit is `normal`: a line of kind take-profit has the "Filled after the close" box. */
  afterCloseBox: boolean;
  onChange: (patch: Partial<IbAssumedLineText>) => void;
  onAfterClose: (checked: boolean) => void;
  onRemove: () => void;
}

export function IbAssumedLine({ line, index, costPpm, invalid, afterCloseBox, onChange, onAfterClose, onRemove }: IbAssumedLineProps) {
  const t = useT();
  const auto = autoFeeUsd(line.shares, line.price, costPpm);
  return (
    <tr data-testid="ibAssumedLine" className={invalid !== null ? 'bg-destructive/10' : undefined}>
      <Td>
        <Select
          data-testid={`ibAssumedSide-${index}`}
          aria-label={t('manualSide')}
          value={line.side}
          onChange={(e) => onChange({ side: e.target.value as IbSide })}
        >
          <option value="buy">{t('orderSideBuy')}</option>
          <option value="sell">{t('orderSideSell')}</option>
        </Select>
      </Td>
      <Td>
        <Input
          data-testid={`ibAssumedShares-${index}`}
          aria-label={t('manualQty')}
          className="w-20"
          value={line.shares}
          onChange={(e) => onChange({ shares: e.target.value })}
          inputMode="numeric"
          invalid={invalid === 'shares'}
          required
        />
      </Td>
      <Td>
        <Input
          data-testid={`ibAssumedPrice-${index}`}
          aria-label={t('manualPrice')}
          className="w-28"
          value={line.price}
          onChange={(e) => onChange({ price: limitDecimals(e.target.value, line.price) })}
          inputMode="decimal"
          invalid={invalid === 'price'}
          required
        />
      </Td>
      <Td>
        <Input
          data-testid={`ibAssumedFee-${index}`}
          aria-label={t('manualFee')}
          className="w-20"
          value={line.fee}
          onChange={(e) => {
            const fee = limitDecimals(e.target.value, line.fee);
            if (fee !== line.fee) onChange({ fee });
          }}
          inputMode="decimal"
          placeholder={auto === '' ? t('pendingFeeAuto') : t('pendingFeeAutoPlaceholder', { fee: auto })}
          invalid={invalid === 'fee'}
        />
      </Td>
      <Td>
        <Select
          data-testid={`ibAssumedKind-${index}`}
          aria-label={t('ib.fill.kind')}
          value={line.orderKind}
          onChange={(e) => onChange({ orderKind: e.target.value })}
        >
          <option value="">{t('ib.fill.kindNone')}</option>
          {IB_ORDER_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {rowKindText(t, kind)}
            </option>
          ))}
        </Select>
        {afterCloseBox && line.orderKind === 'take-profit' && (
          <label className="mt-1 flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              data-testid={`ibAssumedAfterClose-${index}`}
              checked={line.afterClose}
              onChange={(e) => onAfterClose(e.target.checked)}
            />
            {t('ib.fill.afterClose')}
          </label>
        )}
      </Td>
      <Td className="text-right">
        <Button data-testid={`ibAssumedRemove-${index}`} aria-label={t('ib.assumed.removeLine', { n: index + 1 })} onClick={onRemove}>
          {t('dialog.delete')}
        </Button>
      </Td>
    </tr>
  );
}
