/**
 * The currency details view's account dropdown, and the sheets it opens: an account's own
 * (rename, icon, delete), held from its row, and making a new one.
 *
 * The list opens over the view under the pill, and a tap or Escape anywhere else closes it. A tap picks an
 * account, a hold (a right-click on a desktop) reads it. Making, renaming and re-iconing edit
 * the inventory file and move no money; a delete first moves what the account holds to On hand
 * as one logged entry (`closingMove`), so an undo brings both back.
 */

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { valueOf } from "../../core/currency/denominations";
import { formatTotal, formatValue } from "../../core/currency/format";
import {
  ACCOUNT_ICONS,
  ACCOUNT_TEMPLATES,
  accountNameError,
  closeAccount,
  closingMove,
  createAccount,
  currencyTotals,
  ON_HAND,
  renameAccount,
  setAccountIcon,
  type Account,
} from "../../core/currency/ledger";
import type { Scope } from "../../core/currency/history";
import type { CharacterStore } from "../character-store";
import { Icon } from "./components";
import { useStoreVersion } from "./context";
import { useHold } from "./narrow/hold";
import { useSheet } from "./narrow/sheet";
import { Amount, weightLine } from "./purse";

const ALL_ICON = "all";

export function AccountPicker({
  store,
  accounts,
  scope,
  onPick,
}: {
  store: CharacterStore;
  accounts: Account[];
  scope: Scope;
  onPick: (scope: Scope) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const sheet = useSheet();
  const triggerId = useId();
  const hasAccounts = accounts.length > 1;
  const selected = accounts.find((a) => a.id === scope);
  const totals = currencyTotals(accounts, []);
  const root = useRef<HTMLDivElement>(null);

  // Over the page, so anything outside it closes it. Escape is caught on the way down, before
  // the sheet's own Escape would close the whole view.
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const escape = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", escape, true);
    };
  }, [open]);

  const pick = (next: Scope): void => {
    onPick(next);
    setOpen(false);
  };
  const inspect = (id: string): void =>
    sheet.open({
      title: accounts.find((a) => a.id === id)?.name ?? "Account",
      body: () => <AccountSheet store={store} id={id} />,
    });
  const create = (): void =>
    sheet.open({
      title: "New account",
      body: () => <NewAccountSheet store={store} onCreated={pick} />,
    });

  return (
    <div ref={root} className={open ? "dg-acct is-open" : "dg-acct"}>
      <button
        id={triggerId}
        type="button"
        className="dg-acct-trigger"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon
          name={`dg-account-${selected?.icon ?? ALL_ICON}`}
          className="dg-acct-trigger-icon"
        />
        <span className="dg-acct-trigger-name">
          {selected?.name ?? "All accounts"}
        </span>
        <Icon name="chevron-down" className="dg-acct-chevron" />
      </button>
      <div className="dg-acct-menu" inert={!open}>
        <ul className="dg-acct-list" role="listbox" aria-labelledby={triggerId}>
          {/* With no other accounts, All is the same as On hand and isn't listed. */}
          {hasAccounts ? (
            <AccountOption
              icon={ALL_ICON}
              name="All accounts"
              balance={
                <Amount amount={formatTotal(totals.allAccounts)} still />
              }
              selected={scope === "all"}
              onPick={() => pick("all")}
            />
          ) : null}
          {accounts.map((a) => (
            <AccountOption
              key={a.id}
              icon={a.icon}
              name={a.name}
              balance={<Amount amount={formatValue(valueOf(a.coins))} still />}
              selected={scope === a.id}
              onPick={() => pick(a.id)}
              onInspect={() => inspect(a.id)}
            />
          ))}
          <li>
            <button
              type="button"
              className="dg-acct-option is-add"
              onClick={create}
            >
              <span className="dg-acct-tile">
                <Icon name="plus" />
              </span>
              <span className="dg-acct-name">Account</span>
            </button>
          </li>
        </ul>
      </div>
    </div>
  );
}

function AccountOption({
  icon,
  name,
  balance,
  selected,
  onPick,
  onInspect,
}: {
  icon: string;
  name: string;
  balance: ReactNode;
  selected: boolean;
  onPick: () => void;
  onInspect?: () => void;
}): ReactNode {
  const { handlers } = useHold({
    onTap: onPick,
    onHold: onInspect,
    className: selected ? "dg-acct-option is-selected" : "dg-acct-option",
  });
  return (
    <li role="option" aria-selected={selected}>
      <button
        type="button"
        {...handlers}
        onContextMenu={(e) => {
          e.preventDefault();
          onInspect?.();
        }}
      >
        <span className="dg-acct-tile">
          <Icon name={`dg-account-${icon}`} />
        </span>
        <span className="dg-acct-name">{name}</span>
        <span className="dg-acct-balance">{balance}</span>
        <span className="dg-acct-check">
          {selected ? <Icon name="check" /> : null}
        </span>
      </button>
    </li>
  );
}

/**
 * One account, read from the store (a sheet stays open over changes): its balance, and for any
 * account but On hand its name, icon and delete.
 */
function AccountSheet({
  store,
  id,
}: {
  store: CharacterStore;
  id: string;
}): ReactNode {
  useStoreVersion(store);
  const sheet = useSheet();
  const accounts = store.resolved?.accounts ?? [];
  const account = accounts.find((a) => a.id === id);
  const [name, setName] = useState(account?.name ?? "");
  if (!account)
    return <p className="dg-muted">This account has been deleted.</p>;
  const amount = formatValue(valueOf(account.coins));
  const nameError = accountNameError(accounts, name, id);

  const header = (
    <div className="dg-acct-sheet-head">
      <span className="dg-acct-tile is-large">
        <Icon name={`dg-account-${account.icon}`} />
      </span>
      <span className="dg-acct-sheet-balance">
        <Amount amount={amount} still />
        <span className="dg-muted">
          {account.default ? weightLine(account.coins) : "Weightless"}
        </span>
      </span>
    </div>
  );
  if (account.default)
    return (
      <div className="dg-currency dg-acct-sheet">
        {header}
        <p className="dg-muted">
          The coins you carry. On hand is always here, and can't be renamed or
          deleted.
        </p>
      </div>
    );

  const rename = (): void => {
    if (nameError || name.trim() === account.name) return;
    store.update("inventory", renameAccount(store.data.inventory, id, name));
  };
  const remove = (): void => {
    const move = closingMove(account);
    const close = (): void => {
      if (move) store.moveCoins(move);
      store.update("inventory", closeAccount(store.data.inventory, id));
      sheet.close();
    };
    if (!move) return close();
    // Coins never go with it: they move to On hand, as one entry in the history.
    sheet.open({
      title: `Delete ${account.name}?`,
      modal: true,
      body: () => (
        <p>
          {account.name} holds {amount.plain}. Deleting it moves that to On
          hand, as one entry you can undo.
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
              sheet.close();
              close();
            }}
          >
            Delete
          </button>
        </>
      ),
    });
  };

  return (
    <div className="dg-currency dg-acct-sheet">
      {header}
      <NameField
        value={name}
        error={name.trim() === account.name ? undefined : nameError}
        onChange={setName}
        onDone={rename}
        onBlur={rename}
      />
      <IconGrid
        value={account.icon}
        onPick={(icon) =>
          store.update(
            "inventory",
            setAccountIcon(store.data.inventory, id, icon),
          )
        }
      />
      <button
        type="button"
        className="dg-sheet-button is-destructive dg-acct-delete"
        onClick={remove}
      >
        <Icon name="trash-2" />
        Delete account
      </button>
    </div>
  );
}

/** Making an account: a template to start from, then its name and icon. */
function NewAccountSheet({
  store,
  onCreated,
}: {
  store: CharacterStore;
  onCreated: (id: string) => void;
}): ReactNode {
  const sheet = useSheet();
  const accounts = store.resolved?.accounts ?? [];
  const [name, setName] = useState("");
  const [icon, setIcon] = useState("pouch");
  const startId = useId();
  const error = accountNameError(accounts, name);
  const create = (): void => {
    if (error) return;
    const id = `acct-${globalThis.crypto.randomUUID().slice(0, 8)}`;
    store.update(
      "inventory",
      createAccount(store.data.inventory, name, id, icon),
    );
    onCreated(id);
    sheet.close();
  };
  return (
    <div className="dg-currency dg-acct-sheet">
      <span id={startId} className="dg-currency-label">
        Start from
      </span>
      <div className="dg-acct-templates" role="group" aria-labelledby={startId}>
        {ACCOUNT_TEMPLATES.map((t) => (
          <button
            key={t.icon}
            type="button"
            className={
              name === t.name && icon === t.icon
                ? "dg-acct-template is-on"
                : "dg-acct-template"
            }
            onClick={() => {
              setName(t.name);
              setIcon(t.icon);
            }}
          >
            <Icon name={`dg-account-${t.icon}`} />
            {t.name}
          </button>
        ))}
      </div>
      <NameField
        value={name}
        error={name ? error : undefined}
        onChange={setName}
        onDone={create}
        autoFocus
      />
      <IconGrid value={icon} onPick={setIcon} />
      <button
        type="button"
        className="dg-sheet-button mod-cta dg-acct-create"
        disabled={!!error}
        onClick={create}
      >
        Create account
      </button>
    </div>
  );
}

function NameField({
  value,
  error,
  onChange,
  onDone,
  onBlur,
  autoFocus,
}: {
  value: string;
  error?: string;
  onChange: (value: string) => void;
  onDone: () => void;
  onBlur?: () => void;
  autoFocus?: boolean;
}): ReactNode {
  return (
    <label className="dg-acct-field">
      <span className="dg-currency-label">Name</span>
      <input
        className="dg-currency-input"
        type="text"
        placeholder="Account name"
        autoFocus={autoFocus}
        value={value}
        aria-invalid={error ? true : undefined}
        onChange={(e) => onChange(e.currentTarget.value)}
        onBlur={onBlur}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onDone();
          }
        }}
      />
      {error ? <span className="dg-acct-error">{error}</span> : null}
    </label>
  );
}

function IconGrid({
  value,
  onPick,
}: {
  value: string;
  onPick: (icon: string) => void;
}): ReactNode {
  const labelId = useId();
  return (
    <div className="dg-acct-field">
      <span id={labelId} className="dg-currency-label">
        Icon
      </span>
      <div
        className="dg-acct-icons"
        role="radiogroup"
        aria-labelledby={labelId}
      >
        {ACCOUNT_ICONS.filter((i) => i !== ON_HAND).map((icon) => (
          <button
            key={icon}
            type="button"
            role="radio"
            aria-checked={value === icon}
            className={value === icon ? "dg-acct-icon is-on" : "dg-acct-icon"}
            onClick={() => onPick(icon)}
          >
            <Icon name={`dg-account-${icon}`} />
            <span className="dg-sr-only">{icon}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
