/**
 * The currency details view, opened from the purse's details button as a sheet: a phone's
 * bottom sheet, the desktop's side panel, so closing it is the way back to the sheet in both.
 *
 * A first, plain pass: one scrolling page of stacked sections, each a component that takes
 * the store and nothing else and depends on none of the others, so any of them can move
 * behind a screen of its own. The rules are `core/currency/` (`ledger.ts` for accounts,
 * `history.ts`, `shop.ts`); every coin that moves goes through `store.moveCoins`, so it is in
 * the log and undone by the log's undo. Making, renaming and deleting an account edit the
 * inventory file and move no money, except the move a delete makes first (`closingMove`).
 */

import { useState, type ReactNode } from "react";
import { denominations, type Coins } from "../../core/currency/denominations";
import { describeChange, formatCoins, groupDigits, MINUS } from "../../core/currency/format";
import { accountNames, formatWhen, historyRows, type HistoryRow } from "../../core/currency/history";
import {
  accountNameError,
  closeAccount,
  closingMove,
  coinsLog,
  createAccount,
  renameAccount,
  type Account,
} from "../../core/currency/ledger";
import { parseTransaction, previewTransaction } from "../../core/currency/transaction";
import type { CharacterStore } from "../character-store";
import { Empty, Section } from "./components";
import { useStoreVersion } from "./context";
import { useHold } from "./narrow/hold";
import { useSheet } from "./narrow/sheet";
import { Amount } from "./purse";
import { useShop } from "./shop";

/** Opens the details view, one sheet from wherever it is called. */
export function useCurrencyDetails(store: CharacterStore): () => void {
  const sheet = useSheet();
  return () => sheet.open({ title: "Currency", tall: true, body: () => <CurrencyDetails store={store} /> });
}

export function CurrencyDetails({ store }: { store: CharacterStore }): ReactNode {
  return (
    <div className="dg-currency">
      <CurrencyActions store={store} />
      <AccountsSection store={store} />
      <HistorySection store={store} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Header actions
// ---------------------------------------------------------------------------

export function CurrencyActions({ store }: { store: CharacterStore }): ReactNode {
  const openShop = useShop(store);
  return (
    <div className="dg-currency-actions">
      <button type="button" className="dg-button" onClick={openShop}>
        Shop
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

export function AccountsSection({ store }: { store: CharacterStore }): ReactNode {
  useStoreVersion(store);
  const [naming, setNaming] = useState<string | undefined>();
  const accounts = store.resolved?.accounts ?? [];
  const nameError = naming === undefined ? undefined : accountNameError(accounts, naming);

  const create = (): void => {
    if (naming === undefined || nameError) return;
    store.update("inventory", createAccount(store.data.inventory, naming, `acct-${globalThis.crypto.randomUUID().slice(0, 8)}`));
    setNaming(undefined);
  };

  return (
    <Section
      title="Accounts"
      action={
        naming === undefined ? (
          <button type="button" className="dg-button is-quiet" onClick={() => setNaming("")}>
            New account
          </button>
        ) : null
      }
    >
      {naming !== undefined ? (
        <NameField
          value={naming}
          error={nameError}
          confirm="Create"
          onChange={setNaming}
          onConfirm={create}
          onCancel={() => setNaming(undefined)}
        />
      ) : null}
      <ul className="dg-currency-list">
        {accounts.map((a) => (
          <AccountRow key={a.id} store={store} account={a} accounts={accounts} />
        ))}
      </ul>
    </Section>
  );
}

function AccountRow({ store, account, accounts }: { store: CharacterStore; account: Account; accounts: Account[] }): ReactNode {
  const sheet = useSheet();
  const [renaming, setRenaming] = useState<string | undefined>();
  const [text, setText] = useState("");
  const amount = formatCoins(account.coins);
  const renameError = renaming === undefined ? undefined : accountNameError(accounts, renaming, account.id);
  // Another account's own transaction field: the purse's grammar and rule, against this pile.
  const parse = parseTransaction(text);
  const { valid } = previewTransaction(account.coins, parse);
  const apply = (): void => {
    const { outcome } = previewTransaction(account.coins, parse);
    if (!valid || !outcome) return;
    store.moveCoins({ account: account.id, kind: "transaction", change: outcome.change, typed: parse.typed, note: parse.note });
    setText("");
  };

  const remove = (): void => {
    const move = closingMove(account);
    const close = (): void => {
      if (move) store.moveCoins(move);
      store.update("inventory", closeAccount(store.data.inventory, account.id));
    };
    if (!move) return close();
    // Coins never go with it: they move to the on-hand account, as one entry in the history.
    sheet.open({
      title: `Delete ${account.name}?`,
      modal: true,
      body: () => (
        <p>
          {account.name} holds {amount.plain}. Deleting it moves them to On hand, as one transaction you can undo.
        </p>
      ),
      actions: () => (
        <>
          <button className="dg-sheet-button" onClick={sheet.close}>
            Cancel
          </button>
          <button
            className="dg-sheet-button is-destructive"
            onClick={() => {
              close();
              sheet.close();
            }}
          >
            Delete
          </button>
        </>
      ),
    });
  };

  return (
    <li className="dg-currency-account">
      <div className="dg-currency-account-head">
        {renaming === undefined ? (
          <span className="dg-currency-account-name">{account.name}</span>
        ) : (
          <NameField
            value={renaming}
            error={renameError}
            confirm="Rename"
            onChange={setRenaming}
            onConfirm={() => {
              if (renameError) return;
              store.update("inventory", renameAccount(store.data.inventory, account.id, renaming));
              setRenaming(undefined);
            }}
            onCancel={() => setRenaming(undefined)}
          />
        )}
        <span className="dg-currency-balance">
          <Amount amount={amount} />
        </span>
      </div>
      {account.default || renaming !== undefined ? null : (
        <div className="dg-currency-account-tools">
          <input
            className="dg-currency-input"
            type="text"
            placeholder="+50g deposit"
            aria-label={`Transaction for ${account.name}: amounts, then a note`}
            autoComplete="off"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                apply();
              }
            }}
          />
          <button type="button" className="dg-button" disabled={!valid} onClick={apply}>
            Apply
          </button>
          <button type="button" className="dg-button is-quiet" onClick={() => setRenaming(account.name)}>
            Rename
          </button>
          <button type="button" className="dg-button is-quiet" onClick={remove}>
            Delete
          </button>
        </div>
      )}
    </li>
  );
}

function NameField({
  value,
  error,
  confirm,
  onChange,
  onConfirm,
  onCancel,
}: {
  value: string;
  error?: string;
  confirm: string;
  onChange: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
}): ReactNode {
  return (
    <div className="dg-currency-name">
      <input
        className="dg-currency-input"
        type="text"
        placeholder="Account name"
        aria-label="Account name"
        autoFocus
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onConfirm();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          }
        }}
      />
      <button type="button" className="dg-button" disabled={!!error} onClick={onConfirm}>
        {confirm}
      </button>
      <button type="button" className="dg-button is-quiet" onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Transaction history
// ---------------------------------------------------------------------------

export function HistorySection({ store }: { store: CharacterStore }): ReactNode {
  useStoreVersion(store);
  const names = accountNames(store.resolved?.accounts ?? [], store.data.inventory?.accounts);
  const rows = historyRows(coinsLog(store.data.state), names);
  return (
    <Section title="History">
      {rows.length === 0 ? (
        <Empty>No transactions yet.</Empty>
      ) : (
        <ol className="dg-currency-list">
          {rows.map((row) => (
            <HistoryItem key={row.id} row={row} />
          ))}
        </ol>
      )}
    </Section>
  );
}

function HistoryItem({ row }: { row: HistoryRow }): ReactNode {
  const [when, setWhen] = useState(false);
  const toggle = (): void => setWhen((w) => !w);
  // Hold reads, as everywhere: here it shows when it happened. A right-click is the desktop's hold.
  const { handlers } = useHold({ onHold: toggle, className: "dg-currency-tx" });
  const shared = row.moves.length > 1 || row.moves[0].account !== "On hand";
  return (
    <li>
      <button
        type="button"
        {...handlers}
        onContextMenu={(e) => {
          e.preventDefault();
          toggle();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggle();
          }
        }}
      >
        <span className="dg-sr-only">{row.plain}</span>
        <span className="dg-currency-tx-main" aria-hidden="true">
          <span className="dg-currency-typed">{row.typed}</span>
          {row.note ? <span className="dg-currency-note">{row.note}</span> : null}
        </span>
        <span className="dg-currency-moves" aria-hidden="true">
          {row.moves.map((m) => (
            <span key={m.account} className="dg-currency-move">
              {shared ? <span className="dg-currency-move-account">{m.account}</span> : null}
              <CoinChange change={m.change} />
            </span>
          ))}
        </span>
        {when ? <time dateTime={row.t}>{formatWhen(row.t)}</time> : null}
      </button>
    </li>
  );
}

/** A signed change, coin by coin, largest first, each letter tinted by its metal: `−1G +3S`. */
function CoinChange({ change }: { change: Coins }): ReactNode {
  const parts = denominations().filter((d) => change[d.key]);
  if (!parts.length) return <span className="dg-muted">{describeChange(change)}</span>;
  return (
    <span className="dg-currency-change">
      {parts.map((d) => {
        const n = change[d.key]!;
        return (
          <span key={d.key} className="dg-amount-part" data-coin={d.key} data-sign={n > 0 ? "gain" : "spend"}>
            {n > 0 ? "+" : MINUS}
            {groupDigits(n)}
            <span className="dg-amount-letter">{d.letter}</span>
          </span>
        );
      })}
    </span>
  );
}
