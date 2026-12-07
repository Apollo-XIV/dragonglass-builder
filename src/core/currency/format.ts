/**
 * Writing an amount of money. One formatter returns parts, so the sheet can draw coin icons
 * and subscript letters while the log, the clipboard and a screen reader take the plain text
 * from the same call.
 *
 * - A pile of coins is exact: what is held, denomination by denomination.
 * - A total is a sum, so it is rounded to four significant figures of the smallest coin and
 *   written in the everyday coins only (so P and E never appear), then marked `~` if the
 *   rounding changed it.
 *
 * One denomination is written `84` and a coin icon; two or more are written compound,
 * `3G4S2C`, the subscript letters doing the spacing. A zero part is dropped, and an empty
 * purse is `0G`.
 */

import {
  STANDARD_5E,
  commonDenominations,
  denominations,
  breakInto,
  type Coins,
  type CurrencyDef,
  type Denomination,
} from "./denominations";

export const MINUS = "−";

export interface AmountPart {
  /** Always positive; the amount's sign is `negative`. */
  amount: number;
  /** `amount` as written: grouped with commas from five digits. */
  digits: string;
  denomination: Denomination;
}

export interface FormattedAmount {
  /** Largest first. Never empty: an empty purse is one zero part. */
  parts: AmountPart[];
  /** Two parts or more, written with subscript letters rather than an icon. */
  compound: boolean;
  /** Rounding changed the value; written with a leading `~`. */
  approx: boolean;
  negative: boolean;
  /** The value the parts add up to, in the smallest coin, after rounding. */
  value: number;
  /** `~852G2S`, `−12G3S`, `84G`. */
  text: string;
  /** `about 852 gp, 2 sp`, for the log, the clipboard and screen readers. */
  plain: string;
}

/** How many significant figures a total keeps. */
export const TOTAL_FIGURES = 4;

/** Commas from five digits up: 1852, 11,520. Never K, which reads as kilograms next to the weight bar. */
export function groupDigits(n: number): string {
  const s = String(Math.abs(Math.trunc(n)));
  return s.length < 5 ? s : s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Rounds half up (away from zero) to `figures` significant digits. Four digits or fewer are exact. */
export function roundFigures(value: number, figures = TOTAL_FIGURES): number {
  const magnitude = Math.abs(value);
  const length = String(Math.trunc(magnitude)).length;
  if (length <= figures) return value;
  const step = 10 ** (length - figures);
  const rounded = Math.floor((magnitude + step / 2) / step) * step;
  return value < 0 ? -rounded : rounded;
}

/** A total, in the smallest coin: rounded to four figures and written in the everyday coins. */
export function formatTotal(value: number, currency: CurrencyDef = STANDARD_5E): FormattedAmount {
  const rounded = roundFigures(value);
  const pile = breakInto(Math.abs(rounded), commonDenominations(currency));
  return assemble(pile, currency, { approx: rounded !== value, negative: rounded < 0, value: rounded });
}

/** A value in the smallest coin, exact: written in the everyday coins, never rounded. An account's balance, a row's amount. */
export function formatValue(value: number, currency: CurrencyDef = STANDARD_5E): FormattedAmount {
  const pile = breakInto(Math.abs(value), commonDenominations(currency));
  return assemble(pile, currency, { approx: false, negative: value < 0, value });
}

/** A pile of coins as held, exact. Counts are taken as positive; pass `negative` for a debt. */
export function formatCoins(coins: Coins, currency: CurrencyDef = STANDARD_5E, negative = false): FormattedAmount {
  const pile: Coins = {};
  let value = 0;
  for (const d of currency.denominations) {
    const n = Math.abs(coins[d.key] ?? 0);
    if (n) pile[d.key] = n;
    value += n * d.value;
  }
  return assemble(pile, currency, { approx: false, negative, value: negative ? -value : value });
}

function assemble(
  pile: Coins,
  currency: CurrencyDef,
  { approx, negative, value }: { approx: boolean; negative: boolean; value: number },
): FormattedAmount {
  const all = denominations(currency);
  let parts: AmountPart[] = all
    .filter((d) => (pile[d.key] ?? 0) > 0)
    .map((d) => ({ amount: pile[d.key]!, digits: groupDigits(pile[d.key]!), denomination: d }));
  // An empty purse is written in the largest everyday coin.
  if (!parts.length) {
    const unit = commonDenominations(currency)[0] ?? all[0];
    parts = [{ amount: 0, digits: "0", denomination: unit }];
  }
  const sign = negative && value !== 0 ? MINUS : "";
  const tilde = approx ? "~" : "";
  const text = `${tilde}${sign}${parts.map((p) => `${p.digits}${p.denomination.letter}`).join("")}`;
  const words = parts.map((p) => `${p.digits} ${p.denomination.key}`).join(", ");
  const plain = `${approx ? "about " : ""}${sign ? "minus " : ""}${words}`;
  return { parts, compound: parts.length > 1, approx, negative: !!sign, value, text, plain };
}

/**
 * A signed change by denomination, for the log: `+3 gp, −1 sp`. Largest first; an empty
 * change is `nothing`.
 */
export function describeChange(change: Coins, currency: CurrencyDef = STANDARD_5E): string {
  const out = denominations(currency)
    .filter((d) => change[d.key])
    .map((d) => {
      const n = change[d.key]!;
      return `${n > 0 ? "+" : MINUS}${groupDigits(n)} ${d.key}`;
    });
  return out.length ? out.join(", ") : "nothing";
}
