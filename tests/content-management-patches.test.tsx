/**
 * The content manager's Patches screens: what a patch changes, entity by entity; a character's
 * own order for local patches, in the scope and the catalog; the screen's top-wins order and
 * how a move is written back in apply order; the sources' rules in their groups; what a deleted
 * patch leaves behind; and the screens rendered at both scopes.
 */

import { describe, expect, it } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PatchView, SourceView } from "../src/core/content/catalog";
import { changesOf, type PatchOp } from "../src/core/patch";
import { effectiveSources, forgetPatchIn, inLocalPatchOrder, placeOnTop } from "../src/core/sources";
import type { SourcesConfig, SourcesFile } from "../src/core/types";
import { DEFAULT_SETTINGS } from "../src/obsidian/settings";
import { PluginContext } from "../src/obsidian/ui/context";
import { overrides, resetSection } from "../src/obsidian/ui/content-management/model";
import { PatchDetailScreen } from "../src/obsidian/ui/content-management/PatchDetailScreen";
import { PatchesScreen, type PatchConfigAccess } from "../src/obsidian/ui/content-management/PatchesScreen";
import { moveInScreen, patchesView, reorderCharacter, reorderVault, toScreenOrder, winsOver } from "../src/obsidian/ui/content-management/patches";

describe("what a patch changes", () => {
  const ops: PatchOp[] = [
    { op: "set", id: "srd:fireball", path: "actions[cast].damage", value: "9d6" },
    { op: "set", id: "srd:fireball", path: "range", value: 120 },
    { op: "include", id: "srd:battle-master", path: "maneuvers", values: ["a", "b"] },
    { op: "put", id: "home:new-feat", value: { id: "home:new-feat", kind: "feat", name: "New Feat", source: "home" } as never },
    { op: "delete", id: "srd:wish" },
    { op: "exclude", id: "srd:wizard", path: "skillChoices", values: ["history"] },
    { op: "set", id: "srd:fireball", path: "range", value: 150 },
  ];

  it("groups ops by entity in the order each first appears, with a sign and a few words", () => {
    const rows = changesOf(ops, { exists: (id) => id !== "home:new-feat" });
    expect(rows.map((r) => [r.id, r.sign, r.summary, r.ops])).toEqual([
      ["srd:fireball", "change", "Changed damage, range", [0, 1, 6]],
      ["srd:battle-master", "add", "Added 2 maneuvers", [2]],
      ["home:new-feat", "add", "New entry", [3]],
      ["srd:wish", "remove", "Removed", [4]],
      ["srd:wizard", "remove", "Removed 1 skill choice", [5]],
    ]);
  });

  it("calls a put over an entity the sources have a replacement, and marks stale and orphaned rows", () => {
    const rows = changesOf(ops, { exists: () => true, stale: [1], orphans: [4] });
    expect(rows.find((r) => r.id === "home:new-feat")).toMatchObject({ sign: "change", summary: "Replaced" });
    expect(rows.find((r) => r.id === "srd:fireball")).toMatchObject({ stale: true, orphan: false });
    expect(rows.find((r) => r.id === "srd:wish")).toMatchObject({ orphan: true });
  });
});

describe("a character's order for local patches", () => {
  const vault: SourcesConfig = {
    locations: [],
    sources: [],
    localPatches: [
      { path: "a.5epatch", enabled: true },
      { path: "b.5epatch", enabled: true },
      { path: "c.5epatch", enabled: false },
    ],
    sourcebookFilter: {},
  };

  it("names its paths first, in its order, and leaves the rest after them", () => {
    expect(inLocalPatchOrder(vault.localPatches, ["c.5epatch", "a.5epatch"]).map((e) => e.path)).toEqual(["c.5epatch", "a.5epatch", "b.5epatch"]);
  });

  it("decides the scope's apply order, its own patches included", () => {
    const character: Partial<SourcesFile> = { localPatches: [{ path: "mine.5epatch", enabled: true }], localPatchOrder: ["mine.5epatch", "b.5epatch", "a.5epatch"] };
    expect(effectiveSources(vault, character).localPatches.map((p) => p.path)).toEqual(["mine.5epatch", "b.5epatch", "a.5epatch"]);
    expect(effectiveSources(vault).localPatches.map((p) => p.path)).toEqual(["a.5epatch", "b.5epatch"]);
  });

  it("is written only when it differs from the vault's, and reset with the section", () => {
    const file = { kind: "sources" } as SourcesFile;
    // The screen shows top wins: the vault's c, b, a.
    expect(reorderCharacter(file, vault, ["c.5epatch", "b.5epatch", "a.5epatch"]).localPatchOrder).toBeUndefined();
    const moved = reorderCharacter(file, vault, ["b.5epatch", "c.5epatch", "a.5epatch"]);
    expect(moved.localPatchOrder).toEqual(["a.5epatch", "c.5epatch", "b.5epatch"]);
    expect(overrides(moved, "patches")).toBe(true);
    expect(resetSection(moved, "patches").localPatchOrder).toBeUndefined();
  });
});

describe("the screen's order", () => {
  it("is apply order reversed, and a move is written back in apply order", () => {
    expect(toScreenOrder(["first", "second", "last"])).toEqual(["last", "second", "first"]);
    const screen = toScreenOrder(["a.5epatch", "b.5epatch", "c.5epatch"]);
    const next = moveInScreen(screen, 2, -1);
    expect(next).toEqual(["c.5epatch", "a.5epatch", "b.5epatch"]);
    expect(moveInScreen(screen, 0, -1)).toEqual(screen);
    const entries = [
      { path: "a.5epatch", enabled: true },
      { path: "b.5epatch", enabled: true },
      { path: "c.5epatch", enabled: true },
    ];
    expect(reorderVault(entries, next).map((e) => e.path)).toEqual(["b.5epatch", "a.5epatch", "c.5epatch"]);
  });

  it("puts a new or imported patch on top, switched on, keeping a listed one's flag", () => {
    const entries = [
      { path: "a.5epatch", enabled: false, readOnly: true },
      { path: "b.5epatch", enabled: true },
    ];
    expect(placeOnTop(entries, "a.5epatch")).toEqual([
      { path: "b.5epatch", enabled: true },
      { path: "a.5epatch", enabled: true, readOnly: true },
    ]);
    expect(placeOnTop(entries, "new.5epatch").at(-1)).toEqual({ path: "new.5epatch", enabled: true });
  });
});

const local = (file: string, over: Partial<PatchView> = {}): PatchView => ({
  id: `local:${file}`,
  kind: "local",
  name: file.split("/").pop()!.replace(/\.5epatch$/, ""),
  enabled: true,
  locked: false,
  readOnly: false,
  file,
  from: "vault",
  applied: true,
  stale: 0,
  orphan: 0,
  invalid: 0,
  diagnostics: [],
  ...over,
});

const shipped = (source: string, file: string, over: Partial<PatchView> = {}): PatchView => ({
  ...local(file),
  id: `${source}/${file}`,
  kind: "shipped",
  name: file,
  source,
  default: true,
  ...over,
});

const source = (key: string, name: string): SourceView =>
  ({ key, id: key, name, enabled: true, missing: false, rulesetBadge: "2014", sourcebooks: [], rulesets: ["2014"] }) as unknown as SourceView;

const PATCHES: PatchView[] = [
  shipped("s1", "flanking.5epatch", { group: "Flanking" }),
  shipped("s1", "no-flanking.5epatch", { group: "Flanking", enabled: false, default: false }),
  shipped("s1", "core.5epatch", { locked: true }),
  shipped("s2", "variant.5epatch", { enabled: false, default: false }),
  local("Patches/first.5epatch", { stale: 2 }),
  local("Patches/my-fixes.5epatch", { orphan: 1, readOnly: true }),
  local("Patches/off.5epatch", { enabled: false, stale: 5 }),
];
const SOURCES = [source("s1", "SRD"), source("s2", "Homebrew"), source("s3", "Ships nothing")];

describe("the screen's view", () => {
  it("lists your patches top wins and counts what your enabled ones need looking at", () => {
    const view = patchesView({ patches: PATCHES, sources: SOURCES, defaultPatch: "Patches/first.5epatch" });
    expect(view.local.map((r) => r.name)).toEqual(["off", "my-fixes", "first"]);
    expect([view.yoursOn, view.stale, view.orphan]).toEqual([2, 2, 1]);
    expect(view.local.find((r) => r.name === "first")?.isDefault).toBe(true);
    expect(winsOver(view.local, "local:Patches/my-fixes.5epatch", view.anyShippedOn)).toEqual(["first", "your sources' rules"]);
  });

  it("groups the sources' rules top wins, a group as one radio item, and leaves out a source that ships none", () => {
    const view = patchesView({ patches: PATCHES, sources: SOURCES });
    expect(view.shipped.map((g) => [g.name, g.on])).toEqual([
      ["Homebrew", 0],
      ["SRD", 2],
    ]);
    const srd = view.shipped[1].items;
    expect(srd.map((i) => (i.type === "radio" ? `radio:${i.group}:${i.options.map((o) => o.name).join("|")}` : `check:${i.option.name}`))).toEqual([
      "check:core.5epatch",
      "radio:Flanking:flanking.5epatch|no-flanking.5epatch",
    ]);
  });

  it("at a character's scope, dots a switch, a place or a rule that differs from the vault", () => {
    const vaultPatches = PATCHES;
    const mine = [
      shipped("s1", "flanking.5epatch", { group: "Flanking", enabled: false }),
      shipped("s1", "no-flanking.5epatch", { group: "Flanking", enabled: true, default: false }),
      ...PATCHES.slice(2, 4),
      local("Patches/my-fixes.5epatch", { orphan: 1, readOnly: true }),
      local("Patches/first.5epatch", { stale: 2 }),
      local("Patches/off.5epatch", { enabled: true }),
    ];
    const view = patchesView({ patches: mine, sources: SOURCES, vaultPatches });
    expect(view.local.map((r) => [r.name, r.differs])).toEqual([
      ["off", true],
      ["first", true],
      ["my-fixes", true],
    ]);
    const radio = view.shipped[1].items[1];
    expect(radio.type === "radio" && radio.differs).toBe(true);
  });
});

describe("deleting a patch", () => {
  it("takes it out of a character's own list, its toggles and its order", () => {
    const file = {
      localPatches: [{ path: "Patches/x.5epatch", enabled: true }],
      patchToggles: { "Patches/x.5epatch": false, "s1/a.5epatch": true },
      localPatchOrder: ["Patches/x.5epatch", "Patches/y.5epatch"],
    };
    expect(forgetPatchIn(file, "Patches/x.5epatch")).toEqual({ patchToggles: { "s1/a.5epatch": true }, localPatchOrder: ["Patches/y.5epatch"] });
  });
});

describe("the screens", () => {
  const catalog = {
    patches: () => PATCHES,
    sources: () => SOURCES,
    entity: () => undefined,
    patchReport: () => undefined,
  };
  const plugin = { settings: { ...DEFAULT_SETTINGS, defaultPatch: "Patches/first.5epatch" }, catalog, onContentReloaded: () => () => undefined, onUpdates: () => () => undefined };
  const render = (node: ReactNode) =>
    renderToStaticMarkup(createElement(PluginContext.Provider, { value: { plugin: plugin as never, app: {} as never, view: {} as never } }, node));
  const access: PatchConfigAccess = { setEnabled: () => undefined, setOrder: () => undefined, setShipped: () => undefined, setReadOnly: () => undefined };

  it("lays out your patches and the sources' rules at the vault's scope", () => {
    const html = render(createElement(PatchesScreen, { scope: "vault", subtitle: "Vault-Wide", access, onBack: () => undefined }));
    for (const text of [
      "Patches",
      "Vault-Wide",
      "2 of 3 of yours on",
      "the one higher on this screen wins",
      "Your patches",
      "Reorder",
      "Default for edits",
      "2 stale",
      "1 orphaned",
      "From your sources",
      "Always on: required by this source",
      "Tap a patch for details",
    ])
      expect(html).toContain(text);
    expect(html).toContain('aria-label="Add a patch"');
    expect(html).toContain('aria-label="Turn off first"');
    expect(html).toContain('aria-label="Turn on off"');
    expect(html).toContain('role="radiogroup"');
    expect(html).not.toContain("Ships nothing");
    expect(html).not.toContain("dg-cm-reset");
  });

  it("at a character's scope, says whose it is and offers the reset", () => {
    const html = render(createElement(PatchesScreen, { scope: { character: "Ilsa" }, subtitle: "Ilsa", access, character: { name: "Ilsa" }, onBack: () => undefined, onReset: () => undefined }));
    expect(html).toContain("Changes here apply to Ilsa only");
    expect(html).toContain("dg-cm-reset");
  });

  it("draws a patch's detail: its settings, its notices, what it changes and what it wins over", () => {
    const view = patchesView({ patches: PATCHES, sources: SOURCES, defaultPatch: "Patches/first.5epatch" });
    const row = view.local.find((r) => r.name === "my-fixes")!;
    const file = {
      diagnostics: [],
      patch: {
        format: "dragonglass-patch" as const,
        schemaVersion: 1,
        name: "my-fixes",
        authors: [{ name: "Alex" }],
        ops: [{ op: "set" as const, id: "srd:gone", path: "range", value: 1 }],
      },
    };
    const html = render(createElement(PatchDetailScreen, { scope: "vault", row, file, view, access, onChanged: () => undefined, onBack: () => undefined }));
    for (const text of ["Back to Patches", "Patches/my-fixes.5epatch", "Locked against edits", "Unavailable while read-only", "1 edit points at something", "1 edit · 1 entry", "srd:gone", "Alex", "first, your sources&#x27; rules", "Send to a source as a pull request", "Export file", "Delete"])
      expect(html).toContain(text);
    expect(html).not.toContain("out of date");
    const vaultWide = render(createElement(PatchDetailScreen, { scope: { character: "Ilsa" }, row, file, view, access, character: { name: "Ilsa" }, onChanged: () => undefined, onBack: () => undefined }));
    expect(vaultWide).toContain("Applies to the whole vault");
    expect(vaultWide).toContain("Applied to Ilsa");
  });
});
