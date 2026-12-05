/**
 * The transaction field's language, and what a transaction does to a purse.
 *
 * A transaction is one or more amounts and then, optionally, a note:
 *
 *     −2g5s rooms         spend 2 gold and 5 silver, note "rooms"
 *     +1p −3g             gain a platinum piece, spend 3 gold
 *     50                  gain 50 gold (no unit is gold, no sign is +)
 *
 * A sign carries on to the amounts after it until another sign. The amounts are a prefix:
 * the note starts at the first word that isn't one, so digits inside it are only text.
 *
 * Like the HP calc this is parsed, never evaluated, and nothing here writes: the field's
 * colouring, its live RESULT and what Enter commits are all read off `parseTransaction` and
 * `simulateTransaction`, so the preview and the commit cannot disagree.
 */

import {
  STANDARD_5E,
  addCoins,
  breakInto,
  commonDenominations,
  diffCoins,
  valueOf,
  type Coins,
  type CurrencyDef,
  type Denomination,
} from "./denominations";
import { MINUS } from "./format";

export interface TxAmount {
  sign: 1 | -1;
  /** Worth, in the smallest coin; always positive. */
  value: number;
  /** Exactly the coins typed: `2.5g` is 2 gold and 5 silver. */
  coins: Coins;
  denomination: Denomination;
  /** The number as typed: `2.5`. */
  digits: string;
  /** Where the amount's number starts in the input, and its source text (number and unit). */
  at: number;
  text: string;
}

/** What a stretch of the input is, which is also how it is coloured. */
export type TxRole = "gain" | "spend" | "amount" | "note" | "invalid";

export interface TxToken {
  at: number;
  text: string;
  role: TxRole;
  /** For an amount: the denomination key it is coloured by. */
  denomination?: string;
}

export interface TxParse {
  amounts: TxAmount[];
  /** Trimmed; absent when there is none. */
  note?: string;
  /** The amounts as read, `+3G4S −1G`: what the log shows. */
  typed: string;
  tokens: TxToken[];
  /** Set when the text can't be read as a transaction. Never shown as a toast. */
  error?: string;
}

const SIGN = /\s*([+\-−–])/y;
const NUMBER = /\s*(\d+(?:\.\d*)?|\.\d+)/y;
const WORD = /[^\s+\-−–]*/y;

/**
 * The names a unit may be written with, longest first so `gp` beats `g`. A letter, the
 * letter and `p`, or the coin's name (`gold`).
 */
function unitNames(currency: CurrencyDef): { name: string; denomination: Denomination }[] {
  const names = currency.denominations.flatMap((d) => [
    { name: d.name.toLowerCase(), denomination: d },
    { name: `${d.letter.toLowerCase()}p`, denomination: d },
    { name: d.letter.toLowerCase(), denomination: d },
  ]);
  return names.sort((a, b) => b.name.length - a.name.length);
}

/** The unit written at `at` (after optional spaces), when one is: a whole word, or followed by a number or a sign. */
function readUnit(text: string, at: number, currency: CurrencyDef): { denomination: Denomination; end: number } | undefined {
  let i = at;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  const rest = text.slice(i).toLowerCase();
  for (const { name, denomination } of unitNames(currency)) {
    if (!rest.startsWith(name)) continue;
    const end = i + name.length;
    // A unit is a word of its own: `5 cake` is five gold and a note, not five copper.
    if (/[a-z]/i.test(text[end] ?? "")) continue;
    return { denomination, end };
  }
  return undefined;
}

/**
 * The value of `digits` of `unit` in the smallest coin, or undefined when it would split a
 * coin of the smallest denomination (`0.5c`).
 */
function valueIn(digits: string, unit: Denomination): number | undefined {
  const [whole, fraction = ""] = digits.split(".");
  const scale = 10 ** fraction.length;
  const scaled = Number(whole || "0") * scale + Number(fraction || "0");
  const value = (scaled * unit.value) / scale;
  return Number.isInteger(value) ? value : undefined;
}

export function parseTransaction(input: string, currency: CurrencyDef = STANDARD_5E): TxParse {
  const amounts: TxAmount[] = [];
  const tokens: TxToken[] = [];
  let sign: 1 | -1 = 1;
  let at = 0;
  let noteAt: number | undefined;
  let error: string | undefined;

  while (at < input.length) {
    if (/\s/.test(input[at])) {
      at += 1;
      continue;
    }
    // A sign, then a number. A sign with no number after it begins the note.
    SIGN.lastIndex = at;
    const signed = SIGN.exec(input);
    NUMBER.lastIndex = signed ? SIGN.lastIndex : at;
    const number = NUMBER.exec(input);
    if (!number) {
      noteAt = at;
      break;
    }
    if (signed) {
      sign = signed[1] === "+" ? 1 : -1;
      tokens.push({ at, text: signed[1], role: sign > 0 ? "gain" : "spend" });
    }
    const numberAt = NUMBER.lastIndex - number[1].length;
    const unit = readUnit(input, NUMBER.lastIndex, currency);
    const denomination = unit?.denomination ?? currency.denominations.find((d) => d.letter === "G") ?? currency.denominations[0];
    const end = unit?.end ?? NUMBER.lastIndex;

    // A number run into a word (`5ale`, `3gx`) is neither an amount nor the start of a note.
    if (/[^\s\d+\-−–.]/.test(input[end] ?? " ")) {
      WORD.lastIndex = numberAt;
      WORD.exec(input);
      tokens.push({ at: numberAt, text: input.slice(numberAt, WORD.lastIndex), role: "invalid" });
      error = "An amount runs into a word";
      at = WORD.lastIndex;
      noteAt = undefined;
      break;
    }

    const text = input.slice(numberAt, end);
    const value = valueIn(number[1], denomination);
    if (value === undefined) {
      tokens.push({ at: numberAt, text, role: "invalid" });
      error = `Can't split a ${denomination.name.toLowerCase()} piece`;
      at = end;
      continue;
    }
    // The whole coins in the unit typed; a fraction in the everyday coins below it.
    const whole = Math.floor(value / denomination.value);
    const coins = addCoins(
      whole ? { [denomination.key]: whole } : {},
      breakInto(
        value - whole * denomination.value,
        commonDenominations(currency).filter((d) => d.value < denomination.value),
      ),
    );
    amounts.push({ sign, value, coins, denomination, digits: number[1], at: numberAt, text });
    tokens.push({ at: numberAt, text, role: "amount", denomination: denomination.key });
    at = end;
  }

  let note: string | undefined;
  if (noteAt !== undefined) {
    if (!amounts.length && !error) {
      tokens.push({ at: noteAt, text: input.slice(noteAt).trimEnd(), role: "invalid" });
      error = "Start with an amount";
    } else {
      const raw = input.slice(noteAt);
      tokens.push({ at: noteAt, text: raw.trimEnd(), role: "note" });
      note = raw.trim() || undefined;
    }
  }
  return { amounts, note, typed: writeAmounts(amounts), tokens, error };
}

/** `+3G4S −1G`: the amounts as read, a sign written where it changes and the first always. */
export function writeAmounts(amounts: TxAmount[]): string {
  let out = "";
  amounts.forEach((a, i) => {
    const sign = a.sign > 0 ? "+" : MINUS;
    if (i === 0) out += sign;
    else if (a.sign !== amounts[i - 1].sign) out += ` ${sign}`;
    out += `${a.digits}${a.denomination.letter}`;
  });
  return out;
}

export interface TxOutcome {
  before: Coins;
  /** The purse afterwards. When it can't be paid, what could be: every coin spent. */
  after: Coins;
  /** `after − before`, by denomination, as actually applied after making change. */
  change: Coins;
  /** The typed amounts' net worth, in the smallest coin: what the purse total moves by. */
  net: number;
  /** The purse's worth afterwards. Negative when it can't be paid. */
  total: number;
  affordable: boolean;
}

/**
 * Applies amounts to a purse the way a shopkeeper would. Gains go in first, exactly as
 * typed. Then the cost is paid from the smallest coins up, as many whole coins of each as
 * fit without overshooting; anything still owed breaks the smallest coin left that is worth
 * more, and the change comes back in the everyday coins, largest first.
 */
export function simulateTransaction(purse: Coins, amounts: TxAmount[], currency: CurrencyDef = STANDARD_5E): TxOutcome {
  const before: Coins = { ...purse };
  let after: Coins = { ...purse };
  let owed = 0;
  let net = 0;
  for (const amount of amounts) {
    net += amount.sign * amount.value;
    if (amount.sign > 0) after = addCoins(after, amount.coins);
    else owed += amount.value;
  }

  const smallestFirst = [...currency.denominations].sort((a, b) => a.value - b.value);
  for (const d of smallestFirst) {
    const held = after[d.key] ?? 0;
    const take = Math.min(held, Math.floor(owed / d.value));
    if (!take) continue;
    after = addCoins(after, { [d.key]: -take });
    owed -= take * d.value;
  }
  if (owed > 0) {
    const broken = smallestFirst.find((d) => (after[d.key] ?? 0) > 0);
    if (broken) {
      after = addCoins(addCoins(after, { [broken.key]: -1 }), breakInto(broken.value - owed, commonDenominations(currency)));
      owed = 0;
    }
  }

  const affordable = owed === 0;
  return {
    before,
    after,
    change: diffCoins(after, before),
    net,
    total: valueOf(before, currency) + net,
    affordable,
  };
}

/** Whether a parsed transaction can be confirmed against this purse, and what it would do. */
export function previewTransaction(
  purse: Coins,
  parse: TxParse,
  currency: CurrencyDef = STANDARD_5E,
): { outcome?: TxOutcome; valid: boolean } {
  if (!parse.amounts.length) return { valid: false };
  const outcome = simulateTransaction(purse, parse.amounts, currency);
  const valid = !parse.error && outcome.net !== 0 && outcome.affordable;
  return { outcome, valid };
}
