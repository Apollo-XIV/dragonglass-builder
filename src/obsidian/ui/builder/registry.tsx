/**
 * The builder's sections, as data. Which sections exist for this character, what
 * each one says about itself, and what its body is — and nothing about how they
 * are arranged. The narrow layout scrolls them under a rail; the desktop sets
 * them out as tabs.
 */

import { type ReactNode } from "react";
import type { ResolvedCharacter } from "../../../core/resolver/resolved";
import { isEquipmentChoice } from "../../../core/starting-equipment";
import type { CharacterStore } from "../../character-store";
import { CharacterContentManagement } from "../content-management/character";
import { ProgressionBrowser } from "./sections/browse";
import type { BuilderFeatures } from "./features";
import { BUILDER_ICONS } from "./model";
import { DetailsSection, EquipmentSection } from "./sections/collections";
import { SpellsSection } from "./sections/spells";
import { ProgressionSection } from "./sections/progression";
import { OriginSection } from "./sections/origin";
import { ReviewSection } from "./sections/review";

export interface SectionDef {
  id: string;
  label: string;
  icon: string;
  status?: string;
  /** Something here needs a decision. */
  attention?: boolean;
  body: ReactNode;
}

export function builderSections(
  store: CharacterStore,
  character: ResolvedCharacter,
  features: BuilderFeatures,
): SectionDef[] {
  // Starting equipment is chosen in the equipment section, so it is counted there.
  const equipmentOpen = (c: { complete: boolean }): boolean => !c.complete;
  const isGear = (c: (typeof character.pendingChoices)[number]): boolean => isEquipmentChoice(c, (id) => store.index?.get(id));
  const openOrigin = character.pendingChoices.filter((c) => c.scope === "build" && !c.complete && !isGear(c)).length;
  const openLevels = character.pendingChoices.filter((c) => c.scope === "level" && !c.complete && !isGear(c)).length;
  const openGear = character.pendingChoices.filter((c) => isGear(c) && equipmentOpen(c)).length;
  const sections: Omit<SectionDef, "icon">[] = [];

  sections.push({
    id: "origin",
    label: "Origin",
    status: [character.species?.name, character.background?.name].filter(Boolean).join(" · "),
    attention: openOrigin > 0,
    body: <OriginSection store={store} character={character} />,
  });

  sections.push({
    id: "levels",
    label: "Levels",
    status: `Level ${character.level} of ${character.level}`,
    attention: openLevels > 0,
    body: <ProgressionSection store={store} character={character} />,
  });

  if (character.spellcasting?.classes.length)
    sections.push({
      id: "spells",
      label: "Spells",
      status: `${character.spellcasting.spells.length} known`,
      body: <SpellsSection store={store} character={character} />,
    });

  sections.push({
    id: "equipment",
    label: "Equipment",
    status: `${character.inventory.length} items`,
    attention: openGear > 0,
    body: <EquipmentSection store={store} character={character} />,
  });

  sections.push({ id: "details", label: "Details", body: <DetailsSection store={store} character={character} /> });

  sections.push({
    id: "review",
    label: "Review",
    status: openOrigin + openLevels + openGear > 0 ? `${openOrigin + openLevels + openGear} open` : "ready",
    body: <ReviewSection character={character} store={store} />,
  });

  if (features.browse)
    sections.push({ id: "browse", label: "Browse", body: <ProgressionBrowser store={store} /> });
  // The content manager's overview; its Edit screens, and what they push, open in the sidebar.
  if (features.sources) sections.push({ id: "sources", label: "Sources", body: <CharacterContentManagement store={store} inSheets /> });

  return sections.map((section) => ({ ...section, icon: BUILDER_ICONS[section.id] ?? "circle" }));
}

/** Order sections by a layout's preference; any it does not name follow in their own order. */
export function orderSections(sections: SectionDef[], order: readonly string[]): SectionDef[] {
  const rest = new Map(sections.map((s) => [s.id, s]));
  const ordered: SectionDef[] = [];
  for (const id of order) {
    const section = rest.get(id);
    if (section) ordered.push(section);
    rest.delete(id);
  }
  return [...ordered, ...rest.values()];
}
