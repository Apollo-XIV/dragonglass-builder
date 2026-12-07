/**
 * The shop: the item picker with Buy in place of Add. Buying an item goes one step in, to its
 * price: the listed value, which can be typed over for this purchase only, and Buy, which pays
 * it from the on-hand account and adds one to the inventory. Paying is one transaction through
 * `store.moveCoins`, the item's name its note, so it is in the history and undone like any
 * other; the rule it is checked by is the transaction field's (`core/currency/shop.ts`).
 */

import { useId, useMemo, useState, type ReactNode } from "react";
import { addInventoryItem, isStackable } from "../../core/index";
import { formatCoins, formatTotal } from "../../core/currency/format";
import { ON_HAND } from "../../core/currency/ledger";
import { parsePrice, priceAmounts, priceText, purchase } from "../../core/currency/shop";
import type { Coins } from "../../core/currency/denominations";
import type { CharacterStore } from "../character-store";
import { DetailBody } from "./builder/detail";
import { FacetPicker } from "./builder/facet-picker";
import { costText, ITEM_FACETS, itemIcon, itemReading, itemRows, weightText, type ItemRow } from "./builder/item-adapter";
import { characterFilterOf } from "./builder/model";
import { useStoreVersion } from "./context";
import { GlanceLine } from "./item-glance";
import { useSheet } from "./narrow/sheet";
import { Amount } from "./purse";

/** Opens the shop, one sheet from wherever it is called. */
export function useShop(store: CharacterStore): () => void {
  const sheet = useSheet();
  return () => sheet.open({ title: "Shop", tall: true, body: () => <ShopSheet store={store} close={sheet.close} /> });
}

function ShopSheet({ store, close }: { store: CharacterStore; close: () => void }): ReactNode {
  useStoreVersion(store);
  const index = store.index;
  const rows = useMemo(() => (index ? itemRows(index) : []), [index]);
  const sheet = useSheet();
  if (!index) return null;
  const buy = (r: ItemRow): void =>
    sheet.open({ title: r.name, subtitle: r.tag, body: () => <PurchaseSheet store={store} row={r} close={sheet.close} /> });
  return (
    <FacetPicker
      rows={rows}
      idOf={(r) => r.id}
      nameOf={(r) => r.name}
      searchOf={(r) => r.tags}
      facets={ITEM_FACETS}
      initialFilter={characterFilterOf(index, store.data.build)}
      sourceOf={(r) => r.source?.label ?? r.tag}
      iconOf={(r) => itemIcon(r.element)}
      renderMeta={(r) => <GlanceLine element={r.element} extra={[weightText(r.weight), costText(r.value)]} />}
      added={{}}
      onAdd={() => {}}
      onStep={() => {}}
      // Each row's button is Buy, and reading a row is its price: both go one step in.
      toggle={{ isOn: () => false, onToggle: buy, labels: { off: "Buy", on: "Buy" }, icons: { off: "dg-buy", on: "dg-buy" } }}
      onRead={buy}
      close={close}
    />
  );
}

/**
 * One purchase. The price field reads the transaction field's amounts (`12g 5s`); it starts at
 * the listed value and an edit lasts for this purchase only. Buy is disabled, with no toast,
 * while the field can't be read or the purse can't cover it.
 */
export function PurchaseSheet({ store, row, close }: { store: CharacterStore; row: ItemRow; close: () => void }): ReactNode {
  useStoreVersion(store);
  const sheet = useSheet();
  const priceId = useId();
  const [text, setText] = useState(() => priceText(row.value));
  const purse = (store.resolved?.accounts.find((a) => a.id === ON_HAND)?.coins ?? {}) as Coins;
  const price = parsePrice(text);
  const deal = purchase(purse, price.error ? [] : price.amounts, row.name);
  const valid = !price.error && deal.valid;
  const listed = priceAmounts(row.value ?? 0);
  const left = deal.outcome?.after ?? purse;

  const buy = (): void => {
    if (!valid || !store.index) return;
    const index = store.index;
    if (deal.entry) store.moveCoins(deal.entry);
    store.update("inventory", addInventoryItem(store.data.inventory ?? { kind: "inventory", schemaVersion: 1, items: [] }, row.id, (i) => isStackable(index.get(i))));
    close();
  };

  return (
    <div className="dg-currency dg-shop-buy">
      <dl className="dg-shop-facts">
        <dt>Market value</dt>
        <dd>{listed.length ? <Amount amount={formatCoins(listed[0].coins)} /> : <span className="dg-muted">Not listed</span>}</dd>
        <dt>On hand after</dt>
        <dd data-tone={deal.valid ? undefined : "danger"}>
          {deal.valid ? <Amount amount={formatCoins(left)} /> : <Amount amount={formatTotal(deal.outcome?.total ?? 0)} />}
        </dd>
      </dl>
      <div className="dg-shop-price">
        <label className="dg-currency-label" htmlFor={priceId}>
          Price
        </label>
        <input
          id={priceId}
          className="dg-currency-input"
          type="text"
          placeholder="Free"
          autoComplete="off"
          spellCheck={false}
          value={text}
          aria-invalid={price.error ? true : undefined}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              buy();
            }
          }}
        />
      </div>
      <div className="dg-currency-actions">
        <button
          type="button"
          className="dg-button is-quiet"
          onClick={() => store.index && sheet.open({ title: row.name, subtitle: row.tag, body: () => <DetailBody spec={itemReading(store.index!, row.element, row.tag)} /> })}
        >
          Details
        </button>
        <button type="button" className="dg-button is-cta" disabled={!valid} onClick={buy}>
          Buy
        </button>
      </div>
    </div>
  );
}
