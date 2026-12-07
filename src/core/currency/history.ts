/**
 * The transaction history: the coins events of the log, newest first, each as what was typed,
 * its note and the coins it moved. Read straight off the log (`coinsLog`), so undoing an event
 * takes its row away, and nothing is grouped or categorised.
 */

import type { Account, CoinsEvent } from "./ledger";
import { ON_HAND } from "./ledger";
import { negateCoins, type Coins } from "./denominations";
import { describeChange } from "./format";

export interface HistoryMove {
  /** The account's name, or its id when the file no longer names it. */
  account: string;
  /** Signed, by denomination, as applied to this account. */
  change: Coins;
}

export interface HistoryRow {
  id: string;
  /** ISO time. */
  t: string;
  /** What was typed (`−7S`), or "Adjusted" for a coin field's edit. */
  typed: string;
  note?: string;
  /** Every account it changed: one, or two for a move between accounts. */
  moves: HistoryMove[];
  /** The whole row in words, for a screen reader and the clipboard. */
  plain: string;
}

/**
 * Newest first. `names` gives each account's name by id, the closed ones included; an id it
 * doesn't know is written as itself, as `accountsOf` does.
 */
export function historyRows(log: CoinsEvent[], names: Record<string, string>): HistoryRow[] {
  const nameOf = (id: string): string => names[id] ?? (id === ON_HAND ? "On hand" : id);
  return [...log].reverse().map((ev) => {
    const moves: HistoryMove[] = [{ account: nameOf(ev.account), change: ev.change }];
    if (ev.to) moves.push({ account: nameOf(ev.to), change: negateCoins(ev.change) });
    const typed = ev.kind === "adjustment" ? "Adjusted" : (ev.typed ?? describeChange(ev.change));
    const words = moves.map((m) => `${m.account} ${describeChange(m.change)}`).join("; ");
    return { id: ev.id, t: ev.t, typed, note: ev.note, moves, plain: `${typed}${ev.note ? `, ${ev.note}` : ""}: ${words}` };
  });
}

/** Account names by id: what the details view shows, and what the inventory file still names after a delete. */
export function accountNames(accounts: Account[], listed: { id: string; name: string }[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of listed) out[a.id] = a.name;
  for (const a of accounts) out[a.id] = a.name;
  return out;
}

/** `7 Dec 2026, 14:05`, in the reader's own locale and zone. */
export function formatWhen(t: string, locale?: string): string {
  const date = new Date(t);
  if (Number.isNaN(date.getTime())) return t;
  return date.toLocaleString(locale, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
