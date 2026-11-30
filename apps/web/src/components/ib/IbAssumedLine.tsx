// One editable fill of the "Edit and book" dialog: side, shares, price, fee, order kind and its remove button.
import type { IbSide } from '../../api.ib.types';
import { useT } from '../../i18n';
import { Button, Input, Select, Td } from '../ui';
import { IB_ORDER_KINDS } from './ibEntryText';
import { rowKindText } from './ibText';

export interface IbAssumedLineState {
  id: number;
  side: IbSide;
  shares: string;
  price: string;
  fee: string;
  /** A typed fee stays; until then the fee follows the shares and the price. */
  feeTouched: boolean;
  orderKind: string;
  /** The line is for a limit order: the server counts those before the close fills, and so does the list. */
  limit: boolean;
  /** The uncertain order this line was ticked from. */
  uncertain?: number;
}

/** The fields the owner edits. */
export type IbAssumedLineText = Pick<IbAssumedLineState, 'side' | 'shares' | 'price' | 'fee' | 'orderKind'>;

export interface IbAssumedLineProps {
  line: IbAssumedLineState;
  /** The line's place in the list: the suffix of its test ids. */
  index: number;
  /** The line failed a client check: its fields are marked. */
  invalid: boolean;
  onChange: (patch: Partial<IbAssumedLineText>) => void;
  onRemove: () => void;
}

export function IbAssumedLine({ line, index, invalid, onChange, onRemove }: IbAssumedLineProps) {
  const t = useT();
  return (
    <tr data-testid="ibAssumedLine" className={invalid ? 'bg-destructive/10' : undefined}>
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
          invalid={invalid}
          required
        />
      </Td>
      <Td>
        <Input
          data-testid={`ibAssumedPrice-${index}`}
          aria-label={t('manualPrice')}
          className="w-28"
          value={line.price}
          onChange={(e) => onChange({ price: e.target.value })}
          inputMode="decimal"
          invalid={invalid}
          required
        />
      </Td>
      <Td>
        <Input
          data-testid={`ibAssumedFee-${index}`}
          aria-label={t('manualFee')}
          className="w-20"
          value={line.fee}
          onChange={(e) => onChange({ fee: e.target.value })}
          inputMode="decimal"
          invalid={invalid}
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
      </Td>
      <Td className="text-right">
        <Button data-testid={`ibAssumedRemove-${index}`} onClick={onRemove}>
          {t('dialog.delete')}
        </Button>
      </Td>
    </tr>
  );
}
