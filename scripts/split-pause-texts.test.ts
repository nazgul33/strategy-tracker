// The web says what Telegram says about a split pause: one fact, one sentence, in both languages. Where the web's sentence leaves a part
// of Telegram's out (it is on the run page already, or it does not have the figure), the difference is written here.
import { describe, expect, it } from 'bun:test';
import en from '../apps/web/src/i18n/en.json';
import ko from '../apps/web/src/i18n/ko.json';
import { IB_CATALOG as ib } from '../packages/telegram/src/i18n-ib';
import { IB_DAY_CATALOG as ibDay } from '../packages/telegram/src/i18n-ib-day';
import { SPLIT_PAUSE_CATALOG as telegram } from '../packages/telegram/src/i18n-split-pause';

type Lang = 'en' | 'ko';
const WEB: Record<Lang, Record<string, string>> = { en, ko };
const LANGS: Lang[] = ['en', 'ko'];

const SAME: [web: string, telegram: keyof typeof telegram][] = [
  ['splitHold.none', 'split-pause-btn-none'],
  ['splitHold.noShares', 'split-pause-ask-no-shares-ratio'],
  ['splitPause.btn.count', 'split-pause-btn-count'],
  ['splitPause.btn.resume', 'split-pause-btn-resume'],
  ['splitPause.btn.sure', 'split-pause-btn-sure'],
  ['splitPause.cancel.filled', 'split-pause-filled'],
  ['splitPause.cancel.filledShot', 'split-pause-filled-shot'],
  ['splitPause.cancel.filledAfter', 'split-pause-filled-after'],
  ['splitHold.noSharesListed', 'split-pause-ask-no-shares-listed'],
  ['splitPause.countRefused', 'split-pause-count-refused'],
  ['splitPause.counted', 'split-pause-counted'],
  ['splitPause.cycleKept', 'split-pause-cycle-kept'],
  ['splitPause.err.counted', 'split-pause-already-counted'],
  ['splitPause.fillsDay', 'split-pause-fills-day'],
  ['splitPause.line.ask', 'split-pause-line'],
  ['splitPause.line.askNoRatio', 'split-pause-line-no-ratio'],
  ['splitPause.line.check', 'split-pause-line-check'],
  ['splitPause.line.checkNoRatio', 'split-pause-line-check-no-ratio'],
  ['splitPause.noShares', 'split-pause-no-shares'],
  ['splitPause.oneMore', 'split-pause-one-more'],
  ['splitPause.ratio', 'split-pause-ratio'],
  ['splitPause.side.buy', 'split-pause-side-buy'],
  ['splitPause.side.sell', 'split-pause-side-sell'],
  ['splitPause.stays', 'split-pause-stays'],
  ['splitPause.type.limit', 'split-pause-type-limit'],
  ['splitPause.type.loc', 'split-pause-type-loc'],
  ['splitPause.type.market', 'split-pause-type-market'],
  ['splitPause.type.stop', 'split-pause-type-stop'],
  ['splitPause.today.fill.waiting', 'today-fill-waiting'],
  // every reason Telegram words; `sent` and `sentReplaces` are the web's own (Telegram sends the orders themselves)
  ...Object.keys(en)
    .filter((k) => k.startsWith('splitPause.today.') && !k.startsWith('splitPause.today.fill.') && !k.startsWith('splitPause.today.sent'))
    .map((k): [string, keyof typeof telegram] => [k, `today-${k.slice('splitPause.today.'.length)}` as keyof typeof telegram]),
];

/** Telegram's sentence with parts replaced; a part it no longer has fails the test, so the difference is looked at again. */
function but(text: string, ...changes: [from: string, to: string][]): string {
  return changes.reduce((out, [from, to]) => {
    expect(out).toContain(from);
    return out.replace(from, to);
  }, text);
}

describe('split pause: the web and Telegram', () => {
  it.each(SAME)('%s is Telegram\'s %s', (web, tg) => {
    // `{page}` is "this page" on a run page and Telegram's "the run page" on the runs list
    for (const lang of LANGS) expect(WEB[lang][web]!.replace('{page}', WEB[lang]['splitPause.page.run']!)).toBe(telegram[tg][lang]);
  });

  it('a price jump nothing paused: the page says the daily message\'s sentence, without its name and its way to the page', () => {
    const { en: tgEn, ko: tgKo } = ib['ib-no-orders-jump'];
    expect(WEB.en['ib.jump.text']).toBe(but(tgEn, ['{name}  {ticker} — ', ''], [' on the run\'s page (Corrections, "Split")', ''], [' there', '']));
    expect(WEB.ko['ib.jump.text']).toBe(but(tgKo, ['{name}  {ticker} — ', ''], ['런 페이지에서 ', ''], ['(보정 탭, "분할")', ''], ['거기서 ', '']));
  });

  it('a price from before a split the run counts: the same sentence, without the name and the way to the page', () => {
    const { en: tgEn, ko: tgKo } = ib['ib-no-orders-old-price'];
    expect(WEB.en['ib.oldPrice.text']).toBe(but(tgEn, ['{name}  {ticker} — ', ''], [' on the run page', '']));
    expect(WEB.ko['ib.oldPrice.text']).toBe(but(tgKo, ['{name}  {ticker} — ', ''], ['런 페이지에서 ', '']));
  });

  it('and what comes next for that price: the same two sentences', () => {
    for (const lang of LANGS) {
      expect(WEB[lang]['ib.oldPrice.again']).toBe(ib['ib-old-price-again'][lang]);
      expect(WEB[lang]['ib.oldPrice.noMore']).toBe(ib['ib-old-price-no-more'][lang]);
    }
  });

  it('a list a price held back: the page says the message\'s head', () => {
    for (const lang of LANGS) expect(WEB[lang]['ib.lateList']).toBe(ib['ib-late-old-price'][lang]);
  });

  it('a voided or replaced day: what comes next and what to do about a fill are the messages\' lines', () => {
    for (const lang of LANGS) {
      expect(WEB[lang]['ib.cancelled.next.maybe']).toBe(ibDay['ib-day-cancelled-end'][lang]);
      expect(WEB[lang]['ib.cancelled.next.pause']).toBe(ibDay['ib-day-cancelled-end-pause'][lang]);
      expect(WEB[lang]['ib.again.filled']).toBe(ibDay['ib-again-filled'][lang]);
      expect(WEB[lang]['ib.again.filledSame']).toBe(ibDay['ib-again-filled-same'][lang]);
    }
  });

  it('today\'s fill: the web\'s four parts make Telegram\'s sentence, its orders listed after each label', () => {
    for (const lang of LANGS) {
      const w = WEB[lang];
      const joined = `${w['splitPause.today.fill.head']} ${w['splitPause.today.fill.voidedLabel']} {voided}. ${w['splitPause.today.fill.splitLabel']} {new}. ${w['splitPause.today.fill.tail']}`;
      expect(joined).toBe(
        but(telegram['today-fill'][lang], ['{voided}', telegram['today-fill-voided'][lang]], ['{split}', telegram['today-fill-split'][lang]]),
      );
    }
  });

  it('what to cancel: the pause message\'s words, "your broker" for "the broker", the orders listed under them', () => {
    expect(WEB.en['splitPause.cancel.lead']).toBe(but(telegram['split-pause-cancel'].en, [' {orders}.', ''], ['the broker', 'your broker']));
    expect(WEB.ko['splitPause.cancel.lead']).toBe(but(telegram['split-pause-cancel'].ko, [' {orders}.', '']));
    for (const lang of LANGS) expect(WEB[lang]['splitPause.cancel.unreadable']).toBe(ibDay['ib-day-cancelled-unreadable'][lang]);
  });

  it('a run with no shares and no ratio: the ratio is entered under Edit figures, on the page he is on', () => {
    const { en: tgEn, ko: tgKo } = telegram['split-pause-ask-no-shares'];
    expect(WEB.en['splitHold.noSharesNoRatio']).toBe(but(tgEn, ['on the run page', 'under Edit figures']));
    expect(WEB.ko['splitHold.noSharesNoRatio']).toBe(but(tgKo, ['런 페이지에서', '수치 수정에서']));
  });

  it('IB\'s count and what to do with it are one Telegram line', () => {
    for (const lang of LANGS) {
      expect(`${WEB[lang]['splitPause.countsNow']} ${WEB[lang]['splitPause.compare']}`).toBe(telegram['split-pause-ib-recorded'][lang]);
    }
  });

  it('on the run page the web does not send him to the run page', () => {
    expect(WEB.en['splitPause.fillsAfter']).toBe(but(telegram['split-pause-fills'].en, [' on the run page', '']));
    expect(WEB.ko['splitPause.fillsAfter']).toBe(but(telegram['split-pause-fills'].ko, ['런 페이지에서 ', '']));
    expect(WEB.en['splitPause.ib.enterOrNone']).toBe(but(telegram['split-pause-ib-enter'].en, [', on the run page', '']));
    expect(WEB.ko['splitPause.ib.enterOrNone']).toBe(but(telegram['split-pause-ib-enter'].ko, ['런 페이지에서 ', '']));
    expect(WEB.en['splitPause.err.unanswered']).toBe(but(telegram['split-pause-refused'].en, ['the run page', 'this page']));
    expect(WEB.ko['splitPause.err.unanswered']).toBe(but(telegram['split-pause-refused'].ko, ['런 페이지', '이 페이지']));
  });

  it('how a split was found: without the line that the run is paused, which the banner\'s heading says', () => {
    const paused: Record<Lang, string> = { en: ' Run {id} "{name}" is paused.', ko: ' 런 {id} "{name}"을(를) 일시정지했습니다.' };
    for (const lang of LANGS) {
      expect(WEB[lang]['splitPause.found.jump']).toBe(but(telegram['split-pause-head-jump'][lang], [paused[lang], '']));
    }
    // the web does not get the missing days
    expect(WEB.en['splitPause.found.missing']).toBe(but(telegram['split-pause-head-missing'].en, [' ({days})', ''], [paused.en, '']));
    expect(WEB.ko['splitPause.found.missing']).toBe(but(telegram['split-pause-head-missing'].ko, ['({days})', ''], [paused.ko, '']));
  });

  it('a removed split: Telegram\'s first two sentences, then what to do', () => {
    const answered = telegram['split-pause-removed-answered'];
    expect(WEB.en['splitPause.found.removed']).toBe(`${answered.en.split(' Your answer')[0]} Check the count, then resume.`);
    expect(WEB.ko['splitPause.found.removed']).toBe(`${answered.ko.split(' {shares}')[0]} 수량을 확인한 뒤 재개하세요.`);
  });

  it('after "no split": "this split", which the line above has named', () => {
    const line = telegram['split-pause-after-none'];
    expect(WEB.en['splitPause.afterNone']).toBe(but(line.en, ['{ticker} {ratio} on {day}', 'this split']));
    expect(WEB.ko['splitPause.afterNone']).toBe(but(line.ko, ['{day} {ticker} {ratio}', '이']));
    // and without the count, the same first two sentences
    for (const lang of LANGS) {
      const kept = WEB[lang]['splitPause.afterNoneNoCount']!;
      expect(WEB[lang]['splitPause.afterNone']!.startsWith(kept.slice(0, kept.lastIndexOf(lang === 'en' ? ' stands' : '입니다')))).toBe(true);
    }
  });
});
