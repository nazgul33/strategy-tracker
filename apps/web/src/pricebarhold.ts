/** The factor with two decimals, a dot and no grouping, in either language: 500000 is `0.50`, 4000000 is `4.00`. */
export function factorText(factorPpm: number): string {
  const hundredths = Math.round(factorPpm / 10_000);
  return `${Math.floor(hundredths / 100)}.${String(hundredths % 100).padStart(2, '0')}`;
}
