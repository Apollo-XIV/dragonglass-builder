/** The pure rules engine: no Obsidian imports anywhere below this barrel. */

export * from "./types";
export { itemDisplayName, nameAside } from "./display";
export { itemGlance } from "./item-glance";
export type { ItemGlance } from "./item-glance";
export { inventoryTree } from "./inventory-tree";
export type { InventoryNode } from "./inventory-tree";
export { ContentIndex, CORE_SOURCE_KEY, ORPHAN_SEVERITY } from "./content/index";
export type { LoadedSource, ElementOrigin, OverrideRecord, IndexOptions, IndexedSource } from "./content/index";
export { OverlayCache } from "./content/overlay-cache";
export { Catalog, DEFAULT_PAGE_SIZE } from "./content/catalog";
export type * from "./content/catalog";
export type { OverlayCacheOptions, OverlaySourceIdentity } from "./content/overlay-cache";
export { validateElement } from "./content/validate";
export { checkRequirement, describeRequirement, describePredicate } from "./content/requirements";
export type { RequirementContext, RequirementResult } from "./content/requirements";
export { bundleToLoadedSource, syntheticManifest, shippedPatchLayers, shippedLayerId, localLayerId } from "./content/source-bundle";
export type { SourceBundle, SourceFile, ShippedPatch } from "./content/source-bundle";
export { evaluate, tryEvaluate, checkExpression, resolveDice, fillSpent, mentionsSpent, SPENT_REF, dependencies } from "./expr/evaluate";
export type { ExprContext } from "./expr/evaluate";
export { ExprError, parseExpression } from "./expr/parser";
export { resolve, resourceKey, allAnnotations } from "./resolver/resolve";
export type { ResolveInput, ResolveOptions } from "./resolver/resolve";
export * from "./resolver/resolved";
export { spellLimits, limitDiagnostics } from "./resolver/spell-limits";
export type { ClassSpellLimits, Count } from "./resolver/spell-limits";
export { classSpellList, onClassList } from "./resolver/spell-list";
export {
  explainStat,
  explainSet,
  explainParts,
  explainContribution,
  formulaFor,
  signedText,
} from "./resolver/explain";
export type { Explanation, ExplainRow, ExplainNote, RollKind } from "./resolver/explain";
export {
  addLevel,
  removeLevel,
  classLevels,
  classLevelAt,
  plannedFor,
  setPlannedChoice,
  changesStartingClass,
  nextClassLevels,
} from "./resolver/levels";
export {
  previewChange,
  commitChange,
  applyChange,
  inactivePicks,
  storedPicks,
  liveChoiceIds,
  isEmptyReport,
  EMPTY_REPORT,
} from "./resolver/validity";
export type { BuildChange, ChangeReport, InactivePick, PickRef } from "./resolver/validity";
export { newCharacterId, idProblems } from "./character-id";
export {
  randomUid,
  newEntryUid,
  addInventoryItem,
  takeInventoryItem,
  containerChoices,
  setContainer,
  spendOneInventoryItem,
  isStackable,
  appendInventoryEntry,
  removeInventoryEntry,
  addStartingEquipment,
  startingItems,
  sweepOrigin,
  sweepEntries,
  goldAmount,
  goldOutOfRange,
  applyGoldDelta,
} from "./inventory";
export type { UidSource, EntryOrigin, OriginMatch, StartingItem, OriginSweep, Currency } from "./inventory";
export { diffBuilds } from "./resolver/diff";
export type { BuildDiff } from "./resolver/diff";
export { weaponAttacks } from "./resolver/attacks";
export type { WeaponAttack, AttackPart } from "./resolver/attacks";
export { rollNotation, rollDie, describeRoll, defaultRng } from "./dice";
export type { RollResult, RollOptions, DieRoll, Rng } from "./dice";
export { armorModifiers, answerFor } from "./resolver/collect";
export {
  casterLevel,
  slotsForCasterLevel,
  pactSlots,
  proficiencyBonusFor,
  averageForDie,
  maxForDie,
} from "./resolver/spellslots";
export {
  foldState,
  appendEvent,
  undoLast,
  takeCheckpoint,
  emptyState,
  emptyCheckpoint,
  currentHp,
  tempMaxHpTotal,
  canonicalPoolKey,
  bucketOf,
  describeEvent,
  event,
  nowIso,
} from "./state/fold";
export type { FoldRules, LiveState, PoolRule } from "./state/fold";
export * from "./export/index";
export * from "./state/use-action";
export * from "./content/provenance";
export {
  ITEM_FORMS,
  ITEM_FORM_TYPES,
  DAMAGE_TYPES,
  RARITIES,
  CHARGE_RECHARGES,
  blankDraft,
  formTypeOf,
  customItemId,
  buildItem,
  draftFromItem,
  overridesOf,
} from "./custom-item";
export type { ItemDraft, ItemFormType, ItemForm, FormField } from "./custom-item";
export { startingPlan, reconcileStarting, isClaimed, applyStarting, groupKey, equipmentChoices, isEquipmentChoice, equipmentRoot, readStarting, givenOutright } from "./starting-equipment";
export type { StartingPlan, StartingResult, PlannedGroup, EquipmentReading } from "./starting-equipment";
