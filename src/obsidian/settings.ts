import type { LayoutFile, LocationRef, NarrowPrefs, SourceEntry, SourcesConfig } from "../core/types";
import { describeLocation, sourceKey } from "../core/sources";
import { DEFAULT_ROLL_METHOD } from "./ui/builder/roll-methods";

export type CacheTier = "none" | "smart" | "all";

export interface LayoutSettings {
  /** CSS colour, or empty to use the theme's accent. */
  accent: string;
  /** Tighter spacing, for small screens and dense sheets. */
  compact: boolean;
  /** Show the contribution breakdown in stat tooltips. */
  showBreakdowns: boolean;
  /** Hide builder controls on the sheet, for play at the table. */
  playMode: boolean;
  /** Hide the marker on parts that nobody has reviewed. The parts behave the same either way. */
  hideUnverifiedMarkers: boolean;
  /**
   * Resources every character pins to the stat cluster, most wanted first. A
   * character's own `layout.5e` pins come first; content weights come last.
   */
  pins: string[];
  /**
   * How a sheet keeps hit points: the register (a calc and a running log) or a
   * conventional tracker of fields and buttons. Both write the same events.
   */
  hpTracker: "register" | "conventional";
  /** Spell levels as I to IX, or as 1 to 9 for anyone who doesn't read roman numerals easily. */
  numerals: "roman" | "arabic";
}

/** The rail sections a layout can offer, in the spec's default order (4.4). */
export const SHEET_RAIL_ORDER = [
  "overview",
  "actions",
  "spells",
  "inventory",
  "features",
  "proficiencies",
  "details",
] as const;

export const BUILDER_RAIL_ORDER = [
  "origin",
  "levels",
  "spells",
  "equipment",
  "details",
  "review",
] as const;

/**
 * The narrow (phone, vertical tablet, side pane) layout. The shape lives in
 * core, because `layout.5e` carries the same fields per character; these are
 * the plugin-wide values every character falls back to.
 */
export type NarrowSettings = NarrowPrefs;

/**
 * Resolves the preferences for one character: the character's own `layout.5e`
 * first, then the plugin's settings (spec: Styling). An override of `undefined`
 * is not an override — a character that says nothing about the rail follows the
 * plugin, which is what makes a plugin-wide change take effect everywhere.
 */
export function resolveNarrow(settings: NarrowSettings, layout?: LayoutFile): NarrowSettings {
  if (!layout?.narrow) return settings;
  const resolved = { ...settings };
  for (const [key, value] of Object.entries(layout.narrow))
    if (value !== undefined) Object.assign(resolved, { [key]: value });
  return resolved;
}

/** The pinned-resource layers for one character, most specific first. */
export function resolvePins(
  settings: DragonglassSettings,
  layout?: LayoutFile,
): { character?: string[]; plugin?: string[] } {
  return { character: layout?.pins, plugin: settings.layout.pins };
}

/** The accent colour for a character: its own, then the plugin's, then the theme's. */
export function resolveAccent(settings: DragonglassSettings, layout?: LayoutFile): string {
  return layout?.accent?.trim() || settings.layout.accent.trim() || "";
}

/**
 * The vault's sources configuration (`SourcesConfig`, spec §4.3) sits at the top level:
 * `locations`, `sources` (load order, the first wins), `localPatches` (apply order) and
 * `sourcebookFilter`.
 */
export interface DragonglassSettings extends SourcesConfig {
  caching: CacheTier;
  /** Look for newer releases of pinned GitHub sources now and then. Updating is still a click. */
  autoCheckUpdates: boolean;
  /**
   * The ruleset to treat a sourcebook as being from, by sourcebook id, for books that
   * don't declare one. A book's own `ruleset` always wins.
   */
  rulesets: Record<string, string>;
  /** Hide options whose prerequisites aren't met, instead of warning on them. */
  enforceRequirements: boolean;
  /** Where "New character" creates folders. */
  charactersFolder: string;
  /** Vault folder the Export character command writes to. */
  exportFolder: string;
  /** Default hit point method for new levels. */
  defaultHp: "max" | "average" | "roll";
  /** How a character's first pool of rolled ability scores is rolled: a roll method id. */
  defaultRollMethod: string;
  layout: LayoutSettings;
  narrow: NarrowSettings;
  /** Milliseconds to wait before writing after a state change. */
  writeDebounceMs: number;
  /** The name a patch made here is signed with; asked for the first time one is made. */
  patchAuthor?: string;
  /**
   * When each of the vault's locations was added, and since when it has held what it holds now
   * (pinned, a zip chosen, a URL downloaded), by `locationKey`, as ISO dates. Only remembered
   * for the Sources screen to say so; a location with no entry just doesn't.
   */
  locationDates?: Record<string, LocationDates>;
}

export interface LocationDates {
  added?: string;
  since?: string;
}

/** The rulesets a book can be assigned by hand. */
export const RULESETS = ["2014", "2024"] as const;

/**
 * The locations a fresh install starts with: the two converted SRDs, each with its one source
 * enabled. Pinned to a release tag, so a push to either repo never changes a character's
 * content underneath it. Moving to a newer conversion is a pin edit in settings. They are only
 * seeded when no settings have been saved (or old-shape settings were reset), so removing
 * them sticks.
 *
 * TODO(sources-rework §10): these pins predate `dragonglass.json`. Move them to the first tags
 * of the regenerated output repos once Alix has published them; until then discovery finds no
 * manifest at 0.4.0 and both sources load as errors.
 */
export const DEFAULT_LOCATIONS: readonly LocationRef[] = [
  { type: "github", location: "Apollo-XIV/dragonglass-source-5e-srd-5.1", pin: "0.4.0" },
  { type: "github", location: "Apollo-XIV/dragonglass-source-5e-srd-5.2", pin: "0.4.0" },
];

/** The one source in each default location, by its manifest id, enabled. */
export const DEFAULT_SOURCE_ENTRIES: readonly SourceEntry[] = [
  { source: sourceKey(DEFAULT_LOCATIONS[0], "srd"), enabled: true, found: { dir: "", name: "System Reference Document 5.1" } },
  { source: sourceKey(DEFAULT_LOCATIONS[1], "srd24"), enabled: true, found: { dir: "", name: "System Reference Document 5.2" } },
];

/** A fresh copy of the default sources configuration. */
export function defaultSourcesConfig(): SourcesConfig {
  return {
    locations: DEFAULT_LOCATIONS.map((l) => ({ ...l })),
    sources: DEFAULT_SOURCE_ENTRIES.map((e) => ({ ...e, ...(e.found ? { found: { ...e.found } } : {}) })),
    localPatches: [],
    sourcebookFilter: {},
  };
}

export const DEFAULT_SETTINGS: DragonglassSettings = {
  ...defaultSourcesConfig(),
  caching: "smart",
  autoCheckUpdates: true,
  rulesets: {},
  enforceRequirements: false,
  charactersFolder: "Characters",
  exportFolder: "Exports",
  defaultHp: "average",
  defaultRollMethod: DEFAULT_ROLL_METHOD,
  layout: {
    accent: "",
    compact: false,
    showBreakdowns: true,
    playMode: false,
    hideUnverifiedMarkers: false,
    pins: [],
    hpTracker: "register",
    numerals: "roman",
  },
  narrow: {
    layout: "auto",
    desktopNeedsLandscape: true,
    railSide: "right",
    railHeight: "middle",
    railTap: "glide",
    scrollTicks: true,
    holdMs: 450,
    haptics: true,
    infoButtons: false,
    holdHint: true,
    sheetSections: [...SHEET_RAIL_ORDER],
    builderSections: [...BUILDER_RAIL_ORDER],
  },
  writeDebounceMs: 400,
};

/**
 * A stored section order from an older version: sections it no longer has are
 * dropped, and any it predates go in at their default place, after the section
 * they follow by default. Without this a stored list replaces the default
 * outright, so a section added since would always land at the bottom.
 */
export function railOrder(stored: readonly string[] | undefined): string[] {
  if (!stored) return [...SHEET_RAIL_ORDER];
  const known = new Set<string>(SHEET_RAIL_ORDER);
  const order = stored.filter((id, i) => known.has(id) && stored.indexOf(id) === i);
  SHEET_RAIL_ORDER.forEach((id, i) => {
    if (order.includes(id)) return;
    const before = i > 0 ? order.indexOf(SHEET_RAIL_ORDER[i - 1]) + 1 : 0;
    order.splice(before, 0, id);
  });
  return order;
}

/**
 * Whether stored settings hold sources in the shape before locations (the old `SourceRef[]`: entries
 * with an `id` and a `type`, and no `locations` beside them). Those are reset to the defaults,
 * not migrated (spec: no backwards-compatibility commitments); the plugin says so once.
 */
export function hasOldSources(stored: unknown): boolean {
  if (!stored || typeof stored !== "object") return false;
  const s = stored as { sources?: unknown; locations?: unknown };
  if (s.sources === undefined) return false;
  if (!Array.isArray(s.sources) || !Array.isArray(s.locations)) return true;
  return s.sources.some((e) => !e || typeof e !== "object" || typeof (e as { source?: unknown }).source !== "string");
}

/** Fills in anything a settings file written by an older version is missing. Old-shape sources are reset (see `hasOldSources`). */
export function withDefaults(stored: Partial<DragonglassSettings> | null | undefined): DragonglassSettings {
  const fresh = defaultSourcesConfig();
  const reset = hasOldSources(stored);
  const kept = !stored || reset || stored.sources === undefined ? fresh : stored;
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    layout: { ...DEFAULT_SETTINGS.layout, ...(stored?.layout ?? {}) },
    narrow: {
      ...DEFAULT_SETTINGS.narrow,
      ...(stored?.narrow ?? {}),
      sheetSections: railOrder(stored?.narrow?.sheetSections),
    },
    locations: Array.isArray(kept.locations) ? kept.locations : fresh.locations,
    sources: Array.isArray(kept.sources) ? kept.sources : fresh.sources,
    localPatches: Array.isArray(stored?.localPatches) && !reset ? stored.localPatches : [],
    sourcebookFilter: stored?.sourcebookFilter && typeof stored.sourcebookFilter === "object" && !reset ? stored.sourcebookFilter : {},
  };
}

/** A location for lists and notices: "GitHub owner/repo@v1", "Vault folder Homebrew". */
export function describeLocationRef(location: LocationRef): string {
  switch (location.type) {
    case "github":
      return `GitHub${location.auth ? " (private)" : ""} ${describeLocation(location)}${location.pin ? "" : " (unpinned)"}`;
    case "vault":
      return `Vault folder ${location.location}`;
    case "path":
      return `Local path ${location.location}`;
    case "zip":
      return `Zip ${location.location}`;
    case "url":
      return location.location;
  }
}
