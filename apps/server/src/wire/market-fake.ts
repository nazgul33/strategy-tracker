export const YAHOO_ORIGIN = 'https://query1.finance.yahoo.com/';
export const NASDAQ_ORIGIN = 'https://api.nasdaq.com/';

/** The fake market's address for a Yahoo or Nasdaq URL, with path and query kept; null for any other URL. */
export function fakeTarget(url: string, base: string): string | null {
  if (url.startsWith(YAHOO_ORIGIN)) return `${base}/yahoo/${url.slice(YAHOO_ORIGIN.length)}`;
  if (url.startsWith(NASDAQ_ORIGIN)) return `${base}/nasdaq/${url.slice(NASDAQ_ORIGIN.length)}`;
  return null;
}

export function marketFakeFetch(base: string, original: typeof fetch): typeof fetch {
  const root = base.replace(/\/+$/, '');
  return ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const target = fakeTarget(url, root);
    if (target === null) return original(input, init);
    if (input instanceof Request) return original(new Request(target, input), init);
    return original(target, init);
  }) as typeof fetch;
}

export function installMarketFake(base: string | null, log: (line: string) => void = console.log): void {
  if (base === null) return;
  globalThis.fetch = marketFakeFetch(base, globalThis.fetch);
  log(`[main] market requests go to the fake market at ${base}`);
}
