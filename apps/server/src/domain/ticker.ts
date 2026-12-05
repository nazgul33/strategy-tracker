// Tickers arrive from many places (DB rows, client query params, Yahoo bars);
// price_history keys must be canonical or the cache would fragment.
export function normTicker(t: unknown): string {
  return String(t).trim().toUpperCase().slice(0, 16)
}
