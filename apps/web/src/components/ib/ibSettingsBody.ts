// The settings dialog's submit, out of the component: the field texts of the dialog become the body of the check and the save, or the
// catalog key (and its params) of the first thing wrong with them.
import type { IbSettingsDto, IbSplits } from '../../api.ib.types';
import { isPercentText, percentTextToPpm } from '../../gaps';
import { parseIbSettingsText, type IbSettingsText } from './ibText';
import { reverseFitsSplits, reverseInputText } from './reverseText';

/** The dialog's fields as the inputs hold them, the price-trigger box included. */
export type IbModalForm = IbSettingsText & { reverseOnPrice: boolean };

/** Only the settings the owner changed; the server keeps every one the body leaves out. */
export type IbSettingsBody = Partial<IbSettingsDto> & { costPpm?: number };

/** `unchanged`: the form holds what is stored, so nothing is posted. */
export type SettingsBodyResult = { body: IbSettingsBody } | { unchanged: true } | { errorKey: string; params?: Record<string, string | number> };

export function settingsBody(i: {
  form: IbModalForm;
  stored: IbSettingsDto;
  storedCostPpm: number;
  currentSplits: IbSplits;
  cost: string;
}): SettingsBodyResult {
  const { form, stored, storedCostPpm, currentSplits, cost } = i;
  // A value left as stored that the new split count cannot hold is named as such, before the generic range message.
  const storedTenths = stored.reverseAboveTenths;
  if (
    form.splits !== stored.splits &&
    typeof storedTenths === 'number' &&
    form.reverseAbove.trim() === reverseInputText(storedTenths) &&
    !reverseFitsSplits(storedTenths, form.splits)
  ) {
    return { errorKey: 'ib.invalidReverseAboveSplits', params: { value: reverseInputText(storedTenths), splits: form.splits } };
  }
  const parsed = parseIbSettingsText(form);
  if ('errorKey' in parsed) return { errorKey: parsed.errorKey };
  if (!isPercentText(cost.trim(), 3)) return { errorKey: 'runInvalidCostPpm' };
  // Each reverse key goes only when its field differs from the stored value (the threshold is null when emptied).
  const { reverseAboveTenths: typed, reverseOnPrice: _box, ...rest } = parsed.settings;
  const proposed = typed ?? null;
  const changed = proposed !== (stored.reverseAboveTenths ?? null);
  if (changed && proposed !== null && !reverseFitsSplits(proposed, currentSplits)) {
    return { errorKey: 'ib.invalidReverseAboveCycle', params: { splits: currentSplits } };
  }
  const boxChanged = form.reverseOnPrice !== (stored.reverseOnPrice ?? false);
  const typedCost = percentTextToPpm(cost.trim(), 3);
  const body: IbSettingsBody = {
    ...Object.fromEntries(Object.entries(rest).filter(([key, value]) => value !== stored[key as keyof IbSettingsDto])),
    ...(changed ? { reverseAboveTenths: proposed } : {}),
    ...(boxChanged ? { reverseOnPrice: form.reverseOnPrice } : {}),
    ...(typedCost !== storedCostPpm ? { costPpm: typedCost } : {}),
  };
  return Object.keys(body).length === 0 ? { unchanged: true } : { body };
}
