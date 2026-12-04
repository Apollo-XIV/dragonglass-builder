import type { ActionDef, Element, InnateSpellDef, ItemElement, ScaledFields, SpellElement, SpellListAddition } from "../types";
import { grantId } from "../resolver/collect";
import type { ResolvedAction } from "../resolver/resolved";

/** One labelled line of an element's reference data: a spell's range, say. */
export interface Fact {
  label: string;
  value: string;
}

export const ordinal = (n: number): string => {
  const rem = n % 100;
  if (rem >= 11 && rem <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
};

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Cost is stored in copper pieces; show it in the largest coin that divides it evenly. */
function costOf(copper: number): string {
  if (copper % 100 === 0) return `${copper / 100} gp`;
  if (copper % 10 === 0) return `${copper / 10} sp`;
  return `${copper} cp`;
}

function itemFacts(item: ItemElement): Fact[] {
  const facts: Fact[] = [];
  if (item.weapon) {
    const { damage, damageType, category, properties, range } = item.weapon;
    facts.push({ label: "Damage", value: damageType ? `${damage} ${damageType}` : damage });
    if (category) facts.push({ label: "Category", value: capitalise(category.replace(/-/g, " ")) });
    if (properties?.length) facts.push({ label: "Properties", value: properties.map(capitalise).join(", ") });
    if (range) facts.push({ label: "Range", value: range });
  }
  if (item.armor) {
    const { base, dexMax, category, stealthDisadvantage } = item.armor;
    if (typeof base === "number") {
      const dex = dexMax === undefined ? " + Dex" : dexMax === null ? "" : dexMax === 0 ? "" : ` + Dex (max ${dexMax})`;
      facts.push({ label: "Armor class", value: `${base}${dex}` });
    }
    if (category) facts.push({ label: "Category", value: capitalise(category) });
    if (stealthDisadvantage) facts.push({ label: "Stealth", value: "Disadvantage" });
  }
  if (item.rarity) facts.push({ label: "Rarity", value: capitalise(item.rarity.replace(/-/g, " ")) });
  if (item.attunement) facts.push({ label: "Attunement", value: "Required" });
  if (typeof item.value === "number") facts.push({ label: "Cost", value: costOf(item.value) });
  if (typeof item.weight === "number") facts.push({ label: "Weight", value: `${item.weight} lb` });
  return facts;
}

/** The last segment of an id, for when no name is known: "srd:spell:alarm" → "alarm". */
const tail = (id: string): string => id.slice(id.lastIndexOf(":") + 1).replace(/-/g, " ");

/** How an innate cast is paid for, in a word or two. */
function castOf(def: InnateSpellDef): string | undefined {
  if (def.cost) return Object.entries(def.cost).map(([pool, amount]) => `${typeof amount === "number" ? amount : `${amount.min}+`} ${tail(pool)}`).join(", ");
  if (def.uses !== undefined) {
    const rest = def.recharge?.find((r) => r.on === "long-rest" || r.on === "short-rest" || r.on === "dawn" || r.on === "dusk" || r.on === "midnight");
    return rest ? `${def.uses}/${rest.on === "short-rest" ? "short rest" : "long rest"}` : `${def.uses} uses`;
  }
  return undefined;
}

/**
 * What an element gives, for an option that is a bundle of other things: a list of
 * spells with a grant rule, a row of proficiencies. Shown in the option card, where the
 * text alone would say nothing about what picking it does.
 */
function givesFacts(element: Element, nameOf: (id: string) => string | undefined): Fact[] {
  const name = (id: string): string => nameOf(id) ?? tail(id);
  const facts: Fact[] = [];
  const grants = (element.grants ?? []).map(grantId);
  if (grants.length) facts.push({ label: "Grants", value: grants.map(name).join(", ") });
  const innate = (element.innateSpells ?? []).filter((s): s is InnateSpellDef & { spell: string } => typeof s.spell === "string");
  if (innate.length)
    facts.push({
      label: "Innate spells",
      value: innate.map((s) => (castOf(s) ? `${name(s.spell)} (${castOf(s)})` : name(s.spell))).join(", "),
    });
  const additions = (element.spellListAdditions ?? []) as SpellListAddition[];
  const added = additions.flatMap((a) => a.spells ?? []);
  if (added.length) facts.push({ label: "Spell list", value: added.map(name).join(", ") });
  return facts;
}

/** What a spell's actions resolved to, so the reading can say the character's own numbers. */
export interface ResolvedReading {
  actions?: readonly ResolvedAction[];
  /** The character's level, which picks the current tier of a cantrip. */
  level?: number;
  /** The slot stepper is drawn beside the reading and says what each slot does, so the slot steps are left out. */
  slotStepper?: boolean;
}

const many = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** One scaled field, as the reading says it: "8d6 fire", "1d8 + 3 healing", "3 darts", "1 creature". */
function fieldText(def: ActionDef, field: keyof ScaledFields, value: string | number): string {
  if (field === "damage") return def.damageType ? `${value} ${def.damageType}` : String(value);
  if (field === "heal") return `${value} healing`;
  if (field === "count") return def.countNoun ? many(Number(value), def.countNoun) : `×${value}`;
  return many(Number(value), "creature");
}

/**
 * How each of a spell's actions grows, one line each: "8d6 fire · +1d6 per slot level above
 * 3rd", "2d10 fire · 3d10 at 11th, 4d10 at 17th" (the current tier first). Read from the
 * resolved action where there is one, so the numbers are the character's; from the definition
 * otherwise, as a picker shows it.
 */
function scalingFacts(spell: SpellElement, reading: ResolvedReading): Fact[] {
  const defs = (spell.actions ?? []) as ActionDef[];
  const scaled = defs.filter((d) => d.scaling?.slot || d.scaling?.level);
  const spellLevel = typeof spell.spellLevel === "number" ? spell.spellLevel : 0;
  return scaled.flatMap((def): Fact[] => {
    const r = reading.actions?.find((a) => a.id === def.id);
    const label = scaled.length > 1 ? (def.name ?? def.id) : "Scaling";
    const lines: string[] = [];
    const slot = def.scaling?.slot;
    if (slot && spellLevel > 0 && !reading.slotStepper) {
      const every = slot.every && slot.every > 1 ? `${slot.every} slot levels` : "slot level";
      const own: Partial<Record<keyof ScaledFields, string | number | undefined>> = {
        damage: r?.damageResolved ?? def.damage,
        heal: r?.healResolved ?? def.heal,
        count: r?.count ?? def.count,
        targets: r?.targets ?? def.targets,
      };
      for (const field of ["damage", "heal", "count", "targets"] as const) {
        const step = slot[field];
        const base = own[field];
        if (step === undefined || base === undefined) continue;
        lines.push(`${fieldText(def, field, base)} · +${step} per ${every} above ${ordinal(spellLevel)}`);
      }
    }
    const tiers = def.scaling?.level;
    if (tiers) {
      const steps = Object.entries(tiers)
        .map(([at, fields]) => ({ at: Number(at), fields }))
        .filter((t) => Number.isInteger(t.at))
        .sort((a, b) => a.at - b.at);
      const resolvedAt = (at: number) => r?.levelTiers?.find((t) => t.level === at);
      for (const field of ["damage", "heal", "count", "targets"] as const) {
        if (!steps.some((t) => t.fields[field] !== undefined)) continue;
        const level = reading.level ?? 0;
        const later = steps.filter((t) => t.at > level && t.fields[field] !== undefined);
        const own = field === "damage" ? (r ? r.damageResolved : def.damage) : field === "heal" ? (r ? r.healResolved : def.heal) : (r ? r[field] : def[field]);
        const now = own !== undefined ? fieldText(def, field, own) : undefined;
        const next = later.map((t) => `${resolvedAt(t.at)?.[field] ?? t.fields[field]} at ${ordinal(t.at)}`).join(", ");
        if (now || next) lines.push([now ?? "None", next].filter(Boolean).join(" · "));
      }
    }
    return lines.map((value) => ({ label, value }));
  });
}

/**
 * The reference data an element carries beside its text: a spell's range and
 * components, an item's damage, cost and weight. Any element that grants, casts or
 * adds spells says so after. `nameOf` turns the ids it names into names.
 */
export function factsOf(
  element: Element | undefined,
  nameOf: (id: string) => string | undefined = () => undefined,
  reading: ResolvedReading = {},
): Fact[] {
  if (!element) return [];
  if (element.kind === "item") return [...itemFacts(element as ItemElement), ...givesFacts(element, nameOf)];
  if (element.kind !== "spell") return givesFacts(element, nameOf);
  const spell = element as SpellElement;
  const facts: Fact[] = [];
  const level = typeof spell.spellLevel === "number" ? spell.spellLevel : undefined;
  if (level !== undefined) {
    const school = spell.school ? capitalise(spell.school) : undefined;
    facts.push({
      label: "Level",
      value: level === 0 ? (school ? `${school} cantrip` : "Cantrip") : `${ordinal(level)} level${school ? ` ${school.toLowerCase()}` : ""}`,
    });
  }
  const castingTime = spell.castingTime
    ? spell.ritual && !/ritual/i.test(spell.castingTime)
      ? `${spell.castingTime} (ritual)`
      : spell.castingTime
    : spell.ritual
      ? "Ritual"
      : undefined;
  if (castingTime) facts.push({ label: "Casting time", value: castingTime });
  if (spell.range) facts.push({ label: "Range", value: spell.range });
  if (spell.components) facts.push({ label: "Components", value: spell.components });
  if (spell.duration) {
    const concentrating = spell.concentration && !/concentration/i.test(spell.duration);
    facts.push({ label: "Duration", value: concentrating ? `Concentration, ${spell.duration}` : spell.duration });
  }
  // Once the scaling is read, as a line here or as the stepper beside it, the prose would say it again.
  const scaling = scalingFacts(spell, reading);
  facts.push(...scaling);
  const stepped = reading.slotStepper && ((spell.actions ?? []) as ActionDef[]).some((d) => d.scaling?.slot);
  if (spell.higherLevels && !scaling.length && !stepped) facts.push({ label: "At higher levels", value: spell.higherLevels });
  return [...facts, ...givesFacts(element, nameOf)];
}
