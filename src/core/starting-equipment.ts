/**
 * Starting equipment as a reconciliation. The build says which options are chosen; each
 * option's `equipment` part (and the picks of its `to: "inventory"` choices) is what it
 * should have put in the inventory. `build.starting` remembers what has been put there,
 * so a change touches only the difference: a pick swapped removes the old item and adds
 * the new, and something the player deleted by hand is not added back.
 *
 * Class equipment is the first character level's only: a choice declared at any other
 * level is ignored, so multiclassing adds none, and a reorder that changes the first
 * level's class moves the equipment exactly as a class change does. Background equipment
 * is build-scoped and always applies.
 */

import type { ContentIndex } from "./content";
import { addStartingEquipment, applyGoldDelta, entryItemId, sweepEntries, type Currency, type EntryOrigin } from "./inventory";
import { collect, type CollectResult } from "./resolver/collect";
import type { PendingChoice } from "./resolver/resolved";
import type { BuildFile, ChoiceDef, Element, InventoryEntry, InventoryFile, ItemElement, StartingState } from "./types";
import { itemDisplayName } from "./display";

const COINS = ["cp", "sp", "ep", "gp", "pp"] as const;

export interface PlannedGroup {
  origin: EntryOrigin;
  /** `in` is the id of the item holding this one, within the same group; `name` makes it an instance under that name. */
  items: { id: string; quantity?: number; in?: string; name?: string }[];
}

export interface StartingPlan {
  /** By `element|choice`. */
  groups: Record<string, PlannedGroup>;
  /** By element id: what each has put in the purse, the rolled gold included. */
  currency: Record<string, Currency>;
  /** Chosen options with gold to roll or type, for the builder to ask X of: added or not, so X can be rolled first. */
  golds: { element: string; dice?: string; multiplier: number }[];
}

/**
 * Whether a source's (a class's or background's) equipment has been added. A file written
 * before equipment waited to be added has applied items and no `claimed`: everything chosen
 * went straight in then, so every source counts as added, or the next reconcile would take
 * it all back out.
 */
export function isClaimed(starting: StartingState | undefined, source: string): boolean {
  if (starting?.claimed) return starting.claimed.includes(source);
  return !!starting && (Object.keys(starting.items).length > 0 || Object.keys(starting.currency).length > 0);
}

export const groupKey = (origin: { element: string; choice: string }): string => `${origin.element}|${origin.choice}`;

const sameOrigin = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** What the chosen options say the inventory should hold. */
export function startingPlan(collected: CollectResult, build: BuildFile, index?: ContentIndex): StartingPlan {
  const plan: StartingPlan = { groups: {}, currency: {}, golds: [] };
  const put = (origin: EntryOrigin, id: string, quantity: number, holder?: string, name?: string): void => {
    const group = (plan.groups[groupKey(origin)] ??= { origin, items: [] });
    const at = group.items.find((i) => i.id === id && i.in === holder && i.name === name);
    if (at) at.quantity = (at.quantity ?? 1) + quantity;
    else
      group.items.push({
        id,
        ...(quantity === 1 ? {} : { quantity }),
        ...(holder ? { in: holder } : {}),
        ...(name ? { name } : {}),
      });
  };
  // An item with `contents` brings them along, inside it.
  const add = (origin: EntryOrigin, id: string, quantity = 1, name?: string): void => {
    put(origin, id, quantity, undefined, name);
    for (const packed of index?.get(id)?.contents ?? []) put(origin, packed.item, (packed.quantity ?? 1) * quantity, id);
  };

  for (const el of collected.elements) {
    const lines = el.element.equipment ?? [];
    const picks = collected.choices.filter(
      (c) => c.definition.to === "inventory" && c.owner.id === el.element.id && sameOrigin(c.origin, el.origin),
    );
    if (!lines.length && !picks.length) continue;
    // A level-scoped one counts only at character level one.
    if (el.scope === "level" && el.levelIndex !== 0) continue;
    for (const line of lines)
      if (line.gold) plan.golds.push({ element: el.element.id, ...(line.gold.dice ? { dice: line.gold.dice } : {}), multiplier: line.gold.multiplier ?? 1 });
    // Nothing goes in until the player adds that source's equipment.
    if (!isClaimed(build.starting, el.origin[0] ?? el.element.id)) continue;
    const choice = el.occurrence?.split("@")[0] ?? "grant";
    const origin = { element: el.element.id, choice };
    const purse: Currency = {};
    for (const line of lines) {
      if (line.item) add(origin, line.item, line.quantity, line.name);
      if (line.currency)
        for (const coin of COINS) if (line.currency[coin]) purse[coin] = (purse[coin] ?? 0) + line.currency[coin]!;
      if (line.gold) {
        const multiplier = line.gold.multiplier ?? 1;
        if (line.gold.dice) {
          const x = build.starting?.gold?.[el.element.id]?.x;
          if (x) purse.gp = (purse.gp ?? 0) + x * multiplier;
        } else purse.gp = (purse.gp ?? 0) + multiplier;
      }
    }
    if (Object.keys(purse).length) plan.currency[el.element.id] = purse;

    for (const declared of picks) {
      for (const id of declared.chosen) add({ element: el.element.id, choice: declared.definition.id }, id);
    }
  }
  return plan;
}

export interface StartingResult {
  build: BuildFile;
  inventory: InventoryFile;
  /** Entries taken out of the inventory. */
  removed: InventoryEntry[];
  /** Entries left in because the player is using them; now ordinary items. */
  kept: InventoryEntry[];
  changed: boolean;
}

type PlannedItem = PlannedGroup["items"][number];

const quantityOf = (items: PlannedItem[] | undefined, id: string, holder?: string, name?: string): number =>
  (items ?? []).filter((i) => i.id === id && i.in === holder && i.name === name).reduce((n, i) => n + (i.quantity ?? 1), 0);

/**
 * Brings the inventory and the purse in line with the plan, from what was last applied.
 * Returns the very same objects when there is nothing to do.
 */
export function reconcileStarting(
  build: BuildFile,
  inventory: InventoryFile,
  plan: StartingPlan,
  next?: () => string,
): StartingResult {
  const prev: StartingState = build.starting ?? { items: {}, gold: {}, currency: {} };
  let file = inventory;
  const removed: InventoryEntry[] = [];
  const kept: InventoryEntry[] = [];

  const keys = new Set([...Object.keys(prev.items), ...Object.keys(plan.groups)]);
  for (const key of keys) {
    const was = prev.items[key];
    const now = plan.groups[key]?.items;
    const [element, ...rest] = key.split("|");
    const origin: EntryOrigin = plan.groups[key]?.origin ?? { element, choice: rest.join("|") };
    const lines = new Map<string, { id: string; in?: string; name?: string }>();
    for (const i of [...(was ?? []), ...(now ?? [])]) lines.set(`${i.in ?? ""}|${i.id}|${i.name ?? ""}`, { id: i.id, in: i.in, name: i.name });
    // Holders before what they hold, so a new pack exists when its contents are put in.
    const ordered = [...lines.values()].sort((a, b) => Number(!!a.in) - Number(!!b.in));
    const ofOrigin = (e: InventoryEntry): boolean => e.origin?.element === origin.element && e.origin.choice === origin.choice;
    const changed = ordered.filter((l) => quantityOf(was, l.id, l.in, l.name) !== quantityOf(now, l.id, l.in, l.name));
    // What an entry is packed in, when that is another entry of this group: the kit's own packing.
    const heldBy = (f: InventoryFile, e: InventoryEntry): string | undefined => {
      const holder = e.container ? f.items.find((h) => h.uid === e.container && ofOrigin(h)) : undefined;
      return holder && entryItemId(holder);
    };
    const gone = changed.filter((l) => quantityOf(was, l.id, l.in, l.name) > 0);
    if (gone.length) {
      const before = file;
      const swept = sweepEntries(
        before,
        (e) => ofOrigin(e) && gone.some((l) => l.id === entryItemId(e) && l.name === e.item?.name && l.in === heldBy(before, e)),
        (e) => heldBy(before, e) !== undefined,
      );
      file = swept.file;
      removed.push(...swept.removed);
      kept.push(...swept.kept);
    }
    for (const { id, in: holder, name } of changed) {
      const after = quantityOf(now, id, holder, name);
      if (after === 0) continue;
      const count = file.items.length;
      file = addStartingEquipment(file, origin, [{ id, quantity: after, ...(name ? { name } : {}) }], next);
      const holderEntry = holder ? file.items.find((h) => entryItemId(h) === holder && ofOrigin(h) && !h.container) : undefined;
      if (holderEntry) file = { ...file, items: file.items.map((e, i) => (i === count ? { ...e, container: holderEntry.uid } : e)) };
    }
  }

  const elements = new Set([...Object.keys(prev.currency), ...Object.keys(plan.currency)]);
  for (const element of elements) {
    const was = prev.currency[element] ?? {};
    const now = plan.currency[element] ?? {};
    for (const coin of COINS) {
      const delta = (now[coin] ?? 0) - (was[coin] ?? 0);
      if (!delta) continue;
      const current = file.currency?.[coin] ?? 0;
      file = coin === "gp" ? applyGoldDelta(file, delta) : { ...file, currency: { ...file.currency, [coin]: Math.max(0, current + delta) } };
    }
  }

  const state: StartingState = {
    items: Object.fromEntries(Object.entries(plan.groups).map(([k, g]) => [k, g.items])),
    gold: prev.gold,
    currency: plan.currency,
    ...(prev.claimed ? { claimed: prev.claimed } : {}),
  };
  const same = JSON.stringify(state) === JSON.stringify(prev) && file === inventory;
  return {
    build: same ? build : { ...build, starting: state },
    inventory: file,
    removed,
    kept,
    changed: !same,
  };
}

/** The whole thing from a build: collect, plan, reconcile. */
export function applyStarting(
  index: ContentIndex,
  build: BuildFile,
  inventory: InventoryFile | undefined,
  next?: () => string,
): StartingResult {
  const file = inventory ?? { kind: "inventory" as const, schemaVersion: 1, items: [] };
  return reconcileStarting(build, file, startingPlan(collect(index, build, inventory), build, index), next);
}

/**
 * What a choice offers. Starting equipment is mundane: a `to: "inventory"` choice offers an
 * item with a rarity only when its filter names it in `ids`, so "any simple weapon" is the
 * table's simple weapons and not every magic staff and mace in the source.
 */
export function choiceOptions(index: ContentIndex, def: ChoiceDef): Element[] {
  const matches = index.query(def.from);
  if (def.to !== "inventory") return matches;
  const named = new Set(namedIds(def.from));
  return matches.filter((el) => !(el as ItemElement).rarity || named.has(el.id));
}

const namedIds = (filter: ChoiceDef["from"]): string[] => [...(filter.ids ?? []), ...(filter.anyOf ?? []).flatMap(namedIds)];

/** Whether an element, or something it offers, puts items in the inventory. */
export function givesEquipment(get: (id: string) => Element | undefined, el: Element | undefined, depth = 3): boolean {
  if (!el || depth < 0) return false;
  if (el.equipment?.length) return true;
  return (el.choices ?? []).some(
    (c) => c.to === "inventory" || (c.from.ids ?? []).some((id) => givesEquipment(get, get(id), depth - 1)),
  );
}

/**
 * The pending choices that are about starting equipment: the ones that put picks in the
 * inventory, and the ones whose options lead to something that does. Only where it applies,
 * so a later class's level one is left out.
 */
export function equipmentChoices(pending: PendingChoice[], index: ContentIndex): PendingChoice[] {
  return pending.filter((c) => isEquipmentChoice(c, (id) => index.get(id)));
}

/** Whether one pending choice is about starting equipment; see `equipmentChoices`. */
export function isEquipmentChoice(c: PendingChoice, get: (id: string) => Element | undefined): boolean {
  return (
    (c.scope === "build" || c.levelIndex === 0) &&
    (c.definition.to === "inventory" || c.options.some((o) => givesEquipment(get, get(o.id))))
  );
}

/** The element a starting choice belongs to: the class or background it was reached from. */
export const equipmentRoot = (c: PendingChoice): string => c.origin[0] ?? c.source;

/** A line of what starting equipment holds, with what an option under it holds nested. */
export interface EquipmentReading {
  text: string;
  /** Set for an option among others, so its name can be set apart from what it holds. */
  option?: boolean;
  children?: EquipmentReading[];
}

/**
 * What an element's starting equipment is, read from the content rather than the build, so
 * every option says what it holds whether or not it is picked: the fixed items and coin, then
 * each choice with its options, nested as deep as the options go. An option that holds one thing
 * is that thing; a choice of items left open by tags is "of your choice".
 *
 * `choices` are the element's equipment choices as the resolver offered them, since a class's
 * are declared on a level; nested choices are read from their options' own `choices`.
 */
export function readStarting(
  element: Element,
  choices: { definition: ChoiceDef; options: { id: string }[] }[],
  get: (id: string) => Element | undefined,
): EquipmentReading[] {
  return [
    ...linesOf(element.equipment, get),
    ...choices.flatMap((c) => readChoice(c.definition, c.options.map((o) => o.id), get, 3)),
  ];
}

/**
 * What an element hands out with nothing left to choose, as the lines a card lists: its items
 * and coin, and starting gold when it is a fixed amount. Gold on dice is left out, since the
 * builder asks for it in a field of its own.
 */
export function givenOutright(element: Element, get: (id: string) => Element | undefined): string[] {
  return linesOf(
    (element.equipment ?? []).filter((line) => !line.gold?.dice),
    get,
  ).map((line) => line.text);
}

const itemName = (get: (id: string) => Element | undefined, id: string): string => itemDisplayName(get(id)?.name ?? id);

function linesOf(lines: Element["equipment"], get: (id: string) => Element | undefined): EquipmentReading[] {
  return (lines ?? []).flatMap((line): EquipmentReading[] => {
    if (line.item) {
      const name = line.name ? itemDisplayName(line.name) : itemName(get, line.item);
      return [{ text: line.quantity && line.quantity > 1 ? `${line.quantity} × ${name}` : name }];
    }
    if (line.currency) {
      const coins = COINS.filter((coin) => line.currency![coin]).map((coin) => `${line.currency![coin]} ${coin}`);
      return coins.length ? [{ text: coins.join(", ") }] : [];
    }
    if (line.gold) {
      const multiplier = line.gold.multiplier ?? 1;
      const amount = line.gold.dice ? `${line.gold.dice}${multiplier === 1 ? "" : ` × ${multiplier}`}` : `${multiplier}`;
      return [{ text: `Starting gold: ${amount} gp` }];
    }
    return [];
  });
}

function readChoice(def: ChoiceDef, ids: string[] | undefined, get: (id: string) => Element | undefined, depth: number): EquipmentReading[] {
  const count = def.count > 1 ? `${def.count} × ` : "";
  // Items left open by a filter: the choice's name says what kind.
  if (!ids?.length) return [{ text: `${count}${def.name ?? "Item"} of your choice` }];
  const options = ids.map((id) => get(id)).filter((el): el is Element => !!el);
  if (def.to === "inventory" || options.every((o) => o.kind === "item")) {
    const names = ids.map((id) => itemName(get, id));
    return [{ text: names.length === 1 ? `${count}${names[0]}` : `${choose(def.count)}: ${orList(names)}` }];
  }
  const read = options.map((option): EquipmentReading => {
    const inner =
      depth > 0
        ? [...linesOf(option.equipment, get), ...(option.choices ?? []).flatMap((c) => readChoice(c, c.from.ids, get, depth - 1))]
        : [];
    // One thing is just that thing; the option's name would only restate it.
    if (inner.length === 1 && !inner[0].children) return inner[0];
    return { text: option.name, option: true, children: inner.length ? inner : undefined };
  });
  return [{ text: choose(def.count), children: read }];
}

const choose = (count: number): string => (count > 1 ? `Choose ${count}` : "Choose one");
const orList = (names: string[]): string =>
  names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}` : names.join("");
