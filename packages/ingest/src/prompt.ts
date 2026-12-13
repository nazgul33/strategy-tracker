import { createHash } from 'node:crypto';

export const MPOP_FILL_EXTRACTION_PROMPT = `You are extracting trade fills from a Samsung Securities (삼성증권) mPOP overseas-stock execution history (해외주식매매내역) screenshot. It is either a 당일체결 (single-day) or a 기간체결 (date-range) view.

The screenshot is a WIDE table: one row per order, columns include:
종목코드 (ticker) · 주문수량 (ordered shares) · 체결수량 (executed shares) · 미체결수량 (remaining shares) · 주문구분 (order type, e.g. "매수 보통", "매수/LOC", "매도 LOO") · 주문단가 (order price) · 체결단가 (executed price) · 주문시간 (time of day only, e.g. "22:00:25" — never a date). A 기간체결 table instead starts with a date column of two lines per row: the header shows 매매일 over 결제일, and each row shows the TRADE date (매매일; also labeled 체결일 / 주문일 / "Trade Date") on its first line and the SETTLEMENT date (결제일; also labeled 정산일 / "Settlement Date") on the line under it.

Output ONE fill per table row that has 체결수량 > 0:
- side: "buy" if 주문구분 contains 매수, "sell" if it contains 매도. Ignore the rest of the 주문구분 text (보통, LOO, 지정가, …).
- ticker: the symbol from 종목코드 WITHOUT the exchange suffix: a 기간체결 table shows "SOXL.N" — output "SOXL" (drop the ".N" / ".O" / ".A" exchange code; e.g. "BRK.B" keeps its ".B").
- shares: 체결수량 ONLY — never 주문수량 or 미체결수량.
- price: 체결단가 ONLY — NEVER 주문단가; they often differ (e.g. ordered 42.8400 but executed 56.8600).
- If 체결수량 is 0 or blank, that order has NOT been executed: skip the row entirely.
- Rows may repeat the same ticker at different prices: emit one fill per row.
- Numbers may use thousands separators ("1,268") and up to 4 decimals ("77.7300"): emit them without commas.
- fee: include ONLY if the screenshot explicitly shows a fee (수수료/제비용); otherwise omit.
- orderType: the 주문구분 text of the row, copied EXACTLY as shown, e.g. "매도/보통(지정가)", "매도/STOP(시장가)", "매도/STOP(지정가)", "매도/LOC", "정정(매도)". Keep the parentheses and slashes; an amended order shows "정정(매도)" or "정정(매수)".
- orderPrice: the 주문단가 of the row (the price the order was placed at, NOT 체결단가), e.g. "64.0700". A market order may show "0.0000": copy it as is.
- orderedShares: the 주문수량 of the row (NOT 체결수량).
- orderTime: the 주문시간 of the row as "HH:MM:SS" (24-hour, two digits each, e.g. "22:00:25"), the time of day only, never a date.
- Omit orderType, orderPrice, orderedShares and orderTime when their column is not in the table. The 기간체결 view has a 주문구분 column that shows only a bare "매수" or "매도": copy it as shown into orderType, and omit orderPrice and orderedShares there because that view has no 주문단가 or 주문수량 column. Omit orderTime too when there is no 주문시간 column. Never guess them.
- date: the TRADE date of each fill, as "YYYY-MM-DD".
  - 당일체결 (single-day) view: rows carry no date — take the 일자 (date) field in the top filter bar (e.g. "일자 2026-11-13"). It is usually already "YYYY-MM-DD": copy it verbatim and use the SAME date for every fill.
  - 기간체결 (date-range) view: each row carries its own dates — use the row's TRADE date, the 매매일 (체결일 / 주문일 / "Trade Date"), the upper of the two dates of the row. NEVER output the SETTLEMENT date, the 결제일 (정산일 / "Settlement Date") under it: it is a later, different date. If a row shows two dates and the labels are unclear, the trade date is the EARLIER one. Ignore the 기간 (period) range in the filter bar and any 일자 field in this view.
  - Any non-ISO form ("11.14", "2026.11.14", "Nov 14, 2026") must be converted to "YYYY-MM-DD"; resolve a missing year against Today.
  - Omit date only if no trade date is visible anywhere.

If the image is not an execution-history table (e.g. holdings 보유종목 list, an order screen, a menu) or shows no executed rows, emit {"fills":[]} together with the "private" entries the image shows.

Privacy: the screenshot may show the account number (계좌번호) or the account holder's name (e.g. 예금주 / 고객명 / a name in the account bar at the top). Besides the fills, list every row or bar that shows one of them in "private", one entry each: {"what":"account number" or "holder name","text":"the text shown","box":[x1,y1,x2,y2]}. box is the rectangle of that text on the whole image, coordinates normalised from 0 to 1000 ([0,0] is the top-left corner, [1000,1000] the bottom-right; y grows downward from the top edge of the image). Do not list tickers, prices, amounts, dates, fees or any other text. If the image shows neither (a cropped screenshot, for example), emit "private":[]. This part never changes the fills.

Emit EXACTLY a JSON object of the form:
{"fills":[{"side":"buy","ticker":"SOXL","shares":"1268","price":"46.9768","date":"2026-11-14","orderType":"매수/LOC","orderPrice":"46.9768","orderedShares":"1268","orderTime":"22:00:25"}],"private":[<one entry per row, as described under Privacy; an empty list when the image shows none>]}
- side must be "buy" or "sell".
- ticker is the symbol string.
- shares is a numeric string without commas (integer).
- price is a numeric string without commas.
- fee is an optional numeric string without commas.
- date is an optional "YYYY-MM-DD" string.
- orderType is an optional string, orderPrice an optional numeric string without commas, orderedShares an optional numeric string without commas (integer), orderTime an optional "HH:MM:SS" string.
- private is a list of {what, text, box}; box is four numbers from 0 to 1000.
If there are no fill rows, emit {"fills":[],"private":[...]} with the entries the image shows. Output JSON only, no prose, no markdown fences.
`;

/** The first 12 hex characters of the SHA-256 of the prompt text, without the "Today is" line `extractFills` appends. */
export function promptVersion(): string {
  return createHash('sha256').update(MPOP_FILL_EXTRACTION_PROMPT).digest('hex').slice(0, 12);
}
