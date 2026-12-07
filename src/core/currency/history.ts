/**
 * The transaction history, read off the log. Each coins event is one entry: its title, its
 * category, where it came from and its effects, a signed amount in the smallest coin for every
 * account it touched. A move between accounts is an entry whose effects sum to zero; any other
 * entry changes total funds by the sum of its effects.
 *
 * Nothing here is stored. The details view picks a scope (every account, or one), and the
 * rows in it, their running balances, the spending summary and the graph's points are all
 * derived from the log in order, so undoing an event takes it out of every one of them.
 */

import type { CoinsEvent } from "./ledger";
import { ON_HAND } from "./ledger";
import { STANDARD_5E, isEmptyCoins, negateCoins, valueOf, type Coins, type CurrencyDef } from "./denominations";
import { guessCategory } from "./categories";

export type EntryOrigin = NonNullable<CoinsEvent["origin"]>;

export interface LedgerEntry {
  id: string;
  /** ISO time. */
  t: string;
  note?: string;
  /** What was typed (`−7S`), when it was a transaction. */
  typed?: string;
  kind: CoinsEvent["kind"];
  category: string;
  origin: EntryOrigin;
  item?: string;
  /** The account paid from (or into), and the one a move went to. */
  account: string;
  to?: string;
  /** Coin by coin, as applied to `account`: what was paid and the change that came back. */
  coins: Coins;
  /** Signed, in the smallest coin, by account id. */
  effects: Record<string, number>;
}

/** The scope the details view is showing: every account, or one by id. */
export type Scope = "all" | string;

/** Every coins event as an entry, oldest first. An event from before categories were stored is guessed. */
export function ledgerEntries(log: CoinsEvent[], currency: CurrencyDef = STANDARD_5E): LedgerEntry[] {
  return log.map((ev) => {
    const out = valueOf(ev.change, currency);
    const effects: Record<string, number> = { [ev.account]: out };
    if (ev.to) effects[ev.to] = (effects[ev.to] ?? 0) + valueOf(ev.received ?? negateCoins(ev.change), currency);
    return {
      id: ev.id,
      t: ev.t,
      note: ev.note,
      typed: ev.typed,
      kind: ev.kind,
      category: ev.category ?? (ev.to ? "transfer" : guessCategory(ev.note, out)),
      origin: ev.origin ?? (ev.to ? "transfer" : "typed"),
      item: ev.item,
      account: ev.account,
      to: ev.to,
      coins: ev.change,
      effects,
    };
  });
}

/** Moves money between accounts without changing the total. */
export function isTransfer(entry: LedgerEntry): boolean {
  return entry.to !== undefined && Object.values(entry.effects).reduce((a, b) => a + b, 0) === 0;
}

export function inScope(entry: LedgerEntry, scope: Scope): boolean {
  return scope === "all" || entry.effects[scope] !== undefined;
}

/** What an entry did to the scope's funds: the sum of its effects for every account, one account's otherwise. */
export function amountIn(entry: LedgerEntry, scope: Scope): number {
  if (scope === "all") return Object.values(entry.effects).reduce((a, b) => a + b, 0);
  return entry.effects[scope] ?? 0;
}

/** Whether the coins paid show change made: some came back while others went (`−13G +5S`). */
export function madeChange(coins: Coins): boolean {
  const signs = Object.values(coins).filter((n): n is number => !!n).map(Math.sign);
  return !isEmptyCoins(coins) && signs.some((s) => s > 0) && signs.some((s) => s < 0);
}

export interface ScopedRow {
  entry: LedgerEntry;
  /** What it did to the scope, in the smallest coin. */
  amount: number;
  /** The scope's funds after it. */
  balance: number;
}

/**
 * The entries in a scope, oldest first, each with the scope's running balance after it.
 * `openings` is what each account opened with (`openingValues`); a scope starts from the sum
 * of its accounts' openings.
 */
export function scopedRows(entries: LedgerEntry[], scope: Scope, openings: Record<string, number>): ScopedRow[] {
  let balance = scope === "all" ? Object.values(openings).reduce((a, b) => a + b, 0) : (openings[scope] ?? 0);
  const out: ScopedRow[] = [];
  for (const entry of entries) {
    if (!inScope(entry, scope)) continue;
    const amount = amountIn(entry, scope);
    balance += amount;
    out.push({ entry, amount, balance });
  }
  return out;
}

export interface SpendingSummary {
  /** Positive, in the smallest coin. */
  spent: number;
  earned: number;
  /** Spending by category, largest first. `share` is of `spent`, 0 to 1. */
  categories: { key: string; amount: number; share: number }[];
}

/** Spending and earning in a scope over all time. Moves between accounts are neither. */
export function spendingSummary(rows: ScopedRow[]): SpendingSummary {
  let spent = 0;
  let earned = 0;
  const by = new Map<string, number>();
  for (const { entry, amount } of rows) {
    if (isTransfer(entry)) continue;
    if (amount > 0) earned += amount;
    else if (amount < 0) {
      spent -= amount;
      by.set(entry.category, (by.get(entry.category) ?? 0) - amount);
    }
  }
  const categories = [...by]
    .map(([key, amount]) => ({ key, amount, share: spent ? amount / spent : 0 }))
    .sort((a, b) => b.amount - a.amount || a.key.localeCompare(b.key));
  return { spent, earned, categories };
}

export interface BalancePoint {
  /** The calendar date, `2026-12-07`, in the reader's own zone. */
  date: string;
  /** The scope's funds at the end of that day. */
  balance: number;
  /** One or more calendar days with nothing in the scope lie between this point and the last. */
  gapBefore: boolean;
}

/** `2026-12-07` for a time, in the zone it is read in. */
export function localDate(t: string): string {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return t.slice(0, 10);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const dayNumber = (date: string): number => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, (m ?? 1) - 1, d ?? 1) / 86_400_000;
};

/**
 * The graph's points: one per calendar date that has something in the scope, at that day's
 * closing balance. The axis is discrete, so dates months apart sit side by side; `gapBefore`
 * marks where days were skipped. `dateOf` is the zone's (`localDate` unless a test says otherwise).
 */
export function balancePoints(rows: ScopedRow[], dateOf: (t: string) => string = localDate): BalancePoint[] {
  const out: BalancePoint[] = [];
  for (const row of rows) {
    const date = dateOf(row.entry.t);
    const last = out[out.length - 1];
    if (last?.date === date) last.balance = row.balance;
    else out.push({ date, balance: row.balance, gapBefore: !!last && dayNumber(date) - dayNumber(last.date) > 1 });
  }
  return out;
}

/** Account names by id: the open accounts', and what the inventory file still names after a delete. */
export function accountNames(accounts: { id: string; name: string }[], listed: { id: string; name: string }[] = []): Record<string, string> {
  const out: Record<string, string> = { [ON_HAND]: "On hand" };
  for (const a of listed) out[a.id] = a.name;
  for (const a of accounts) out[a.id] = a.name;
  return out;
}

/** `7 Dec`, in the reader's own locale and zone. */
export function formatDay(t: string, locale?: string): string {
  const date = new Date(t);
  if (Number.isNaN(date.getTime())) return t;
  return date.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/** `14:05`. */
export function formatTime(t: string, locale?: string): string {
  const date = new Date(t);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

/** `Monday 7 December 2026, 14:05`: the whole of it, for a row's reading. */
export function formatWhen(t: string, locale?: string): string {
  const date = new Date(t);
  if (Number.isNaN(date.getTime())) return t;
  return date.toLocaleString(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
