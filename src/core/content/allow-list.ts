/**
 * The sourcebook allow-list as a wall (spec §5). Pure, so the builder's pickers and the
 * character's diagnostics read one rule.
 *
 * - **Offering**: a picker doesn't offer an element whose sourcebook the allow-list keeps
 *   out (`allowsElement`). Something that isn't content (an ability, a level number) is
 *   never walled. The item lists a DM's gift arrives through (Add items, a custom item
 *   copied from an existing one) take it as a default the player can lift instead, as the
 *   content browser does; the builder's choices and spell preparation keep it as a wall.
 * - **Holding**: what a character already has stays, whatever the allow-list says. It is
 *   not removed or invalidated; `allowListViolations` names it, as a warning, so tightening
 *   the filter never breaks a character.
 */

import type { BuildFile, Diagnostic, Element, SpellsFile } from "../types";
import type { ContentIndex } from "./index";
import { matchesFilter, type SourceFilter, type SourcebookRef } from "./source-filter";

/** A sourcebook as the filter sees it. */
export function sourcebookRefOf(index: ContentIndex, sourcebookId: string): SourcebookRef | undefined {
  const book = index.sourcebook(sourcebookId);
  return book ? { id: book.id, label: book.abbreviation ?? book.id, name: book.name, ruleset: index.ruleset(book.id) } : undefined;
}

export function isEmptyFilter(filter: SourceFilter | undefined): boolean {
  return !filter || Object.keys(filter).length === 0;
}

/** Whether the allow-list lets an element be offered. An empty filter allows everything. */
export function allowsElement(index: ContentIndex, filter: SourceFilter, element: Element | undefined): boolean {
  if (!element || isEmptyFilter(filter)) return true;
  // The plugin's own core definitions are never a book anyone filters out.
  if (element.source === "core") return true;
  return matchesFilter(filter, sourcebookRefOf(index, element.source));
}

/** Whether an option id may be offered: an id that isn't content is never walled. */
export function allowsId(index: ContentIndex, filter: SourceFilter, id: string): boolean {
  return allowsElement(index, filter, index.get(id));
}

/**
 * What a character holds that the allow-list has a say over. Not its inventory: items are
 * offered past a lifted allow-list on purpose (a DM's gift), so an item outside it is no
 * news worth a warning.
 */
export interface HeldContent {
  build?: BuildFile;
  spells?: SpellsFile;
}

/** Every element id a character holds by its own choice: species, background, classes, every pick, and spells. */
export function heldIds(held: HeldContent): { id: string; where: string }[] {
  const out: { id: string; where: string }[] = [];
  const { build, spells } = held;
  if (build?.species) out.push({ id: build.species, where: "species" });
  if (build?.background) out.push({ id: build.background, where: "background" });
  for (const [choice, picks] of Object.entries(build?.choices ?? {})) for (const id of picks ?? []) out.push({ id, where: `choice ${choice}` });
  (build?.levels ?? []).forEach((level, i) => {
    out.push({ id: level.class, where: `level ${i + 1}` });
    for (const [choice, picks] of Object.entries(level.choices ?? {})) for (const id of picks ?? []) out.push({ id, where: `level ${i + 1}, choice ${choice}` });
  });
  for (const spell of spells?.spells ?? []) out.push({ id: spell.id, where: "spells" });
  return out;
}

/** How many different things a character holds from each sourcebook, by sourcebook id: what unticking a book would leave stranded. */
export function heldBySourcebook(index: ContentIndex, held: HeldContent): Map<string, number> {
  const seen = new Set<string>();
  const out = new Map<string, number>();
  for (const { id } of heldIds(held)) {
    if (seen.has(id)) continue;
    seen.add(id);
    const element = index.get(id);
    if (element) out.set(element.source, (out.get(element.source) ?? 0) + 1);
  }
  return out;
}

/**
 * A warning for each thing the character holds that the allow-list keeps out, once per
 * element. Code `unmet-requirement`: it is a rule the character doesn't meet, not broken content.
 */
export function allowListViolations(index: ContentIndex, filter: SourceFilter, held: HeldContent): Diagnostic[] {
  if (isEmptyFilter(filter)) return [];
  const seen = new Set<string>();
  const out: Diagnostic[] = [];
  for (const { id } of heldIds(held)) {
    if (seen.has(id)) continue;
    seen.add(id);
    const element = index.get(id);
    if (!element || allowsElement(index, filter, element)) continue;
    const book = index.sourcebook(element.source);
    out.push({
      severity: "warning",
      code: "outside-allow-list",
      message: `${element.name} is from ${book?.name ?? element.source}, which the sourcebook allow-list leaves out. It stays on the character; the builder won't offer it again.`,
      subject: id,
    });
  }
  return out;
}
