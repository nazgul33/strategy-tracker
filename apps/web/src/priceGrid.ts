// Price-level grid math for the Run-detail price chart: the dotted horizontal
// lines sit at "nice" round price steps — the 1-2-5 ladder ($0.1, $0.2, $0.5,
// $1, $2, $5, $10, $20, ...) — chosen from the closes' range so the chart shows
// a few levels whatever the price or its fluctuations. Pure myriadths in,
// multiples of the chosen step out; the chart maps them to pixels.

/** The 1-2-5 ladder step that covers `spanDollars` with about five levels. */
function niceStepDollars(spanDollars: number): number {
  const rough = spanDollars / 5;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const coeff = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  return coeff * mag;
}

/**
 * Multiples of a nice step within [min, max] (myriadths), ascending. Empty when
 * the range has no width, or when the step would be finer than one myriadth
 * (a range narrower than $0.0001 — no whole level fits to draw).
 */
export function priceGridLevels(min: bigint, max: bigint): bigint[] {
  const span = max - min;
  if (span <= 0n) return [];
  const step = BigInt(Math.round(niceStepDollars(Number(span) / 10_000) * 10_000));
  if (step <= 0n) return [];
  const levels: bigint[] = [];
  for (let v = ((min + step - 1n) / step) * step; v <= max; v += step) levels.push(v);
  return levels;
}
