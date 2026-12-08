/**
 * The currency details view, opened from the purse's details button as a sheet: a phone's
 * bottom sheet, the desktop's side panel, so closing it is the way back to the sheet in both.
 *
 * Top to bottom: the account dropdown (`currency-accounts.tsx`) heading the purse's readouts on
 * a band, the purse's coin fields, and the transactions of that scope as a list, a spending
 * summary or a balance graph (`currency-graph.tsx`), all of it scrolling over a "+ Transaction"
 * bar pinned to the foot. There is no title row: the dropdown heads the view. All is the scope
 * each time the view opens; with no other accounts All is On hand, and that is the scope instead.
 *
 * Everything shown is derived from the log in `core/currency/history.ts`, and every coin that
 * moves goes through `store.moveCoins`, so it is in the log and undone by the log's undo. A
 * row's category is the one thing edited in place (`store.recategorise`): it is a label.
 */

import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { CATEGORIES, categoryOf } from "../../core/currency/categories";
import { denominations, type Coins } from "../../core/currency/denominations";
import { formatValue, groupDigits, MINUS } from "../../core/currency/format";
import {
  accountNames,
  balancePoints,
  formatDay,
  formatTime,
  formatWhen,
  isTransfer,
  ledgerEntries,
  madeChange,
  scopedRows,
  spendingSummary,
  type LedgerEntry,
  type Scope,
  type ScopedRow,
} from "../../core/currency/history";
import { coinsLog, ON_HAND, openingValues } from "../../core/currency/ledger";
import type { CharacterStore } from "../character-store";
import { Empty, Icon } from "./components";
import { useStoreVersion } from "./context";
import { AccountPicker } from "./currency-accounts";
import { BalanceGraph } from "./currency-graph";
import { useHold } from "./narrow/hold";
import { useSheet } from "./narrow/sheet";
import { Amount, Purse } from "./purse";

/** Opens the details view, one sheet from wherever it is called. */
export function useCurrencyDetails(store: CharacterStore): () => void {
  const sheet = useSheet();
  return () => sheet.open({ title: "Currency", tall: true, headless: true, body: () => <CurrencyDetails store={store} /> });
}

export function CurrencyDetails({ store }: { store: CharacterStore }): ReactNode {
  useStoreVersion(store);
  const character = store.resolved;
  const accounts = character?.accounts ?? [];
  const hasAccounts = accounts.length > 1;
  const [picked, setPicked] = useState<Scope>(() => (hasAccounts ? "all" : ON_HAND));
  // The purse's transaction bar is drawn here, under the scroll, so it stays in view.
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  if (!character) return null;
  // An account deleted while picked, or All once it is the same as On hand, falls back.
  const scope: Scope =
    picked === "all" ? (hasAccounts ? "all" : ON_HAND) : accounts.some((a) => a.id === picked) ? picked : hasAccounts ? "all" : ON_HAND;
  const account = scope === "all" ? ON_HAND : scope;

  return (
    <div className="dg-currency dg-currency-details">
      <div className="dg-currency-scroll">
        {/* Switching accounts is a view change, not an update: the purse is a new one, faded in. */}
        <div key={scope} className="dg-currency-scope">
          <Purse
            store={store}
            character={character}
            account={account}
            single={scope !== "all"}
            transferTo={accounts.filter((a) => a.id !== account)}
            layout="details"
            header={<AccountPicker store={store} accounts={accounts} scope={scope} onPick={setPicked} />}
            barHost={bar}
          />
        </div>
        <History store={store} scope={scope} />
      </div>
      <div ref={setBar} className="dg-currency-foot" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

type View = "list" | "summary" | "graph";
const VIEWS: { id: View; label: string }[] = [
  { id: "list", label: "List" },
  { id: "summary", label: "Summary" },
  { id: "graph", label: "Graph" },
];

function History({ store, scope }: { store: CharacterStore; scope: Scope }): ReactNode {
  const [view, setView] = useState<View>("list");
  const [category, setCategory] = useState<string | undefined>();
  const headId = useId();
  const entries = ledgerEntries(coinsLog(store.data.state));
  const rows = scopedRows(entries, scope, openingValues(store.data.inventory));
  const names = accountNames(store.resolved?.accounts ?? [], store.data.inventory?.accounts);

  // Rows already in the log when the view opened don't slide in; one confirmed since does.
  const seen = useRef<Set<string> | null>(null);
  seen.current ??= new Set(entries.map((e) => e.id));
  useEffect(() => {
    for (const e of entries) seen.current!.add(e.id);
  });

  return (
    <section className="dg-currency-history" aria-labelledby={headId}>
      <div className="dg-currency-history-head">
        <h3 id={headId}>Transactions</h3>
        <Segmented value={view} onChange={setView} labelledBy={headId} />
      </div>
      <div key={view} className="dg-currency-view">
        {view === "list" ? (
          <HistoryList
            store={store}
            rows={rows}
            scope={scope}
            names={names}
            fresh={(id) => !seen.current!.has(id)}
            category={category}
            onClearCategory={() => setCategory(undefined)}
          />
        ) : view === "summary" ? (
          <Summary
            rows={rows}
            scope={scope}
            onPick={(key) => {
              setCategory(key);
              setView("list");
            }}
          />
        ) : (
          <BalanceGraph points={balancePoints(rows)} />
        )}
      </div>
    </section>
  );
}

/**
 * A three-way switch of icons whose thumb slides to the one picked. With no text, each is named
 * by an `aria-label`, which is also what Obsidian shows as its tooltip.
 */
function Segmented({ value, onChange, labelledBy }: { value: View; onChange: (view: View) => void; labelledBy: string }): ReactNode {
  const at = VIEWS.findIndex((v) => v.id === value);
  return (
    <div className="dg-seg" role="tablist" aria-labelledby={labelledBy} style={{ "--dg-seg-at": at, "--dg-seg-n": VIEWS.length } as CSSProperties}>
      <span className="dg-seg-thumb" aria-hidden="true" />
      {VIEWS.map((v) => (
        <button
          key={v.id}
          type="button"
          role="tab"
          aria-selected={v.id === value}
          className={v.id === value ? "dg-seg-option is-on" : "dg-seg-option"}
          aria-label={v.label}
          data-tooltip-position="top"
          onClick={() => onChange(v.id)}
        >
          <Icon name={`dg-history-${v.id}`} />
        </button>
      ))}
    </div>
  );
}

function HistoryList({
  store,
  rows,
  scope,
  names,
  fresh,
  category,
  onClearCategory,
}: {
  store: CharacterStore;
  rows: ScopedRow[];
  scope: Scope;
  names: Record<string, string>;
  fresh: (id: string) => boolean;
  category?: string;
  onClearCategory: () => void;
}): ReactNode {
  const shown = [...rows].reverse().filter((r) => !category || r.entry.category === category);
  return (
    <>
      {category ? (
        <button type="button" className="dg-currency-filter" data-category={category} onClick={onClearCategory}>
          <Icon name={`dg-category-${category}`} />
          {categoryOf(category).name}
          <Icon name="x" className="dg-currency-filter-x" />
          <span className="dg-sr-only">, show every category</span>
        </button>
      ) : null}
      {shown.length === 0 ? (
        <Empty>{category ? "Nothing in this category here yet." : "Spend or earn something and it shows up here."}</Empty>
      ) : (
        <ol className="dg-currency-rows">
          {shown.map((row) => (
            <HistoryRow key={row.entry.id} store={store} row={row} scope={scope} names={names} fresh={fresh(row.entry.id)} />
          ))}
        </ol>
      )}
    </>
  );
}

/** A row's title: its note, or what it was when it has none. */
function titleOf(entry: LedgerEntry, names: Record<string, string>): string {
  if (entry.note) return entry.note;
  if (entry.kind === "adjustment") return "Coins adjusted";
  if (entry.to) return `To ${names[entry.to] ?? entry.to}`;
  return (entry.effects[entry.account] ?? 0) >= 0 ? "Received" : "Paid";
}

function HistoryRow({
  store,
  row,
  scope,
  names,
  fresh,
}: {
  store: CharacterStore;
  row: ScopedRow;
  scope: Scope;
  names: Record<string, string>;
  fresh: boolean;
}): ReactNode {
  const sheet = useSheet();
  const { entry, amount, balance } = row;
  const transfer = isTransfer(entry);
  const title = titleOf(entry, names);
  const read = (): void => sheet.open({ title, body: () => <EntrySheet store={store} id={entry.id} /> });
  const className = ["dg-currency-row", entry.origin === "system" ? "is-system" : "", fresh ? "is-new" : ""].filter(Boolean).join(" ");
  // Hold reads, as everywhere; with nothing else for a tap to do, a tap reads too.
  const { handlers } = useHold({ onTap: read, onHold: read, className });
  const route = transfer ? `${names[entry.account] ?? entry.account} → ${names[entry.to!] ?? entry.to}` : names[entry.account] ?? entry.account;

  // In All a move nets to nothing, so it shows what moved, unsigned; inside an account it is signed but neutral.
  const moved = Math.abs(entry.effects[entry.account] ?? 0);
  const value =
    scope === "all" && transfer ? (
      <Amount amount={formatValue(moved)} still sign="⇄ " />
    ) : (
      <Amount amount={formatValue(Math.abs(amount))} still sign={amount > 0 ? "+" : amount < 0 ? MINUS : ""} />
    );
  const tone = transfer ? "neutral" : amount > 0 ? "gain" : amount < 0 ? "spend" : "neutral";
  const detail =
    scope !== "all" ? (
      <Amount amount={formatValue(balance)} still />
    ) : madeChange(entry.coins) ? (
      <CoinChange change={entry.coins} />
    ) : (
      route
    );

  return (
    <li>
      <button
        type="button"
        {...handlers}
        onContextMenu={(e) => {
          e.preventDefault();
          read();
        }}
      >
        <span className="dg-currency-tile" data-category={entry.category}>
          <Icon name={`dg-category-${entry.category}`} />
        </span>
        <span className="dg-currency-row-main">
          <span className="dg-currency-row-title">{title}</span>
          <span className="dg-currency-row-sub">
            {formatDay(entry.t)} · {formatTime(entry.t)} · {categoryOf(entry.category).name}
          </span>
        </span>
        <span className="dg-currency-row-end">
          <span className="dg-currency-row-amount" data-tone={tone}>
            {value}
          </span>
          <span className="dg-currency-row-detail">{detail}</span>
        </span>
      </button>
    </li>
  );
}

/**
 * One entry, read from the store so a change of category shows at once: when, what was typed,
 * the coins, the accounts, and the category with a way to change it. Undo stays the log's.
 */
function EntrySheet({ store, id }: { store: CharacterStore; id: string }): ReactNode {
  useStoreVersion(store);
  const labelId = useId();
  const entry = ledgerEntries(coinsLog(store.data.state)).find((e) => e.id === id);
  if (!entry) return <p className="dg-muted">This entry has been undone.</p>;
  const names = accountNames(store.resolved?.accounts ?? [], store.data.inventory?.accounts);
  const facts: [string, ReactNode][] = [
    ["When", formatWhen(entry.t)],
    ...(entry.note ? [["Note", entry.note] as [string, ReactNode]] : []),
    ...(entry.typed ? [["Typed", <span className="dg-currency-typed">{entry.typed}</span>] as [string, ReactNode]] : []),
    ["Coins", <CoinChange change={entry.coins} />],
    ["Account", entry.to ? `${names[entry.account] ?? entry.account} → ${names[entry.to] ?? entry.to}` : names[entry.account] ?? entry.account],
  ];
  return (
    <div className="dg-currency dg-currency-entry">
      <dl className="dg-currency-facts">
        {facts.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div id={labelId} className="dg-currency-label">
        Category
      </div>
      <div className="dg-currency-categories" role="radiogroup" aria-labelledby={labelId}>
        {CATEGORIES.map((c) => (
          <button
            key={c.key}
            type="button"
            role="radio"
            aria-checked={entry.category === c.key}
            className={entry.category === c.key ? "dg-currency-category is-on" : "dg-currency-category"}
            data-category={c.key}
            onClick={() => store.recategorise(entry.id, c.key)}
          >
            <Icon name={`dg-category-${c.key}`} />
            {c.name}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

function Summary({ rows, scope, onPick }: { rows: ScopedRow[]; scope: Scope; onPick: (category: string) => void }): ReactNode {
  const summary = spendingSummary(rows);
  const largest = summary.categories[0]?.amount ?? 0;
  return (
    <div className="dg-currency-summary">
      <div className="dg-currency-summary-head">
        <div className="dg-currency-summary-figure" data-tone="spend">
          <span className="dg-currency-label">Spent</span>
          <Amount amount={formatValue(summary.spent)} still />
        </div>
        <div className="dg-currency-summary-figure" data-tone="gain">
          <span className="dg-currency-label">Earned</span>
          <Amount amount={formatValue(summary.earned)} still />
        </div>
      </div>
      {summary.categories.length === 0 ? (
        <Empty>{scope === "all" ? "No spending yet." : "No spending from this account yet."}</Empty>
      ) : (
        <ul className="dg-currency-rows">
          {summary.categories.map((c) => (
            <li key={c.key}>
              <button type="button" className="dg-currency-row dg-currency-share" data-category={c.key} onClick={() => onPick(c.key)}>
                <span className="dg-currency-tile">
                  <Icon name={`dg-category-${c.key}`} />
                </span>
                <span className="dg-currency-row-main">
                  <span className="dg-currency-row-title">{categoryOf(c.key).name}</span>
                  <span className="dg-currency-bar" aria-hidden="true">
                    <span style={{ width: `${(c.amount / largest) * 100}%` }} />
                  </span>
                </span>
                <span className="dg-currency-row-end">
                  <span className="dg-currency-row-amount">
                    <Amount amount={formatValue(c.amount)} still />
                  </span>
                  <span className="dg-currency-row-detail">{Math.round(c.share * 100)}%</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A signed change, coin by coin, largest first, each letter tinted by its metal: `−13G +5S`. */
function CoinChange({ change }: { change: Coins }): ReactNode {
  const parts = denominations().filter((d) => change[d.key]);
  if (!parts.length) return <span className="dg-muted">Nothing</span>;
  return (
    <span className="dg-currency-change">
      {parts.map((d) => {
        const n = change[d.key]!;
        return (
          <span key={d.key} className="dg-amount-part" data-coin={d.key}>
            {n > 0 ? "+" : MINUS}
            {groupDigits(n)}
            <span className="dg-amount-letter">{d.letter}</span>
          </span>
        );
      })}
    </span>
  );
}
