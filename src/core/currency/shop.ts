/**
 * Buying an item: its price, a price typed in place of it, and what paying does to a purse.
 * The item picker's Shop toggle pays with it.
 *
 * A purchase is an ordinary transaction, a spend with the item's name for its note, so it is
 * paid with the transaction field's change-making (`simulateTransaction`) and is valid by the
 * same rule: the purse must cover it. Nothing here writes.
 */

import {
  STANDARD_5E,
  commonDenominations,
  type Coins,
  type CurrencyDef,
} from "./denominations";
import type { CoinsEntry } from "./ledger";
import { itemCategory } from "./categories";
import { parseTransaction, simulateTransaction, writeAmounts, type TxAmount, type TxOutcome } from "./transaction";

/**
 * A price as amounts: an item's listed value (in the smallest coin) written in the largest
 * everyday coin it divides into, as the item list writes it, so 150 copper is `15S`.
 */
export function priceAmounts(value: number, currency: CurrencyDef = STANDARD_5E): TxAmount[] {
  if (!(value > 0)) return [];
  const unit = commonDenominations(currency).find((d) => value % d.value === 0);
  if (!unit) return [];
  const digits = String(value / unit.value);
  return [{ sign: 1, value, coins: { [unit.key]: value / unit.value }, denomination: unit, digits, at: 0, text: `${digits}${unit.letter.toLowerCase()}` }];
}

/** `15g`, `5s`: a price as it is put in the price field to be edited. Empty for none. */
export function priceText(value: number | undefined, currency: CurrencyDef = STANDARD_5E): string {
  return priceAmounts(value ?? 0, currency).map((a) => a.text).join(" ");
}

export interface PriceParse {
  /** In the smallest coin. */
  value: number;
  amounts: TxAmount[];
  /** Set when the text isn't a price. Never shown as a toast. */
  error?: string;
}

/**
 * A price typed in the transaction field's amounts (`12g 5s`, `2.5g`, `30`), with no signs
 * and no note. An empty field is free.
 */
export function parsePrice(text: string, currency: CurrencyDef = STANDARD_5E): PriceParse {
  if (!text.trim()) return { value: 0, amounts: [] };
  const parse = parseTransaction(text, currency);
  if (parse.error) return { value: 0, amounts: [], error: parse.error };
  if (parse.note !== undefined) return { value: 0, amounts: [], error: "Only amounts" };
  if (parse.amounts.some((a) => a.sign < 0)) return { value: 0, amounts: [], error: "A price can't be negative" };
  return { value: parse.amounts.reduce((sum, a) => sum + a.value, 0), amounts: parse.amounts };
}

export interface Purchase {
  /** What paying does to the purse. Undefined for a free item. */
  outcome?: TxOutcome;
  /** The purse covers it (always, for a free item). */
  valid: boolean;
  /** The transaction to log; undefined for a free item, which moves no coins. */
  entry?: CoinsEntry;
}

/**
 * Paying `amounts` for `name` from `purse`, account `account`. The amounts are spent as typed,
 * so the history reads `−15G` for a longsword, and the change is made by the transaction
 * field's rules. `item` is what was bought, whose type is the entry's category.
 */
export function purchase(
  purse: Coins,
  amounts: TxAmount[],
  name: string,
  { account, item }: { account?: string; item?: { id: string; itemType?: string; weapon?: unknown; armor?: unknown } } = {},
  currency: CurrencyDef = STANDARD_5E,
): Purchase {
  const spend = amounts.filter((a) => a.value > 0).map((a): TxAmount => ({ ...a, sign: -1 }));
  if (!spend.length) return { valid: true };
  const outcome = simulateTransaction(purse, spend, currency);
  if (!outcome.affordable) return { outcome, valid: false };
  return {
    outcome,
    valid: true,
    entry: {
      account,
      kind: "transaction",
      change: outcome.change,
      typed: writeAmounts(spend),
      note: name,
      category: itemCategory(item),
      origin: "shop",
      ...(item ? { item: item.id } : {}),
    },
  };
}
