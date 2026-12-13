/** Equipment and details: what a character carries and the facts about it. Spells are `spells.tsx`. */

import { useMemo, useRef, useState, type ReactNode } from "react";
import type { ResolvedCharacter } from "../../../../core/resolver/resolved";
import type { InventoryFile } from "../../../../core/types";
import type { CharacterStore } from "../../../character-store";
import { chooseAvatar, importAvatar } from "../../../avatar-actions";
import { Avatar } from "../../avatar";
import { Icon } from "../../components";
import { GlanceLine } from "../../item-glance";
import { usePlugin, useStoreVersion } from "../../context";
import { addInventoryItem, isStackable } from "../../../../core/index";
import { useSheet } from "../../narrow/sheet";
import { DetailBody, useDetail } from "../detail";
import { FacetPicker } from "../facet-picker";
import { StartingEquipment } from "../starting-equipment";
import { costText, ITEM_FACETS, itemIcon, itemReading, itemRows, weightText, type ItemRow } from "../item-adapter";
import { useBuilderFeatures } from "../features";
import { characterFilterOf } from "../model";
import { XpHint } from "./extras";
import { CustomItemFlow } from "../../custom-item";
import { AddButtons, InventoryRows, ItemDetail, useInventoryEditor } from "../../inventory-editor";
import { Amount, Purse } from "../../purse";
import { ON_HAND, openWith, type Account } from "../../../../core/currency/ledger";
import { priceAmounts, purchase, type Purchase } from "../../../../core/currency/shop";
import { formatValue } from "../../../../core/currency/format";
import { valueOf } from "../../../../core/currency/denominations";
import { InventoryTable } from "../../sheet-panels";

/**
 * The facet picker over every item. Each row stages a quantity and an Add button writes it.
 *
 * With Shop on, adding also pays: the item's listed value times the quantity, from On hand or
 * the account picked beside the toggle, by the transaction field's change-making
 * (`core/currency/shop.ts`), logged as one transaction named after the item. It is off each
 * time the picker opens, so nothing is charged by accident. A row the account can't cover is
 * greyed, with its price against the balance. `openingBalance` is the builder's: the payment
 * changes the opening balance its session holds, as its purse does (`openWith`).
 */
export function ItemPickerSheet({
  store,
  close,
  openingBalance,
}: {
  store: CharacterStore;
  close: () => void;
  openingBalance?: boolean;
}): ReactNode {
  useStoreVersion(store);
  const index = store.index!;
  const rows = useMemo(() => itemRows(index), [index]);
  const sheet = useSheet();
  const [custom, setCustom] = useState(false);
  const [shop, setShop] = useState(false);
  const [payFrom, setPayFrom] = useState(ON_HAND);
  const accounts = store.resolved?.accounts ?? [];
  const payer = accounts.find((a) => a.id === payFrom) ?? accounts[0];
  const deal = (r: ItemRow, quantity: number): Purchase | undefined =>
    shop && payer && r.value
      ? purchase(payer.coins, priceAmounts(r.value * quantity), quantity > 1 ? `${r.name} ×${quantity}` : r.name, { account: payer.id, item: { ...r.element, id: r.id } })
      : undefined;
  const file = (): InventoryFile => store.data.inventory ?? { kind: "inventory", schemaVersion: 1, items: [] };
  const owned: Record<string, number> = {};
  for (const e of file().items) if (e.id) owned[e.id] = (owned[e.id] ?? 0) + (e.quantity ?? 1);
  if (custom)
    return (
      <CustomItemFlow store={store} close={() => setCustom(false)} exit={() => setCustom(false)} />
    );
  return (
    <FacetPicker
      rows={rows}
      idOf={(r) => r.id}
      nameOf={(r) => r.name}
      searchOf={(r) => r.tags}
      facets={ITEM_FACETS}
      initialFilter={characterFilterOf(index, store.data.build)}
      allowList="default"
      sourceOf={(r) => r.source?.label ?? r.tag}
      iconOf={(r) => itemIcon(r.element)}
      renderMeta={(r) => <GlanceLine element={r.element} extra={[weightText(r.weight), costText(r.value)]} />}
      header={
        <ShopBar
          on={shop}
          onToggle={setShop}
          accounts={accounts}
          payer={payer}
          onPayFrom={setPayFrom}
        />
      }
      stagedNote={(r, quantity) => {
        if (!shop || !payer) return undefined;
        const bought = deal(r, quantity);
        if (!bought) return { text: "Free", tone: "muted" };
        const price = formatValue(r.value! * quantity).text;
        return bought.valid
          ? { text: `Pay ${price}`, tone: "muted" }
          : { text: `${price}, ${payer.name} has ${formatValue(valueOf(payer.coins)).text}`, tone: "warn", disabled: true };
      }}
      trailing={
        <button className="dg-fp-custom" onClick={() => setCustom(true)}>
          <Icon name="plus-circle" />
          <span className="dg-sr-only">Custom item</span>
        </button>
      }
      added={{}}
      owned={owned}
      onAdd={() => {}}
      onStep={() => {}}
      onAddMany={(r, quantity) => {
        const bought = deal(r, quantity);
        if (bought && !bought.valid) return;
        let next = file();
        for (let n = 0; n < quantity; n++) next = addInventoryItem(next, r.id, (i) => isStackable(index.get(i)));
        if (bought?.entry && openingBalance) next = openWith(next, bought.entry);
        else if (bought?.entry) store.moveCoins(bought.entry);
        store.update("inventory", next);
      }}
      // Reading an item goes one step in, on top of the picker: back is the picker as it was.
      onRead={(r) => {
        const uid = file().items.find((e) => e.id === r.id)?.uid;
        const spec = {
          ...itemReading(index, r.element, r.tag),
          actions: uid ? (
            <button
              className="dg-sheet-button"
              // The editor takes the reading's place, so it is still one step in from the list.
              onClick={() =>
                sheet.open({ title: r.name, body: () => <ItemDetail store={store} uid={uid} close={sheet.close} /> })
              }
            >
              Edit
            </button>
          ) : undefined,
        };
        sheet.open({ title: r.name, subtitle: r.tag, body: () => <DetailBody spec={spec} /> });
      }}
      close={close}
    />
  );
}

/** The Shop toggle above the item list, and which account pays once there is more than one. */
function ShopBar({
  on,
  onToggle,
  accounts,
  payer,
  onPayFrom,
}: {
  on: boolean;
  onToggle: (on: boolean) => void;
  accounts: Account[];
  payer?: Account;
  onPayFrom: (id: string) => void;
}): ReactNode {
  return (
    <div className={on ? "dg-shop-bar is-on" : "dg-shop-bar"}>
      <button type="button" className="dg-shop-toggle" role="switch" aria-checked={on} onClick={() => onToggle(!on)}>
        <Icon name="dg-shop" />
        <span className="dg-shop-toggle-text">
          <span className="dg-shop-toggle-label">Shop</span>
          <span className="dg-shop-toggle-hint">{on ? "Adding pays the listed price" : "Adding is free"}</span>
        </span>
        <span className="dg-shop-switch" aria-hidden="true" />
      </button>
      {on && payer ? (
        accounts.length > 1 ? (
          <label className="dg-shop-payer">
            <span className="dg-sr-only">Pay from</span>
            <select className="dropdown" value={payer.id} onChange={(e) => onPayFrom(e.currentTarget.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {formatValue(valueOf(a.coins)).text}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="dg-shop-balance">
            <Amount amount={formatValue(valueOf(payer.coins))} />
          </span>
        )
      ) : null}
    </div>
  );
}

export function EquipmentSection({
  store,
  character,
}: {
  store: CharacterStore;
  character: ResolvedCharacter;
}): ReactNode {
  const detail = useDetail();
  const editor = useInventoryEditor(store, { openingBalance: true });
  if (!store.index) return null;

  // The sheet's own purse and add button, in the sheet's order: purse, list, then add. Coins
  // change the opening balance, which the session holds with the rest of the inventory.
  return (
    <>
      <StartingEquipment store={store} character={character} />
      <section className="dg-inventory-head">
        <h4>Inventory</h4>
      </section>
      <Purse
        store={store}
        character={character}
        move={(entry) => store.update("inventory", openWith(store.data.inventory, entry))}
      />
      {detail.mode === "pane" ? (
        <InventoryTable character={character} store={store} />
      ) : (
        <InventoryRows store={store} character={character} />
      )}
      <AddButtons editor={editor} />
    </>
  );
}

/**
 * The portrait row: what is showing now, and the three ways to change it. The
 * avatar is a path in details.5e, so it saves at once rather than with the build.
 */
function AvatarField({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  const { app } = usePlugin();
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="dg-field dg-avatar-field">
      <span>Avatar</span>
      <div className="dg-avatar-field-row">
        <Avatar className="dg-avatar-preview" name={character.name} path={character.avatar} />
        <div className="dg-avatar-field-actions">
          <button type="button" onClick={() => chooseAvatar(app, store)}>
            Choose from vault…
          </button>
          <button type="button" onClick={() => input.current?.click()}>
            Import image…
          </button>
          {character.avatar ? (
            <button type="button" onClick={() => store.setAvatar(undefined)}>
              Remove
            </button>
          ) : null}
        </div>
        <input
          ref={input}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void importAvatar(app, store, file);
          }}
        />
      </div>
      {character.avatar ? <small className="dg-muted">{character.avatar}</small> : null}
    </div>
  );
}

export function DetailsSection({
  store,
  character,
}: {
  store: CharacterStore;
  character: ResolvedCharacter;
}): ReactNode {
  const features = useBuilderFeatures();
  const build = store.data.build;
  if (!build) return null;
  return (
    <>
      <AvatarField store={store} character={character} />
      <label className="dg-field">
        <span>Name</span>
        <input
          type="text"
          defaultValue={build.name ?? ""}
          onBlur={(e) =>
            store.mutateBuild((b) => ({ ...b, name: e.target.value }))
          }
        />
      </label>
      <label className="dg-field">
        <span>Experience</span>
        <input
          type="number"
          min={0}
          value={build.xp ?? 0}
          onChange={(e) =>
            store.mutateBuild((b) => ({
              ...b,
              xp: Math.max(0, Number(e.target.value)),
            }))
          }
        />
      </label>
      {features.xpHint ? (
        <XpHint xp={build.xp ?? 0} level={character.level} />
      ) : null}
      <p className="dg-muted">
        Everything else — traits, flaw, backstory — lives in the character's
        details note, which the sheet's Details section embeds.
      </p>
    </>
  );
}
