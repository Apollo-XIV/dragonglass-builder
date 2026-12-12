/**
 * The content manager's Sources screens: the source list's edits (a switch, an order, a
 * character's differences from the vault, adding the picked sources, pointing a location
 * somewhere new); which entries two sources share; what each row and location says; and the
 * screens rendered at both scopes.
 */

import { describe, expect, it } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Catalog, type LocationView, type SharedEntries, type SourceView } from "../src/core/content/catalog";
import type { ContentIndex } from "../src/core/content";
import {
  addPickedSources,
  characterSourceList,
  effectiveSources,
  inSourceOrder,
  parseLocationInput,
  repointLocation,
  setSourceEnabled,
  sourceKey,
  type DiscoveredSource,
} from "../src/core/sources";
import type { Diagnostic, LocationRef, SourcesConfig, SourcesFile } from "../src/core/types";
import { DEFAULT_SETTINGS } from "../src/obsidian/settings";
import { PluginContext } from "../src/obsidian/ui/context";
import { overview } from "../src/obsidian/ui/content-management/model";
import { AddSourceScreen } from "../src/obsidian/ui/content-management/AddSourceScreen";
import { CreateSourceScreen } from "../src/obsidian/ui/content-management/CreateSourceScreen";
import { LocationDetailScreen } from "../src/obsidian/ui/content-management/LocationDetailScreen";
import { SourceDetailScreen } from "../src/obsidian/ui/content-management/SourceDetailScreen";
import { SourcesScreen, type SourceConfigAccess } from "../src/obsidian/ui/content-management/SourcesScreen";
import type { PatchConfigAccess } from "../src/obsidian/ui/content-management/PatchesScreen";
import { addLabel, checkLink, ordinal, sharedTag, sourcesView, updateSummary, type SourcesInput } from "../src/obsidian/ui/content-management/sources";

const REPO: LocationRef = { type: "github", location: "apollo/srd", pin: "5.2.1" };
const FOLDER: LocationRef = { type: "vault", location: "Homebrew/Content" };
const SECRET: LocationRef = { type: "github", location: "rowan/secrets", pin: "1.0.0", auth: { type: "oauth" } };
const ZIP: LocationRef = { type: "zip", location: "eberron.zip" };

const k = (loc: LocationRef, id: string) => sourceKey(loc, id);

const vault: SourcesConfig = {
  locations: [REPO, FOLDER],
  sources: [
    { source: k(FOLDER, "house"), enabled: true },
    { source: k(REPO, "srd52"), enabled: true },
    { source: k(REPO, "srd51"), enabled: false },
  ],
  localPatches: [],
  sourcebookFilter: {},
};

describe("the source list's edits", () => {
  it("switches a source and takes its new mark off", () => {
    const entries = [{ source: "a", enabled: false, found: { dir: "", isNew: true } }];
    expect(setSourceEnabled(entries, "a", true)).toEqual([{ source: "a", enabled: true, found: { dir: "" } }]);
  });

  it("puts the list in the order given, keeping what it doesn't name after", () => {
    expect(inSourceOrder(vault.sources, [k(REPO, "srd51"), k(FOLDER, "house")]).map((e) => e.source)).toEqual([k(REPO, "srd51"), k(FOLDER, "house"), k(REPO, "srd52")]);
  });

  it("writes a character's switches off as `disabled`, and nothing when it agrees with the vault", () => {
    const file = { kind: "sources" } as SourcesFile;
    const rows = vault.sources.map((e) => ({ key: e.source, enabled: e.enabled }));
    expect(characterSourceList(file, vault, rows)).toEqual({ kind: "sources" });
    const off = characterSourceList(file, vault, rows.map((r) => (r.key === k(REPO, "srd52") ? { ...r, enabled: false } : r)));
    expect(off).toEqual({ kind: "sources", disabled: [k(REPO, "srd52")] });
    expect(effectiveSources(vault, off).sources.map((s) => s.key)).toEqual([k(FOLDER, "house")]);
  });

  it("lists every source in order when a character reorders, or switches on one the vault has off", () => {
    const file = { kind: "sources" } as SourcesFile;
    const reordered = characterSourceList(file, vault, [
      { key: k(REPO, "srd52"), enabled: true },
      { key: k(FOLDER, "house"), enabled: true },
      { key: k(REPO, "srd51"), enabled: false },
    ]);
    expect(reordered.sources?.map((e) => e.source)).toEqual([k(REPO, "srd52"), k(FOLDER, "house"), k(REPO, "srd51")]);
    expect(effectiveSources(vault, reordered).sources.map((s) => s.key)).toEqual([k(REPO, "srd52"), k(FOLDER, "house")]);

    const switchedOn = characterSourceList(file, vault, vault.sources.map((e) => ({ key: e.source, enabled: true })));
    expect(effectiveSources(vault, switchedOn).sources.map((s) => s.key)).toEqual([k(FOLDER, "house"), k(REPO, "srd52"), k(REPO, "srd51")]);

    // Put back in the vault's order, it lets go of its list again.
    expect(characterSourceList(reordered, vault, vault.sources.map((e) => ({ key: e.source, enabled: e.enabled })))).toEqual({ kind: "sources" });
  });

  it("keeps a character's own sources, ahead of the vault's", () => {
    const own: LocationRef = { type: "vault", location: "Ilsa/Homebrew" };
    const file = { kind: "sources", locations: [own], sources: [{ source: k(own, "mine"), enabled: true }] } as SourcesFile;
    const rows = [{ key: k(own, "mine"), enabled: false }, ...vault.sources.map((e) => ({ key: e.source, enabled: e.enabled }))];
    expect(characterSourceList(file, vault, rows)).toEqual({ ...file, sources: [{ source: k(own, "mine"), enabled: false }] });
  });

  it("adds the picked sources on and the rest off, none new, at the top", () => {
    const found = (id: string, dir = id): DiscoveredSource => ({ id, dir, files: [], manifest: { format: "dragonglass-source", schemaVersion: 1, id, name: id.toUpperCase(), sourcebooks: [], patches: [] } as never });
    const next = addPickedSources(vault, ZIP, [found("a"), found("b")], new Set(["a"]));
    expect(next.locations.at(-1)).toEqual(ZIP);
    expect(next.sources.slice(0, 2)).toEqual([
      { source: k(ZIP, "a"), enabled: true, found: { dir: "a", name: "A" } },
      { source: k(ZIP, "b"), enabled: false, found: { dir: "b", name: "B" } },
    ]);
    // A source already listed keeps its entry and its place.
    const again = addPickedSources(vault, REPO, [found("srd52"), found("monsters")], new Set(["srd52", "monsters"]));
    expect(again.sources.map((e) => [e.source, e.enabled])).toEqual([[k(REPO, "monsters"), true], ...vault.sources.map((e) => [e.source, e.enabled])]);
  });

  it("points a location somewhere new, taking every key in it along", () => {
    const moved: LocationRef = { type: "vault", location: "Rules/Homebrew" };
    const file = {
      locations: [FOLDER],
      sources: [{ source: k(FOLDER, "house"), enabled: true, patches: { "x.5epatch": true } }],
      disabled: [k(FOLDER, "house"), k(REPO, "srd52")],
      patchToggles: { [`${k(FOLDER, "house")}/rules/flanking.5epatch`]: true, "Patches/mine.5epatch": false },
    };
    expect(repointLocation(file, FOLDER, moved)).toEqual({
      locations: [moved],
      sources: [{ source: k(moved, "house"), enabled: true, patches: { "x.5epatch": true } }],
      disabled: [k(moved, "house"), k(REPO, "srd52")],
      patchToggles: { [`${k(moved, "house")}/rules/flanking.5epatch`]: true, "Patches/mine.5epatch": false },
    });
  });

  it("reads a link to a zip as a zip to download, keeping its URL as it is", () => {
    expect(parseLocationInput("https://example.com/files/eberron.zip")).toEqual({ type: "zip", location: "https://example.com/files/eberron.zip" });
    expect(sourceKey({ type: "zip", location: "https://example.com/a.zip" }, "x")).toBe("zip:https://example.com/a.zip#x");
  });
});

describe("the entries two sources share", () => {
  const index = {
    overrides: [
      { id: "srd:fireball", winner: "w", shadowed: ["l"] },
      { id: "srd:longsword", winner: "w", shadowed: ["l", "m"] },
    ],
    get: (id: string) => ({ id, name: id === "srd:fireball" ? "Fireball" : "Longsword" }),
    sourceName: (key: string) => key.toUpperCase(),
  } as unknown as ContentIndex;
  const catalog = new Catalog({ vault, sourceStatus: new Map(), index: () => index });

  it("says, per other source, which ids are shared and who wins them", () => {
    expect(catalog.shared("w")).toEqual([
      { with: { key: "l", name: "L" }, wins: true, entries: [{ id: "srd:fireball", name: "Fireball" }, { id: "srd:longsword", name: "Longsword" }] },
      { with: { key: "m", name: "M" }, wins: true, entries: [{ id: "srd:longsword", name: "Longsword" }] },
    ]);
    expect(catalog.shared("m")).toEqual([{ with: { key: "w", name: "W" }, wins: false, entries: [{ id: "srd:longsword", name: "Longsword" }] }]);
    expect(catalog.shared("nobody")).toEqual([]);
  });

  it("is a tag that names who wins, losing said first", () => {
    const shared = (key: string, wins: boolean, n: number): SharedEntries => ({ with: { key, name: key }, wins, entries: Array.from({ length: n }, (_, i) => ({ id: `${i}`, name: `${i}` })) });
    expect(sharedTag([shared("House", false, 6)])?.text).toBe("6 entries won by House");
    expect(sharedTag([shared("A", false, 1), shared("B", false, 2), shared("C", true, 4)])?.text).toBe("3 entries won by 2 sources");
    expect(sharedTag([shared("SRD", true, 6)])?.text).toBe("Wins 6 shared entries");
    expect(sharedTag([])).toBeUndefined();
  });
});

// -- the screen's model -----------------------------------------------------------

const error = (subject: string, message: string): Diagnostic => ({ severity: "error", code: "invalid-element", message, subject });

function source(loc: LocationRef, id: string, over: Partial<SourceView> = {}): SourceView {
  return {
    key: k(loc, id),
    id,
    name: id,
    enabled: true,
    from: "vault",
    location: `${loc.type}:${loc.location.toLowerCase()}`.replace("vault:homebrew/content", "vault:Homebrew/Content"),
    readOnly: loc.type !== "vault",
    isNew: false,
    missing: false,
    state: "loaded",
    errors: [],
    elementCount: 10,
    sourcebooks: [`${id}-book`],
    rulesets: ["2014"],
    rulesetBadge: "2014",
    shadowedBy: 0,
    shadows: 0,
    dir: "",
    ...over,
  };
}

function locationView(loc: LocationRef, sources: string[], over: Partial<LocationView> = {}): LocationView {
  const key = loc.type === "vault" ? `vault:${loc.location}` : `${loc.type}:${loc.location.toLowerCase()}`;
  return { key, type: loc.type, location: loc.location, name: loc.location, ...(loc.pin ? { pin: loc.pin } : {}), from: "vault", errors: [], sources: sources.map((id) => k(loc, id)), ...over };
}

const SOURCES: SourceView[] = [
  source(FOLDER, "house", { name: "House Content" }),
  source(REPO, "srd52", { name: "SRD 5.2", rulesetBadge: "2024" }),
  source(REPO, "srd51", { name: "SRD 5.1" }),
  source(ZIP, "eberron", { name: "Eberron", errors: [error("ebr:warforged", "bad stat path"), error("ebr:airship", "bad cost")] }),
  source(SECRET, "secrets", { name: "Table Secrets", missing: true, state: "missing", elementCount: 0 }),
  source(FOLDER, "spells", { name: "Expanded Spells", enabled: false, isNew: true }),
];
const LOCATIONS: LocationView[] = [
  locationView(REPO, ["srd52", "srd51"], { updateAvailable: "5.2.2" }),
  locationView(SECRET, ["secrets"]),
  locationView(FOLDER, ["house", "spells"]),
  locationView(ZIP, ["eberron"]),
];
const REFS = new Map([REPO, SECRET, FOLDER, ZIP].map((l) => [l.type === "vault" ? `vault:${l.location}` : `${l.type}:${l.location.toLowerCase()}`, l]));
const SHARED: Record<string, SharedEntries[]> = {
  [k(FOLDER, "house")]: [{ with: { key: k(REPO, "srd51"), name: "SRD 5.1" }, wins: true, entries: ["Fireball", "Longsword", "Mage Armor", "Tiefling", "Shield", "Bless"].map((n) => ({ id: `srd:${n.toLowerCase()}`, name: n })) }],
  [k(REPO, "srd51")]: [{ with: { key: k(FOLDER, "house"), name: "House Content" }, wins: false, entries: ["Fireball", "Longsword", "Mage Armor", "Tiefling", "Shield", "Bless"].map((n) => ({ id: `srd:${n.toLowerCase()}`, name: n })) }],
};

const input = (over: Partial<SourcesInput> = {}): SourcesInput => ({
  sources: SOURCES,
  locations: LOCATIONS,
  refs: REFS,
  abbreviation: (id) => id.split("-")[0].toUpperCase(),
  shared: (key) => SHARED[key] ?? [],
  signedIn: false,
  desktop: true,
  ...over,
});

describe("what the Sources screen shows", () => {
  it("gives each row at most one tag, the most pressing first", () => {
    const view = sourcesView(input());
    expect(view.rows.map((r) => [r.name, r.tag?.state, r.tag?.text])).toEqual([
      ["House Content", "shared", "Wins 6 shared entries"],
      ["SRD 5.2", undefined, undefined],
      ["SRD 5.1", "shared", "6 entries won by House Content"],
      ["Eberron", "error", "2 entries failed to load"],
      ["Table Secrets", "missing", "Missing · sign in to load"],
      ["Expanded Spells", "new", "New · found in folder"],
    ]);
    expect([view.on, view.errors, view.fresh, view.missing]).toEqual([5, 1, 1, 1]);
    expect(view.rows[0]).toMatchObject({ where: "Homebrew/Content", books: ["HOUSE"] });
  });

  it("calls a source that failed outright missing, and says why by where it lives", () => {
    const failed = source(FOLDER, "gone", { state: "error", elementCount: 0, errors: [error("gone", "folder not found")] });
    const path: LocationRef = { type: "path", location: "/home/me/dnd" };
    const view = sourcesView(
      input({
        sources: [failed, source(path, "far", { missing: true, location: "path:/home/me/dnd" })],
        locations: [locationView(FOLDER, ["gone"]), { ...locationView(path, ["far"]), key: "path:/home/me/dnd" }],
        desktop: false,
      }),
    );
    expect(view.rows.map((r) => [r.missing, r.errors, r.tag?.text])).toEqual([
      ["folder", 0, "Missing · folder not found"],
      ["desktop", 0, "Missing · desktop only"],
    ]);
    expect(overview({ sources: () => [failed], locations: () => [], patches: () => [], filter: () => ({ filter: {} }), sourcebook: () => undefined } as never, "vault").sources[0].attention).toEqual(["missing"]);
  });

  it("says where each location is, its version, and what it offers to do", () => {
    const view = sourcesView(input({ since: (key) => (key === "zip:eberron.zip" ? "2026-11-03T00:00:00Z" : undefined) }));
    expect(view.locations.map((l) => [l.name, l.action])).toEqual([
      ["apollo/srd", "update"],
      ["rowan/secrets", "sign-in"],
      ["Homebrew/Content", undefined],
      ["eberron.zip", undefined],
    ]);
    expect(view.locations[0].meta).toBe("GitHub · pinned 5.2.1 · 2 sources");
    expect(view.locations[1].meta).toBe("GitHub · private · 1 source");
    expect(view.locations[2].meta).toBe("Vault folder · live · 2 sources");
    expect(view.locations[3].meta).toMatch(/^Zip · added .+ · 1 source$/);
  });

  it("dots a character's rows that differ from the vault: a switch, or a place among the vault's", () => {
    const mine = [SOURCES[1], SOURCES[0], ...SOURCES.slice(2, 5), { ...SOURCES[5], enabled: true }];
    const view = sourcesView(input({ sources: mine, vaultSources: SOURCES }));
    expect(view.rows.filter((r) => r.differs).map((r) => r.name)).toEqual(["SRD 5.2", "House Content", "Expanded Spells"]);
  });

  it("words the rest: an update's changes, the link field, the add button, places", () => {
    expect(updateSummary([{ id: "a", name: "SRD 5.2" }, { id: "b", name: "Old" }], [{ id: "a", name: "SRD 5.2" }, { id: "c", name: "Monsters" }])).toBe(
      "Updates SRD 5.2. Adds a new source, Monsters, which arrives turned off. Old is no longer in it, and will show as missing.",
    );
    expect(checkLink(parseLocationInput("apollo/srd"), "apollo/srd")).toEqual({ location: { type: "github", location: "apollo/srd" } });
    expect(checkLink(parseLocationInput("Rules/homebrew stuff"), "Rules/homebrew stuff")).toHaveProperty("error");
    expect(checkLink(undefined, "  ")).toBeUndefined();
    expect([addLabel(2, 3), addLabel(1, 1), addLabel(0, 2), addLabel(0, 0)]).toEqual(["Add 2 sources", "Add 1 source", "Pick at least one", "Nothing new to add"]);
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "103rd"]);
  });
});

// -- the screens ------------------------------------------------------------------

describe("the screens", () => {
  const catalog = {
    sources: () => SOURCES,
    locations: () => LOCATIONS,
    shared: (key: string) => SHARED[key] ?? [],
    sourcebook: (id: string) => ({ id, name: `${id} book`, abbreviation: id.split("-")[0].toUpperCase(), category: "core", license: "CC-BY-4.0" }),
    patches: () => [{ kind: "shipped", source: k(REPO, "srd51"), enabled: true }, { kind: "shipped", source: k(REPO, "srd51"), enabled: false }],
    filter: () => ({ filter: {}, from: "vault" }),
    entity: () => undefined,
  };
  const plugin = {
    settings: { ...DEFAULT_SETTINGS, locations: [REPO, SECRET, FOLDER, ZIP], locationDates: { "github:apollo/srd": { added: "2026-09-14T00:00:00Z", since: "2026-11-02T00:00:00Z" } } },
    catalog,
    vaultIndex: {},
    locationChecked: new Map(),
    onContentReloaded: () => () => undefined,
    onUpdates: () => () => undefined,
  };
  const render = (node: ReactNode, p: object = plugin) =>
    renderToStaticMarkup(createElement(PluginContext.Provider, { value: { plugin: p as never, app: {} as never, view: {} as never } }, node));
  const access: SourceConfigAccess = { locations: [REPO, SECRET, FOLDER, ZIP], setEnabled: () => undefined, setOrder: () => undefined };
  const patchAccess: PatchConfigAccess = { setEnabled: () => undefined, setOrder: () => undefined, setShipped: () => undefined, setReadOnly: () => undefined };
  const view = sourcesView(input());

  it("lays out the sources and their locations at the vault's scope", () => {
    const html = render(createElement(SourcesScreen, { scope: "vault", subtitle: "Vault-Wide", access, patchAccess, onBack: () => undefined }));
    for (const text of [
      "Sources",
      "Vault-Wide",
      "5 of 6 on",
      "the one higher up wins",
      "Reorder",
      "Wins 6 shared entries",
      "2 entries failed to load",
      "Missing · sign in to load",
      "Where they come from",
      "GitHub · pinned 5.2.1 · 2 sources",
      "Update",
      "Sign in",
      "Tap a source for its books and details",
    ])
      expect(html).toContain(text);
    expect(html).toContain('aria-label="Add a source"');
    expect(html).toContain('aria-label="Turn off House Content"');
    expect(html).toContain('aria-label="Turn on Expanded Spells"');
    expect(html).toContain('data-state="error"');
    expect(html).not.toContain("dg-cm-reset");
    expect(html).not.toContain("Locations are managed for the whole vault");
  });

  it("at a character's scope, hides the locations' actions and the +, and offers the reset", () => {
    const html = render(createElement(SourcesScreen, { scope: { character: "Ilsa" }, subtitle: "Ilsa", access, patchAccess, character: { name: "Ilsa" }, onBack: () => undefined, onReset: () => undefined }));
    expect(html).toContain("Changes here apply to Ilsa only");
    expect(html).toContain("Locations are managed for the whole vault");
    expect(html).toContain("dg-cm-reset");
    expect(html).not.toContain('aria-label="Add a source"');
    expect(html).not.toContain("dg-cm-location-action");
  });

  it("offers to add a source when there are none", () => {
    const empty = { ...plugin, catalog: { ...catalog, sources: () => [], locations: () => [] } };
    const html = render(createElement(SourcesScreen, { scope: "vault", subtitle: "Vault-Wide", access, patchAccess, onBack: () => undefined }), empty);
    expect(html).toContain("No sources yet. Add a GitHub repo, a folder in your vault or a zip to get content.");
    expect(html).toContain("Add a source");
  });

  it("draws a source's detail: its switch, its cards, its books, its rules and details", () => {
    const row = view.rows.find((r) => r.name === "SRD 5.1")!;
    const html = render(createElement(SourceDetailScreen, { scope: "vault", row, view, access, backTo: "Sources", onBack: () => undefined, onLocation: () => undefined, onPatches: () => undefined }));
    for (const text of [
      "SRD 5.1",
      "2014 rules · 3rd of 6 in load order",
      "Its content is loaded in this vault",
      "6 entries are also in House Content",
      "House Content is higher up, so its versions are used. Move this source above it to swap.",
      "Fireball",
      "+2 more",
      "Sourcebooks",
      "core · allowed",
      "Optional rules",
      "2 come with this source · 1 on · set in Patches",
      "Manifest id",
      "CC-BY-4.0",
      "apollo/srd",
      "removed with their location",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("Shield</button>");

    const broken = render(createElement(SourceDetailScreen, { scope: "vault", row: view.rows.find((r) => r.name === "Eberron")!, view, access, backTo: "Sources", onBack: () => undefined, onLocation: () => undefined, onPatches: () => undefined }));
    expect(broken).toContain("2 entries failed to load");
    expect(broken).toContain("ebr:warforged");
    const missing = render(createElement(SourceDetailScreen, { scope: "vault", row: view.rows.find((r) => r.name === "Table Secrets")!, view, access, backTo: "Sources", onBack: () => undefined, onLocation: () => undefined, onPatches: () => undefined }));
    expect(missing).toContain("Sign in to GitHub");
    const fresh = render(createElement(SourceDetailScreen, { scope: "vault", row: view.rows.find((r) => r.name === "Expanded Spells")!, view, access, backTo: "Sources", onBack: () => undefined, onLocation: () => undefined, onPatches: () => undefined }));
    expect(fresh).toContain("Found in this folder");
  });

  it("draws a repo's detail: its pin and update, its sources, and removing it", () => {
    const row = view.locations[0];
    const html = render(createElement(LocationDetailScreen, { row, view, access, backTo: "Sources", onBack: () => undefined, onRemoved: () => undefined }));
    for (const text of ["srd", "GitHub · apollo · public", "Pinned to 5.2.1", "since ", "5.2.2 is available", "Update to 5.2.2", "Release notes", "Use a different version", "Sources in this repo", "/dragonglass.json", "Public, no sign-in needed", "Remove this location", "Removes its 2 sources from the vault"])
      expect(html).toContain(text);
    expect(html).toContain('aria-label="Open on GitHub"');

    const folder = render(createElement(LocationDetailScreen, { row: view.locations[2], view, access, backTo: "Sources", onBack: () => undefined, onRemoved: () => undefined }));
    expect(folder).toContain("Live: changes in the folder apply straight away.");
    const atCharacter = render(createElement(LocationDetailScreen, { row, view, access, character: { name: "Ilsa" }, backTo: "Sources", onBack: () => undefined, onRemoved: () => undefined }));
    expect(atCharacter).toContain("Locations are managed for the whole vault");
    expect(atCharacter).not.toContain("Remove this location");
    expect(atCharacter).not.toContain("Update to");
  });

  it("starts the add flow at its link field and choices", () => {
    const html = render(createElement(AddSourceScreen, { onBack: () => undefined, onAdded: () => undefined, onCreate: () => undefined }));
    for (const text of ["Add a source", "Paste a link", "A GitHub repo, or a direct link to a .zip", "Or choose", "Vault folder", "Zip file", "Local path", "Start a new source", "New sources go to the top of the list"])
      expect(html).toContain(text);
    expect(html).toContain('data-columns="3"');
  });

  it("starts the create flow empty, with a sourcebook and a vault folder, and says what is missing", () => {
    const html = renderToStaticMarkup(
      createElement(
        PluginContext.Provider,
        { value: { plugin: plugin as never, app: { vault: { getAbstractFileByPath: () => null } } as never, view: {} as never } },
        createElement(CreateSourceScreen, { onBack: () => undefined, onCreated: () => undefined }),
      ),
    );
    for (const text of ["Create a source", "The source", "Name", "Id", "Its sourcebook", "Include a sourcebook", "Abbreviation", "Ruleset", "Homebrew", "More details", "Where it lives", "In this vault", "Dragonglass/Sources/my-source", "What it writes", "2 files", "Give it a name"])
      expect(html).toContain(text);
  });
});
