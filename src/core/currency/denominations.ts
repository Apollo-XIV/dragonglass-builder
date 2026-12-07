/**
 * Coins as data. A currency is a table of denominations, each worth a whole number of its
 * smallest coin, and nothing elsewhere in `currency/` knows that a gold piece is a hundred
 * copper. Standard 5e is the only currency today; naming it now makes another one an entry
 * here rather than a rewrite.
 *
 * Coin counts are keyed by the denomination's `key` (`gp`), which is what the inventory
 * file and the content's `equipment` lines already write.
 */

export interface Denomination {
  /** What a count is stored under: `gp`. */
  key: string;
  /** The one letter it is written with: `G`. Unique within its currency. */
  letter: string;
  name: string;
  /** Worth, in the currency's smallest coin. */
  value: number;
  /** Display order, highest first: 0 is shown leftmost. */
  order: number;
  /**
   * An everyday coin: totals are written in these, and change is given in them. A rare coin
   * (platinum, electrum) is held and counted, but never handed back by a shopkeeper.
   */
  common?: boolean;
  /** Shown as a coin field only while some are held, as electrum is since the 2024 rules dropped it. */
  optional?: boolean;
}

export interface CurrencyDef {
  id: string;
  name: string;
  /** Highest first. */
  denominations: Denomination[];
}

/** A pile of coins by denomination key. A missing key is none. */
export type Coins = Partial<Record<string, number>>;

export const STANDARD_5E: CurrencyDef = {
  id: "5e",
  name: "Standard",
  denominations: [
    { key: "pp", letter: "P", name: "Platinum", value: 1000, order: 0 },
    { key: "gp", letter: "G", name: "Gold", value: 100, order: 1, common: true },
    { key: "ep", letter: "E", name: "Electrum", value: 50, order: 2, optional: true },
    { key: "sp", letter: "S", name: "Silver", value: 10, order: 3, common: true },
    { key: "cp", letter: "C", name: "Copper", value: 1, order: 4, common: true },
  ],
};

const CURRENCIES: Record<string, CurrencyDef> = { [STANDARD_5E.id]: STANDARD_5E };

export function currencyById(id: string | undefined): CurrencyDef {
  return (id && CURRENCIES[id]) || STANDARD_5E;
}

/** Highest first. */
export function denominations(currency: CurrencyDef = STANDARD_5E): Denomination[] {
  return [...currency.denominations].sort((a, b) => a.order - b.order);
}

/** The everyday coins, highest first: what totals are written in and change is made in. */
export function commonDenominations(currency: CurrencyDef = STANDARD_5E): Denomination[] {
  return denominations(currency).filter((d) => d.common);
}

export function byLetter(letter: string, currency: CurrencyDef = STANDARD_5E): Denomination | undefined {
  const upper = letter.toUpperCase();
  return currency.denominations.find((d) => d.letter === upper);
}

export function byKey(key: string, currency: CurrencyDef = STANDARD_5E): Denomination | undefined {
  return currency.denominations.find((d) => d.key === key);
}

/** What a pile is worth in the smallest coin. Unknown keys count for nothing. */
export function valueOf(coins: Coins, currency: CurrencyDef = STANDARD_5E): number {
  let total = 0;
  for (const d of currency.denominations) total += (coins[d.key] ?? 0) * d.value;
  return total;
}

/** `a + b`, by denomination, dropping zeros. */
export function addCoins(a: Coins, b: Coins): Coins {
  const out: Coins = { ...a };
  for (const [key, n] of Object.entries(b)) {
    const sum = (out[key] ?? 0) + (n ?? 0);
    if (sum) out[key] = sum;
    else delete out[key];
  }
  return out;
}

/** Every count's sign flipped, dropping zeros. */
export function negateCoins(coins: Coins): Coins {
  const out: Coins = {};
  for (const [key, n] of Object.entries(coins)) if (n) out[key] = -n;
  return out;
}

/** `after − before`, by denomination, dropping zeros. */
export function diffCoins(after: Coins, before: Coins): Coins {
  return addCoins(after, negateCoins(before));
}

export function isEmptyCoins(coins: Coins): boolean {
  return Object.values(coins).every((n) => !n);
}

/**
 * Breaks a value into the given denominations, largest first: 250 in G, S, C is 2G 5S.
 * The smallest denomination given should be worth 1, or a remainder is dropped.
 */
export function breakInto(value: number, into: Denomination[]): Coins {
  const out: Coins = {};
  let left = value;
  for (const d of [...into].sort((a, b) => b.value - a.value)) {
    const n = Math.floor(left / d.value);
    if (n > 0) {
      out[d.key] = n;
      left -= n * d.value;
    }
  }
  return out;
}
