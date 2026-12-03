/**
 * The `@name` variables a typed roll can use, read from the resolved character
 * when the roll is made. Adding one is one entry in `VARIABLES`, whose order is
 * the message log's keys'.
 */

import type { ResolvedCharacter } from "../resolver/resolved";
import type { Ability } from "../types";
import type { VariableResolver } from "./evaluate";

interface VariableSpec {
  read: (character: ResolvedCharacter) => number;
  aliases?: string[];
}

const abilityMod =
  (ability: Ability) =>
  (character: ResolvedCharacter): number =>
    character.abilities[ability]?.mod ?? 0;

const VARIABLES: Record<string, VariableSpec> = {
  str: { read: abilityMod("str") },
  dex: { read: abilityMod("dex") },
  con: { read: abilityMod("con") },
  int: { read: abilityMod("int") },
  wis: { read: abilityMod("wis") },
  cha: { read: abilityMod("cha") },
  proficiency: { read: (c) => c.proficiencyBonus.value, aliases: ["prof"] },
  level: { read: (c) => c.level },
};

const BY_NAME = new Map<string, VariableSpec>();
for (const [name, spec] of Object.entries(VARIABLES)) {
  BY_NAME.set(name, spec);
  for (const alias of spec.aliases ?? []) BY_NAME.set(alias, spec);
}

/** Without a character, no variable resolves: a roll that names one is refused. */
export function characterVariables(character: ResolvedCharacter | undefined): VariableResolver {
  return {
    get: (name) => {
      const spec = BY_NAME.get(name.toLowerCase());
      return spec && character ? spec.read(character) : undefined;
    },
    names: () => [...BY_NAME.keys()],
  };
}

export interface VariableKey {
  /** The shortest name it answers to, which is what a key inserts. */
  name: string;
  value: number | undefined;
}

/** Every variable once, by its shortest name, with its value for this character. */
export function characterVariableKeys(character: ResolvedCharacter | undefined): VariableKey[] {
  return Object.entries(VARIABLES).map(([name, spec]) => ({
    name: [name, ...(spec.aliases ?? [])].reduce((a, b) => (b.length < a.length ? b : a)),
    value: character ? spec.read(character) : undefined,
  }));
}
