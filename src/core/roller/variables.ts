/**
 * The `@name` variables a typed roll can use, read from the resolved character
 * when the roll is made. Adding one is one entry in `VARIABLES`.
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
  proficiency: { read: (c) => c.proficiencyBonus.value, aliases: ["prof"] },
  level: { read: (c) => c.level },
  str: { read: abilityMod("str") },
  dex: { read: abilityMod("dex") },
  con: { read: abilityMod("con") },
  int: { read: abilityMod("int") },
  wis: { read: abilityMod("wis") },
  cha: { read: abilityMod("cha") },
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
