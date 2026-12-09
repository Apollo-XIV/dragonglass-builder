/** Real-looking elements for the patch tests, with modifier keys as W1 derives them. */

import type { Element } from "../../src/core/types";
import type { EntityLookup, Patch, PatchLayer, PatchOp } from "../../src/core/patch";
import { canonicalJson, isDeleted, type OverlayResult } from "../../src/core/patch";

export function dwarf(): Element {
  return {
    id: "srd:species:dwarf",
    kind: "species",
    name: "Dwarf",
    source: "srd",
    page: 5,
    text: "Bold and hardy.",
    tags: ["srd-species"],
    modifiers: [
      { key: "abilities.con.score.add", target: "abilities.con.score", op: "add", value: 2 },
      { key: "speed.walk.base", target: "speed.walk", op: "base", value: 25, text: "Speed: 25 feet." },
      { key: "senses.darkvision.base", target: "senses.darkvision", op: "base", value: 60 },
      { key: "languages.include", target: "languages", op: "include", value: ["Common", "Dwarvish"] },
    ],
    grants: ["srd:dwarf:darkvision", "srd:dwarf:stonecunning"],
    choices: [
      {
        id: "srd:species:dwarf:tool-proficiency",
        name: "Tool Proficiency",
        count: 1,
        from: { kind: "tool", tags: ["dwarf-tool"] },
      },
    ],
    effects: [
      {
        id: "srd:dwarf:darkvision",
        name: "Darkvision",
        modifiers: [{ key: "senses.darkvision.base", target: "senses.darkvision", op: "base", value: 60 }],
      },
    ],
  } as unknown as Element;
}

export function paladin(hitDie = 10): Element {
  return {
    id: "srd:class:paladin",
    kind: "class",
    name: "Paladin",
    source: "srd",
    hitDie,
    primaryAbility: ["str", "cha"],
    tags: ["srd-class"],
    multiclassRequires: { all: [{ type: "ability", ability: "str", min: 13 }, { type: "ability", ability: "cha", min: 13 }] },
    tables: { "lay-on-hands": [5, 10, 15, 20] },
    equipment: [
      { key: "srd:item:chain-mail", item: "srd:item:chain-mail" },
      { key: "srd:item:holy-symbol", item: "srd:item:holy-symbol" },
    ],
    levels: {
      "1": {
        grants: ["srd:paladin:divine-sense", "srd:paladin:lay-on-hands"],
        modifiers: [
          { key: "saves.wis.proficiency", target: "saves.wis", op: "proficiency", value: "proficient" },
          { key: "saves.cha.proficiency", target: "saves.cha", op: "proficiency", value: "proficient" },
        ],
        choices: [{ id: "srd:paladin:skills", count: 2, from: { kind: "skill", ids: ["srd:skill:athletics", "srd:skill:insight"] } }],
      },
      "2": { grants: ["srd:paladin:divine-smite"] },
    },
    resources: [{ id: "srd:paladin:lay-on-hands-pool", name: "Lay on Hands", max: 5, recharge: [{ on: "long-rest" }] }],
  } as unknown as Element;
}

export function longsword(): Element {
  return {
    id: "srd:item:longsword",
    kind: "item",
    name: "Longsword",
    source: "srd",
    tags: ["weapon", "martial"],
    weapon: { category: "martial", damage: "1d8", damageType: "slashing", properties: ["versatile"] },
    actions: [{ id: "attack", name: "Attack", activation: "action", cost: { "slots.1": 0 } }],
  } as unknown as Element;
}

export function lookupOf(...elements: Element[]): EntityLookup {
  const map = new Map(elements.map((e) => [e.id, e]));
  return (id) => map.get(id);
}

export function patch(ops: PatchOp[], name?: string): Patch {
  return { format: "dragonglass-patch", schemaVersion: 1, ...(name ? { name } : {}), ops };
}

export function layer(id: string, ops: PatchOp[]): PatchLayer {
  return { id, patch: patch(ops) };
}

/** What a scope sees for an id once the overlay is laid over the base. */
export function effective(base: EntityLookup, overlay: OverlayResult, id: string): Element | undefined {
  if (!overlay.entities.has(id)) return base(id);
  const v = overlay.entities.get(id)!;
  return isDeleted(v) ? undefined : v;
}

export const same = (a: unknown, b: unknown) => (a === undefined || b === undefined ? a === b : canonicalJson(a) === canonicalJson(b));
