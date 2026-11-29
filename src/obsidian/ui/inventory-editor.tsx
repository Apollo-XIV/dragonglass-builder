/**
 * Editing the inventory from the sheet, shared by both layouts so they behave as
 * siblings: the "+" actions, the detail view of one entry, and the coin fields. Every
 * write is `inventory.5e` through the store, which already logs and undoes it.
 *
 * The detail view reads the entry from the store, not from props: it is shown in a
 * sheet that sits above whatever opened it, so a prop would be one update behind.
 */

import { Fragment, useState, type ReactNode } from "react";
import {
  containerChoices,
  inventoryTree,
  removeInventoryEntry,
  setContainer,
  spendOneInventoryItem,
} from "../../core/index";
import type { InventoryNode } from "../../core/index";
import type { ResolvedCharacter, ResolvedItem } from "../../core/resolver/resolved";
import type { InventoryEntry, InventoryFile, ItemElement } from "../../core/types";
import type { CharacterStore } from "../character-store";
import { ItemPickerSheet } from "./builder/sections/collections";
import { Icon } from "./components";
import { Group, StepperRow, Toggle } from "./form";
import { GlanceLine, glanceText } from "./item-glance";
import { itemIcon } from "./builder/item-adapter";
import { CustomItemFlow } from "./custom-item";
import { useStoreVersion } from "./context";
import { useSheet } from "./narrow/sheet";
import { ReadRow } from "./narrow/targets";

export const COINS = ["pp", "gp", "ep", "sp", "cp"] as const;

const emptyFile = (): InventoryFile => ({
  kind: "inventory",
  schemaVersion: 1,
  items: [],
});

/** Whether an item can hold others: tagged as a container, or already holding something. */
export function isContainerEntry(
  store: CharacterStore,
  file: InventoryFile,
  entry: InventoryEntry,
): boolean {
  const element = entry.id ? store.index?.get(entry.id) : entry.item;
  const tags = (element?.tags as string[] | undefined) ?? [];
  return (
    tags.includes("container") ||
    (element as { itemType?: string } | undefined)?.itemType === "container" ||
    file.items.some((e) => e.container === entry.uid)
  );
}

/** Whether tapping an item should toggle equipped: it is gear that is worn or wielded. */
export function canEquip(item: ResolvedItem): boolean {
  const el = item.element as {
    itemType?: string;
    armor?: unknown;
    weapon?: unknown;
    requiresEquipped?: boolean;
  };
  return Boolean(
    el.armor || el.weapon || el.requiresEquipped || el.itemType === "shield",
  );
}

export interface InventoryEditor {
  patch: (index: number, change: Partial<InventoryEntry>) => void;
  remove: (index: number) => void;
  put: (index: number, container: string | undefined) => void;
  useOne: (index: number) => void;
  setCurrency: (coin: string, value: number) => void;
  openPicker: () => void;
  /** Opens the detail view of one entry, by uid. */
  openDetail: (uid: string) => void;
}

export function useInventoryEditor(store: CharacterStore): InventoryEditor {
  const sheet = useSheet();
  const file = (): InventoryFile => store.data.inventory ?? emptyFile();
  const write = (next: InventoryFile): void => store.update("inventory", next);
  return {
    patch: (index, change) =>
      write({
        ...file(),
        items: file().items.map((e, i) =>
          i === index ? { ...e, ...change } : e,
        ),
      }),
    remove: (index) => write(removeInventoryEntry(file(), index)),
    put: (index, container) => write(setContainer(file(), index, container)),
    useOne: (index) => write(spendOneInventoryItem(file(), index)),
    setCurrency: (coin, value) =>
      write({
        ...file(),
        currency: {
          ...file().currency,
          [coin]: Math.max(0, Math.floor(value) || 0),
        },
      }),
    openPicker: () =>
      sheet.open({
        title: "Add items",
        tall: true,
        body: () => <ItemPickerSheet store={store} close={sheet.close} />,
      }),
    openDetail: (uid) =>
      sheet.open({
        title:
          store.resolved?.inventory.find((i) => i.entry.uid === uid)?.name ??
          "Item",
        body: () => <ItemDetail store={store} uid={uid} close={sheet.close} />,
      }),
  };
}

/** The button that sits with the list. */
export function AddButtons({ editor }: { editor: InventoryEditor }): ReactNode {
  return (
    <div className="dg-inv-add">
      <button className="dg-add-button" onClick={editor.openPicker}>
        <Icon name="plus" />
        Add items
      </button>
    </div>
  );
}

/**
 * The narrow sheet's inventory list, which the builder's equipment list shares. Tap equips; a
 * bag's contents fold under it, and tapping a bag opens it.
 */
export function InventoryRows({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  const editor = useInventoryEditor(store);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  if (character.inventory.length === 0) return <p className="dg-muted">Nothing carried.</p>;
  const toggle = (uid: string): void =>
    setOpen((was) => {
      const next = new Set(was);
      if (!next.delete(uid)) next.add(uid);
      return next;
    });

  const row = (node: InventoryNode, depth: number): ReactNode => {
    const { item, children } = node;
    const holds = children.length > 0;
    const shown = holds && open.has(item.entry.uid);
    const extra = holdNotes(node);
    return (
      <Fragment key={item.entry.uid}>
        <ReadRow
          title={item.quantity > 1 ? `${item.name} ×${item.quantity}` : item.name}
          icon={itemIcon(item.element as ItemElement)}
          subtitle={glanceText(item.element, extra, holds)}
          meta={<GlanceLine element={item.element} extra={extra} holds={holds} />}
          className={["dg-item-row", depth ? "is-nested" : "", shown ? "is-open" : ""].filter(Boolean).join(" ")}
          onTap={
            canEquip(item)
              ? () => editor.patch(item.index, { equipped: !item.equipped })
              : holds
                ? () => toggle(item.entry.uid)
                : undefined
          }
          detail={(close) => <ItemDetail store={store} uid={item.entry.uid} close={close} />}
        >
          {canEquip(item) ? (
            <button
              className={item.equipped ? "dg-inv-equip is-on" : "dg-inv-equip"}
              aria-pressed={item.equipped}
              onClick={() => editor.patch(item.index, { equipped: !item.equipped })}
            >
              {item.equipped ? "Equipped" : "Equip"}
              <span className="dg-sr-only"> {item.name}</span>
            </button>
          ) : null}
          {holds ? (
            <button className="dg-inv-fold" aria-expanded={shown} onClick={() => toggle(item.entry.uid)}>
              <Icon name="chevron-down" />
              <span className="dg-sr-only">
                {shown ? "Close" : "Open"} {item.name}
              </span>
            </button>
          ) : null}
        </ReadRow>
        {shown ? (
          <div className="dg-inv-held">
            {children.map((child) => row(child, depth + 1))}
          </div>
        ) : null}
      </Fragment>
    );
  };

  return <>{inventoryTree(character.inventory).map((node) => row(node, 0))}</>;
}

/**
 * What a row's glance adds for the entry: attuned, then its weight. A bag says what it holds and
 * weighs as it is carried, itself and everything in it, so the row is one number, not two.
 */
function holdNotes(node: InventoryNode): string[] {
  const { item, held, heldWeight } = node;
  if (!held) return entryNotes(item);
  const total = item.weight * item.quantity + heldWeight;
  return [item.attuned ? "Attuned" : "", `${held} inside`, total ? weightLabel(total) : ""].filter(Boolean);
}

const weightLabel = (lb: number): string => `${Math.round(lb * 100) / 100} lb`;

/** What the entry adds to the item's glance: being attuned, and its weight. Equipped has its own button. */
function entryNotes(item: ResolvedItem): string[] {
  return [item.attuned ? "Attuned" : "", item.weight ? `${item.weight} lb` : ""].filter(Boolean);
}

/**
 * Where an entry came from, when starting equipment added it: said once in its details rather
 * than on every row, since at level one that is most of the list.
 */
function OriginNote({ store, entry }: { store: CharacterStore; entry: InventoryEntry }): ReactNode {
  if (!entry.origin) return null;
  // The entry records the option that gave it ("Equipment"); the class or background it was reached from reads better.
  const giver = store.resolved?.elements.find((e) => e.id === entry.origin!.element);
  const from = store.index?.get(giver?.origin[0] ?? entry.origin.element)?.name;
  return (
    <p className="dg-inv-origin">
      <Icon name="dg-item-pack" />
      <span>
        Starting equipment{from ? ` from ${from}` : ""}. Changing that choice in the builder takes it back,
        unless it is equipped or attuned.
      </span>
    </p>
  );
}

/** Everything about one entry that a row does not show. */
export function ItemDetail({
  store,
  uid,
  close,
}: {
  store: CharacterStore;
  uid: string;
  close: () => void;
}): ReactNode {
  useStoreVersion(store);
  const editor = useInventoryEditor(store);
  const sheet = useSheet();
  const file = store.data.inventory ?? emptyFile();
  const index = file.items.findIndex((e) => e.uid === uid);
  const item = store.resolved?.inventory.find((i) => i.entry.uid === uid);
  if (index < 0 || !item) return <p className="dg-muted">This item is gone.</p>;
  const entry = file.items[index];
  const element = item.element as {
    itemType?: string;
    attunement?: boolean;
    text?: unknown;
  };
  const bags = containerChoices(file, index, (e) =>
    isContainerEntry(store, file, e),
  );
  const nameOf = (e: InventoryEntry): string =>
    store.resolved?.inventory.find((i) => i.entry.uid === e.uid)?.name ??
    e.id ??
    "Item";
  const charges = store.resolved?.resources.find(
    (r) => r.source === item.element.id,
  );

  const equippable = canEquip(item) || item.equipped;

  return (
    <div className="dg-inv-detail">
      {item.aside ? <p className="dg-inv-aside">{item.aside}.</p> : null}
      {typeof element.text === "string" ? <p className="dg-inv-text">{element.text}</p> : null}
      <Group>
        <StepperRow label="Quantity" min={1} value={item.quantity} onChange={(n) => editor.patch(index, { quantity: n })} />
        {equippable ? (
          <Toggle label="Equipped" checked={item.equipped} onChange={(v) => editor.patch(index, { equipped: v })} />
        ) : null}
        {element.attunement ? (
          <Toggle label="Attuned" checked={item.attuned} onChange={(v) => editor.patch(index, { attuned: v })} />
        ) : null}
        <label className="dg-form-row">
          <span className="dg-form-label">Kept in</span>
          <select
            className="dropdown dg-form-select"
            value={entry.container ?? ""}
            onChange={(e) => editor.put(index, e.currentTarget.value || undefined)}
          >
            <option value="">Carried loose</option>
            {bags.map((b) => (
              <option key={b.uid} value={b.uid}>
                {nameOf(b)}
              </option>
            ))}
          </select>
        </label>
        {charges ? (
          <div className="dg-form-row">
            <span className="dg-form-label">Charges</span>
            <span className="dg-form-value">
              {charges.remaining} <span className="dg-muted">/ {charges.max}</span>
            </span>
          </div>
        ) : null}
      </Group>
      <Group label="Notes">
        <label className="dg-form-row is-stacked">
          <textarea
            key={entry.uid}
            className="dg-form-textarea"
            rows={2}
            aria-label="Notes"
            placeholder="Where it came from, who it belonged to, what it's for"
            defaultValue={entry.notes ?? ""}
            onBlur={(e) => editor.patch(index, { notes: e.currentTarget.value || undefined })}
          />
        </label>
      </Group>
      <OriginNote store={store} entry={entry} />
      <div className="dg-inv-actions">
        {element.itemType === "consumable" ? (
          <button
            className="dg-add-button is-primary"
            onClick={() => {
              editor.useOne(index);
              if (item.quantity <= 1) close();
            }}
          >
            <Icon name={itemIcon(item.element as ItemElement)} />
            Use one
          </button>
        ) : null}
        {entry.item ? (
          <button
            className="dg-add-button"
            onClick={() =>
              sheet.open({
                title: "Edit item",
                tall: true,
                body: () => <CustomItemFlow store={store} close={sheet.close} edit={uid} />,
              })
            }
          >
            <Icon name="pencil" />
            Edit
          </button>
        ) : null}
        <button
          className="dg-add-button is-destructive"
          onClick={() => {
            editor.remove(index);
            close();
          }}
        >
          <Icon name="trash-2" />
          Remove
        </button>
      </div>
    </div>
  );
}

/**
 * How much is carried against how much can be: a thin bar under the numbers, warning in its
 * last fifth and red past the limit, so a glance says whether the next pick-up is a problem.
 */
export function CarryMeter({ carried }: { carried: ResolvedCharacter["carried"] }): ReactNode {
  const share = carried.capacity > 0 ? carried.weight / carried.capacity : 0;
  const tone = share > 1 ? "is-over" : share >= 0.8 ? "is-near" : "";
  return (
    <div className={["dg-carry", tone].filter(Boolean).join(" ")}>
      <div className="dg-carry-numbers">
        <span>
          <strong>{Math.round(carried.weight * 10) / 10}</strong> lb carried
        </span>
        <span className="dg-muted">
          {share > 1 ? "over your " : "of "}
          {Math.round(carried.capacity)} lb
        </span>
      </div>
      <div
        className="dg-carry-track"
        role="meter"
        aria-label="Carried weight"
        aria-valuemin={0}
        aria-valuemax={carried.capacity}
        aria-valuenow={carried.weight}
      >
        <div className="dg-carry-fill" style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
    </div>
  );
}

/** The five coin fields, for the narrow sheet; the desktop panel has its own. */
export function CurrencyFields({
  store,
}: {
  store: CharacterStore;
}): ReactNode {
  useStoreVersion(store);
  const editor = useInventoryEditor(store);
  const currency = store.data.inventory?.currency ?? {};
  const [draft, setDraft] = useState<Record<string, string>>({});
  return (
    <div className="dg-currency">
      {COINS.map((coin) => (
        <label key={coin}>
          <span>{coin.toUpperCase()}</span>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            value={draft[coin] ?? String(currency[coin] ?? 0)}
            onChange={(e) =>
              setDraft({ ...draft, [coin]: e.currentTarget.value })
            }
            onBlur={(e) => {
              editor.setCurrency(coin, Number(e.currentTarget.value));
              setDraft(({ [coin]: _gone, ...rest }) => rest);
            }}
          />
        </label>
      ))}
    </div>
  );
}
